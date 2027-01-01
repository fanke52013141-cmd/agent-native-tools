import { undoTaskCheckin } from '../../services/domain';
import {
  resolveTaskRuleForDate,
  checkinTaskCardRecord,
  createTaskCardRecord,
  softDeleteTaskCard,
  updateTaskCardRecord,
} from '../../services/domain';
import { getTaskCardStats } from '../../services/stats';
import { ClientTimeInfo, Env, ToolExecutionResult } from '../../types';
import { formatTagsInline, parseTags } from '../../utils/tags';
import { getTaskCycleKey, resolvePeriodRange } from '../../utils/time';
import { recordNegativeFeedback } from '../optimizer';

function cycleZh(cycleType: string): string {
  if (cycleType === 'daily') return '每天';
  if (cycleType === 'weekly') return '每周';
  return '每月';
}

async function findTaskCard(
  db: D1Database,
  id?: number,
  name?: string,
  activeOnly = false,
): Promise<{
  id: number;
  name: string;
  description: string;
  cycle_type: 'daily' | 'weekly' | 'monthly';
  target_count: number;
  status: string;
  raw_input: string;
  created_at: string;
} | null> {
  const statusCond = activeOnly ? ` AND status = 'active'` : '';
  if (id && id > 0) {
    return db
      .prepare(`SELECT id, name, description, cycle_type, target_count, status, raw_input, created_at FROM task_cards WHERE id = ? AND is_deleted = 0${statusCond}`)
      .bind(id)
      .first();
  }
  if (name && name.trim()) {
    return db
      .prepare(
        `SELECT id, name, description, cycle_type, target_count, status, raw_input, created_at
         FROM task_cards WHERE is_deleted = 0${statusCond} AND name LIKE ? ORDER BY status ASC, id DESC LIMIT 1`,
      )
      .bind(`%${name.trim()}%`)
      .first();
  }
  return null;
}

export async function toolCreateTaskCard(
  env: Env,
  args: Record<string, unknown>,
  ct?: ClientTimeInfo,
  rawInput = '',
): Promise<ToolExecutionResult> {
  const createdDate = ct?.date || new Date().toISOString().slice(0, 10);
  const res = await createTaskCardRecord(env.DB, {
    actionId: typeof args._actionId === 'string' ? args._actionId : undefined,
    name: String(args.name || ''),
    description: String(args.description || ''),
    cycleType: String(args.cycle_type || ''),
    targetCount: args.target_count,
    createdDate,
    startDate: typeof args.start_date === 'string' ? args.start_date : null,
    endDate: typeof args.end_date === 'string' ? args.end_date : null,
    tags: args.tags,
    rawInput,
  });

  if (!res.ok || !res.data) {
    return {
      toolName: 'create_task_card',
      success: false,
      compactSummary: `[创建任务卡失败: ${res.errorCode || 'invalid'}]`,
      directReply: res.message || '请告诉我要创建的习惯名称与周期（每天/每周/每月）。',
      llmPayload: { error: res.errorCode || 'invalid_task', message: res.message },
    };
  }

  const card = res.data;
  const ruleLabel = `${cycleZh(card.cycle_type)} ${card.target_count} 次`;
  const spanLabel = card.start_date || card.end_date ? `周期 ${card.start_date || createdDate} ~ ${card.end_date || '长期'}` : '';
  const tagText = formatTagsInline(card.tags);
  const checkinToday = args.checkin_today === true;

  let doneCount = 0;
  if (checkinToday && ct) {
    const hit = await checkinTaskCardRecord(env.DB, {
      taskCardId: card.id,
      checkinDate: ct.date,
      today: ct.date,
      actionId: typeof args._actionId === 'string' ? `${args._actionId}:checkin` : undefined,
    });
    if (hit.ok && hit.data) doneCount = hit.data.done;
  }

  const achieved = doneCount >= card.target_count;

  return {
    toolName: 'create_task_card',
    success: true,
    cards: [
      {
        type: checkinToday ? 'checkin' : 'task_card',
        title: card.name,
        subtitle: [ruleLabel, spanLabel, card.description].filter(Boolean).join(' · '),
        statusTag: achieved ? '已达标' : `${doneCount} / ${card.target_count}`,
        badgeColor: achieved ? 'emerald' : 'amber',
        data: { id: card.id, shortId: `T${card.id}`, version: card.version, name: card.name, description: card.description, cycleType: card.cycle_type, targetCount: card.target_count, startDate: card.start_date, endDate: card.end_date, status: 'active', done: doneCount, tags: parseTags(card.tags) },
      },
    ],
    compactSummary: checkinToday
      ? `[新建任务卡 T${card.id}: ${card.name} (${ruleLabel}${spanLabel ? ' ' + spanLabel : ''}) 并完成今日打卡 ${doneCount}/${card.target_count}]`
      : `[新建任务卡 T${card.id}: ${card.name} (${ruleLabel}${spanLabel ? ' ' + spanLabel : ''})]`,
    directReply: checkinToday
      ? `习惯已创建：【${card.name}】（${ruleLabel}${spanLabel ? `，${spanLabel}` : ''}），并已完成今日打卡（${doneCount}/${card.target_count}）${tagText ? `（${tagText}）` : ''}。`
      : `习惯已创建：【${card.name}】（${ruleLabel}${spanLabel ? `，${spanLabel}` : ''}）${tagText ? `（${tagText}）` : ''}。`,
    llmPayload: { id: card.id, name: card.name, description: card.description, cycleType: card.cycle_type, targetCount: card.target_count, startDate: card.start_date, endDate: card.end_date, doneCount, tags: parseTags(card.tags) },
  };
}

