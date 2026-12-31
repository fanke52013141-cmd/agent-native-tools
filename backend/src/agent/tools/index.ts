import { refreshAnalytics } from '../../analytics/build';
import { readAnalyticsSnapshot } from '../../analytics/reader';
import { ClientTimeInfo, Env, ToolExecutionResult } from '../../types';
import { toolAddBill, toolDeleteBill, toolQueryBillsStats, toolUpdateBill } from './bills';
import { toolExportReport } from './exportAndLearn';
import { toolSubmitUserFeedback } from './feedback';
import { toolSearchRecords } from './search';
import {
  toolAddNote,
  toolAddReminder,
  toolDeleteNoteOrReminder,
  toolQueryNotes,
  toolUpdateNoteOrReminder,
} from './notes';
import {
  toolCheckinTaskCard,
  toolCreateTaskCard,
  toolQueryTaskCardsStats,
  toolUpdateOrArchiveTaskCard,
} from './tasks';
import {
  toolAddTodos,
  toolQueryTodosStats,
  toolToggleTodos,
  toolUpdateOrDeleteTodo,
} from './todos';

async function dispatch(
  toolName: string,
  args: Record<string, unknown>,
  env: Env,
  ct: ClientTimeInfo,
  rawUserInput: string,
): Promise<ToolExecutionResult> {
  try {
    switch (toolName) {
      case 'add_bill':
        return await toolAddBill(env, args, ct, rawUserInput);
      case 'update_bill':
        return await toolUpdateBill(env, args, ct);
      case 'delete_bill':
        return await toolDeleteBill(env, args);
      case 'query_bills_stats':
        return await toolQueryBillsStats(env, args, ct);

      case 'add_note':
        return await toolAddNote(env, args, ct, rawUserInput);
      case 'add_reminder':
        return await toolAddReminder(env, args, ct, rawUserInput);
      case 'update_note_or_reminder':
        return await toolUpdateNoteOrReminder(env, args, ct);
      case 'delete_note_or_reminder':
        return await toolDeleteNoteOrReminder(env, args);
      case 'query_notes':
        return await toolQueryNotes(env, args, ct);

      case 'add_todos':
        return await toolAddTodos(env, args, ct, rawUserInput);
      case 'toggle_todos':
        return await toolToggleTodos(env, args);
      case 'update_or_delete_todo':
        return await toolUpdateOrDeleteTodo(env, args, ct);
      case 'query_todos_stats':
        return await toolQueryTodosStats(env, args, ct);

      case 'create_task_card':
        return await toolCreateTaskCard(env, args, ct, rawUserInput);
      case 'checkin_task_card':
        return await toolCheckinTaskCard(env, args, ct);
      case 'update_or_archive_task_card':
        return await toolUpdateOrArchiveTaskCard(env, args, ct);
      case 'query_task_cards_stats':
        return await toolQueryTaskCardsStats(env, args, ct);

      case 'search_records':
        return await toolSearchRecords(env, args, ct, rawUserInput);

      case 'get_analytics_snapshot': {
        const rawPeriod = String(args.period || '').trim();
        const rawStart = args.start_date ? String(args.start_date).trim() : '';
        const rawEnd = args.end_date ? String(args.end_date).trim() : '';
        const isPlaceholder = !rawPeriod || /^(YYYY-MM|YYYY|MM|custom)$/i.test(rawPeriod);
        let safePeriod = rawPeriod || 'mtd';
        let safeStart = rawStart || undefined;
        let safeEnd = rawEnd || undefined;

        if (isPlaceholder) {
          if (rawPeriod.toLowerCase() === 'custom' && rawStart && rawEnd) {
            safePeriod = 'custom';
          } else if (/^\d{4}-\d{2}-\d{2}$/.test(rawStart) && !rawEnd) {
            safePeriod = rawStart.slice(0, 7);
            safeStart = undefined;
          } else if (/^\d{4}-\d{2}-\d{2}$/.test(rawStart) && /^\d{4}-\d{2}-\d{2}$/.test(rawEnd)) {
            safePeriod = 'custom';
          } else {
            safePeriod = 'mtd';
            safeStart = undefined;
            safeEnd = undefined;
          }
        }

        const queryInput = {
          domain: String(args.domain || 'bill') as 'bill' | 'task' | 'todo' | 'note' | 'overview',
          period: safePeriod,
          asOf: ct.date,
          startDate: safeStart,
          endDate: safeEnd,
          flowType: (args.flow_type === 'income' || args.flow_type === 'all' ? args.flow_type : 'expense') as
            | 'expense'
            | 'income'
            | 'all',
          majorCategory: args.major_category ? String(args.major_category) : null,
          minorCategory: args.minor_category ? String(args.minor_category) : null,
        };
        let res = await readAnalyticsSnapshot(env.DB, queryInput);

        // AI 调用命中未物化区间/冷门分类（202 pending）时，即时构建单一 customScope 并复读，保证首轮直出分析
        if (res.httpStatus === 202) {
          await refreshAnalytics(env, {
            asOf: ct.date,
            mode: 'incremental',
            customScope: {
              domain: queryInput.domain,
              period: queryInput.period,
              start: queryInput.startDate,
              end: queryInput.endDate,
              flowType: queryInput.flowType,
              majorCategory: queryInput.majorCategory,
              minorCategory: queryInput.minorCategory,
            },
          });
          const jobId = res.body.jobId;
          res = await readAnalyticsSnapshot(env.DB, queryInput);
          if (res.httpStatus === 200 && typeof jobId === 'string') {
            await env.DB.prepare(
              `UPDATE bi_job SET status = 'done', error_message = NULL, updated_at = datetime('now') WHERE job_id = ?`,
            )
              .bind(jobId)
              .run();
          }
        }

        const ready = res.httpStatus === 200 && res.body.status === 'ready';
        return {
          toolName: 'get_analytics_snapshot',
          success: res.httpStatus === 200 || res.httpStatus === 202,
          compactSummary: ready ? `[快照 ${String(res.body.snapshotId || '')}]` : `[快照构建中]`,
          directReply: ready
            ? '已读取预计算统计结果。'
            : String(res.body.message || '统计结果正在后台构建中，请稍后刷新查看。'),
          needsLlmSynthesis: ready,
          llmPayload: res.body,
        };
      }

      case 'submit_user_feedback':
        return await toolSubmitUserFeedback(env, args, rawUserInput);

      case 'export_report':
        return await toolExportReport(env, args, ct);

      default:
        return {
          toolName,
          success: false,
          compactSummary: `[未知操作: ${toolName}]`,
          directReply: `暂不支持该操作。`,
          llmPayload: { error: `unknown_tool:${toolName}` },
        };
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : '执行异常';
    return {
      toolName,
      success: false,
      compactSummary: `[${toolName} 失败]`,
      directReply: `执行遇到问题（${msg.slice(0, 60)}），请重试。`,
      llmPayload: { error: msg },
    };
  }
}



// Verify against the persisted row. Never replay a write whose outcome is uncertain.
export async function executeAgentTool(...params: Parameters<typeof dispatch>): Promise<ToolExecutionResult> {
  const result = await dispatch(...params);
  if (!result.success || result.needConfirmation) return result;
  const [name, , env] = params;
  const data = result.llmPayload;
  const deleted = data.deletedId != null;
  const id = Number(data.deletedId ?? data.id);
  const db = env.DB;
  async function exists(sql: string, ...args: unknown[]) {
    return Boolean(await db.prepare(sql).bind(...args).first());
  }
  async function verify() {
    switch (name) {
      case 'add_bill':
      case 'update_bill':
        return exists("SELECT id FROM bills WHERE id=? AND status!='deleted' AND version=? AND amount IS ?",
          id, data.version, name === 'add_bill' ? data.amount : data.nextAmount);
      case 'delete_bill':
        return exists("SELECT id FROM bills WHERE id=? AND status='deleted'", id);
      case 'add_note':
      case 'update_note_or_reminder':
        if (data.todoId) return exists('SELECT id FROM todos WHERE id=? AND is_deleted=0 AND todo_date=?', data.todoId, data.targetTodoDate);
        return exists('SELECT id FROM notes WHERE id=? AND is_deleted=0 AND target_date=? AND content=?',
          id, data.nextDate ?? data.targetDate, data.nextContent ?? data.content);
      case 'delete_note_or_reminder':
        return exists('SELECT id FROM notes WHERE id=? AND is_deleted=1', id);
      case 'add_reminder':
        return exists('SELECT id FROM todos WHERE id=? AND is_deleted=0 AND remind_at=?', id, data.remindAt);
      case 'add_todos':
      case 'toggle_todos': {
        const items = (data.created ?? data.updated) as { id: number; status: string }[];
        const rows = await db.prepare('SELECT id,status FROM todos WHERE is_deleted=0 AND id IN (SELECT value FROM json_each(?))')
          .bind(JSON.stringify(items.map(t => t.id))).all<{ id: number; status: string }>();
        return items.length > 0 && items.every(t => rows.results.some(r => r.id === t.id && r.status === t.status));
      }
      case 'update_or_delete_todo':
        if (data.postponedCount != null) return !await exists("SELECT id FROM todos WHERE is_deleted=0 AND status='pending' AND todo_date<? LIMIT 1", params[3].date);
        return deleted ? exists('SELECT id FROM todos WHERE id=? AND is_deleted=1', id)
          : exists('SELECT id FROM todos WHERE id=? AND is_deleted=0 AND title=? AND todo_date=?', id, data.nextTitle, data.nextDate);
      case 'create_task_card':
      case 'update_or_archive_task_card':
        return exists('SELECT id FROM task_cards WHERE id=? AND is_deleted=? AND (? IS NULL OR status=?)', id, deleted ? 1 : 0, data.status ?? null, data.status ?? null);
      case 'checkin_task_card':
        return exists('SELECT id FROM task_checkins WHERE id=? AND task_card_id=? AND is_deleted=?', data.checkinId, data.taskCardId, data.removed ? 1 : 0);
      case 'submit_user_feedback':
        return exists('SELECT id FROM user_feedback WHERE id=?', id);
      default: return true;
    }
  }
  if (await verify().catch(() => false)) return result;
  return { toolName: name, success: false, needConfirmation: true, compactSummary: '[写入待核对]',
    directReply: '暂时无法核实保存结果，请先核对记录，避免重复添加。', llmPayload: { error: 'unverified' } };
}
