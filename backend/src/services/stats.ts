import { billFenOf, isBillConfirmed, pct, cappedCount, noteCharacters } from './metrics';
import {
  daysBetweenInclusive,
  enumerateCycleKeys,
  getMonthBounds,
  getTaskCycleKey,
  getWeekBounds,
  toShanghaiDateStr,
} from '../utils/time';

export interface BillRow {
  id: number;
  flow_type: 'expense' | 'income';
  major_category: string;
  minor_category: string;
  amount: number | null;
  status: 'confirmed' | 'pending_amount' | 'deleted';
  bill_date: string;
  note: string;
  tags?: string;
  raw_input: string;
  created_at: string;
}

export interface MinorStat {
  minorCategory: string;
  amount: number;
  count: number;
  ratioOfMajor: number;
  ratioOfTotal: number;
}

export interface MajorStat {
  majorCategory: string;
  amount: number;
  count: number;
  ratio: number;
  minors: MinorStat[];
}

export interface BillStatsSummary {
  flowType: 'expense' | 'income';
  start: string;
  end: string;
  totalAmount: number;
  totalCount: number;
  pendingAmountCount: number;
  pendingItems: BillRow[];
  dailyAverage: number;
  majors: MajorStat[];
  items: BillRow[];
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export async function getBillStats(
  db: D1Database,
  start: string,
  end: string,
  flowType: 'expense' | 'income' = 'expense',
  today?: string,
  filterMajor?: string,
  filterMinor?: string,
): Promise<BillStatsSummary> {
  let sql = `
    SELECT id, flow_type, major_category, minor_category, amount, amount_fen, status, bill_date, note, tags, raw_input, created_at
    FROM bills
    WHERE status != 'deleted'
      AND flow_type = ?
      AND bill_date >= ?
      AND bill_date <= ?
  `;
  const binds: unknown[] = [flowType, start, end];
  if (filterMajor) {
    sql += ` AND major_category = ?`;
    binds.push(filterMajor);
  }
  if (filterMinor) {
    sql += ` AND minor_category = ?`;
    binds.push(filterMinor);
  }
  sql += ` ORDER BY bill_date DESC, id DESC`;

  const res = await db.prepare(sql).bind(...binds).all<BillRow>();
  const items = res.results || [];

  let totalAmount = 0;
  let totalCount = 0;
  const pendingItems: BillRow[] = [];

  const majorMap = new Map<
    string,
    { amount: number; count: number; minors: Map<string, { amount: number; count: number }> }
  >();

  for (const row of items) {
    if (!isBillConfirmed(row)) {
      pendingItems.push(row);
      continue;
    }
    const amt = billFenOf(row) / 100;
    row.amount = amt;
    totalAmount += amt;
    totalCount += 1;

    const maj = row.major_category || '其他';
    const min = row.minor_category || '未细分';
    let majEntry = majorMap.get(maj);
    if (!majEntry) {
      majEntry = { amount: 0, count: 0, minors: new Map() };
      majorMap.set(maj, majEntry);
    }
    majEntry.amount += amt;
    majEntry.count += 1;

    let minEntry = majEntry.minors.get(min);
    if (!minEntry) {
      minEntry = { amount: 0, count: 0 };
      majEntry.minors.set(min, minEntry);
    }
    minEntry.amount += amt;
    minEntry.count += 1;
  }

  totalAmount = round2(totalAmount);

  const majors: MajorStat[] = Array.from(majorMap.entries())
    .map(([majorCategory, m]) => {
      const mAmt = round2(m.amount);
      const minors: MinorStat[] = Array.from(m.minors.entries())
        .map(([minorCategory, sub]) => {
          const sAmt = round2(sub.amount);
          return {
            minorCategory,
            amount: sAmt,
            count: sub.count,
            ratioOfMajor: pct(sAmt, mAmt),
            ratioOfTotal: pct(sAmt, totalAmount),
          };
        })
        .sort((a, b) => b.amount - a.amount || b.count - a.count);

      return {
        majorCategory,
        amount: mAmt,
        count: m.count,
        ratio: pct(mAmt, totalAmount),
        minors,
      };
    })
    .sort((a, b) => b.amount - a.amount || b.count - a.count);

  const effectiveEnd = today && today < end && today >= start ? today : end;
  const days = daysBetweenInclusive(start, effectiveEnd);
  const dailyAverage = totalCount > 0 ? round2(totalAmount / days) : 0;

  return {
    flowType,
    start,
    end,
    totalAmount,
    totalCount,
    pendingAmountCount: pendingItems.length,
    pendingItems,
    dailyAverage,
    majors,
    items,
  };
}

export type TaskResultLabel = '优秀' | '完成' | '失败';

export function computeTaskGrade(rate: number): TaskResultLabel {
  if (rate >= 100) return '优秀';
  if (rate > 90) return '完成';
  return '失败';
}

export interface TaskCardRow {
  id: number;
  name: string;
  description: string;
  cycle_type: 'daily' | 'weekly' | 'monthly';
  target_count: number;
  status: 'active' | 'archived';
  start_date?: string | null;
  end_date?: string | null;
  final_rate?: number | null;
  result_label?: string | null;
  tags?: string;
  created_at: string;
}

export interface TaskCardStatItem {
  id: number;
  name: string;
  description: string;
  cycleType: 'daily' | 'weekly' | 'monthly';
  targetCount: number;
  status: 'active' | 'archived';
  startDate: string | null;
  endDate: string | null;
  finalRate: number | null;
  resultLabel: TaskResultLabel | null;
  tags: string;
  currentCycleKey: string;
  currentCycleDone: number;
  currentCycleAchieved: boolean;
  periodCheckins: number;
  periodTarget: number;
  completionRate: number;
  totalCheckins: number;
  recentDates: string[];
}

export interface TaskStatsSummary {
  start: string;
  end: string;
  activeCount: number;
  totalPeriodCheckins: number;
  overallCompletionRate: number;
  cards: TaskCardStatItem[];
  checkinDetails: Array<{
    id: number;
    taskCardId: number;
    taskName: string;
    cycleType: string;
    checkinDate: string;
    note: string;
    createdAt: string;
  }>;
}

/**
 * 严谨的任务卡统计口径（V3.1 修复 -31 溢出、创建时间与今日截断、单周期封顶防刷卡抵消漏打、消灭全表扫内存）：
 * - 有效起止 = [max(start, cardCreatedDate), min(end, today)]
 * - 周期分母 = 有效区间内实际涵盖的自然周期数 × target_count
 * - 周期分子 = 每个 cycle_key 内 min(当期打卡数, target_count) 之和（单周期超额不掩盖其他周期漏打）
 */
export async function getTaskCardStats(
  db: D1Database,
  start: string,
  end: string,
  today: string,
  cycleDate = today,
): Promise<TaskStatsSummary> {
  const [cardsRes, rulesRes, periodCheckinsRes, totalCountsRes, currentCycleCountsRes] = await Promise.all([
    db
      .prepare(
        `SELECT id, name, description, cycle_type, target_count, status, start_date, end_date, final_rate, result_label, tags, created_at
         FROM task_cards WHERE is_deleted = 0 ORDER BY status ASC, id DESC`,
      )
      .all<TaskCardRow>(),
    db
      .prepare(
        `SELECT task_card_id, version, effective_from, effective_to, cycle_type, target_count, status
         FROM task_rule_versions ORDER BY task_card_id ASC, version ASC`,
      )
      .all<{
        task_card_id: number;
        version: number;
        effective_from: string;
        effective_to: string | null;
        cycle_type: 'daily' | 'weekly' | 'monthly';
        target_count: number;
        status: string;
      }>()
      .catch(() => ({ results: [] })),
    db
      .prepare(
        `SELECT c.id, c.task_card_id, t.name AS task_name, t.cycle_type, c.checkin_date, c.cycle_key, c.note, c.created_at
         FROM task_checkins c
         JOIN task_cards t ON c.task_card_id = t.id
         WHERE c.is_deleted = 0 AND t.is_deleted = 0
           AND c.checkin_date >= ? AND c.checkin_date <= ?
         ORDER BY c.checkin_date DESC, c.id DESC`,
      )
      .bind(start, end)
      .all<{
        id: number;
        task_card_id: number;
        task_name: string;
        cycle_type: string;
        checkin_date: string;
        cycle_key: string;
        note: string;
        created_at: string;
      }>(),
    db
      .prepare(`SELECT task_card_id, COUNT(*) AS cnt FROM task_checkins WHERE is_deleted = 0 GROUP BY task_card_id`)
      .all<{ task_card_id: number; cnt: number }>(),
    db
      .prepare(
        `SELECT task_card_id, cycle_key, COUNT(*) AS cnt
         FROM task_checkins WHERE is_deleted = 0
         GROUP BY task_card_id, cycle_key`,
      )
      .all<{ task_card_id: number; cycle_key: string; cnt: number }>(),
  ]);

  const rawCards = cardsRes.results || [];
  const allRules = rulesRes.results || [];
  const periodCheckinsAll = periodCheckinsRes.results || [];
  const totalCountMap = new Map<number, number>();
  for (const r of totalCountsRes.results || []) totalCountMap.set(r.task_card_id, Number(r.cnt || 0));

  const cycleCountMap = new Map<string, number>();
  for (const r of currentCycleCountsRes.results || []) cycleCountMap.set(`${r.task_card_id}:${r.cycle_key}`, Number(r.cnt || 0));

  let activeCount = 0;
  let totalPeriodCheckins = 0;
  let cappedTotalDone = 0;
  let totalTargetSum = 0;

  const effectiveGlobalEnd = end > today ? today : end;

  const cards: TaskCardStatItem[] = [];
  const autoArchiveStmts: D1PreparedStatement[] = [];

  for (const card of rawCards) {
    const cardRules = allRules.filter((r) => r.task_card_id === card.id);
    const activeRuleToday =
      cardRules.find((r) => r.effective_from <= cycleDate && (!r.effective_to || r.effective_to > cycleDate)) || null;
    const todayCycleType = activeRuleToday ? activeRuleToday.cycle_type : card.cycle_type;
    const todayTargetCount = activeRuleToday ? activeRuleToday.target_count : card.target_count;
    const currentCycleKey = getTaskCycleKey(todayCycleType, cycleDate);
    const currentCycleDone = cycleCountMap.get(`${card.id}:${currentCycleKey}`) || 0;

    const cardPeriodRows = periodCheckinsAll.filter((c) => c.task_card_id === card.id);
    const periodCheckins = cardPeriodRows.length;
    totalPeriodCheckins += periodCheckins;

    const createdDate = toShanghaiDateStr(card.created_at);
    const taskStart = card.start_date || createdDate;
    const taskEnd = card.end_date || null;

    // 辅助函数：基于全部历史周期统计计算某一段日期 [rangeS, rangeE] 的封顶完成率
    const computeRateForSpan = (rangeS: string, rangeE: string): number => {
      if (rangeE < rangeS) return 0;
      let tSum = 0;
      let dSum = 0;
      if (cardRules.length > 0) {
        const seen = new Set<string>();
        for (const rule of cardRules) {
          if (rule.status === 'archived') continue;
          const rStart = rule.effective_from > rangeS ? rule.effective_from : rangeS;
          const rMaxEnd = rule.effective_to
            ? (() => {
                const [y, m, d] = rule.effective_to.split('-').map(Number);
                return new Date(Date.UTC(y, m - 1, d - 1, 12, 0, 0)).toISOString().slice(0, 10);
              })()
            : rangeE;
          const rEnd = rMaxEnd < rangeE ? rMaxEnd : rangeE;
          if (rEnd < rStart) continue;
          for (const ck of enumerateCycleKeys(rule.cycle_type, rStart, rEnd)) {
            if (seen.has(ck)) continue;
            seen.add(ck);
            tSum += rule.target_count;
            dSum += cappedCount(cycleCountMap.get(`${card.id}:${ck}`) || 0, rule.target_count);
          }
        }
      } else {
        for (const ck of enumerateCycleKeys(card.cycle_type, rangeS, rangeE)) {
          tSum += card.target_count;
          dSum += cappedCount(cycleCountMap.get(`${card.id}:${ck}`) || 0, card.target_count);
        }
      }
      return tSum > 0 ? Math.min(100, pct(dSum, tSum)) : (totalCountMap.get(card.id) || 0) > 0 ? 100 : 0;
    };

    // 任务周期已到期：幂等自动结束归档并按完成率打标（100% 优秀 / >90% 完成 / 其他 失败）
    let resolvedStatus: 'active' | 'archived' = card.status;
    let finalRate: number | null =
      card.final_rate !== null && card.final_rate !== undefined ? Number(card.final_rate) : null;
    let resultLabel: TaskResultLabel | null =
      card.result_label === '优秀' || card.result_label === '完成' || card.result_label === '失败'
        ? card.result_label
        : null;

    if (resolvedStatus === 'active' && taskEnd && today > taskEnd) {
      finalRate = computeRateForSpan(taskStart, taskEnd);
      resultLabel = computeTaskGrade(finalRate);
      resolvedStatus = 'archived';
      autoArchiveStmts.push(
        db
          .prepare(
            `UPDATE task_cards SET status = 'archived', final_rate = ?, result_label = ?, updated_at = datetime('now')
             WHERE id = ? AND status = 'active'`,
          )
          .bind(finalRate, resultLabel, card.id),
      );
    } else if (resolvedStatus === 'archived') {
      if (finalRate === null) {
        finalRate = computeRateForSpan(taskStart, taskEnd && taskEnd < today ? taskEnd : today);
      }
      if (!resultLabel) {
        resultLabel = computeTaskGrade(finalRate);
      }
    }

    if (resolvedStatus === 'active') activeCount += 1;

    const earliestCheckin = cardPeriodRows.length > 0 ? cardPeriodRows[cardPeriodRows.length - 1].checkin_date : createdDate;
    const cardEffectiveOrigin = card.start_date
      ? card.start_date
      : earliestCheckin < createdDate
        ? earliestCheckin
        : createdDate;
    const effStart = start > cardEffectiveOrigin ? start : cardEffectiveOrigin;
    const effEnd = taskEnd && taskEnd < effectiveGlobalEnd ? taskEnd : effectiveGlobalEnd;

    let periodTarget = 0;
    let cardCappedDone = 0;
    const perCycleCounts = new Map<string, number>();
    for (const row of cardPeriodRows) {
      perCycleCounts.set(row.cycle_key, (perCycleCounts.get(row.cycle_key) || 0) + 1);
    }

    if (effEnd >= effStart) {
      if (cardRules.length > 0) {
        const seenKeys = new Set<string>();
        for (const rule of cardRules) {
          if (rule.status === 'archived') continue;
          const rStart = rule.effective_from > effStart ? rule.effective_from : effStart;
          const rMaxEnd = rule.effective_to
            ? (() => {
                const [y, m, d] = rule.effective_to.split('-').map(Number);
                const prev = new Date(Date.UTC(y, m - 1, d - 1, 12, 0, 0));
                return prev.toISOString().slice(0, 10);
              })()
            : effEnd;
          const rEnd = rMaxEnd < effEnd ? rMaxEnd : effEnd;
          if (rEnd < rStart) continue;
          const keys = enumerateCycleKeys(rule.cycle_type, rStart, rEnd);
          for (const ck of keys) {
            if (seenKeys.has(ck)) continue;
            seenKeys.add(ck);
            periodTarget += rule.target_count;
            cardCappedDone += cappedCount(perCycleCounts.get(ck) || 0, rule.target_count);
          }
        }
      } else {
        const cycleKeys = enumerateCycleKeys(card.cycle_type, effStart, effEnd);
        periodTarget = cycleKeys.length * card.target_count;
        for (const ck of cycleKeys) {
          cardCappedDone += cappedCount(perCycleCounts.get(ck) || 0, card.target_count);
        }
      }
    }

    const completionRate =
      resolvedStatus === 'archived' && finalRate !== null
        ? finalRate
        : periodTarget > 0
          ? Math.min(100, pct(cardCappedDone, periodTarget))
          : periodCheckins > 0
            ? 100
            : 0;

    if (resolvedStatus === 'active' && periodTarget > 0) {
      cappedTotalDone += cardCappedDone;
      totalTargetSum += periodTarget;
    }

    cards.push({
      id: card.id,
      name: card.name,
      description: card.description,
      cycleType: todayCycleType,
      targetCount: todayTargetCount,
      status: resolvedStatus,
      startDate: card.start_date || null,
      endDate: taskEnd,
      finalRate,
      resultLabel,
      tags: card.tags || '',
      currentCycleKey,
      currentCycleDone,
      currentCycleAchieved: currentCycleDone >= todayTargetCount,
      periodCheckins,
      periodTarget,
      completionRate,
      totalCheckins: totalCountMap.get(card.id) || 0,
      recentDates: Array.from(new Set(cardPeriodRows.map((r) => r.checkin_date))).slice(0, 31),
    });
  }

  if (autoArchiveStmts.length > 0) {
    await db.batch(autoArchiveStmts).catch(() => undefined);
  }

  cards.sort((a, b) => {
    if (a.status !== b.status) return a.status === 'active' ? -1 : 1;
    return b.completionRate - a.completionRate || b.periodCheckins - a.periodCheckins;
  });

  const checkinDetails = periodCheckinsAll.map((c) => ({
    id: c.id,
    taskCardId: c.task_card_id,
    taskName: c.task_name,
    cycleType: c.cycle_type,
    checkinDate: c.checkin_date,
    note: c.note,
    createdAt: c.created_at,
  }));

  return {
    start,
    end,
    activeCount,
    totalPeriodCheckins,
    overallCompletionRate: pct(cappedTotalDone, totalTargetSum),
    cards,
    checkinDetails,
  };
}

export interface TodoRow {
  id: number;
  title: string;
  todo_date: string;
  status: 'pending' | 'completed';
  remind_at?: string | null;
  reminder_status?: 'none' | 'pending' | 'done';
  tags?: string;
  completed_at: string | null;
  created_at: string;
}

export interface DailyTodoStat {
  date: string;
  total: number;
  completed: number;
  pending: number;
  completionRate: number;
  allDone: boolean;
  items: TodoRow[];
}

export interface TodoStatsSummary {
  start: string;
  end: string;
  totalCount: number;
  completedCount: number;
  pendingCount: number;
  completionRate: number;
  dailyBreakdown: DailyTodoStat[];
  items: TodoRow[];
}

export async function getTodoStats(db: D1Database, start: string, end: string): Promise<TodoStatsSummary> {
  const res = await db
    .prepare(
      `SELECT id, title, todo_date, status, remind_at, reminder_status, tags, completed_at, created_at
       FROM todos
       WHERE is_deleted = 0 AND todo_date >= ? AND todo_date <= ?
       ORDER BY todo_date DESC, status DESC, id DESC`,
    )
    .bind(start, end)
    .all<TodoRow>();
  const items = res.results || [];

  const totalCount = items.length;
  const completedCount = items.filter((t) => t.status === 'completed').length;
  const pendingCount = totalCount - completedCount;

  const byDate = new Map<string, TodoRow[]>();
  for (const item of items) {
    const arr = byDate.get(item.todo_date) || [];
    arr.push(item);
    byDate.set(item.todo_date, arr);
  }

  const dailyBreakdown: DailyTodoStat[] = Array.from(byDate.entries())
    .sort((a, b) => (a[0] < b[0] ? 1 : -1))
    .map(([date, list]) => {
      const done = list.filter((i) => i.status === 'completed').length;
      const tot = list.length;
      return {
        date,
        total: tot,
        completed: done,
        pending: tot - done,
        completionRate: pct(done, tot),
        allDone: tot > 0 && done === tot,
        items: list,
      };
    });

  return {
    start,
    end,
    totalCount,
    completedCount,
    pendingCount,
    completionRate: pct(completedCount, totalCount),
    dailyBreakdown,
    items,
  };
}

export interface NoteRow {
  id: number;
  note_type: 'note' | 'reminder';
  target_date: string;
  remind_at: string | null;
  content: string;
  tags?: string;
  reminder_status: 'none' | 'pending' | 'done';
  created_at: string;
}

export interface NoteStatsSummary {
  start: string;
  end: string;
  totalCount: number;
  pureNoteCount: number;
  charCount: number;
  reminderCount: number;
  reminderDoneCount: number;
  reminderPendingCount: number;
  reminderDoneRate: number;
  dailyBreakdown: Array<{
    date: string;
    total: number;
    noteCount: number;
    reminderCount: number;
    items: NoteRow[];
  }>;
  items: NoteRow[];
}

export async function getNoteStats(db: D1Database, start: string, end: string): Promise<NoteStatsSummary> {
  const res = await db
    .prepare(
      `SELECT id, note_type, target_date, remind_at, content, tags, reminder_status, created_at
       FROM notes
       WHERE is_deleted = 0 AND note_type = 'note' AND target_date >= ? AND target_date <= ?
       ORDER BY target_date DESC, id DESC`,
    )
    .bind(start, end)
    .all<NoteRow>();
  const items = res.results || [];

  const totalCount = items.length;
  const pureNoteCount = items.filter((n) => n.note_type === 'note').length;
  const reminderCount = items.filter((n) => n.note_type === 'reminder').length;
  const reminderDoneCount = items.filter((n) => n.note_type === 'reminder' && n.reminder_status === 'done').length;
  const reminderPendingCount = reminderCount - reminderDoneCount;

  const byDate = new Map<string, NoteRow[]>();
  for (const item of items) {
    const arr = byDate.get(item.target_date) || [];
    arr.push(item);
    byDate.set(item.target_date, arr);
  }

  const dailyBreakdown = Array.from(byDate.entries())
    .sort((a, b) => (a[0] < b[0] ? 1 : -1))
    .map(([date, list]) => ({
      date,
      total: list.length,
      noteCount: list.filter((x) => x.note_type === 'note').length,
      reminderCount: list.filter((x) => x.note_type === 'reminder').length,
      items: list,
    }));

  return {
    start,
    end,
    totalCount,
    pureNoteCount,
    charCount: items.reduce((total, n) => total + noteCharacters(n.content), 0),
    reminderCount,
    reminderDoneCount,
    reminderPendingCount,
    reminderDoneRate: pct(reminderDoneCount, reminderCount),
    dailyBreakdown,
    items,
  };
}

export async function getQuickTodayBaseline(db: D1Database, today: string): Promise<{
  todayExpense: number;
  monthExpense: number;
  weekExpense: number;
}> {
  const wb = getWeekBounds(today);
  const mb = getMonthBounds(today);

  const [todayRes, weekRes, monthRes] = await Promise.all([
    db
      .prepare(`SELECT COALESCE(SUM(COALESCE(amount_fen, ROUND(amount * 100))), 0) / 100.0 AS total FROM bills WHERE status = 'confirmed' AND flow_type = 'expense' AND bill_date = ?`)
      .bind(today)
      .first<{ total: number }>(),
    db
      .prepare(`SELECT COALESCE(SUM(COALESCE(amount_fen, ROUND(amount * 100))), 0) / 100.0 AS total FROM bills WHERE status = 'confirmed' AND flow_type = 'expense' AND bill_date >= ? AND bill_date <= ?`)
      .bind(wb.start, wb.end)
      .first<{ total: number }>(),
    db
      .prepare(`SELECT COALESCE(SUM(COALESCE(amount_fen, ROUND(amount * 100))), 0) / 100.0 AS total FROM bills WHERE status = 'confirmed' AND flow_type = 'expense' AND bill_date >= ? AND bill_date <= ?`)
      .bind(mb.start, mb.end)
      .first<{ total: number }>(),
  ]);

  return {
    todayExpense: round2(Number(todayRes?.total || 0)),
    weekExpense: round2(Number(weekRes?.total || 0)),
    monthExpense: round2(Number(monthRes?.total || 0)),
  };
}