export async function toolCheckinTaskCard(
  env: Env,
  args: Record<string, unknown>,
  ct: ClientTimeInfo,
): Promise<ToolExecutionResult> {
  const card = await findTaskCard(
    env.DB,
    args.task_card_id ? Number(args.task_card_id) : undefined,
    args.task_name ? String(args.task_name) : undefined,
    false,
  );

  if (!card) {
    return {
      toolName: 'checkin_task_card',
      success: false,
      compactSummary: '[任务打卡失败: 未找到任务卡]',
      directReply: '没找到对应的习惯，请确认习惯名称。',
      llmPayload: { error: 'task_not_found' },
    };
  }

  const action = args.action === 'undo' ? 'undo' : 'checkin';
  if (action === 'checkin' && card.status === 'archived') {
    return {
      toolName: 'checkin_task_card',
      success: false,
      compactSummary: `[打卡失败: 任务卡 T${card.id} 已归档]`,
      directReply: `习惯【${card.name}】已归档，如需继续打卡请先恢复它。`,
      llmPayload: { error: 'task_archived', id: card.id, name: card.name },
    };
  }

  const explicitDate = typeof args.checkin_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.checkin_date) ? args.checkin_date : '';
  if (args.checkin_date && !explicitDate) {
    return { toolName:'checkin_task_card', success:false, compactSummary:'[打卡日期无效]', directReply:'请使用有效的打卡日期。', llmPayload:{error:'invalid_date'} };
  }
  const checkinDate = explicitDate || ct.date;

  if (action === 'undo') {
    // 优先撤指定日期或今日打卡；若未指定日期且今日无记录，则撤该卡最近 1 条打卡（兼容刚补卡昨日又撤销）
    let latest = await env.DB.prepare(
      `SELECT id, checkin_date, cycle_key FROM task_checkins
       WHERE task_card_id = ? AND checkin_date = ? AND is_deleted = 0
       ORDER BY id DESC LIMIT 1`,
    )
      .bind(card.id, checkinDate)
      .first<{ id: number; checkin_date: string; cycle_key: string }>();

    if (!latest && !explicitDate) {
      latest = await env.DB.prepare(
        `SELECT id, checkin_date, cycle_key FROM task_checkins
         WHERE task_card_id = ? AND is_deleted = 0
         ORDER BY id DESC LIMIT 1`,
      )
        .bind(card.id)
        .first<{ id: number; checkin_date: string; cycle_key: string }>();
    }

    if (!latest) {
      return {
        toolName: 'checkin_task_card',
        success: false,
        compactSummary: `[撤销打卡失败: T${card.id} 无记录]`,
        directReply: `【${card.name}】没有可撤销的打卡记录。`,
        llmPayload: { error: 'no_checkin_to_undo' },
      };
    }

    const historical = await resolveTaskRuleForDate(env.DB, card, latest.checkin_date);
    if (!await undoTaskCheckin(env.DB,card.id,latest.id)) {
      return {toolName:'checkin_task_card',success:false,compactSummary:'[已撤销]',directReply:'这条打卡已撤销。',llmPayload:{error:'already_removed'}};
    }
    const cntRow = await env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM task_checkins WHERE task_card_id = ? AND cycle_key = ? AND is_deleted = 0`,
    )
      .bind(card.id, latest.cycle_key)
      .first<{ cnt: number }>();
    const done = Number(cntRow?.cnt || 0);

    return {
      toolName: 'checkin_task_card',
      success: true,
      cards: [
        {
          type: 'checkin',
          title: `已撤销打卡：${card.name}`,
          subtitle: `${latest.checkin_date} · 进度 ${done} / ${historical.targetCount}`,
          statusTag: '已撤销',
          badgeColor: 'slate',
          data: { taskCardId: card.id, done, target: historical.targetCount },
        },
      ],
      compactSummary: `[撤销打卡 T${card.id} ${card.name}(${latest.checkin_date}): ${done}/${historical.targetCount}]`,
      directReply: `已撤销【${card.name}】${latest.checkin_date} 的一次打卡，进度 ${done}/${historical.targetCount}。`,
      llmPayload: { taskCardId: card.id, checkinId: latest.id, removed: true, done, target: historical.targetCount },
    };
  }

  const hitRes = await checkinTaskCardRecord(env.DB, {
    taskCardId: card.id,
    checkinDate,
    today: ct.date,
    note: String(args.note || ''),
    actionId: typeof args._actionId === 'string' ? args._actionId : undefined,
  });

  if (!hitRes.ok || !hitRes.data) {
    return {
      toolName: 'checkin_task_card',
      success: false,
      compactSummary: `[打卡失败: ${hitRes.errorCode || 'failed'}]`,
      directReply: hitRes.message || '打卡失败，请重试。',
      llmPayload: { error: hitRes.errorCode || 'checkin_failed' },
    };
  }

  const { done, target, achieved } = hitRes.data;
  const note = String(args.note || '').trim().slice(0, 120);

  return {
    toolName: 'checkin_task_card',
    success: true,
    cards: [
      {
        type: 'checkin',
        title: card.name,
        subtitle: `${checkinDate} · ${cycleZh(hitRes.data.cycleKey.startsWith('D:') ? 'daily' : hitRes.data.cycleKey.startsWith('W:') ? 'weekly' : 'monthly')} ${done}/${target}${note ? ` · ${note}` : ''}`,
        statusTag: achieved ? '已达标' : `${done} / ${target}`,
        badgeColor: achieved ? 'emerald' : 'amber',
        data: { taskCardId: card.id, name: card.name, done, target, achieved, checkinDate },
      },
    ],
    compactSummary: `[打卡 T${card.id} ${card.name}: ${done}/${target}${achieved ? '(已达标)' : ''}]`,
    directReply: achieved
      ? `【${card.name}】打卡成功，本周期已达标（${done}/${target}）！`
      : `【${card.name}】已打卡 +1，当前进度 ${done}/${target}。`,
    llmPayload: { taskCardId: card.id, checkinId: hitRes.data.checkinId, name: card.name, done, target, achieved },
  };
}

export async function toolUpdateOrArchiveTaskCard(env: Env, args: Record<string, unknown>, ct?: ClientTimeInfo): Promise<ToolExecutionResult> {
  const action = String(args.action || 'update');
  const card = await findTaskCard(
    env.DB,
    args.task_card_id ? Number(args.task_card_id) : undefined,
    args.task_name ? String(args.task_name) : undefined,
  );

  if (!card) {
    return {
      toolName: 'update_or_archive_task_card',
      success: false,
      compactSummary: '[任务卡维护失败: 未找到]',
      directReply: '没找到对应的习惯。',
      llmPayload: { error: 'task_not_found' },
    };
  }

  if (action === 'delete') {
    const confirmKey = `delete_task:${card.id}`;
    const pending = await env.DB.prepare(
      `SELECT action_key FROM pending_confirmations WHERE action_key = ? AND expires_at > datetime('now')`,
    )
      .bind(confirmKey)
      .first<{ action_key: string }>();

    // 服务端强制校验：必须先有过待确认记录且用户再次确认才允许真正删除，防模型自作主张传 confirmed=true！
    if (!args.confirmed || !pending) {
      await env.DB.prepare(
        `INSERT OR REPLACE INTO pending_confirmations (action_key, expires_at) VALUES (?, datetime('now', '+5 minutes'))`,
      )
        .bind(confirmKey)
        .run();
      return {
        toolName: 'update_or_archive_task_card',
        success: false,
        needConfirmation: true,
        compactSummary: `[等待确认删除任务卡 T${card.id} ${card.name}]`,
        directReply: `删除【${card.name}】会同时移除它的历史打卡记录，确认要删除吗？回复“确认删除”即可执行（也可以说“归档”保留记录）。`,
        llmPayload: { needConfirmation: true, id: card.id, name: card.name },
      };
    }

    await softDeleteTaskCard(env.DB, card.id);
    await env.DB.prepare(`DELETE FROM pending_confirmations WHERE action_key = ?`).bind(confirmKey).run();
    return {
      toolName: 'update_or_archive_task_card',
      success: true,
      compactSummary: `[已删除任务卡 T${card.id} ${card.name}]`,
      directReply: `已删除习惯【${card.name}】及打卡记录。`,
      llmPayload: { deletedId: card.id },
    };
  }

  if (action === 'archive' || action === 'restore') {
    const nextStatus = action === 'archive' ? 'archived' : 'active';
    await updateTaskCardRecord(env.DB, {
      id: card.id,
      today: ct?.date || new Date().toISOString().slice(0, 10),
      status: nextStatus,
    });
    return {
      toolName: 'update_or_archive_task_card',
      success: true,
      compactSummary: `[任务卡 T${card.id} ${action === 'archive' ? '已归档' : '已恢复'}]`,
      directReply: action === 'archive' ? `已归档【${card.name}】，历史记录已保留。` : `已恢复【${card.name}】。`,
      llmPayload: { id: card.id, status: nextStatus },
    };
  }

  const updRes = await updateTaskCardRecord(env.DB, {
    id: card.id,
    actionId: typeof args._actionId === 'string' ? args._actionId : undefined,
    today: ct?.date || new Date().toISOString().slice(0, 10),
    name: args.new_name ? String(args.new_name) : undefined,
    description: args.description !== undefined ? String(args.description) : undefined,
    cycleType: args.cycle_type !== undefined ? String(args.cycle_type) : undefined,
    targetCount: args.target_count !== undefined ? args.target_count : undefined,
    startDate: args.start_date !== undefined ? (args.start_date ? String(args.start_date) : null) : undefined,
    endDate: args.end_date !== undefined ? (args.end_date ? String(args.end_date) : null) : undefined,
  });

  if (!updRes.ok || !updRes.data) {
    return {
      toolName: 'update_or_archive_task_card',
      success: false,
      compactSummary: `[改任务卡失败: ${updRes.errorCode || 'invalid'}]`,
      directReply: updRes.message || '修改习惯失败。',
      llmPayload: { error: updRes.errorCode || 'update_failed', message: updRes.message },
    };
  }

  const next = updRes.data;
  await recordNegativeFeedback({
    db: env.DB,
    entityType: 'task',
    entityId: card.id,
    rawInput: card.raw_input || card.name,
    aiOutput: `${card.name} ${cycleZh(card.cycle_type)}${card.target_count}次`,
    userCorrected: `${next.name} ${cycleZh(next.cycle_type)}${next.target_count}次`,
    createdAtUtc: card.created_at,
    today: ct?.date,
  });

  return {
    toolName: 'update_or_archive_task_card',
    success: true,
    cards: [
      {
        type: 'task_card',
        title: next.name,
        subtitle: [
          `${cycleZh(next.cycle_type)} ${next.target_count} 次（自 ${next.effectiveFrom} 生效）`,
          next.start_date || next.end_date ? `周期 ${next.start_date || '开始'} ~ ${next.end_date || '长期'}` : '',
          next.description,
        ]
          .filter(Boolean)
          .join(' · '),
        statusTag: '已更新',
        badgeColor: 'emerald',
        data: { id: card.id, version: next.version, name: next.name, description: next.description, cycleType: next.cycle_type, targetCount: next.target_count, startDate: next.start_date, endDate: next.end_date, status: next.status, effectiveFrom: next.effectiveFrom },
      },
    ],
    compactSummary: `[改任务卡 T${card.id}: ${next.name} ${cycleZh(next.cycle_type)}${next.target_count}次]`,
    directReply: `已更新习惯：【${next.name}】（${cycleZh(next.cycle_type)} ${next.target_count} 次，下周期 ${next.effectiveFrom} 起生效，历史周期保持原目标）。`,
    llmPayload: { id: card.id, nextName: next.name, nextDesc: next.description, nextCycle: next.cycle_type, nextTarget: next.target_count, effectiveFrom: next.effectiveFrom },
  };
}

export async function toolQueryTaskCardsStats(
  env: Env,
  args: Record<string, unknown>,
  ct: ClientTimeInfo,
): Promise<ToolExecutionResult> {
  const range = resolvePeriodRange(
    args.period ? String(args.period) : 'month',
    ct.date,
    args.start_date ? String(args.start_date) : undefined,
    args.end_date ? String(args.end_date) : undefined,
  );
  const stats = await getTaskCardStats(env.DB, range.start, range.end, ct.date);

  return {
    toolName: 'query_task_cards_stats',
    success: true,
    cards: [
      {
        type: 'stats',
        title: `${range.label} 习惯统计`,
        subtitle: `活跃 ${stats.activeCount} 项 · 打卡 ${stats.totalPeriodCheckins} 次`,
        statusTag: `${stats.overallCompletionRate.toFixed(1)}%`,
        badgeColor: stats.overallCompletionRate >= 80 ? 'emerald' : 'amber',
        data: {
          periodLabel: range.label,
          activeCount: stats.activeCount,
          totalPeriodCheckins: stats.totalPeriodCheckins,
          overallCompletionRate: stats.overallCompletionRate,
        },
      },
    ],
    compactSummary: `[查任务 ${range.label}: 活跃${stats.activeCount}, 打卡${stats.totalPeriodCheckins}次, 完成率${stats.overallCompletionRate.toFixed(1)}%]`,
    directReply: `${range.label}进行中习惯 ${stats.activeCount} 个，打卡 ${stats.totalPeriodCheckins} 次，综合完成率 ${stats.overallCompletionRate.toFixed(1)}%。`,
    needsLlmSynthesis: true,
    llmPayload: {
      period: range.label,
      activeCount: stats.activeCount,
      totalPeriodCheckins: stats.totalPeriodCheckins,
      overallCompletionRate: stats.overallCompletionRate,
      cards: stats.cards.map((c) => ({
        id: `T${c.id}`,
        name: c.name,
        description: c.description,
        status: c.status,
        cycle: `${cycleZh(c.cycleType)}${c.targetCount}次`,
        startDate: c.startDate,
        endDate: c.endDate,
        finalRate: c.finalRate,
        resultLabel: c.resultLabel,
        currentProgress: `${c.currentCycleDone}/${c.targetCount}`,
        periodProgress: `${c.periodCheckins}/${c.periodTarget}`,
        rate: `${c.completionRate.toFixed(1)}%`,
      })),
    },
  };
}
