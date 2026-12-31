import { logEvent } from '../utils/logger';
import { buildChangeLogStmt, restoreTaskCard, softDeleteTaskCard } from './domain';

const MAX_ROLLBACK_ROUNDS = 20;

const MUTATING_SNAPSHOT_TOOLS = new Set([
  'update_bill',
  'delete_bill',
  'toggle_todos',
  'update_or_delete_todo',
  'update_note_or_reminder',
  'delete_note_or_reminder',
  'update_or_archive_task_card',
  'checkin_task_card',
]);

export interface SnapshotPayload {
  op: 'update' | 'delete' | 'toggle' | 'checkin_undo';
  table: 'bills' | 'todos' | 'notes' | 'task_cards' | 'task_checkins';
  rows: Array<Record<string, unknown>>;
}

/**
 * 在执行修改/删除类工具前捕获受影响记录的原始行快照，供回溯精确还原。
 */
export async function captureBeforeSnapshot(
  db: D1Database,
  toolName: string,
  args: Record<string, unknown>,
): Promise<string | null> {
  if (!MUTATING_SNAPSHOT_TOOLS.has(toolName)) return null;
  try {
    if (toolName === 'update_bill' || toolName === 'delete_bill') {
      const billId = Number(args.bill_id || args.id || 0);
      if (billId > 0) {
        const row = await db.prepare(`SELECT * FROM bills WHERE id = ?`).bind(billId).first<Record<string, unknown>>();
        if (!row) return null;
        return JSON.stringify({ op: toolName === 'delete_bill' ? 'delete' : 'update', table: 'bills', rows: [row] } satisfies SnapshotPayload);
      }
      const latest = await db
        .prepare(`SELECT * FROM bills WHERE status != 'deleted' ORDER BY id DESC LIMIT 1`)
        .first<Record<string, unknown>>();
      if (!latest) return null;
      return JSON.stringify({ op: toolName === 'delete_bill' ? 'delete' : 'update', table: 'bills', rows: [latest] } satisfies SnapshotPayload);
    }

    if (toolName === 'toggle_todos') {
      const ids: number[] = Array.isArray(args.todo_ids)
        ? (args.todo_ids as unknown[]).map(Number).filter((n) => n > 0)
        : args.todo_id
          ? [Number(args.todo_id)]
          : [];
      const rows: Array<Record<string, unknown>> = [];
      for (const id of ids.slice(0, 20)) {
        const row = await db.prepare(`SELECT * FROM todos WHERE id = ?`).bind(id).first<Record<string, unknown>>();
        if (row) rows.push(row);
      }
      if (rows.length === 0 && Array.isArray(args.titles)) {
        for (const t of (args.titles as unknown[]).slice(0, 10)) {
          const title = String(t || '').trim();
          if (!title) continue;
          const row = await db
            .prepare(`SELECT * FROM todos WHERE is_deleted = 0 AND title LIKE ? ORDER BY id DESC LIMIT 1`)
            .bind(`%${title}%`)
            .first<Record<string, unknown>>();
          if (row) rows.push(row);
        }
      }
      if (rows.length === 0) return null;
      return JSON.stringify({ op: 'toggle', table: 'todos', rows } satisfies SnapshotPayload);
    }

    if (toolName === 'update_or_delete_todo') {
      const id = Number(args.todo_id || 0);
      let row: Record<string, unknown> | null = null;
      if (id > 0) {
        row = await db.prepare(`SELECT * FROM todos WHERE id = ?`).bind(id).first<Record<string, unknown>>();
      } else if (args.title) {
        row = await db
          .prepare(`SELECT * FROM todos WHERE is_deleted = 0 AND title LIKE ? ORDER BY id DESC LIMIT 1`)
          .bind(`%${String(args.title).trim()}%`)
          .first<Record<string, unknown>>();
      }
      if (!row) return null;
      return JSON.stringify({
        op: args.action === 'delete' ? 'delete' : 'update',
        table: 'todos',
        rows: [row],
      } satisfies SnapshotPayload);
    }

    if (toolName === 'update_note_or_reminder' || toolName === 'delete_note_or_reminder') {
      const id = Number(args.note_id || args.id || 0);
      let row: Record<string, unknown> | null = null;
      if (id > 0) {
        row = await db.prepare(`SELECT * FROM notes WHERE id = ?`).bind(id).first<Record<string, unknown>>();
      } else if (args.match_keyword || args.content) {
        const kw = String(args.match_keyword || args.content || '').trim();
        row = await db
          .prepare(`SELECT * FROM notes WHERE is_deleted = 0 AND content LIKE ? ORDER BY id DESC LIMIT 1`)
          .bind(`%${kw}%`)
          .first<Record<string, unknown>>();
      }
      if (!row) return null;
      return JSON.stringify({
        op: toolName === 'delete_note_or_reminder' ? 'delete' : 'update',
        table: 'notes',
        rows: [row],
      } satisfies SnapshotPayload);
    }

    if (toolName === 'update_or_archive_task_card') {
      const id = Number(args.task_card_id || 0);
      let row: Record<string, unknown> | null = null;
      if (id > 0) {
        row = await db.prepare(`SELECT * FROM task_cards WHERE id = ?`).bind(id).first<Record<string, unknown>>();
      } else if (args.task_name) {
        row = await db
          .prepare(`SELECT * FROM task_cards WHERE is_deleted = 0 AND name LIKE ? ORDER BY id DESC LIMIT 1`)
          .bind(`%${String(args.task_name).trim()}%`)
          .first<Record<string, unknown>>();
      }
      if (!row) return null;
      return JSON.stringify({
        op: args.action === 'delete' ? 'delete' : 'update',
        table: 'task_cards',
        rows: [row],
      } satisfies SnapshotPayload);
    }

    if (toolName === 'checkin_task_card' && args.action === 'undo') {
      const cardId = Number(args.task_card_id || 0);
      let card: { id: number } | null = null;
      if (cardId > 0) {
        card = { id: cardId };
      } else if (args.task_name) {
        card = await db
          .prepare(`SELECT id FROM task_cards WHERE is_deleted = 0 AND name LIKE ? ORDER BY id DESC LIMIT 1`)
          .bind(`%${String(args.task_name).trim()}%`)
          .first<{ id: number }>();
      }
      if (!card) return null;
      const latest = await db
        .prepare(`SELECT * FROM task_checkins WHERE task_card_id = ? AND is_deleted = 0 ORDER BY id DESC LIMIT 1`)
        .bind(card.id)
        .first<Record<string, unknown>>();
      if (!latest) return null;
      return JSON.stringify({ op: 'checkin_undo', table: 'task_checkins', rows: [latest] } satisfies SnapshotPayload);
    }
  } catch {
    // 快照失败绝不阻断主流程
  }
  return null;
}

