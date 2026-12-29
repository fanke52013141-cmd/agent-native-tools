import { ClientTimeInfo, Env, ToolExecutionResult } from '../../types';
import { toolAddBill, toolDeleteBill, toolQueryBillsStats, toolUpdateBill } from './bills';
import { toolExportReport } from './exportAndLearn';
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
        return await toolSearchRecords(env, args, ct);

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
