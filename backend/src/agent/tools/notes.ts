import { getNoteStats } from '../../services/stats';
import { ClientTimeInfo, Env, ToolExecutionResult } from '../../types';
import { formatTagsInline, normalizeTags, parseTags } from '../../utils/tags';
import { addDays, resolvePeriodRange } from '../../utils/time';
import { recordNegativeFeedback } from '../optimizer';

export async function toolAddNote(
  env: Env,
  args: Record<string, unknown>,
  ct: ClientTimeInfo,
  rawInput: string,
): Promise<ToolExecutionResult> {
  const content = String(args.content || '').trim() || rawInput.trim();
  const targetDate =
    typeof args.target_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.target_date) ? args.target_date : ct.date;
  const tags = normalizeTags(args.tags, ['记事', content.slice(0, 6)]);

  const insert = await env.DB.prepare(
    `INSERT INTO notes (note_type, target_date, remind_at, content, tags, raw_input, reminder_status)
     VALUES ('note', ?, NULL, ?, ?, ?, 'none')`,
  )
    .bind(targetDate, content, tags, rawInput.slice(0, 200))
    .run();

  const noteId = Number(insert.meta.last_row_id);
  const tagText = formatTagsInline(tags);

  return {
    toolName: 'add_note',
    success: true,
    cards: [
      {
        type: 'note',
        title: content,
        subtitle: targetDate,
        statusTag: '记事',
        badgeColor: 'slate',
        data: { id: noteId, shortId: `N${noteId}`, targetDate, content, tags: parseTags(tags), noteType: 'note', reminderStatus: 'none' },
      },
    ],
    compactSummary: `[记事 N${noteId}: ${targetDate} ${content.slice(0, 28)}${tagText ? ` ${tagText}` : ''}]`,
    directReply: `已记到 ${targetDate}：${content}${tagText ? `（${tagText}）` : ''}`,
    llmPayload: { id: noteId, targetDate, content, tags: parseTags(tags) },
  };
}

export async function toolAddReminder(
  env: Env,
  args: Record<string, unknown>,
  ct: ClientTimeInfo,
  rawInput: string,
): Promise<ToolExecutionResult> {
  const content = String(args.content || '').trim() || rawInput.trim();
  const targetDate =
    typeof args.target_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.target_date) ? args.target_date : ct.date;
  const remindTime =
    typeof args.remind_time === 'string' && /^\d{2}:\d{2}$/.test(args.remind_time) ? args.remind_time : '09:00';
  const remindAt = `${targetDate} ${remindTime}`;
  const tags = normalizeTags(args.tags, ['提醒', content.slice(0, 6)]);

  const insert = await env.DB.prepare(
    `INSERT INTO notes (note_type, target_date, remind_at, content, tags, raw_input, reminder_status)
     VALUES ('reminder', ?, ?, ?, ?, ?, 'pending')`,
  )
    .bind(targetDate, remindAt, content, tags, rawInput.slice(0, 200))
    .run();

  const noteId = Number(insert.meta.last_row_id);
  const tagText = formatTagsInline(tags);

  return {
    toolName: 'add_reminder',
    success: true,
    cards: [
      {
        type: 'reminder',
        title: content,
        subtitle: remindAt,
        statusTag: '待提醒',
        badgeColor: 'amber',
        data: { id: noteId, shortId: `N${noteId}`, targetDate, remindAt, content, tags: parseTags(tags), noteType: 'reminder', reminderStatus: 'pending' },
      },
    ],
    compactSummary: `[提醒 N${noteId}: ${remindAt} ${content.slice(0, 28)}${tagText ? ` ${tagText}` : ''}]`,
    directReply: `提醒已设：${remindAt}「${content}」${tagText ? `（${tagText}）` : ''}。`,
    llmPayload: { id: noteId, targetDate, remindAt, content, tags: parseTags(tags) },
  };
}

