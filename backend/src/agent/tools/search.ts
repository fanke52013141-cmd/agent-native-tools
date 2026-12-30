import { AgentCard, ClientTimeInfo, Env, ToolExecutionResult } from '../../types';
import { parseTags } from '../../utils/tags';
import { resolvePeriodRange } from '../../utils/time';

function buildSearchPattern(raw: string): string {
  return `%${raw.trim().replace(/[%_]/g, '')}%`;
}

/**
 * 全域/流水智能搜索 Tool：
 * 支持按关键词、标签(#tag)、板块(bill/note/todo/task/all)、收支类型、时间范围、金额区间精准检索。
 * 1 轮直出明细与账单合计（零二次 LLM 往返，极速响应）。
 */
export async function toolSearchRecords(
  env: Env,
  args: Record<string, unknown>,
  ct: ClientTimeInfo,
  rawUserInput = '',
): Promise<ToolExecutionResult> {
  const rawQuery = String(args.query || '').trim();
  const rawTag = String(args.tag || '').trim().replace(/^[#＃]+/, '');
  const domainRaw = String(args.domain || 'all').toLowerCase();
  const domain: 'all' | 'bill' | 'note' | 'todo' | 'task' =
    domainRaw === 'bill' || domainRaw === 'note' || domainRaw === 'todo' || domainRaw === 'task'
      ? domainRaw
      : 'all';
  const flowType = args.flow_type === 'expense' || args.flow_type === 'income' ? args.flow_type : 'all';
  const minAmount = args.min_amount !== undefined && args.min_amount !== null ? Number(args.min_amount) : null;
  const maxAmount = args.max_amount !== undefined && args.max_amount !== null ? Number(args.max_amount) : null;
  const limit = Math.max(1, Math.min(30, Number(args.limit || 12)));

  let dateRange: { start: string; end: string; label: string } | null = null;
  if (args.period || args.start_date || args.end_date) {
    const resolved = resolvePeriodRange(
      args.period ? String(args.period) : 'custom',
      ct.date,
      args.start_date ? String(args.start_date) : undefined,
      args.end_date ? String(args.end_date) : undefined,
    );
    dateRange = resolved;
  }

  const keywords = rawQuery
    .split(/[\s,，、]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 4);

  const cards: AgentCard[] = [];
  const summaryLines: string[] = [];
  const payload: Record<string, unknown> = {
    query: rawQuery,
    tag: rawTag,
    domain,
    period: dateRange?.label || '全部历史',
  };

  let totalMatched = 0;

  // 1. 搜索账单流水
  if (domain === 'all' || domain === 'bill') {
    const wheres: string[] = [`status != 'deleted'`];
    const binds: unknown[] = [];

    if (flowType !== 'all') {
      wheres.push(`flow_type = ?`);
      binds.push(flowType);
    }
    if (dateRange) {
      wheres.push(`bill_date >= ? AND bill_date <= ?`);
      binds.push(dateRange.start, dateRange.end);
    }
    if (minAmount !== null && !Number.isNaN(minAmount)) {
      wheres.push(`amount IS NOT NULL AND amount >= ?`);
      binds.push(minAmount);
    }
    if (maxAmount !== null && !Number.isNaN(maxAmount)) {
      wheres.push(`amount IS NOT NULL AND amount <= ?`);
      binds.push(maxAmount);
    }
    if (rawTag) {
      wheres.push(`(tags LIKE ? OR major_category LIKE ? OR minor_category LIKE ?)`);
      const pat = buildSearchPattern(rawTag);
      binds.push(pat, pat, pat);
    }
    for (const kw of keywords) {
      wheres.push(`(note LIKE ? OR raw_input LIKE ? OR major_category LIKE ? OR minor_category LIKE ? OR tags LIKE ?)`);
      const pat = buildSearchPattern(kw);
      binds.push(pat, pat, pat, pat, pat);
    }

    // Q02: 全量统计与分页展示严格分离！先对全部匹配记录做汇总，再用 LIMIT 取展示列表
    const aggRow = await env.DB.prepare(
      `SELECT
         COUNT(*) AS total_cnt,
         COALESCE(SUM(CASE WHEN amount IS NOT NULL AND flow_type = 'expense' THEN amount ELSE 0 END), 0) AS expense_sum,
         COALESCE(SUM(CASE WHEN amount IS NOT NULL AND flow_type = 'income' THEN amount ELSE 0 END), 0) AS income_sum,
         COALESCE(SUM(CASE WHEN amount IS NULL THEN 1 ELSE 0 END), 0) AS pending_cnt
       FROM bills
       WHERE ${wheres.join(' AND ')}`,
    )
      .bind(...binds)
      .first<{ total_cnt: number; expense_sum: number; income_sum: number; pending_cnt: number }>();

    const billTotalCount = Number(aggRow?.total_cnt || 0);
    const expenseSum = Math.round(Number(aggRow?.expense_sum || 0) * 100) / 100;
    const incomeSum = Math.round(Number(aggRow?.income_sum || 0) * 100) / 100;
    const pendingCnt = Number(aggRow?.pending_cnt || 0);

    const billRows =
      billTotalCount > 0
        ? (
            await env.DB.prepare(
              `SELECT id, flow_type, major_category, minor_category, amount, status, bill_date, note, tags, version
               FROM bills
               WHERE ${wheres.join(' AND ')}
               ORDER BY bill_date DESC, id DESC
               LIMIT ?`,
            )
              .bind(...binds, limit)
              .all<{
                id: number;
                flow_type: 'expense' | 'income';
                major_category: string;
                minor_category: string;
                amount: number | null;
                status: string;
                bill_date: string;
                note: string;
                tags: string;
                version: number;
              }>()
          ).results || []
        : [];

    if (billTotalCount > 0) {
      totalMatched += billTotalCount;

      const moneySummaryParts: string[] = [];
      if (expenseSum > 0) moneySummaryParts.push(`支出 ¥${expenseSum.toFixed(2)}`);
      if (incomeSum > 0) moneySummaryParts.push(`收入 ¥${incomeSum.toFixed(2)}`);
      if (pendingCnt > 0) moneySummaryParts.push(`${pendingCnt} 笔待补金额`);
      summaryLines.push(
        `找到 **${billTotalCount} 笔**账单流水（${moneySummaryParts.join('，') || '¥0.00'}${billTotalCount > billRows.length ? `，展示最近 ${billRows.length} 笔` : ''}）：`,
      );
      billRows.slice(0, 8).forEach((b) => {
        const amtText = b.amount === null ? '待补' : `${b.flow_type === 'income' ? '+' : '-'}¥${Number(b.amount).toFixed(2)}`;
        const tagSuffix = b.tags ? ` [${parseTags(b.tags).map((t) => `#${t}`).join(' ')}]` : '';
        summaryLines.push(`- ${b.bill_date} · ${b.major_category}/${b.minor_category} **${amtText}**（${b.note || '无备注'}）${tagSuffix}`);
      });

      // 前 5 条作为可点击修改的交互卡片直接渲染在对话流里
      for (const b of billRows.slice(0, 5)) {
        const amtNum = b.amount !== null ? Number(b.amount) : null;
        cards.push({
          type: 'bill',
          title: `${b.major_category} · ${b.minor_category}`,
          subtitle: `${b.bill_date} · ${b.note || '无备注'}`,
          statusTag: amtNum === null ? '待补金额' : `${b.flow_type === 'income' ? '+' : '-'}¥${amtNum.toFixed(2)}`,
          badgeColor: amtNum === null ? 'amber' : b.flow_type === 'income' ? 'emerald' : 'indigo',
          data: {
            id: b.id,
            version: b.version,
            flowType: b.flow_type,
            majorCategory: b.major_category,
            minorCategory: b.minor_category,
            amount: amtNum,
            billDate: b.bill_date,
            note: b.note,
            tags: parseTags(b.tags),
          },
        });
      }
      payload.bills = { count: billTotalCount, expenseSum, incomeSum, pendingCnt, shownCount: billRows.length };
    }
  }

  // 2. 搜索记事与提醒
  if (domain === 'all' || domain === 'note') {
    const wheres: string[] = [`is_deleted = 0`];
    const binds: unknown[] = [];
    if (dateRange) {
      wheres.push(`target_date >= ? AND target_date <= ?`);
      binds.push(dateRange.start, dateRange.end);
    }
    if (rawTag) {
      wheres.push(`tags LIKE ?`);
      binds.push(buildSearchPattern(rawTag));
    }
    for (const kw of keywords) {
      wheres.push(`(content LIKE ? OR raw_input LIKE ? OR tags LIKE ?)`);
      const pat = buildSearchPattern(kw);
      binds.push(pat, pat, pat);
    }
    const noteRows =
      (
        await env.DB.prepare(
          `SELECT id, note_type, target_date, remind_at, content, reminder_status, tags
           FROM notes
           WHERE ${wheres.join(' AND ')}
           ORDER BY target_date DESC, id DESC
           LIMIT ?`,
        )
          .bind(...binds, limit)
          .all<{
            id: number;
            note_type: 'note' | 'reminder';
            target_date: string;
            remind_at: string | null;
            content: string;
            reminder_status: string;
            tags: string;
          }>()
      ).results || [];

    if (noteRows.length > 0) {
      totalMatched += noteRows.length;
      summaryLines.push(`找到 **${noteRows.length} 条**记事/提醒：`);
      for (const n of noteRows.slice(0, 5)) {
        const tagSuffix = n.tags ? ` [${parseTags(n.tags).map((t) => `#${t}`).join(' ')}]` : '';
        summaryLines.push(`- ${n.remind_at || n.target_date} · ${n.content}${tagSuffix}`);
        if (cards.length < 6) {
          cards.push({
            type: n.note_type === 'reminder' ? 'reminder' : 'note',
            title: n.content,
            subtitle: n.remind_at || n.target_date,
            statusTag: n.note_type === 'reminder' ? (n.reminder_status === 'done' ? '已提醒' : '待提醒') : '记事',
            badgeColor: n.note_type === 'reminder' ? (n.reminder_status === 'done' ? 'emerald' : 'amber') : 'slate',
            data: {
              id: n.id,
              noteType: n.note_type,
              targetDate: n.target_date,
              remindAt: n.remind_at,
              content: n.content,
              reminderStatus: n.reminder_status,
              tags: parseTags(n.tags),
            },
          });
        }
      }
      payload.notes = { count: noteRows.length };
    }
  }

  // 3. 搜索待办
  if (domain === 'all' || domain === 'todo') {
    const wheres: string[] = [`is_deleted = 0`];
    const binds: unknown[] = [];
    if (dateRange) {
      wheres.push(`todo_date >= ? AND todo_date <= ?`);
      binds.push(dateRange.start, dateRange.end);
    }
    if (rawTag) {
      wheres.push(`tags LIKE ?`);
      binds.push(buildSearchPattern(rawTag));
    }
    for (const kw of keywords) {
      wheres.push(`(title LIKE ? OR raw_input LIKE ? OR tags LIKE ?)`);
      const pat = buildSearchPattern(kw);
      binds.push(pat, pat, pat);
    }
    const todoRows =
      (
        await env.DB.prepare(
          `SELECT id, title, todo_date, status, tags
           FROM todos
           WHERE ${wheres.join(' AND ')}
           ORDER BY todo_date DESC, id DESC
           LIMIT ?`,
        )
          .bind(...binds, limit)
          .all<{ id: number; title: string; todo_date: string; status: string; tags: string }>()
      ).results || [];

    if (todoRows.length > 0) {
      totalMatched += todoRows.length;
      summaryLines.push(`找到 **${todoRows.length} 项**待办：`);
      todoRows.slice(0, 6).forEach((t) => {
        summaryLines.push(`- ${t.todo_date} · ${t.title}（${t.status === 'completed' ? '已完成' : '待完成'}）`);
      });
      if (cards.length < 6) {
        cards.push({
          type: 'todo',
          title: `匹配待办（${todoRows.length}）`,
          subtitle: rawTag ? `#${rawTag}` : rawQuery || '检索结果',
          statusTag: `${todoRows.length} 项`,
          badgeColor: 'amber',
          data: {
            items: todoRows.slice(0, 6).map((t) => ({
              id: t.id,
              title: t.title,
              todoDate: t.todo_date,
              status: t.status,
              tags: parseTags(t.tags),
            })),
          },
        });
      }
      payload.todos = { count: todoRows.length };
    }
  }

  // 4. 搜索任务卡
  if (domain === 'all' || domain === 'task') {
    const wheres: string[] = [`is_deleted = 0`];
    const binds: unknown[] = [];
    if (rawTag) {
      wheres.push(`tags LIKE ?`);
      binds.push(buildSearchPattern(rawTag));
    }
    for (const kw of keywords) {
      wheres.push(`(name LIKE ? OR description LIKE ? OR raw_input LIKE ? OR tags LIKE ?)`);
      const pat = buildSearchPattern(kw);
      binds.push(pat, pat, pat, pat);
    }
    const taskRows =
      (
        await env.DB.prepare(
          `SELECT id, name, description, cycle_type, target_count, status, start_date, end_date, final_rate, result_label, tags, created_at
           FROM task_cards
           WHERE ${wheres.join(' AND ')}
           ORDER BY id DESC
           LIMIT ?`,
        )
          .bind(...binds, limit)
          .all<{
            id: number;
            name: string;
            description: string;
            cycle_type: string;
            target_count: number;
            status: string;
            start_date: string | null;
            end_date: string | null;
            final_rate: number | null;
            result_label: string | null;
            tags: string;
            created_at: string;
          }>()
      ).results || [];

    if (taskRows.length > 0) {
      totalMatched += taskRows.length;
      summaryLines.push(`找到 **${taskRows.length} 张**任务卡：`);
      for (const tc of taskRows.slice(0, 4)) {
        const cycleLabel = `${tc.cycle_type === 'daily' ? '每天' : tc.cycle_type === 'weekly' ? '每周' : '每月'} ${tc.target_count} 次`;
        const spanText =
          tc.start_date || tc.end_date
            ? `${tc.start_date || '开始'} ~ ${tc.end_date || '长期'}`
            : '未设置起止时间（长期有效）';
        const gradeText =
          tc.status === 'archived' && tc.result_label
            ? ` · ${tc.result_label}${tc.final_rate !== null ? `(${Number(tc.final_rate).toFixed(0)}%)` : ''}`
            : '';
        summaryLines.push(`- **${tc.name}**（打卡：${cycleLabel} · 任务周期：${spanText}${gradeText}）`);
        if (cards.length < 6) {
          cards.push({
            type: 'task_card',
            title: tc.name,
            subtitle: [tc.description || `打卡：${cycleLabel}`, `任务周期：${spanText}`].filter(Boolean).join(' · '),
            statusTag: tc.status === 'archived' ? (tc.result_label || '已归档') : '进行中',
            badgeColor: tc.status === 'archived' ? 'slate' : 'amber',
            data: {
              id: tc.id,
              name: tc.name,
              description: tc.description,
              cycleType: tc.cycle_type,
              targetCount: tc.target_count,
              startDate: tc.start_date,
              endDate: tc.end_date,
              finalRate: tc.final_rate,
              resultLabel: tc.result_label,
              status: tc.status,
              createdAt: tc.created_at,
              tags: parseTags(tc.tags),
            },
          });
        }
      }
      payload.tasks = {
        count: taskRows.length,
        items: taskRows.slice(0, 8).map((tc) => ({
          id: tc.id,
          name: tc.name,
          description: tc.description,
          cycleType: tc.cycle_type,
          targetCount: tc.target_count,
          startDate: tc.start_date,
          endDate: tc.end_date,
          status: tc.status,
          finalRate: tc.final_rate,
          resultLabel: tc.result_label,
          createdAt: tc.created_at,
        })),
      };
    }
  }

  const label = [rawTag ? `#${rawTag}` : '', rawQuery, dateRange?.label || ''].filter(Boolean).join(' · ') || '全部记录';

  if (totalMatched === 0) {
    return {
      toolName: 'search_records',
      success: true,
      cards: [],
      compactSummary: `[搜索(${label}): 0条]`,
      directReply: `没有找到与「${label}」匹配的记录，可以换个关键词或标签试试。`,
      llmPayload: { ...payload, totalMatched: 0 },
    };
  }

  const isSpecificQuestion =
    Boolean(rawUserInput) &&
    /[？?]|什么|哪|怎么|为何|为什么|多少|几|多久|区间|开始|结束|截止|评级|描述|详情|什么时候/.test(rawUserInput);

  return {
    toolName: 'search_records',
    success: true,
    cards,
    compactSummary: `[搜索(${label}): 命中 ${totalMatched} 条]`,
    directReply: summaryLines.join('\n'),
    needsLlmSynthesis: isSpecificQuestion,
    llmPayload: { ...payload, totalMatched },
  };
}
