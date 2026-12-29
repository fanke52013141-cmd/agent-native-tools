import { getBillStats } from '../../services/stats';
import { ClientTimeInfo, Env, ToolExecutionResult } from '../../types';
import { formatTagsInline, normalizeTags, parseTags } from '../../utils/tags';
import { getPreviousPeriodRange, resolvePeriodRange } from '../../utils/time';
import { recordNegativeFeedback } from '../optimizer';

/**
 * 严格白名单分类解析（绝不放行 AI 编造的非法小类，同时支持大类/小类口语子串模糊匹配如「买菜」->「买菜菜」）
 */
export async function resolveValidCategory(
  db: D1Database,
  flowType: 'expense' | 'income',
  majorInput: string,
  minorInput?: string,
): Promise<{ major: string; minor: string }> {
  const res = await db
    .prepare(`SELECT major_name, minor_name FROM categories WHERE is_active = 1 AND flow_type = ? ORDER BY sort_order ASC, id ASC`)
    .bind(flowType)
    .all<{ major_name: string; minor_name: string }>();

  const rows = res.results || [];
  const majorTrim = (majorInput || '').trim();
  const minorTrim = (minorInput || '').trim();

  // 1. 精确命中大类 + 小类
  const exact = rows.find((r) => r.major_name === majorTrim && r.minor_name === minorTrim);
  if (exact) return { major: exact.major_name, minor: exact.minor_name };

  // 2. 精确或模糊命中大类（如口语传“买菜”命中“买菜菜”）
  let matchedMajorName = rows.find((r) => r.major_name === majorTrim)?.major_name;
  if (!matchedMajorName && majorTrim) {
    matchedMajorName = rows.find((r) => r.major_name.includes(majorTrim) || majorTrim.includes(r.major_name))?.major_name;
  }

  if (matchedMajorName) {
    const majorRows = rows.filter((r) => r.major_name === matchedMajorName);
    if (minorTrim) {
      const exactMin = majorRows.find((r) => r.minor_name === minorTrim);
      if (exactMin) return { major: matchedMajorName, minor: exactMin.minor_name };
      const fuzzyMin = majorRows.find((r) => r.minor_name.includes(minorTrim) || minorTrim.includes(r.minor_name));
      if (fuzzyMin) return { major: matchedMajorName, minor: fuzzyMin.minor_name };
    }
    // 严格白名单：未命中任何合法小类时，绝不放行编造词，落到该大类的兜底项（含“其他/未细分”）或第一项
    const defaultMin =
      majorRows.find((r) => r.minor_name.includes('其他') || r.minor_name.includes('未细分')) || majorRows[0];
    return { major: matchedMajorName, minor: defaultMin?.minor_name || '未细分' };
  }

  // 3. 万一模型把小类名填进了 major_category（如“早餐”“奶茶”），反向定位所属合法大类
  if (majorTrim || minorTrim) {
    const needle = majorTrim || minorTrim;
    const byMinor =
      rows.find((r) => r.minor_name === needle) ||
      rows.find((r) => r.minor_name.includes(needle) || needle.includes(r.minor_name));
    if (byMinor) return { major: byMinor.major_name, minor: byMinor.minor_name };
  }

  // 4. 最终合法兜底
  const fallbackMajor = flowType === 'income' ? '其他收入' : '其他';
  const fallbackRow = rows.find((r) => r.major_name === fallbackMajor);
  return { major: fallbackRow?.major_name || fallbackMajor, minor: fallbackRow?.minor_name || '未细分' };
}

