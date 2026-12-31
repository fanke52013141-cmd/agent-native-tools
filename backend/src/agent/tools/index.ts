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

export async function executeAgentTool(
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
          if (typeof res.body.jobId === 'string') {
            await env.DB.prepare(
              `UPDATE bi_job SET status = 'done', error_message = NULL, updated_at = datetime('now') WHERE job_id = ?`,
            )
              .bind(res.body.jobId)
              .run();
          }
          res = await readAnalyticsSnapshot(env.DB, queryInput);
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
