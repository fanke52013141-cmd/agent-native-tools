import { getTaskCardStats } from '../../services/stats';
import { ClientTimeInfo, Env, ToolExecutionResult } from '../../types';
import { formatTagsInline, normalizeTags, parseTags } from '../../utils/tags';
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
  const name = String(args.name || '').trim().slice(0, 40);
  const description = String(args.description || '').trim().slice(0, 200);
  const cycleType: 'daily' | 'weekly' | 'monthly' =
    args.cycle_type === 'daily' || args.cycle_type === 'monthly' ? args.cycle_type : 'weekly';
  const targetCount = Math.max(1, Math.min(99, Math.round(Number(args.target_count || 1))));
  const checkinToday = args.checkin_today === true;

  if (!name) {
    return {
      toolName: 'create_task_card',
      success: false,
      compactSummary: '[创建任务卡失败: 缺名称]',
      directReply: '请告诉我任务卡的名称和周期（例如“建个每周健身3次的任务”）。',
      llmPayload: { error: 'missing_name' },
    };
  }

  const tags = normalizeTags(args.tags, [name.slice(0, 6), '习惯']);

  const ins = await env.DB.prepare(
    `INSERT INTO task_cards (name, description, cycle_type, target_count, status, tags, raw_input)
     VALUES (?, ?, ?, ?, 'active', ?, ?)`,
  )
    .bind(name, description, cycleType, targetCount, tags, (rawInput || name).slice(0, 200))
    .run();
  const id = Number(ins.meta.last_row_id);
  const ruleLabel = `${cycleZh(cycleType)} ${targetCount} 次`;
  const tagText = formatTagsInline(tags);

  let doneCount = 0;
  if (checkinToday && ct) {
    const cycleKey = getTaskCycleKey(cycleType, ct.date);
    await env.DB.prepare(
      `INSERT INTO task_checkins (task_card_id, checkin_date, cycle_key, note) VALUES (?, ?, ?, '')`,
    )
      .bind(id, ct.date, cycleKey)
      .run();
    doneCount = 1;
  }

  const achieved = doneCount >= targetCount;

  return {
    toolName: 'create_task_card',
    success: true,
    cards: [
      {
        type: checkinToday ? 'checkin' : 'task_card',
        title: name,
        subtitle: `${ruleLabel}${description ? ` · ${description}` : ''}`,
        statusTag: achieved ? '已达标' : `${doneCount} / ${targetCount}`,
        badgeColor: achieved ? 'emerald' : 'amber',
        data: { id, shortId: `T${id}`, name, description, cycleType, targetCount, status: 'active', done: doneCount, tags: parseTags(tags) },
      },
    ],
    compactSummary: checkinToday
      ? `[新建任务卡 T${id}: ${name} (${ruleLabel}) 并完成今日打卡 ${doneCount}/${targetCount}]`
      : `[新建任务卡 T${id}: ${name} (${ruleLabel})]`,
    directReply: checkinToday
      ? `任务卡已创建：【${name}】（${ruleLabel}），并已完成今日打卡（${doneCount}/${targetCount}）${tagText ? `（${tagText}）` : ''}。`
      : `任务卡已创建：【${name}】（${ruleLabel}）${tagText ? `（${tagText}）` : ''}。`,
    llmPayload: { id, name, description, cycleType, targetCount, doneCount, tags: parseTags(tags) },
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
      directReply: '没找到对应的任务卡，请确认任务名称。',
      llmPayload: { error: 'task_not_found' },
    };
  }

  const action = args.action === 'undo' ? 'undo' : 'checkin';
  if (action === 'checkin' && card.status === 'archived') {
    return {
      toolName: 'checkin_task_card',
      success: false,
      compactSummary: `[打卡失败: 任务卡 T${card.id} 已归档]`,
      directReply: `任务卡【${card.name}】已归档，如需继续打卡请先恢复它。`,
      llmPayload: { error: 'task_archived', id: card.id, name: card.name },
    };
  }

  const explicitDate = typeof args.checkin_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.checkin_date) ? args.checkin_date : '';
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

    await env.DB.prepare(`UPDATE task_checkins SET is_deleted = 1 WHERE id = ?`).bind(latest.id).run();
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
          subtitle: `${latest.checkin_date} · 进度 ${done} / ${card.target_count}`,
          statusTag: '已撤销',
          badgeColor: 'slate',
          data: { taskCardId: card.id, done, target: card.target_count },
        },
      ],
      compactSummary: `[撤销打卡 T${card.id} ${card.name}(${latest.checkin_date}): ${done}/${card.target_count}]`,
      directReply: `已撤销【${card.name}】${latest.checkin_date} 的一次打卡，进度 ${done}/${card.target_count}。`,
      llmPayload: { taskCardId: card.id, done, target: card.target_count },
    };
  }

  const cycleKey = getTaskCycleKey(card.cycle_type, checkinDate);
  const note = String(args.note || '').trim().slice(0, 120);
  await env.DB.prepare(
    `INSERT INTO task_checkins (task_card_id, checkin_date, cycle_key, note) VALUES (?, ?, ?, ?)`,
  )
    .bind(card.id, checkinDate, cycleKey, note)
    .run();

  const cntRow = await env.DB.prepare(
    `SELECT COUNT(*) AS cnt FROM task_checkins WHERE task_card_id = ? AND cycle_key = ? AND is_deleted = 0`,
  )
    .bind(card.id, cycleKey)
    .first<{ cnt: number }>();
  const done = Number(cntRow?.cnt || 0);
  const achieved = done >= card.target_count;

  return {
    toolName: 'checkin_task_card',
    success: true,
    cards: [
      {
        type: 'checkin',
        title: card.name,
        subtitle: `${checkinDate} · ${cycleZh(card.cycle_type)} ${done}/${card.target_count}${note ? ` · ${note}` : ''}`,
        statusTag: achieved ? '已达标' : `${done} / ${card.target_count}`,
        badgeColor: achieved ? 'emerald' : 'amber',
        data: { taskCardId: card.id, name: card.name, done, target: card.target_count, achieved, checkinDate },
      },
    ],
    compactSummary: `[打卡 T${card.id} ${card.name}: ${done}/${card.target_count}${achieved ? '(已达标)' : ''}]`,
    directReply: achieved
      ? `【${card.name}】打卡成功，本周期已达标（${done}/${card.target_count}）！`
      : `【${card.name}】已打卡 +1，当前进度 ${done}/${card.target_count}。`,
    llmPayload: { taskCardId: card.id, name: card.name, done, target: card.target_count, achieved },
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
      directReply: '没找到对应的任务卡。',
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

    await env.DB.batch([
      env.DB.prepare(`UPDATE task_cards SET is_deleted = 1, updated_at = datetime('now') WHERE id = ?`).bind(card.id),
      env.DB.prepare(`UPDATE task_checkins SET is_deleted = 1 WHERE task_card_id = ?`).bind(card.id),
      env.DB.prepare(`DELETE FROM pending_confirmations WHERE action_key = ?`).bind(confirmKey),
    ]);
    return {
      toolName: 'update_or_archive_task_card',
      success: true,
      compactSummary: `[已删除任务卡 T${card.id} ${card.name}]`,
      directReply: `已删除任务卡【${card.name}】及打卡记录。`,
      llmPayload: { deletedId: card.id },
    };
  }

  if (action === 'archive' || action === 'restore') {
    const nextStatus = action === 'archive' ? 'archived' : 'active';
    await env.DB.prepare(`UPDATE task_cards SET status = ?, updated_at = datetime('now') WHERE id = ?`).bind(nextStatus, card.id).run();
    return {
      toolName: 'update_or_archive_task_card',
      success: true,
      compactSummary: `[任务卡 T${card.id} ${action === 'archive' ? '已归档' : '已恢复'}]`,
      directReply: action === 'archive' ? `已归档【${card.name}】，历史记录已保留。` : `已恢复【${card.name}】。`,
      llmPayload: { id: card.id, status: nextStatus },
    };
  }

  const nextName = args.new_name ? String(args.new_name).trim().slice(0, 40) : card.name;
  const nextDesc = args.description !== undefined ? String(args.description).trim().slice(0, 200) : card.description;
  const nextCycle =
    args.cycle_type === 'daily' || args.cycle_type === 'weekly' || args.cycle_type === 'monthly'
      ? args.cycle_type
      : card.cycle_type;
  const nextTarget = args.target_count ? Math.max(1, Math.min(99, Math.round(Number(args.target_count)))) : card.target_count;

  await env.DB.prepare(
    `UPDATE task_cards SET name = ?, description = ?, cycle_type = ?, target_count = ?, updated_at = datetime('now') WHERE id = ?`,
  )
    .bind(nextName, nextDesc, nextCycle, nextTarget, card.id)
    .run();

  await recordNegativeFeedback({
    db: env.DB,
    entityType: 'task',
    entityId: card.id,
    rawInput: card.raw_input || card.name,
    aiOutput: `${card.name} ${cycleZh(card.cycle_type)}${card.target_count}次`,
    userCorrected: `${nextName} ${cycleZh(nextCycle)}${nextTarget}次`,
    createdAtUtc: card.created_at,
    today: ct?.date,
  });

  return {
    toolName: 'update_or_archive_task_card',
    success: true,
    cards: [
      {
        type: 'task_card',
        title: nextName,
        subtitle: `${cycleZh(nextCycle)} ${nextTarget} 次${nextDesc ? ` · ${nextDesc}` : ''}`,
        statusTag: '已更新',
        badgeColor: 'emerald',
        data: { id: card.id, name: nextName, description: nextDesc, cycleType: nextCycle, targetCount: nextTarget, status: card.status },
      },
    ],
    compactSummary: `[改任务卡 T${card.id}: ${nextName} ${cycleZh(nextCycle)}${nextTarget}次]`,
    directReply: `已更新任务卡：【${nextName}】（${cycleZh(nextCycle)} ${nextTarget} 次）。`,
    llmPayload: { id: card.id, nextName, nextDesc, nextCycle, nextTarget },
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
        title: `${range.label} 任务统计`,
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
    directReply: `${range.label}活跃任务 ${stats.activeCount} 项，打卡 ${stats.totalPeriodCheckins} 次，综合完成率 ${stats.overallCompletionRate.toFixed(1)}%。`,
    needsLlmSynthesis: true,
    llmPayload: {
      period: range.label,
      activeCount: stats.activeCount,
      totalPeriodCheckins: stats.totalPeriodCheckins,
      overallCompletionRate: stats.overallCompletionRate,
      cards: stats.cards.map((c) => ({
        id: `T${c.id}`,
        name: c.name,
        status: c.status,
        cycle: `${cycleZh(c.cycleType)}${c.targetCount}次`,
        currentProgress: `${c.currentCycleDone}/${c.targetCount}`,
        periodProgress: `${c.periodCheckins}/${c.periodTarget}`,
        rate: `${c.completionRate.toFixed(1)}%`,
      })),
    },
  };
}