/** 查账时的模糊大类/小类映射（如用户问“买菜花了多少”匹配到“买菜菜”，避免返回 0） */
async function resolveQueryFilterCategory(
  db: D1Database,
  flowType: 'expense' | 'income',
  majorInput?: string,
  minorInput?: string,
): Promise<{ major?: string; minor?: string; availableMajors: string[] }> {
  const res = await db
    .prepare(`SELECT major_name, minor_name FROM categories WHERE is_active = 1 AND flow_type = ? ORDER BY sort_order ASC`)
    .bind(flowType)
    .all<{ major_name: string; minor_name: string }>();
  const rows = res.results || [];
  const availableMajors = Array.from(new Set(rows.map((r) => r.major_name)));

  let resolvedMajor: string | undefined;
  let resolvedMinor: string | undefined;

  if (majorInput && majorInput.trim()) {
    const m = majorInput.trim();
    resolvedMajor =
      rows.find((r) => r.major_name === m)?.major_name ||
      rows.find((r) => r.major_name.includes(m) || m.includes(r.major_name))?.major_name;
    if (!resolvedMajor) {
      const byMinor = rows.find((r) => r.minor_name === m || r.minor_name.includes(m) || m.includes(r.minor_name));
      if (byMinor) {
        resolvedMajor = byMinor.major_name;
        resolvedMinor = byMinor.minor_name;
      }
    }
  }

  if (minorInput && minorInput.trim()) {
    const s = minorInput.trim();
    const scope = resolvedMajor ? rows.filter((r) => r.major_name === resolvedMajor) : rows;
    const hit = scope.find((r) => r.minor_name === s) || scope.find((r) => r.minor_name.includes(s) || s.includes(r.minor_name));
    if (hit) {
      resolvedMajor = hit.major_name;
      resolvedMinor = hit.minor_name;
    }
  }

  return { major: resolvedMajor, minor: resolvedMinor, availableMajors };
}

