import { buildChangeLogStmt, setTodoStatusRecord } from '../../services/domain';
import { getTodoStats } from '../../services/stats';
import { ClientTimeInfo, Env, ToolExecutionResult } from '../../types';
import { formatTagsInline, normalizeTags, parseTags } from '../../utils/tags';
import { getShanghaiDateTime, resolvePeriodRange } from '../../utils/time';
import { recordNegativeFeedback } from '../optimizer';

export async function toolAddTodos(
  env: Env,
  args: Record<string, unknown>,
  ct: ClientTimeInfo,
  rawInput = '',
): Promise<ToolExecutionResult> {
  const rawTitles = Array.isArray(args.titles) ? args.titles : args.titles ? [args.titles] : [];
  const titles = rawTitles.map((t) => String(t).trim()).filter(Boolean);
  const todoDate =
    typeof args.todo_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.todo_date) ? args.todo_date : ct.date;
  const remindTime =
    typeof args.remind_time === 'string' && /^\d{2}:\d{2}$/.test(args.remind_time) ? args.remind_time : '';
  const remindAt = remindTime ? `${todoDate} ${remindTime}` : null;
  const reminderStatus: 'none' | 'pending' = remindAt ? 'pending' : 'none';

  if (titles.length === 0) {
    return {
      toolName: 'add_todos',
      success: false,
      compactSummary: '[新增待办失败: 内容为空]',
      directReply: '请告诉我具体要记什么待办事项。',
      llmPayload: { error: 'empty_titles' },
    };
  }

  const created: Array<{ id: number; title: string; todoDate: string; status: 'pending'; remindAt: string | null; reminderStatus: 'none' | 'pending'; tags: string[] }> = [];
  for (const title of titles) {
    const tags = normalizeTags(args.tags, remindAt ? ['待办', '提醒', title.slice(0, 6)] : ['待办', title.slice(0, 6)]);
    const ins = await env.DB.prepare(
      `INSERT INTO todos (title, todo_date, original_date, status, remind_at, reminder_status, tags, raw_input) VALUES (?, ?, ?, 'pending', ?, ?, ?, ?)`,
    )
      .bind(title.slice(0, 120), todoDate, todoDate, remindAt, reminderStatus, tags, (rawInput || title).slice(0, 200))
      .run();
    const newTodoId = Number(ins.meta.last_row_id);
    await buildChangeLogStmt(env.DB, {
      domain: 'todo',
      entityType: 'todo',
      entityId: newTodoId,
      op: 'create',
      affectedDates: [todoDate],
    }).run();
    created.push({
      id: newTodoId,
      title,
      todoDate,
      status: 'pending',
      remindAt,
      reminderStatus,
      tags: parseTags(tags),
    });
  }

  const summaryNames = created.map((c) => `#D${c.id} ${c.title}`).join('、');
  const tagText = formatTagsInline(created[0]?.tags.join(','));

  return {
    toolName: 'add_todos',
    success: true,
    cards: [
      {
        type: 'todo',
        title: created.length === 1 ? created[0].title : `新增 ${created.length} 项待办`,
        subtitle: remindAt ? `${todoDate} · 提醒 ${remindTime}` : todoDate,
        statusTag: remindAt ? `提醒 ${remindTime}` : '待完成',
        badgeColor: 'amber',
        data: { todoDate, remindAt, reminderStatus, tags: created[0]?.tags || [], items: created.map((c) => ({ ...c, shortId: `D${c.id}` })) },
      },
    ],
    compactSummary: `[新增待办(${remindAt || todoDate}): ${summaryNames}]`,
    directReply: remindAt
      ? `已添加到 ${todoDate} 待办并设提醒 ${remindTime}：${created.map((c) => c.title).join('、')}${tagText ? `（${tagText}）` : ''}。`
      : `已添加到 ${todoDate} 待办：${created.map((c) => c.title).join('、')}${tagText ? `（${tagText}）` : ''}。`,
    llmPayload: { todoDate, remindAt, created },
  };
}