export async function toolUpdateNoteOrReminder(
  env: Env,
  args: Record<string, unknown>,
  ct: ClientTimeInfo,
): Promise<ToolExecutionResult> {
  let noteId = args.note_id ? Number(args.note_id) : 0;
  const action = String(args.action || 'update');

  if (!noteId) {
    const query =
      action === 'mark_done' || action === 'snooze_tomorrow'
        ? `SELECT id FROM notes WHERE is_deleted = 0 AND note_type = 'reminder' AND reminder_status = 'pending' ORDER BY target_date ASC, id ASC LIMIT 1`
        : `SELECT id FROM notes WHERE is_deleted = 0 ORDER BY id DESC LIMIT 1`;
    const row = await env.DB.prepare(query).first<{ id: number }>();
    noteId = row?.id || 0;
  }

  const existing = await env.DB.prepare(
    `SELECT id, note_type, target_date, remind_at, content, raw_input, reminder_status, created_at FROM notes WHERE id = ? AND is_deleted = 0`,
  )
    .bind(noteId)
    .first<{
      id: number;
      note_type: 'note' | 'reminder';
      target_date: string;
      remind_at: string | null;
      content: string;
      raw_input: string;
      reminder_status: string;
      created_at: string;
    }>();

  if (!existing) {
    return {
      toolName: 'update_note_or_reminder',
      success: false,
      compactSummary: '[改记事失败: 未找到]',
      directReply: '没找到对应的记事或提醒。',
      llmPayload: { error: 'note_not_found' },
    };
  }

  if (action === 'mark_done') {
    await env.DB.prepare(`UPDATE notes SET reminder_status = 'done', updated_at = datetime('now') WHERE id = ?`).bind(noteId).run();
    return {
      toolName: 'update_note_or_reminder',
      success: true,
      compactSummary: `[提醒 N${noteId} 已确认]`,
      directReply: `已标记提醒完成：${existing.content}`,
      llmPayload: { id: noteId, reminderStatus: 'done' },
    };
  }

  if (action === 'snooze_tomorrow') {
    const nextDate = addDays(ct.date, 1);
    const timePart = existing.remind_at?.split(' ')[1] || '09:00';
    const nextRemindAt = `${nextDate} ${timePart}`;
    await env.DB.prepare(
      `UPDATE notes SET target_date = ?, remind_at = ?, reminder_status = 'pending', updated_at = datetime('now') WHERE id = ?`,
    )
      .bind(nextDate, nextRemindAt, noteId)
      .run();
    return {
      toolName: 'update_note_or_reminder',
      success: true,
      cards: [
        {
          type: 'reminder',
          title: existing.content,
          subtitle: nextRemindAt,
          statusTag: '推迟明天',
          badgeColor: 'amber',
          data: { id: noteId, targetDate: nextDate, remindAt: nextRemindAt, content: existing.content, noteType: 'reminder', reminderStatus: 'pending' },
        },
      ],
      compactSummary: `[提醒 N${noteId} 推迟至 ${nextRemindAt}]`,
      directReply: `已推迟到明天 ${nextRemindAt}：${existing.content}`,
      llmPayload: { id: noteId, nextRemindAt },
    };
  }

  if (action === 'convert_to_todo') {
    // 沿用原目标日期（若原日期已过期则顺延到今日），且若原记录是普通记事则软删防重复！
    const targetTodoDate =
      typeof args.target_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.target_date)
        ? args.target_date
        : existing.target_date >= ct.date
          ? existing.target_date
          : ct.date;

    if (existing.note_type === 'note') {
      await env.DB.prepare(`UPDATE notes SET is_deleted = 1, updated_at = datetime('now') WHERE id = ?`).bind(noteId).run();
      await recordNegativeFeedback({
        db: env.DB,
        entityType: 'note',
        entityId: noteId,
        rawInput: existing.raw_input || existing.content,
        aiOutput: `类型:记事 ${existing.target_date}`,
        userCorrected: `类型:待办 ${targetTodoDate}`,
        createdAtUtc: existing.created_at,
        today: ct.date,
      });
    } else {
      await env.DB.prepare(`UPDATE notes SET reminder_status = 'done', updated_at = datetime('now') WHERE id = ?`).bind(noteId).run();
    }

    const todoInsert = await env.DB.prepare(`INSERT INTO todos (title, todo_date, status, raw_input) VALUES (?, ?, 'pending', ?)`)
      .bind(existing.content, targetTodoDate, existing.raw_input || existing.content)
      .run();
    const todoId = Number(todoInsert.meta.last_row_id);

    return {
      toolName: 'update_note_or_reminder',
      success: true,
      cards: [
        {
          type: 'todo',
          title: existing.content,
          subtitle: targetTodoDate,
          statusTag: '已转待办',
          badgeColor: 'amber',
          data: {
            id: todoId,
            todoDate: targetTodoDate,
            items: [{ id: todoId, shortId: `D${todoId}`, title: existing.content, todoDate: targetTodoDate, status: 'pending' }],
          },
        },
      ],
      compactSummary: `[记录 N${noteId} 转为待办 D${todoId}(${targetTodoDate})]`,
      directReply: `已转为 ${targetTodoDate} 待办：${existing.content}`,
      llmPayload: { noteId, todoId, targetTodoDate },
    };
  }

  const nextType: 'note' | 'reminder' =
    args.note_type === 'reminder' || args.note_type === 'note' ? args.note_type : existing.note_type;
  const nextContent = args.content ? String(args.content).trim() : existing.content;
  const nextDate =
    typeof args.target_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.target_date) ? args.target_date : existing.target_date;
  let nextRemindAt = existing.remind_at;
  let nextStatus = existing.reminder_status;
  if (nextType === 'reminder') {
    const timePart =
      typeof args.remind_time === 'string' && /^\d{2}:\d{2}$/.test(args.remind_time)
        ? args.remind_time
        : existing.remind_at?.split(' ')[1] || '09:00';
    nextRemindAt = `${nextDate} ${timePart}`;
    if (nextDate > ct.date || nextRemindAt > `${ct.date} ${ct.time}`) {
      nextStatus = 'pending';
    }
  } else {
    nextRemindAt = null;
    nextStatus = 'none';
  }

  await env.DB.prepare(
    `UPDATE notes SET note_type = ?, content = ?, target_date = ?, remind_at = ?, reminder_status = ?, updated_at = datetime('now') WHERE id = ?`,
  )
    .bind(nextType, nextContent, nextDate, nextRemindAt, nextStatus, noteId)
    .run();

  await recordNegativeFeedback({
    db: env.DB,
    entityType: 'note',
    entityId: noteId,
    rawInput: existing.raw_input || existing.content,
    aiOutput: `${existing.note_type} ${existing.remind_at || existing.target_date} ${existing.content}`,
    userCorrected: `${nextType} ${nextRemindAt || nextDate} ${nextContent}`,
    createdAtUtc: existing.created_at,
    today: ct.date,
  });

  return {
    toolName: 'update_note_or_reminder',
    success: true,
    cards: [
      {
        type: nextType,
        title: nextContent,
        subtitle: nextRemindAt || nextDate,
        statusTag: '已更新',
        badgeColor: 'emerald',
        data: { id: noteId, targetDate: nextDate, remindAt: nextRemindAt, content: nextContent, noteType: nextType, reminderStatus: nextStatus },
      },
    ],
    compactSummary: `[改记事 N${noteId}: ${nextRemindAt || nextDate} ${nextContent.slice(0, 24)}]`,
    directReply: `已更新：${nextRemindAt || nextDate}「${nextContent}」。`,
    llmPayload: { id: noteId, nextType, nextDate, nextRemindAt, nextContent },
  };
}

