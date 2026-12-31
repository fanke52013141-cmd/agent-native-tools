import { buildChangeLogStmt } from '../../services/domain';
import { getNoteStats } from '../../services/stats';
import { ClientTimeInfo, Env, ToolExecutionResult } from '../../types';
import { formatTagsInline, normalizeTags, parseTags } from '../../utils/tags';
import { resolvePeriodRange } from '../../utils/time';
import { recordNegativeFeedback } from '../optimizer';

/** 笔记：纯粹记录，不包含提醒功能 */
export async function toolAddNote(
  env: Env,
  args: Record<string, unknown>,
  ct: ClientTimeInfo,
  rawInput: string,
): Promise<ToolExecutionResult> {
  const content = String(args.content || '').trim() || rawInput.trim();
  const targetDate =
    typeof args.target_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.target_date) ? args.target_date : ct.date;
  const tags = normalizeTags(args.tags, ['笔记', content.slice(0, 6)]);

  const insert = await env.DB.prepare(
    `INSERT INTO notes (note_type, target_date, remind_at, content, tags, raw_input, reminder_status)
     VALUES ('note', ?, NULL, ?, ?, ?, 'none')`,
  )
    .bind(targetDate, content, tags, rawInput.slice(0, 200))
    .run();

  const noteId = Number(insert.meta.last_row_id);
  await buildChangeLogStmt(env.DB, {
    domain: 'note',
    entityType: 'note',
    entityId: noteId,
    op: 'create',
    affectedDates: [targetDate],
  }).run();
  const tagText = formatTagsInline(tags);

  return {
    toolName: 'add_note',
    success: true,
    cards: [
      {
        type: 'note',
        title: content,
        subtitle: targetDate,
        statusTag: '笔记',
        badgeColor: 'slate',
        data: { id: noteId, shortId: `N${noteId}`, targetDate, content, tags: parseTags(tags), noteType: 'note', reminderStatus: 'none' },
      },
    ],
    compactSummary: `[笔记 N${noteId}: ${targetDate} ${content.slice(0, 28)}${tagText ? ` ${tagText}` : ''}]`,
    directReply: `已记下笔记（${targetDate}）：${content}${tagText ? `（${tagText}）` : ''}`,
    llmPayload: { id: noteId, targetDate, content, tags: parseTags(tags) },
  };
}