export async function toolToggleTodos(env: Env, args: Record<string, unknown>): Promise<ToolExecutionResult> {
  const completed = args.completed !== false;
  const ids: number[] = Array.isArray(args.todo_ids) ? args.todo_ids.map(Number).filter((n) => n > 0) : [];
  const keyword = args.keyword ? String(args.keyword).trim() : '';

  if (ids.length === 0 && keyword) {
    const res = await env.DB.prepare(
      `SELECT id, title, todo_date FROM todos WHERE is_deleted = 0 AND status = ? AND title LIKE ? ORDER BY id DESC LIMIT 5`,
    )
      .bind(completed ? 'pending' : 'completed', `%${keyword}%`)
      .all<{ id: number; title: string; todo_date: string }>();
    const hits = res.results || [];
    // 若宽泛关键词命中多条，不盲目批量勾选，请用户确认或返回候选清单
    if (hits.length > 1) {
      return {
        toolName: 'toggle_todos',
        success: false,
        compactSummary: `[勾选待办待澄清: 关键词“${keyword}”命中 ${hits.length} 条]`,
        directReply: `找到 ${hits.length} 条包含“${keyword}”的待办：${hits.map((h) => `「${h.title}」`).join('、')}，你想勾选哪一条？`,
        needsLlmSynthesis: true,
        llmPayload: { ambiguous: true, candidates: hits },
      };
    }
    if (hits.length === 1) ids.push(hits[0].id);
  }

  if (ids.length === 0) {
    return {
      toolName: 'toggle_todos',
      success: false,
      compactSummary: '[勾选待办失败: 未匹配]',
      directReply: '没找到要勾选的待办事项，可以告诉我更准确的标题吗？',
      llmPayload: { error: 'no_todo_matched' },
    };
  }

  const updated: Array<{ id: number; title: string; todoDate: string; status: 'completed' | 'pending' }> = [];
  for (const id of ids) {
    const res = await setTodoStatusRecord(env.DB, { id, completed });
    if (!res.ok || !res.data) continue;
    updated.push({ id: res.data.id, title: res.data.title, todoDate: res.data.todoDate, status: res.data.status });
  }

  if (updated.length === 0) {
    return {
      toolName: 'toggle_todos',
      success: false,
      compactSummary: '[勾选待办失败: ID均不存在]',
      directReply: '未找到对应的待办记录，可能已被删除。',
      llmPayload: { error: 'ids_not_found' },
    };
  }

  const label = completed ? '已完成' : '待完成';
  const names = updated.map((u) => `#D${u.id} ${u.title}`).join('、');

  return {
    toolName: 'toggle_todos',
    success: true,
    cards: [
      {
        type: 'todo',
        title: updated.length === 1 ? updated[0].title : `${label}（${updated.length} 项）`,
        subtitle: updated.map((u) => u.title).join(' / '),
        statusTag: label,
        badgeColor: completed ? 'emerald' : 'amber',
        data: { completed, items: updated },
      },
    ],
    compactSummary: `[待办${label}: ${names}]`,
    directReply: completed ? `已勾选完成：${updated.map((u) => u.title).join('、')}。` : `已改回未完成：${updated.map((u) => u.title).join('、')}。`,
    llmPayload: { completed, updated },
  };
}