interface ActionRow {
  action_id: string;
  request_id: string | null;
  ordinal: number;
  tool_name: string;
  status: string;
  entity_type: string | null;
  entity_id: number | null;
  before_version: number | null;
  after_version: number | null;
  before_snapshot_json: string | null;
  result_json: string | null;
}

interface MsgRow {
  id: number;
  session_date: string;
  role: 'user' | 'assistant';
  content: string;
  request_id: string | null;
}

export interface RollbackSummary {
  billsCreated: number;
  billsModified: number;
  billsDeleted: number;
  todosCreated: number;
  todosModified: number;
  todosDeleted: number;
  notesCreated: number;
  notesModified: number;
  notesDeleted: number;
  tasksCreated: number;
  tasksModified: number;
  tasksDeleted: number;
  checkinsCreated: number;
  checkinsUndone: number;
  feedbacksCreated: number;
  warnings: string[];
}

export interface RollbackPreviewResult {
  ok: boolean;
  status?: number;
  message?: string;
  targetMessageId?: number;
  targetContent?: string;
  roundCount?: number;
  messageCount?: number;
  actionCount?: number;
  summary?: RollbackSummary;
}

function emptySummary(): RollbackSummary {
  return {
    billsCreated: 0,
    billsModified: 0,
    billsDeleted: 0,
    todosCreated: 0,
    todosModified: 0,
    todosDeleted: 0,
    notesCreated: 0,
    notesModified: 0,
    notesDeleted: 0,
    tasksCreated: 0,
    tasksModified: 0,
    tasksDeleted: 0,
    checkinsCreated: 0,
    checkinsUndone: 0,
    feedbacksCreated: 0,
    warnings: [],
  };
}