/** 定时提醒归属「待办」域：写入 todos 表并设置 remind_at + reminder_status='pending' */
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
  const tags = normalizeTags(args.tags, ['待办', '提醒', content.slice(0, 6)]);

  const insert = await env.DB.prepare(
    `INSERT INTO todos (title, todo_date, original_date, status, remind_at, reminder_status, tags, raw_input)
     VALUES (?, ?, ?, 'pending', ?, 'pending', ?, ?)`,
  )
    .bind(content.slice(0, 120), targetDate, targetDate, remindAt, tags, rawInput.slice(0, 200))
    .run();

  const todoId = Number(insert.meta.last_row_id);
  await buildChangeLogStmt(env.DB, {
    domain: 'todo',
    entityType: 'todo',
    entityId: todoId,
    op: 'create_reminder',
    affectedDates: [targetDate],
  }).run();
  const tagText = formatTagsInline(tags);

  return {
    toolName: 'add_reminder',
    success: true,
    cards: [
      {
        type: 'todo',
        title: content,
        subtitle: `${targetDate} · 提醒 ${remindTime}`,
        statusTag: `提醒 ${remindTime}`,
        badgeColor: 'amber',
        data: {
          id: todoId,
          todoDate: targetDate,
          remindAt,
          reminderStatus: 'pending',
          tags: parseTags(tags),
          items: [
            {
              id: todoId,
              shortId: `D${todoId}`,
              title: content,
              todoDate: targetDate,
              remindAt,
              reminderStatus: 'pending',
              status: 'pending',
              tags: parseTags(tags),
            },
          ],
        },
      },
    ],
    compactSummary: `[待办提醒 D${todoId}: ${remindAt} ${content.slice(0, 28)}${tagText ? ` ${tagText}` : ''}]`,
    directReply: `已添加提醒待办：${remindAt}「${content}」${tagText ? `（${tagText}）` : ''}。`,
    llmPayload: { id: todoId, targetDate, remindAt, content, tags: parseTags(tags), entity: 'todo' },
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
    const row = await env.DB.prepare(`SELECT id FROM notes WHERE is_deleted = 0 ORDER BY id DESC LIMIT 1`).first<{ id: number }>();
    noteId = row?.id || 0;
  }

  const existing = await env.DB.prepare(
    `SELECT id, target_date, content, raw_input, created_at FROM notes WHERE id = ? AND is_deleted = 0`,
  )
    .bind(noteId)
    .first<{ id: number; target_date: string; content: string; raw_input: string; created_at: string }>();

  if (!existing) {
    return {
      toolName: 'update_note_or_reminder',
      success: false,
      compactSummary: '[改笔记失败: 未找到]',
      directReply: '没找到对应的笔记。',
      llmPayload: { error: 'note_not_found' },
    };
  }

  if (action === 'convert_to_todo') {
    const targetTodoDate =
      typeof args.target_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.target_date)
        ? args.target_date
        : existing.target_date >= ct.date
          ? existing.target_date
          : ct.date;
    const remindTime =
      typeof args.remind_time === 'string' && /^\d{2}:\d{2}$/.test(args.remind_time) ? args.remind_time : '';
    const remindAt = remindTime ? `${targetTodoDate} ${remindTime}` : null;

    await env.DB.prepare(`UPDATE notes SET is_deleted = 1, updated_at = datetime('now') WHERE id = ?`).bind(noteId).run();
    const todoInsert = await env.DB.prepare(
      `INSERT INTO todos (title, todo_date, original_date, status, remind_at, reminder_status, raw_input) VALUES (?, ?, ?, 'pending', ?, ?, ?)`,
    )
      .bind(existing.content.slice(0, 120), targetTodoDate, targetTodoDate, remindAt, remindAt ? 'pending' : 'none', existing.raw_input || existing.content)
      .run();
    const todoId = Number(todoInsert.meta.last_row_id);
    await env.DB.batch([
      buildChangeLogStmt(env.DB, {
        domain: 'note',
        entityType: 'note',
        entityId: noteId,
        op: 'convert_to_todo',
        affectedDates: [existing.target_date],
      }),
      buildChangeLogStmt(env.DB, {
        domain: 'todo',
        entityType: 'todo',
        entityId: todoId,
        op: 'create',
        affectedDates: [targetTodoDate],
      }),
    ]);

    await recordNegativeFeedback({
      db: env.DB,
      entityType: 'note',
      entityId: noteId,
      rawInput: existing.raw_input || existing.content,
      aiOutput: `类型:笔记 ${existing.target_date}`,
      userCorrected: `类型:待办 ${remindAt || targetTodoDate}`,
      createdAtUtc: existing.created_at,
      today: ct.date,
    });

    return {
      toolName: 'update_note_or_reminder',
      success: true,
      cards: [
        {
          type: 'todo',
          title: existing.content,
          subtitle: remindAt || targetTodoDate,
          statusTag: '已转待办',
          badgeColor: 'amber',
          data: {
            id: todoId,
            todoDate: targetTodoDate,
            remindAt,
            reminderStatus: remindAt ? 'pending' : 'none',
            items: [{ id: todoId, shortId: `D${todoId}`, title: existing.content, todoDate: targetTodoDate, remindAt, status: 'pending' }],
          },
        },
      ],
      compactSummary: `[笔记 N${noteId} 转为待办 D${todoId}(${remindAt || targetTodoDate})]`,
      directReply: `已将笔记转为待办（${remindAt || targetTodoDate}）：${existing.content}`,
      llmPayload: { noteId, todoId, targetTodoDate, remindAt },
    };
  }

  const nextContent = args.content ? String(args.content).trim() : existing.content;
  const nextDate =
    typeof args.target_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.target_date) ? args.target_date : existing.target_date;

  await env.DB.batch([
    env.DB.prepare(
      `UPDATE notes SET note_type = 'note', content = ?, target_date = ?, remind_at = NULL, reminder_status = 'none', version = version + 1, updated_at = datetime('now') WHERE id = ?`,
    ).bind(nextContent, nextDate, noteId),
    buildChangeLogStmt(env.DB, {
      domain: 'note',
      entityType: 'note',
      entityId: noteId,
      op: 'update',
      affectedDates: [existing.target_date, nextDate],
    }),
  ]);

  await recordNegativeFeedback({
    db: env.DB,
    entityType: 'note',
    entityId: noteId,
    rawInput: existing.raw_input || existing.content,
    aiOutput: `note ${existing.target_date} ${existing.content}`,
    userCorrected: `note ${nextDate} ${nextContent}`,
    createdAtUtc: existing.created_at,
    today: ct.date,
  });

  return {
    toolName: 'update_note_or_reminder',
    success: true,
    cards: [
      {
        type: 'note',
        title: nextContent,
        subtitle: nextDate,
        statusTag: '已更新',
        badgeColor: 'emerald',
        data: { id: noteId, targetDate: nextDate, content: nextContent, noteType: 'note', reminderStatus: 'none' },
      },
    ],
    compactSummary: `[改笔记 N${noteId}: ${nextDate} ${nextContent.slice(0, 24)}]`,
    directReply: `已更新笔记：${nextDate}「${nextContent}」。`,
    llmPayload: { id: noteId, nextDate, nextContent },
  };
}