export async function toolUpdateOrDeleteTodo(
  env: Env,
  args: Record<string, unknown>,
  ct: ClientTimeInfo,
): Promise<ToolExecutionResult> {
  const action = String(args.action || 'update');

  if (action === 'postpone_overdue_to_today') {
    const overdueRows = (
      await env.DB.prepare(
        `SELECT id, todo_date, original_date FROM todos WHERE is_deleted = 0 AND status = 'pending' AND todo_date < ?`,
      )
        .bind(ct.date)
        .all<{ id: number; todo_date: string; original_date: string }>()
    ).results || [];
    const count = overdueRows.length;
    if (count > 0) {
      const batchStmts: D1PreparedStatement[] = [];
      const affectedDates = new Set<string>([ct.date]);
      for (const r of overdueRows) {
        affectedDates.add(r.original_date || r.todo_date);
        affectedDates.add(r.todo_date);
        batchStmts.push(
          env.DB.prepare(
            `UPDATE todos SET todo_date = ?, original_date = CASE WHEN original_date = '' THEN todo_date ELSE original_date END, postpone_count = postpone_count + 1, version = version + 1, updated_at = datetime('now') WHERE id = ?`,
          ).bind(ct.date, r.id),
          env.DB.prepare(
            `INSERT INTO todo_events (todo_id, event_type, from_date, to_date, event_date) VALUES (?, 'rescheduled', ?, ?, ?)`,
          ).bind(r.id, r.todo_date, ct.date, ct.date),
        );
      }
      batchStmts.push(
        buildChangeLogStmt(env.DB, {
          domain: 'todo',
          entityType: 'todo',
          entityId: null,
          op: 'postpone_batch',
          affectedDates: Array.from(affectedDates),
        }),
      );
      await env.DB.batch(batchStmts);
    }
    return {
      toolName: 'update_or_delete_todo',
      success: true,
      compactSummary: `[已将 ${count} 项逾期待办顺延至 ${ct.date}]`,
      directReply: count > 0 ? `已把 ${count} 项逾期未完成待办顺延到今天。` : '目前没有逾期未完成的待办。',
      llmPayload: { postponedCount: count },
    };
  }

  const todoId = Number(args.todo_id || 0);
  if (!todoId) {
    return {
      toolName: 'update_or_delete_todo',
      success: false,
      compactSummary: '[待办操作失败: 缺ID]',
      directReply: '请告诉我要操作哪一项待办。',
      llmPayload: { error: 'missing_id' },
    };
  }

  if (action === 'delete') {
    const existingDel = await env.DB.prepare(`SELECT todo_date, original_date FROM todos WHERE id = ? AND is_deleted = 0`)
      .bind(todoId)
      .first<{ todo_date: string; original_date: string }>();
    if (!existingDel) {
      return {
        toolName: 'update_or_delete_todo',
        success: false,
        compactSummary: `[删待办失败: D${todoId} 不存在]`,
        directReply: `未找到待办 #D${todoId}。`,
        llmPayload: { error: 'not_found' },
      };
    }
    await env.DB.batch([
      env.DB.prepare(`UPDATE todos SET is_deleted = 1, version = version + 1, updated_at = datetime('now') WHERE id = ? AND is_deleted = 0`).bind(todoId),
      buildChangeLogStmt(env.DB, {
        domain: 'todo',
        entityType: 'todo',
        entityId: todoId,
        op: 'delete',
        affectedDates: [existingDel.original_date || existingDel.todo_date, existingDel.todo_date],
      }),
    ]);
    return {
      toolName: 'update_or_delete_todo',
      success: true,
      compactSummary: `[删待办 D${todoId}]`,
      directReply: `已删除待办 #D${todoId}。`,
      llmPayload: { deletedId: todoId },
    };
  }

  const existing = await env.DB.prepare(
    `SELECT id, title, todo_date, original_date, remind_at, reminder_status, raw_input, created_at FROM todos WHERE id = ? AND is_deleted = 0`,
  )
    .bind(todoId)
    .first<{
      id: number;
      title: string;
      todo_date: string;
      original_date: string;
      remind_at: string | null;
      reminder_status: 'none' | 'pending' | 'done';
      raw_input: string;
      created_at: string;
    }>();
  if (!existing) {
    return {
      toolName: 'update_or_delete_todo',
      success: false,
      compactSummary: '[改待办失败: 未找到]',
      directReply: `未找到待办 #D${todoId}。`,
      llmPayload: { error: 'not_found' },
    };
  }

  const nextTitle = args.title ? String(args.title).trim() : existing.title;
  const nextDate =
    typeof args.todo_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.todo_date) ? args.todo_date : existing.todo_date;
  let nextRemindAt = existing.remind_at;
  let nextRemStatus = existing.reminder_status || 'none';
  if (args.clear_reminder === true) {
    nextRemindAt = null;
    nextRemStatus = 'none';
  } else if (typeof args.remind_time === 'string' && /^\d{2}:\d{2}$/.test(args.remind_time)) {
    nextRemindAt = `${nextDate} ${args.remind_time}`;
    nextRemStatus = 'pending';
  } else if (existing.remind_at && nextDate !== existing.todo_date) {
    const oldTime = existing.remind_at.split(' ')[1] || '09:00';
    nextRemindAt = `${nextDate} ${oldTime}`;
    if (nextDate >= ct.date) nextRemStatus = 'pending';
  }

  const movedLater = nextDate > existing.todo_date;
  const updStmts: D1PreparedStatement[] = [
    env.DB.prepare(
      `UPDATE todos SET title = ?, todo_date = ?, original_date = CASE WHEN original_date = '' THEN todo_date ELSE original_date END, remind_at = ?, reminder_status = ?, postpone_count = postpone_count + ?, version = version + 1, updated_at = datetime('now') WHERE id = ?`,
    ).bind(nextTitle, nextDate, nextRemindAt, nextRemStatus, movedLater ? 1 : 0, todoId),
    buildChangeLogStmt(env.DB, {
      domain: 'todo',
      entityType: 'todo',
      entityId: todoId,
      op: movedLater ? 'reschedule' : 'update',
      affectedDates: [existing.original_date || existing.todo_date, existing.todo_date, nextDate],
    }),
  ];
  if (nextDate !== existing.todo_date) {
    updStmts.push(
      env.DB.prepare(
        `INSERT INTO todo_events (todo_id, event_type, from_date, to_date, event_date) VALUES (?, 'rescheduled', ?, ?, ?)`,
      ).bind(todoId, existing.todo_date, nextDate, ct.date),
    );
  }
  await env.DB.batch(updStmts);

  // 排除逾期待办正常顺延到今日，避免污染反面示例
  const isNormalPostpone = existing.todo_date < ct.date && nextDate >= ct.date && nextTitle === existing.title;
  if (!isNormalPostpone) {
    await recordNegativeFeedback({
      db: env.DB,
      entityType: 'todo',
      entityId: todoId,
      rawInput: existing.raw_input || existing.title,
      aiOutput: `${existing.todo_date} ${existing.title}`,
      userCorrected: `${nextDate} ${nextTitle}`,
      createdAtUtc: existing.created_at,
      today: ct.date,
    });
  }

  return {
    toolName: 'update_or_delete_todo',
    success: true,
    compactSummary: `[改待办 D${todoId}: ${nextRemindAt || nextDate} ${nextTitle}]`,
    directReply: `已更新待办：${nextRemindAt || nextDate}「${nextTitle}」。`,
    llmPayload: { id: todoId, nextTitle, nextDate, nextRemindAt, nextRemStatus },
  };
}