function parseResultCards(resultJson: string | null): Array<{ type?: string; data?: Record<string, unknown> }> {
  if (!resultJson) return [];
  try {
    const parsed = JSON.parse(resultJson) as { cards?: Array<{ type?: string; data?: Record<string, unknown> }> };
    return Array.isArray(parsed.cards) ? parsed.cards : [];
  } catch {
    return [];
  }
}

async function loadScope(db: D1Database, targetMessageId: number) {
  const target = await db
    .prepare(`SELECT id, session_date, role, content, request_id FROM chat_messages WHERE id = ?`)
    .bind(targetMessageId)
    .first<MsgRow>();
  if (!target) {
    return { errorStatus: 404, errorMessage: '目标消息不存在或已被撤销' } as const;
  }
  if (target.role !== 'user') {
    return { errorStatus: 400, errorMessage: '只能从用户发送的消息开始回溯' } as const;
  }

  const msgsRes = await db
    .prepare(`SELECT id, session_date, role, content, request_id FROM chat_messages WHERE id >= ? ORDER BY id ASC`)
    .bind(targetMessageId)
    .all<MsgRow>();
  const messages = msgsRes.results || [];
  const roundCount = messages.filter((m) => m.role === 'user').length;
  if (roundCount > MAX_ROLLBACK_ROUNDS) {
    return {
      errorStatus: 400,
      errorMessage: `单次最多支持回溯 ${MAX_ROLLBACK_ROUNDS} 轮对话（当前选中 ${roundCount} 轮），请选择更近的消息`,
    } as const;
  }

  const reqIds = Array.from(new Set(messages.map((m) => m.request_id).filter((x): x is string => Boolean(x))));
  let actions: ActionRow[] = [];
  if (reqIds.length > 0) {
    const placeholders = reqIds.map(() => '?').join(',');
    const actRes = await db
      .prepare(
        `SELECT action_id, request_id, ordinal, tool_name, status, entity_type, entity_id, before_version, after_version, before_snapshot_json, result_json
         FROM agent_actions
         WHERE request_id IN (${placeholders}) AND status = 'succeeded'
         ORDER BY rowid DESC`,
      )
      .bind(...reqIds)
      .all<ActionRow>();
    actions = actRes.results || [];
  }

  return { target, messages, roundCount, reqIds, actions } as const;
}

export async function previewRollback(db: D1Database, targetMessageId: number): Promise<RollbackPreviewResult> {
  const scope = await loadScope(db, targetMessageId);
  if ('errorMessage' in scope) {
    return { ok: false, status: scope.errorStatus, message: scope.errorMessage };
  }

  const summary = emptySummary();
  let noSnapshotCount = 0;

  for (const act of scope.actions) {
    const cards = parseResultCards(act.result_json);
    switch (act.tool_name) {
      case 'add_bill':
        summary.billsCreated += 1;
        break;
      case 'update_bill':
        summary.billsModified += 1;
        if (!act.before_snapshot_json) noSnapshotCount += 1;
        break;
      case 'delete_bill':
        summary.billsDeleted += 1;
        break;
      case 'add_todos': {
        const items = Array.isArray(cards[0]?.data?.items) ? (cards[0].data!.items as unknown[]) : [];
        summary.todosCreated += Math.max(1, items.length);
        break;
      }
      case 'toggle_todos': {
        summary.todosModified += 1;
        if (!act.before_snapshot_json) noSnapshotCount += 1;
        break;
      }
      case 'update_or_delete_todo': {
        if (act.before_snapshot_json) {
          try {
            const snap = JSON.parse(act.before_snapshot_json) as SnapshotPayload;
            if (snap.op === 'delete') summary.todosDeleted += 1;
            else summary.todosModified += 1;
          } catch {
            summary.todosModified += 1;
            noSnapshotCount += 1;
          }
        } else {
          summary.todosModified += 1;
          noSnapshotCount += 1;
        }
        break;
      }
      case 'add_note':
      case 'add_reminder':
        summary.notesCreated += 1;
        break;
      case 'update_note_or_reminder':
        summary.notesModified += 1;
        if (!act.before_snapshot_json) noSnapshotCount += 1;
        break;
      case 'delete_note_or_reminder':
        summary.notesDeleted += 1;
        break;
      case 'create_task_card':
        summary.tasksCreated += 1;
        break;
      case 'update_or_archive_task_card':
        summary.tasksModified += 1;
        if (!act.before_snapshot_json) noSnapshotCount += 1;
        break;
      case 'checkin_task_card': {
        if (act.before_snapshot_json) summary.checkinsUndone += 1;
        else summary.checkinsCreated += 1;
        break;
      }
      case 'submit_user_feedback':
        summary.feedbacksCreated += 1;
        break;
      default:
        break;
    }
  }

  if (noSnapshotCount > 0) {
    summary.warnings.push(`其中 ${noSnapshotCount} 项为旧版修改记录（无改前快照），将保留当前字段值仅回退对话。`);
  }

  return {
    ok: true,
    targetMessageId: scope.target.id,
    targetContent: scope.target.content,
    roundCount: scope.roundCount,
    messageCount: scope.messages.length,
    actionCount: scope.actions.length,
    summary,
  };
}