export async function toolDeleteNoteOrReminder(env: Env, args: Record<string, unknown>): Promise<ToolExecutionResult> {
  const noteId = Number(args.note_id || 0);
  if (!noteId) {
    return {
      toolName: 'delete_note_or_reminder',
      success: false,
      compactSummary: '[删记事失败: 缺ID]',
      directReply: '请告诉我要删除哪一条记录。',
      llmPayload: { error: 'missing_id' },
    };
  }
  const res = await env.DB.prepare(`UPDATE notes SET is_deleted = 1, updated_at = datetime('now') WHERE id = ? AND is_deleted = 0`)
    .bind(noteId)
    .run();
  if (!res.meta.changes) {
    return {
      toolName: 'delete_note_or_reminder',
      success: false,
      compactSummary: `[删记事失败: N${noteId} 不存在]`,
      directReply: `没找到记录 #N${noteId}，可能已经删除了。`,
      llmPayload: { error: 'not_found' },
    };
  }
  return {
    toolName: 'delete_note_or_reminder',
    success: true,
    compactSummary: `[删记事 N${noteId}]`,
    directReply: `已删除记录 #N${noteId}。`,
    llmPayload: { deletedId: noteId },
  };
}

export async function toolQueryNotes(
  env: Env,
  args: Record<string, unknown>,
  ct: ClientTimeInfo,
): Promise<ToolExecutionResult> {
  const period = String(args.period || 'month');
  const noteType = String(args.note_type || 'all');
  const keyword = args.keyword ? String(args.keyword).trim() : '';

  const range =
    period === 'upcoming'
      ? { start: ct.date, end: '2099-12-31', label: '近期安排' }
      : resolvePeriodRange(
          period,
          ct.date,
          args.start_date ? String(args.start_date) : undefined,
          args.end_date ? String(args.end_date) : undefined,
        );

  const stats = await getNoteStats(env.DB, range.start, range.end);
  const filtered = stats.items.filter((item) => {
    if (noteType !== 'all' && item.note_type !== noteType) return false;
    if (keyword && !item.content.includes(keyword)) return false;
    return true;
  });

  // Q01: 过滤后统计口径严格基于 filtered，确保卡片、模型总数与明细条数 100% 一致！
  const filteredTotal = filtered.length;
  const filteredPureNotes = filtered.filter((n) => n.note_type === 'note').length;
  const filteredReminders = filtered.filter((n) => n.note_type === 'reminder').length;
  const filteredRemDone = filtered.filter((n) => n.note_type === 'reminder' && n.reminder_status === 'done').length;
  const filteredRemPending = filteredReminders - filteredRemDone;
  const filteredRemDoneRate = filteredReminders > 0 ? Math.round((filteredRemDone / filteredReminders) * 10000) / 100 : 0;

  return {
    toolName: 'query_notes',
    success: true,
    cards: [
      {
        type: 'stats',
        title: `${range.label} 记事与提醒`,
        subtitle: `记事 ${filteredPureNotes} · 提醒 ${filteredReminders}（已完 ${filteredRemDone}）`,
        statusTag: `共 ${filteredTotal} 条`,
        badgeColor: 'amber',
        data: {
          periodLabel: range.label,
          totalCount: filteredTotal,
          pureNoteCount: filteredPureNotes,
          reminderCount: filteredReminders,
          reminderDoneCount: filteredRemDone,
          reminderPendingCount: filteredRemPending,
          reminderDoneRate: filteredRemDoneRate,
        },
      },
    ],
    compactSummary: `[查记事 ${range.label}: 共 ${filteredTotal} 条, 提醒完成率 ${filteredRemDoneRate.toFixed(1)}%]`,
    directReply: `${range.label}共匹配 ${filteredTotal} 条记事与提醒。`,
    needsLlmSynthesis: true,
    llmPayload: {
      period: range.label,
      totalCount: filteredTotal,
      pureNoteCount: filteredPureNotes,
      reminderCount: filteredReminders,
      reminderDoneCount: filteredRemDone,
      reminderPendingCount: filteredRemPending,
      reminderDoneRate: filteredRemDoneRate,
      items: filtered.slice(0, 20).map((n) => ({
        id: `N${n.id}`,
        date: n.target_date,
        type: n.note_type,
        status: n.reminder_status,
        content: n.content,
      })),
    },
  };
}