export async function toolQueryTodosStats(
  env: Env,
  args: Record<string, unknown>,
  ct: ClientTimeInfo,
): Promise<ToolExecutionResult> {
  const range = resolvePeriodRange(
    args.period ? String(args.period) : 'today',
    ct.date,
    args.start_date ? String(args.start_date) : undefined,
    args.end_date ? String(args.end_date) : undefined,
  );
  const stats = await getTodoStats(env.DB, range.start, range.end);
  const extraRes = await env.DB.prepare(
    `SELECT
       SUM(CASE WHEN status = 'pending' AND todo_date < ? THEN 1 ELSE 0 END) AS overdue_cnt,
       SUM(CASE WHEN todo_date BETWEEN ? AND ? THEN COALESCE(postpone_count, 0) ELSE 0 END) AS postpone_sum,
       SUM(CASE WHEN todo_date BETWEEN ? AND ? AND remind_at IS NOT NULL THEN 1 ELSE 0 END) AS rem_total,
       SUM(CASE WHEN todo_date BETWEEN ? AND ? AND remind_at IS NOT NULL AND (reminder_status = 'done' OR status = 'completed') THEN 1 ELSE 0 END) AS rem_done,
       SUM(CASE WHEN todo_date BETWEEN ? AND ? AND status = 'completed' AND (completed_at IS NULL OR substr(completed_at, 1, 10) <= COALESCE(NULLIF(original_date, ''), todo_date)) THEN 1 ELSE 0 END) AS on_time_cnt,
       SUM(CASE WHEN todo_date BETWEEN ? AND ? AND COALESCE(NULLIF(original_date, ''), todo_date) <= ? THEN 1 ELSE 0 END) AS due_cnt
     FROM todos WHERE is_deleted = 0`,
  )
    .bind(ct.date, range.start, range.end, range.start, range.end, range.start, range.end, range.start, range.end, range.start, range.end, ct.date)
    .first<{
      overdue_cnt: number | null;
      postpone_sum: number | null;
      rem_total: number | null;
      rem_done: number | null;
      on_time_cnt: number | null;
      due_cnt: number | null;
    }>();

  const overdueCount = Number(extraRes?.overdue_cnt || 0);
  const postponeCount = Number(extraRes?.postpone_sum || 0);
  const reminderTotal = Number(extraRes?.rem_total || 0);
  const reminderDone = Number(extraRes?.rem_done || 0);
  const dueCount = Number(extraRes?.due_cnt || 0);
  const onTimeCount = Number(extraRes?.on_time_cnt || 0);
  const onTimeRate = dueCount > 0 ? Math.round((onTimeCount / dueCount) * 1000) / 10 : null;

  return {
    toolName: 'query_todos_stats',
    success: true,
    cards: [
      {
        type: 'stats',
        title: `${range.label} 待办统计`,
        subtitle: `已完成 ${stats.completedCount} / 共 ${stats.totalCount} 项`,
        statusTag: `${stats.completionRate.toFixed(1)}%`,
        badgeColor: stats.completionRate >= 80 ? 'emerald' : 'amber',
        data: {
          periodLabel: range.label,
          totalCount: stats.totalCount,
          completedCount: stats.completedCount,
          pendingCount: stats.pendingCount,
          completionRate: stats.completionRate,
          overdueCount,
          postponeCount,
        },
      },
    ],
    compactSummary: `[查待办 ${range.label}: 完成 ${stats.completedCount}/${stats.totalCount} (${stats.completionRate.toFixed(1)}%), 逾期${overdueCount}]`,
    directReply: `${range.label}共 ${stats.totalCount} 项待办，已完成 ${stats.completedCount} 项（${stats.completionRate.toFixed(1)}%）。`,
    needsLlmSynthesis: true,
    llmPayload: {
      period: range.label,
      totalCount: stats.totalCount,
      completedCount: stats.completedCount,
      pendingCount: stats.pendingCount,
      completionRate: stats.completionRate,
      overdueCount,
      postponeCount,
      onTimeRate,
      reminderStats: {
        total: reminderTotal,
        doneCount: reminderDone,
        pendingCount: reminderTotal - reminderDone,
        onTimeRate: reminderTotal > 0 ? Math.round((reminderDone / reminderTotal) * 1000) / 10 : null,
      },
      items: stats.items.slice(0, 15).map((t) => ({ id: `D${t.id}`, date: t.todo_date, title: t.title, status: t.status, remindAt: t.remind_at || null })),
    },
  };
}