export async function toolAddBill(
  env: Env,
  args: Record<string, unknown>,
  ct: ClientTimeInfo,
  rawInput: string,
): Promise<ToolExecutionResult> {
  const flowType: 'expense' | 'income' = args.flow_type === 'income' ? 'income' : 'expense';
  const resolved = await resolveValidCategory(
    env.DB,
    flowType,
    String(args.major_category || ''),
    args.minor_category ? String(args.minor_category) : undefined,
  );

  const rawAmt = args.amount;
  const hasAmount = rawAmt !== undefined && rawAmt !== null && rawAmt !== '' && !Number.isNaN(Number(rawAmt)) && Number(rawAmt) > 0;
  const amount = hasAmount ? Math.round(Number(rawAmt) * 100) / 100 : null;
  const status = hasAmount ? 'confirmed' : 'pending_amount';
  const billDate =
    typeof args.bill_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.bill_date) ? args.bill_date : ct.date;
  const note = String(args.note || '').trim() || rawInput.trim().slice(0, 80);
  const tags = normalizeTags(args.tags, [resolved.minor, resolved.major]);

  const insert = await env.DB.prepare(
    `INSERT INTO bills (flow_type, major_category, minor_category, amount, status, bill_date, note, tags, raw_input)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(flowType, resolved.major, resolved.minor, amount, status, billDate, note, tags, rawInput.slice(0, 200))
    .run();

  const billId = Number(insert.meta.last_row_id);
  const flowLabel = flowType === 'income' ? '收入' : '支出';
  const amountText = hasAmount ? `¥${amount!.toFixed(2)}` : '待补金额';
  const tagText = formatTagsInline(tags);

  return {
    toolName: 'add_bill',
    success: true,
    cards: [
      {
        type: 'bill',
        title: `${resolved.major} · ${resolved.minor}`,
        subtitle: `${billDate} · ${note}`,
        statusTag: hasAmount ? `${flowLabel} ${amountText}` : '待补金额',
        badgeColor: hasAmount ? (flowType === 'income' ? 'emerald' : 'amber') : 'rose',
        data: {
          id: billId,
          shortId: `B${billId}`,
          flowType,
          majorCategory: resolved.major,
          minorCategory: resolved.minor,
          amount,
          status,
          billDate,
          note,
          tags: parseTags(tags),
        },
      },
    ],
    compactSummary: `[记账 B${billId}: ${billDate} ${resolved.major}/${resolved.minor} ${amountText} (${note})${tagText ? ` ${tagText}` : ''}]`,
    directReply: hasAmount
      ? `已记下${flowLabel}：${resolved.major} · ${resolved.minor} ${amountText}（${note}）${tagText ? ` ${tagText}` : ''}。`
      : `已记下 ${resolved.major} · ${resolved.minor}（${note}）${tagText ? ` ${tagText}` : ''}，花了多少钱？回个数字或点卡片补填就行。`,
    needsLlmSynthesis: false,
    llmPayload: { id: billId, ...resolved, amount, status, billDate, note, tags: parseTags(tags) },
  };
}

export async function toolUpdateBill(
  env: Env,
  args: Record<string, unknown>,
  ct: ClientTimeInfo,
): Promise<ToolExecutionResult> {
  let billId = args.bill_id ? Number(args.bill_id) : 0;

  // 若显式传入非法 <= 0 金额，拒绝静默忽略
  if (args.amount !== undefined && args.amount !== null && args.amount !== '' && (Number.isNaN(Number(args.amount)) || Number(args.amount) <= 0)) {
    return {
      toolName: 'update_bill',
      success: false,
      compactSummary: '[改账失败: 金额须大于0]',
      directReply: '金额需要大于 0 哦，请告诉我正确的金额。',
      llmPayload: { error: 'invalid_amount' },
    };
  }

  // 防误改陈年待补账单：仅当 15 分钟内存在待补金额账单且当前只传金额时优先补填，否则改最近一笔
  if (!billId) {
    const preferPending = args.amount !== undefined && args.major_category === undefined && args.flow_type === undefined;
    const recentPending = preferPending
      ? await env.DB.prepare(
          `SELECT id FROM bills WHERE status = 'pending_amount' AND created_at >= datetime('now', '-15 minutes') ORDER BY id DESC LIMIT 1`,
        ).first<{ id: number }>()
      : null;
    if (recentPending) {
      billId = recentPending.id;
    } else {
      const latest = await env.DB.prepare(`SELECT id FROM bills WHERE status != 'deleted' ORDER BY id DESC LIMIT 1`).first<{ id: number }>();
      billId = latest?.id || 0;
    }
  }

  const existing = await env.DB.prepare(
    `SELECT id, flow_type, major_category, minor_category, amount, status, bill_date, note, tags, raw_input, created_at
     FROM bills WHERE id = ? AND status != 'deleted'`,
  )
    .bind(billId)
    .first<{
      id: number;
      flow_type: 'expense' | 'income';
      major_category: string;
      minor_category: string;
      amount: number | null;
      status: string;
      bill_date: string;
      note: string;
      tags: string;
      raw_input: string;
      created_at: string;
    }>();

  if (!existing) {
    return {
      toolName: 'update_bill',
      success: false,
      compactSummary: '[改账失败: 未找到]',
      directReply: '没找到要修改的账单记录。',
      llmPayload: { error: 'bill_not_found' },
    };
  }

  const nextFlow: 'expense' | 'income' =
    args.flow_type === 'income' || args.flow_type === 'expense' ? args.flow_type : existing.flow_type;
  const flowChanged = nextFlow !== existing.flow_type;

  let nextMajor = existing.major_category;
  let nextMinor = existing.minor_category;
  // 收支方向变化或传了分类时强制重跑白名单解析，防止“收入挂支出分类”脏数据！
  if (flowChanged || args.major_category || args.minor_category) {
    const resolved = await resolveValidCategory(
      env.DB,
      nextFlow,
      String(args.major_category || (flowChanged ? '' : existing.major_category)),
      args.minor_category ? String(args.minor_category) : undefined,
    );
    nextMajor = resolved.major;
    nextMinor = resolved.minor;
  }

  const nextAmount =
    args.amount !== undefined && args.amount !== null && !Number.isNaN(Number(args.amount)) && Number(args.amount) > 0
      ? Math.round(Number(args.amount) * 100) / 100
      : existing.amount;
  const nextStatus = nextAmount !== null ? 'confirmed' : 'pending_amount';
  const nextDate =
    typeof args.bill_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.bill_date) ? args.bill_date : existing.bill_date;
  const nextNote = args.note !== undefined ? String(args.note).trim() || existing.note : existing.note;
  const nextTags = args.tags !== undefined ? normalizeTags(args.tags) : existing.tags || '';

  await env.DB.prepare(
    `UPDATE bills
     SET flow_type = ?, major_category = ?, minor_category = ?, amount = ?, status = ?, bill_date = ?, note = ?, tags = ?, updated_at = datetime('now')
     WHERE id = ?`,
  )
    .bind(nextFlow, nextMajor, nextMinor, nextAmount, nextStatus, nextDate, nextNote, nextTags, billId)
    .run();

  // 仅记录 AI 实质纠偏（分类/收支/日期/备注），绝不把纯补填金额记为反面示例
  const diffOld: string[] = [];
  const diffNew: string[] = [];
  if (flowChanged) {
    diffOld.push(existing.flow_type === 'income' ? '收入' : '支出');
    diffNew.push(nextFlow === 'income' ? '收入' : '支出');
  }
  if (nextMajor !== existing.major_category || nextMinor !== existing.minor_category) {
    diffOld.push(`${existing.major_category}/${existing.minor_category}`);
    diffNew.push(`${nextMajor}/${nextMinor}`);
  }
  if (nextDate !== existing.bill_date) {
    diffOld.push(existing.bill_date);
    diffNew.push(nextDate);
  }
  if (nextNote !== existing.note) {
    diffOld.push(`备注:${existing.note}`);
    diffNew.push(`备注:${nextNote}`);
  }

  if (diffOld.length > 0) {
    await recordNegativeFeedback({
      db: env.DB,
      entityType: 'bill',
      entityId: billId,
      rawInput: existing.raw_input || existing.note,
      aiOutput: diffOld.join(' '),
      userCorrected: diffNew.join(' '),
      createdAtUtc: existing.created_at,
      today: ct.date,
    });
  }

  const amtStr = nextAmount !== null ? `¥${nextAmount.toFixed(2)}` : '待补金额';

  return {
    toolName: 'update_bill',
    success: true,
    cards: [
      {
        type: 'bill',
        title: `${nextMajor} · ${nextMinor}`,
        subtitle: `${nextDate} · ${nextNote}`,
        statusTag: `已更新 · ${amtStr}`,
        badgeColor: 'emerald',
        data: {
          id: billId,
          shortId: `B${billId}`,
          flowType: nextFlow,
          majorCategory: nextMajor,
          minorCategory: nextMinor,
          amount: nextAmount,
          billDate: nextDate,
          note: nextNote,
          tags: parseTags(nextTags),
        },
      },
    ],
    compactSummary: `[改账 B${billId}: ${nextFlow === 'income' ? '收入' : '支出'} ${nextMajor}/${nextMinor} ${amtStr}]`,
    directReply: `已更新：${nextMajor} · ${nextMinor} ${amtStr}（${nextNote}）。`,
    needsLlmSynthesis: false,
    llmPayload: { id: billId, nextFlow, nextMajor, nextMinor, nextAmount, tags: parseTags(nextTags) },
  };
}

export async function toolDeleteBill(env: Env, args: Record<string, unknown>): Promise<ToolExecutionResult> {
  let billId = args.bill_id ? Number(args.bill_id) : 0;
  if (!billId) {
    const latest = await env.DB.prepare(`SELECT id FROM bills WHERE status != 'deleted' ORDER BY id DESC LIMIT 1`).first<{ id: number }>();
    billId = latest?.id || 0;
  }

  const existing = await env.DB.prepare(
    `SELECT id, major_category, minor_category, amount, note FROM bills WHERE id = ? AND status != 'deleted'`,
  )
    .bind(billId)
    .first<{ id: number; major_category: string; minor_category: string; amount: number | null; note: string }>();

  if (!existing) {
    return {
      toolName: 'delete_bill',
      success: false,
      compactSummary: '[删账失败: 未找到]',
      directReply: '没有找到对应的账单。',
      llmPayload: { error: 'bill_not_found' },
    };
  }

  await env.DB.prepare(`UPDATE bills SET status = 'deleted', updated_at = datetime('now') WHERE id = ?`).bind(billId).run();

  return {
    toolName: 'delete_bill',
    success: true,
    cards: [
      {
        type: 'bill',
        title: `已删除 #B${billId}`,
        subtitle: `${existing.major_category} · ${existing.note}`,
        statusTag: '已删除',
        badgeColor: 'slate',
        data: { id: billId, deleted: true },
      },
    ],
    compactSummary: `[删账 B${billId}]`,
    directReply: `已删除该笔账单（${existing.major_category} · ${existing.note}）。`,
    needsLlmSynthesis: false,
    llmPayload: { deletedId: billId },
  };
}