export async function toolDeleteNoteOrReminder(env: Env, args: Record<string, unknown>): Promise<ToolExecutionResult> {
  const noteId = Number(args.note_id || 0);
  if (!noteId) {
    return {
      toolName: 'delete_note_or_reminder',
      success: false,
      compactSummary: '[删笔记失败: 缺ID]',
      directReply: '请告诉我要删除哪一条笔记。',
      llmPayload: { error: 'missing_id' },
    };
  }
  const existing = await env.DB.prepare(`SELECT target_date FROM notes WHERE id = ? AND is_deleted = 0`)
    .bind(noteId)
    .first<{ target_date: string }>();
  if (!existing) {
    return {
      toolName: 'delete_note_or_reminder',
      success: false,
      compactSummary: `[删笔记失败: N${noteId} 不存在]`,
      directReply: `没找到笔记 #N${noteId}，可能已经删除了。`,
      llmPayload: { error: 'not_found' },
    };
  }
  await env.DB.batch([
    env.DB.prepare(`UPDATE notes SET is_deleted = 1, version = version + 1, updated_at = datetime('now') WHERE id = ? AND is_deleted = 0`).bind(noteId),
    buildChangeLogStmt(env.DB, {
      domain: 'note',
      entityType: 'note',
      entityId: noteId,
      op: 'delete',
      affectedDates: [existing.target_date],
    }),
  ]);
  return {
    toolName: 'delete_note_or_reminder',
    success: true,
    compactSummary: `[删笔记 N${noteId}]`,
    directReply: `已删除笔记 #N${noteId}。`,
    llmPayload: { deletedId: noteId },
  };
}

export async function toolQueryNotes(
  env: Env,
  args: Record<string, unknown>,
  ct: ClientTimeInfo,
): Promise<ToolExecutionResult> {
  const period = String(args.period || 'month');
  const keyword = args.keyword ? String(args.keyword).trim() : '';

  const range =
    period === 'upcoming'
      ? { start: ct.date, end: '2099-12-31', label: '近期笔记' }
      : resolvePeriodRange(
          period,
          ct.date,
          args.start_date ? String(args.start_date) : undefined,
          args.end_date ? String(args.end_date) : undefined,
        );

  const stats = await getNoteStats(env.DB, range.start, range.end);
  const filtered = stats.items.filter((item) => (!keyword || item.content.includes(keyword)));
  let totalChars = 0;
  const tagMap = new Map<string, number>();
  for (const n of filtered) {
    totalChars += (n.content || '').replace(/\s+/g, '').length;
    for (const tg of parseTags(n.tags)) {
      tagMap.set(tg, (tagMap.get(tg) || 0) + 1);
    }
  }
  const topTags = Array.from(tagMap.entries())
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 12);

  return {
    toolName: 'query_notes',
    success: true,
    cards: [
      {
        type: 'stats',
        title: `${range.label} 笔记统计`,
        subtitle: `共 ${filtered.length} 篇笔记`,
        statusTag: `${filtered.length} 篇`,
        badgeColor: 'amber',
        data: {
          periodLabel: range.label,
          totalCount: filtered.length,
          pureNoteCount: filtered.length,
          totalChars,
        },
      },
    ],
    compactSummary: `[查笔记 ${range.label}: 共 ${filtered.length} 篇]`,
    directReply: `${range.label}共找到 ${filtered.length} 篇笔记。`,
    needsLlmSynthesis: true,
    llmPayload: {
      period: range.label,
      totalCount: filtered.length,
      pureNoteCount: filtered.length,
      totalChars,
      avgChars: filtered.length > 0 ? Math.round(totalChars / filtered.length) : 0,
      topTags,
      items: filtered.slice(0, 20).map((n) => ({
        id: `N${n.id}`,
        date: n.target_date,
        content: n.content,
        tags: parseTags(n.tags),
      })),
    },
  };
}