export async function executeRollback(db: D1Database, targetMessageId: number) {
  const scope = await loadScope(db, targetMessageId);
  if ('errorMessage' in scope) {
    return { ok: false, status: scope.errorStatus, message: scope.errorMessage };
  }

  const warnings: string[] = [];
  const remindersToCancel: number[] = [];
  let revertedActions = 0;

  for (const act of scope.actions) {
    const cards = parseResultCards(act.result_json);
    const snap: SnapshotPayload | null = (() => {
      if (!act.before_snapshot_json) return null;
      try {
        return JSON.parse(act.before_snapshot_json) as SnapshotPayload;
      } catch {
        return null;
      }
    })();

    try {
      // 1. 新增类：直接软删
      if (act.tool_name === 'add_bill') {
        const id = Number(act.entity_id || cards[0]?.data?.id || 0);
        if (id > 0) {
          await db.batch([
            db.prepare(`UPDATE bills SET status = 'deleted', updated_at = datetime('now') WHERE id = ?`).bind(id),
            buildChangeLogStmt(db, { actionId: act.action_id, domain: 'bill', entityType: 'bill', entityId: id, op: 'rollback_delete', affectedDates: [String(cards[0]?.data?.billDate || '')] }),
          ]);
          revertedActions += 1;
        }
      } else if (act.tool_name === 'add_note') {
        const id = Number(act.entity_id || cards[0]?.data?.id || 0);
        if (id > 0) {
          await db.batch([
            db.prepare(`UPDATE notes SET is_deleted = 1, updated_at = datetime('now') WHERE id = ?`).bind(id),
            buildChangeLogStmt(db, { actionId: act.action_id, domain: 'note', entityType: 'note', entityId: id, op: 'rollback_delete', affectedDates: [String(cards[0]?.data?.targetDate || '')] }),
          ]);
          revertedActions += 1;
        }
      } else if (act.tool_name === 'add_reminder') {
        const cardType = cards[0]?.type;
        const id = Number(act.entity_id || cards[0]?.data?.id || 0);
        if (id > 0) {
          if (cardType === 'todo') {
            await db.prepare(`UPDATE todos SET is_deleted = 1, updated_at = datetime('now') WHERE id = ?`).bind(id).run();
          } else {
            await db.batch([
              db.prepare(`UPDATE notes SET is_deleted = 1, updated_at = datetime('now') WHERE id = ?`).bind(id),
              buildChangeLogStmt(db, { actionId: act.action_id, domain: 'note', entityType: 'note', entityId: id, op: 'rollback_delete', affectedDates: [String(cards[0]?.data?.targetDate || '')] }),
            ]);
          }
          remindersToCancel.push(id);
          revertedActions += 1;
        }
      } else if (act.tool_name === 'add_todos') {
        const items = Array.isArray(cards[0]?.data?.items)
          ? (cards[0].data!.items as Array<{ id?: number; todoDate?: string }>)
          : [];
        const ids = items.map((it) => Number(it.id || 0)).filter((n) => n > 0);
        if (ids.length > 0) {
          const stmts = ids.map((id) =>
            db.prepare(`UPDATE todos SET is_deleted = 1, updated_at = datetime('now') WHERE id = ?`).bind(id),
          );
          await db.batch(stmts);
          revertedActions += 1;
        }
      } else if (act.tool_name === 'create_task_card') {
        const id = Number(act.entity_id || cards[0]?.data?.id || 0);
        if (id > 0) {
          await softDeleteTaskCard(db, id);
          revertedActions += 1;
        }
      } else if (act.tool_name === 'submit_user_feedback') {
        const id = Number(cards[0]?.data?.id || act.entity_id || 0);
        if (id > 0) {
          await db.prepare(`DELETE FROM user_feedback WHERE id = ? AND status = 'open'`).bind(id).run();
          revertedActions += 1;
        }
      } else if (act.tool_name === 'checkin_task_card') {
        if (snap && snap.op === 'checkin_undo' && snap.rows[0]?.id) {
          await db.prepare(`UPDATE task_checkins SET is_deleted = 0 WHERE id = ?`).bind(Number(snap.rows[0].id)).run();
          revertedActions += 1;
        } else {
          const taskCardId = Number(cards[0]?.data?.taskCardId || 0);
          const hit = await db
            .prepare(`SELECT id FROM task_checkins WHERE action_id = ? LIMIT 1`)
            .bind(act.action_id)
            .first<{ id: number }>();
          if (hit?.id) {
            await db.prepare(`UPDATE task_checkins SET is_deleted = 1 WHERE id = ?`).bind(hit.id).run();
            revertedActions += 1;
          } else if (taskCardId > 0) {
            const latest = await db
              .prepare(`SELECT id FROM task_checkins WHERE task_card_id = ? AND is_deleted = 0 ORDER BY id DESC LIMIT 1`)
              .bind(taskCardId)
              .first<{ id: number }>();
            if (latest?.id) {
              await db.prepare(`UPDATE task_checkins SET is_deleted = 1 WHERE id = ?`).bind(latest.id).run();
              revertedActions += 1;
            }
          }
        }
      }
      // 2. 修改 / 删除类：优先按写前快照精确还原
      else if (act.tool_name === 'update_bill' || act.tool_name === 'delete_bill') {
        if (snap && snap.table === 'bills' && snap.rows[0]) {
          const r = snap.rows[0];
          const id = Number(r.id);
          await db.prepare(
            `UPDATE bills
             SET flow_type = ?, major_category = ?, minor_category = ?, category_id = ?, amount = ?, amount_fen = ?,
                 status = ?, classification_status = ?, bill_date = ?, note = ?, note_source = ?, tags = ?,
                 version = version + 1, updated_at = datetime('now')
             WHERE id = ?`,
          )
            .bind(
              r.flow_type, r.major_category, r.minor_category, r.category_id ?? null,
              r.amount ?? null, r.amount_fen ?? null, r.status, r.classification_status || 'classified',
              r.bill_date, r.note || '', r.note_source || 'auto', r.tags || '', id,
            )
            .run();
          revertedActions += 1;
        } else if (act.tool_name === 'delete_bill' && act.entity_id) {
          await db.prepare(
            `UPDATE bills SET status = CASE WHEN amount IS NULL THEN 'pending_amount' ELSE 'confirmed' END, updated_at = datetime('now') WHERE id = ?`,
          ).bind(act.entity_id).run();
          revertedActions += 1;
        } else {
          warnings.push('一条旧版账单修改无改前快照，已保留当前值');
        }
      } else if (act.tool_name === 'toggle_todos' || act.tool_name === 'update_or_delete_todo') {
        if (snap && snap.table === 'todos' && snap.rows.length > 0) {
          const stmts = snap.rows.map((r) =>
            db.prepare(
              `UPDATE todos SET title = ?, todo_date = ?, status = ?, completed_at = ?, remind_at = ?, reminder_status = ?, tags = ?, is_deleted = ?, version = version + 1, updated_at = datetime('now') WHERE id = ?`,
            ).bind(
              r.title,
              r.todo_date,
              r.status,
              r.completed_at ?? null,
              r.remind_at ?? null,
              r.reminder_status || 'none',
              r.tags || '',
              Number(r.is_deleted || 0),
              Number(r.id),
            ),
          );
          await db.batch(stmts);
          revertedActions += 1;
        } else {
          warnings.push('一条旧版待办变更无改前快照，已保留当前状态');
        }
      } else if (act.tool_name === 'update_note_or_reminder' || act.tool_name === 'delete_note_or_reminder') {
        if (snap && snap.table === 'notes' && snap.rows[0]) {
          const r = snap.rows[0];
          await db.prepare(
            `UPDATE notes
             SET note_type = ?, target_date = ?, remind_at = ?, content = ?, tags = ?, reminder_status = ?, is_deleted = ?, version = version + 1, updated_at = datetime('now')
             WHERE id = ?`,
          )
            .bind(r.note_type, r.target_date, r.remind_at ?? null, r.content, r.tags || '', r.reminder_status || 'none', Number(r.is_deleted || 0), Number(r.id))
            .run();
          revertedActions += 1;
        } else if (act.tool_name === 'delete_note_or_reminder' && act.entity_id) {
          await db.prepare(`UPDATE notes SET is_deleted = 0, updated_at = datetime('now') WHERE id = ?`).bind(act.entity_id).run();
          revertedActions += 1;
        } else {
          warnings.push('一条旧版记事/提醒修改无改前快照，已保留当前值');
        }
      } else if (act.tool_name === 'update_or_archive_task_card') {
        if (snap && snap.table === 'task_cards' && snap.rows[0]) {
          const r = snap.rows[0];
          const id = Number(r.id);
          if (Number(r.is_deleted || 0) === 0) {
            await restoreTaskCard(db, id);
          }
          await db.prepare(
            `UPDATE task_cards
             SET name = ?, description = ?, cycle_type = ?, target_count = ?, status = ?, start_date = ?, end_date = ?, final_rate = ?, result_label = ?, tags = ?, is_deleted = ?, version = version + 1, updated_at = datetime('now')
             WHERE id = ?`,
          )
            .bind(
              r.name, r.description || '', r.cycle_type, Number(r.target_count || 1), r.status,
              r.start_date ?? null, r.end_date ?? null, r.final_rate ?? null, r.result_label || '',
              r.tags || '', Number(r.is_deleted || 0), id,
            )
            .run();
          revertedActions += 1;
        } else {
          warnings.push('一条旧版习惯修改无改前快照，已保留当前值');
        }
      }
    } catch {
      warnings.push(`动作 ${act.tool_name} 回滚时出现异常，请手动核对`);
    }
  }

  // 标记被回溯动作，清理消息与对应会话压缩摘要（防止已撤销记忆残留）
  const cleanupStmts: D1PreparedStatement[] = [];
  if (scope.actions.length > 0) {
    const actPlaceholders = scope.actions.map(() => '?').join(',');
    cleanupStmts.push(
      db.prepare(`UPDATE agent_actions SET status = 'undone', updated_at = datetime('now') WHERE action_id IN (${actPlaceholders})`)
        .bind(...scope.actions.map((a) => a.action_id)),
    );
  }
  if (scope.reqIds.length > 0) {
    const reqPlaceholders = scope.reqIds.map(() => '?').join(',');
    cleanupStmts.push(
      db.prepare(`UPDATE agent_requests SET message_id = NULL, updated_at = datetime('now') WHERE request_id IN (${reqPlaceholders})`)
        .bind(...scope.reqIds),
    );
  }
  cleanupStmts.push(db.prepare(`DELETE FROM chat_messages WHERE id >= ?`).bind(targetMessageId));

  const affectedDates = Array.from(new Set(scope.messages.map((m) => m.session_date).filter(Boolean)));
  for (const d of affectedDates) {
    cleanupStmts.push(db.prepare(`DELETE FROM chat_summaries WHERE session_date = ?`).bind(d));
  }
  // Rollbacks may restore rows outside the chat date. Invalidate every affected projection.
  if (scope.actions.length) {
    for (const domain of ['bill', 'task', 'todo', 'note'] as const) {
      cleanupStmts.push(buildChangeLogStmt(db, { domain, entityType: 'rollback', entityId: null,
        op: 'rollback', affectedDates: [] }));
    }
  }
  await db.batch(cleanupStmts);

  await logEvent(db, {
    level: 'info',
    source: 'backend',
    event: 'chat_rollback',
    message: `回溯 ${scope.roundCount} 轮对话（撤销 ${revertedActions} 个操作，起点消息 #${targetMessageId}）`,
    context: { targetMessageId, roundCount: scope.roundCount, revertedActions, warningsCount: warnings.length },
  });

  return {
    ok: true,
    targetMessageId,
    revertedRounds: scope.roundCount,
    revertedMessages: scope.messages.length,
    revertedActions,
    restoredText: scope.target.content,
    remindersToCancel,
    warnings,
  };
}