export async function toolQueryBillsStats(
  env: Env,
  args: Record<string, unknown>,
  ct: ClientTimeInfo,
): Promise<ToolExecutionResult> {
  const flowRaw = String(args.flow_type || 'expense');
  const flowType: 'expense' | 'income' = flowRaw === 'income' ? 'income' : 'expense';
  const range = resolvePeriodRange(
    args.period ? String(args.period) : 'month',
    ct.date,
    args.start_date ? String(args.start_date) : undefined,
    args.end_date ? String(args.end_date) : undefined,
  );

  // 模糊映射大类/小类，避免口语“买菜”不匹配“买菜菜”而返回 ¥0.00
  const rawMajor = args.major_category ? String(args.major_category) : undefined;
  const rawMinor = args.minor_category ? String(args.minor_category) : undefined;
  const filterResolved =
    rawMajor || rawMinor
      ? await resolveQueryFilterCategory(env.DB, flowType, rawMajor, rawMinor)
      : { major: undefined, minor: undefined, availableMajors: [] };

  if (rawMajor && !filterResolved.major) {
    return {
      toolName: 'query_bills_stats',
      success: false,
      compactSummary: `[查账未命中分类: ${rawMajor}]`,
      directReply: `未找到「${rawMajor}」分类，可用分类包括：${filterResolved.availableMajors.join('、')}。`,
      needsLlmSynthesis: true,
      llmPayload: { error: 'category_not_found', requested: rawMajor, availableMajors: filterResolved.availableMajors },
    };
  }

  const prevRange = getPreviousPeriodRange(range.start, range.end);

  const [stats, prevStats, otherStats] = await Promise.all([
    getBillStats(env.DB, range.start, range.end, flowType, ct.date, filterResolved.major, filterResolved.minor),
    getBillStats(env.DB, prevRange.start, prevRange.end, flowType, ct.date, filterResolved.major, filterResolved.minor),
    !filterResolved.major
      ? getBillStats(env.DB, range.start, range.end, flowType === 'expense' ? 'income' : 'expense', ct.date)
      : Promise.resolve(null),
  ]);

  const topMajors = stats.majors.slice(0, 8).map((m) => ({
    name: m.majorCategory,
    amount: m.amount,
    ratio: m.ratio,
    count: m.count,
    minors: m.minors.slice(0, 5),
  }));

  // 过滤空金额，提供按金额降序的 Top 8 大额单笔 + 最近 5 笔，让 AI 精准定位“为啥变贵了”
  const confirmedItems = stats.items.filter((i) => i.status === 'confirmed' && i.amount !== null);
  const topExpensiveItems = [...confirmedItems]
    .sort((a, b) => Number(b.amount) - Number(a.amount))
    .slice(0, 8)
    .map((i) => ({
      id: `B${i.id}`,
      date: i.bill_date,
      major: i.major_category,
      minor: i.minor_category,
      amount: i.amount,
      note: i.note,
    }));

  const diffFromPrev = Math.round((stats.totalAmount - prevStats.totalAmount) * 100) / 100;
  const prevTop3 = prevStats.majors.slice(0, 3).map((m) => `${m.majorCategory}:¥${m.amount}`);

  return {
    toolName: 'query_bills_stats',
    success: true,
    cards: [
      {
        type: 'stats',
        title: `${range.label}${filterResolved.major ? ` · ${filterResolved.major}` : ''}${flowType === 'income' ? '收入' : '支出'}`,
        subtitle: `${stats.totalCount} 笔 · 日均 ¥${stats.dailyAverage.toFixed(2)}`,
        statusTag: `¥${stats.totalAmount.toFixed(2)}`,
        badgeColor: flowType === 'income' ? 'emerald' : 'amber',
        data: {
          periodLabel: range.label,
          flowType,
          totalAmount: stats.totalAmount,
          totalCount: stats.totalCount,
          majors: topMajors,
        },
      },
    ],
    compactSummary: `[查账 ${range.label}${filterResolved.major ? `(${filterResolved.major})` : ''}: ${flowType} ¥${stats.totalAmount.toFixed(2)}, 较上期${diffFromPrev >= 0 ? '+' : ''}¥${diffFromPrev}]`,
    directReply: `${range.label}共${flowType === 'income' ? '收入' : '支出'} ¥${stats.totalAmount.toFixed(2)}（${stats.totalCount} 笔）。`,
    needsLlmSynthesis: true,
    llmPayload: {
      period: range.label,
      flowType,
      filterMajor: filterResolved.major || null,
      filterMinor: filterResolved.minor || null,
      totalAmount: stats.totalAmount,
      totalCount: stats.totalCount,
      pendingAmountCount: stats.pendingAmountCount,
      otherFlowTotal: otherStats?.totalAmount ?? 0,
      dailyAverage: stats.dailyAverage,
      previousPeriod: {
        label: prevRange.label,
        totalAmount: prevStats.totalAmount,
        diffAmount: diffFromPrev,
        topMajors: prevTop3,
      },
      majors: topMajors,
      topExpensiveItems,
      recentItems: confirmedItems.slice(0, 5).map((i) => ({
        id: `B${i.id}`,
        date: i.bill_date,
        major: i.major_category,
        minor: i.minor_category,
        amount: i.amount,
        note: i.note,
      })),
    },
  };
}
