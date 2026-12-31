import { billFenOf, isBillConfirmed, pctBp, noteCharacters, cappedCount } from '../services/metrics';
import { Env } from '../types';
import { computeChangeBp } from '../utils/money';
import { parseTags } from '../utils/tags';
import {
  addDays,
  daysBetweenInclusive,
  getCycleEndFromStart,
  getMonthBounds,
  getShanghaiDateTime,
  getTaskCycleKey,
  getWeekBounds,
  parseLocalDate,
  shiftMonthsClamped,
  toShanghaiDateStr,
} from '../utils/time';
import {
  AnalyticsDomain,
  buildScopeKey,
  enumerateMonthsBetween,
  METRIC_VERSION,
  PeriodWindowSpec,
  resolveAnalyticsWindow,
} from './calendar';

interface BillFactRow {
  id: number;
  flow_type: 'expense' | 'income';
  major_category: string;
  minor_category: string;
  amount: number | null;
  amount_fen: number | null;
  status: string;
  bill_date: string;
  note: string;
  tags: string;
}

interface BillDayAgg {
  amountFen: number;
  confirmedCount: number;
  pendingCount: number;
  maxAmountFen: number;
  maxBillId: number | null;
  maxNote: string;
  expenseFen: number;
  incomeFen: number;
  hasRows: boolean;
}

interface TodoFactRow {
  id: number;
  title: string;
  todo_date: string;
  original_date: string;
  status: string;
  remind_at: string | null;
  reminder_status: string;
  completed_at: string | null;
  postpone_count: number;
  reopen_count: number;
  tags: string;
}

interface NoteFactRow {
  id: number;
  note_type: string;
  target_date: string;
  remind_at: string | null;
  reminder_status: string;
  content: string;
  tags: string;
}

interface TaskCardFactRow {
  id: number;
  name: string;
  description: string;
  cycle_type: 'daily' | 'weekly' | 'monthly';
  target_count: number;
  status: 'active' | 'archived';
  start_date: string | null;
  end_date: string | null;
  final_rate: number | null;
  result_label: string;
  tags: string;
  created_at: string;
}

interface TaskRuleFactRow {
  task_card_id: number;
  version: number;
  effective_from: string;
  effective_to: string | null;
  cycle_type: 'daily' | 'weekly' | 'monthly';
  target_count: number;
  status: string;
  quality: string;
}

interface TaskCheckinFactRow {
  id: number;
  task_card_id: number;
  checkin_date: string;
  cycle_key: string;
  rule_version: number;
}

interface CycleRow {
  taskId: number;
  ruleVersion: number;
  cycleStart: string;
  cycleEnd: string;
  cycleType: 'daily' | 'weekly' | 'monthly';
  targetCount: number;
  actualCount: number;
  effectiveCount: number;
  achieved: number;
  settled: number;
  quality: string;
}

const WEEKDAY_NAMES_MON_FIRST = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

function toMonFirstIndex(ymd: string): number {
  const day = parseLocalDate(ymd).getUTCDay(); // 0=Sun..6=Sat
  return day === 0 ? 6 : day - 1;
}

function emptyBillAgg(): BillDayAgg {
  return {
    amountFen: 0,
    confirmedCount: 0,
    pendingCount: 0,
    maxAmountFen: 0,
    maxBillId: null,
    maxNote: '',
    expenseFen: 0,
    incomeFen: 0,
    hasRows: false,
  };
}

function mergeBillAgg(target: BillDayAgg, src: BillDayAgg): void {
  target.amountFen += src.amountFen;
  target.confirmedCount += src.confirmedCount;
  target.pendingCount += src.pendingCount;
  target.expenseFen += src.expenseFen;
  target.incomeFen += src.incomeFen;
  target.hasRows = target.hasRows || src.hasRows;
  if (src.maxAmountFen > target.maxAmountFen) {
    target.maxAmountFen = src.maxAmountFen;
    target.maxBillId = src.maxBillId;
    target.maxNote = src.maxNote;
  }
}

function dimKeyBill(flowType: 'expense' | 'income' | 'all', major?: string | null, minor?: string | null): string {
  return `f=${flowType}|maj=${major || '_'}|min=${minor || '_'}`;
}

function buildSnapshotId(scopeKey: string, generation: number): string {
  let h = 2166136261;
  const s = `${scopeKey}#${generation}`;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `snap_${(h >>> 0).toString(16)}_g${generation}`;
}

async function getCurrentRevision(db: D1Database): Promise<number> {
  const row = await db.prepare(`SELECT COALESCE(MAX(revision), 0) AS rev FROM change_log`).first<{ rev: number }>();
  return Number(row?.rev || 0);
}

function sumBillDayRange(
  dayMap: Map<string, BillDayAgg>,
  flowType: 'expense' | 'income' | 'all',
  major: string | null,
  minor: string | null,
  start: string,
  end: string,
): { agg: BillDayAgg; activeDays: number; weekdayAmountFen: number; weekdayDays: number; weekendAmountFen: number; weekendDays: number } {
  const dk = dimKeyBill(flowType, major, minor);
  const acc = emptyBillAgg();
  let activeDays = 0;
  let weekdayAmountFen = 0;
  let weekendAmountFen = 0;
  let weekdayDays = 0;
  let weekendDays = 0;

  let cur = start;
  while (cur <= end) {
    const dow = parseLocalDate(cur).getUTCDay();
    const isWeekend = dow === 0 || dow === 6;
    if (isWeekend) weekendDays += 1;
    else weekdayDays += 1;

    const entry = dayMap.get(`${cur}::${dk}`);
    if (entry && entry.hasRows) {
      mergeBillAgg(acc, entry);
      if (entry.confirmedCount > 0) {
        activeDays += 1;
        if (isWeekend) weekendAmountFen += entry.amountFen;
        else weekdayAmountFen += entry.amountFen;
      }
    }
    cur = addDays(cur, 1);
  }
  return { agg: acc, activeDays, weekdayAmountFen, weekdayDays, weekendAmountFen, weekendDays };
}

function formatBillWindowMetrics(agg: BillDayAgg, days: number, activeDays: number, start: string, end: string, isComplete: boolean) {
  const avgTicketFen = agg.confirmedCount > 0 ? Math.round(agg.amountFen / agg.confirmedCount) : 0;
  const dailyAvgFen = days > 0 ? Math.round(agg.amountFen / days) : 0;
  const netBalanceFen = agg.incomeFen - agg.expenseFen;
  return {
    start,
    end,
    days,
    isComplete,
    activeDays,
    amountFen: agg.amountFen,
    expenseFen: agg.expenseFen,
    incomeFen: agg.incomeFen,
    netBalanceFen,
    confirmedCount: agg.confirmedCount,
    pendingCount: agg.pendingCount,
    avgTicketFen,
    dailyAvgFen,
    maxAmountFen: agg.maxAmountFen,
    maxBillId: agg.maxBillId,
    maxNote: agg.maxNote,
  };
}

function computeFullWindowMeta(w: PeriodWindowSpec): { totalWindowDays: number; prevFullStart: string; prevFullEnd: string } {
  if (w.periodType === 'mtd') {
    const mb = getMonthBounds(w.current.start);
    const prevMb = getMonthBounds(addDays(mb.start, -1));
    return {
      totalWindowDays: daysBetweenInclusive(mb.start, mb.end),
      prevFullStart: prevMb.start,
      prevFullEnd: prevMb.end,
    };
  }
  if (w.periodType === 'wtd') {
    const wb = getWeekBounds(w.current.start);
    const prevStart = addDays(wb.start, -7);
    return {
      totalWindowDays: 7,
      prevFullStart: prevStart,
      prevFullEnd: addDays(prevStart, 6),
    };
  }
  if (w.periodType === 'ytd') {
    const yr = Number(w.current.start.slice(0, 4));
    const totalDays = daysBetweenInclusive(`${yr}-01-01`, `${yr}-12-31`);
    return {
      totalWindowDays: totalDays,
      prevFullStart: `${yr - 1}-01-01`,
      prevFullEnd: `${yr - 1}-12-31`,
    };
  }
  return {
    totalWindowDays: w.current.days,
    prevFullStart: w.previous.start,
    prevFullEnd: w.previous.end,
  };
}

function computeTaskStreaks(cardCycles: CycleRow[]): { currentStreak: number; bestStreak: number } {
  const sorted = [...cardCycles].sort((a, b) => (a.cycleStart < b.cycleStart ? -1 : a.cycleStart > b.cycleStart ? 1 : 0));
  let best = 0;
  let running = 0;
  for (const c of sorted) {
    if (c.settled === 1) {
      if (c.achieved === 1) {
        running += 1;
        if (running > best) best = running;
      } else {
        running = 0;
      }
    }
  }
  let current = running;
  const ongoing = sorted.filter((c) => c.settled === 0);
  if (ongoing.some((c) => c.achieved === 1)) {
    current += 1;
    if (current > best) best = current;
  }
  return { currentStreak: current, bestStreak: best };
}

function gradeFromRate(rate: number): '优秀' | '完成' | '失败' {
  if (rate >= 100) return '优秀';
  if (rate > 90) return '完成';
  return '失败';
}

export interface CustomAnalyticsScope {
  domain: AnalyticsDomain;
  period?: string;
  start?: string;
  end?: string;
  flowType?: 'expense' | 'income' | 'all';
  majorCategory?: string | null;
  minorCategory?: string | null;
  taskId?: number | null;
}

/**
 * D1 轻量数据仓库物化构建器（V2 止血 + 二阶分析指标版）
 * - 水位短路：incremental 且 revision/asOf 未变且无 pending bi_job 时直接返回（零冗余写入）
 * - 按需物化：仅物化顶层范围与存在数据的分类组合（刚删空的旧分类写入 0 值覆盖），杜绝空笛卡尔积膨胀
 * - 自动 GC：原子切换 bi_manifest 后清理所有未引用的旧 generation、过期 as_of 与 7 天前已完成队列
 * - 五域二阶分析指标：趋势序列、月底预测、工作日/周末结构、异常大额、连胜与薄弱星期、拖延榜、提醒履约、跨域标签与环比
 */
export async function refreshAnalytics(
  env: Env,
  options: {
    asOf: string;
    mode?: 'rebuild' | 'incremental';
    customScope?: CustomAnalyticsScope;
    // On the write path only update touched days. Readers request full windows as needed.
    deferWindows?: boolean;
    force?: boolean;
  },
): Promise<{
  sourceRevision: number;
  snapshotsWritten: number;
  daysWritten: number;
  cyclesWritten: number;
  prunedSnapshots: number;
  skipped?: boolean;
  mode: string;
}> {
  const db = env.DB;
  const asOf = options.asOf;
  const mode = options.mode || 'rebuild';
  const generatedAt = `${getShanghaiDateTime()}:00+08:00`.replace(' ', 'T');

  const sourceRevision = await getCurrentRevision(db);

  const dirty = new Map<string, Set<string>>();
  let partial = false;
  // 水位短路（仅 incremental 全范围刷新时启用）
  if (mode === 'incremental' && !options.customScope && !options.force) {
    const [lastRevRow, lastAsOfRow, pendingJobRow] = await Promise.all([
      db.prepare(`SELECT value FROM bi_meta WHERE key = 'last_source_revision_v2'`).first<{ value: string }>(),
      db.prepare(`SELECT value FROM bi_meta WHERE key = 'last_as_of'`).first<{ value: string }>(),
      db.prepare(`SELECT COUNT(*) AS cnt FROM bi_job WHERE status = 'pending'`).first<{ cnt: number }>(),
    ]);
    const lastRev = Number(lastRevRow?.value ?? -1);
    const lastAsOf = lastAsOfRow?.value || '';
    const pendingJobs = Number(pendingJobRow?.cnt || 0);
    if (lastRev === sourceRevision && lastAsOf === asOf && pendingJobs === 0) {
      return {
        sourceRevision,
        snapshotsWritten: 0,
        daysWritten: 0,
        cyclesWritten: 0,
        prunedSnapshots: 0,
        skipped: true,
        mode,
      };
    }
    if (lastAsOf === asOf && lastRev >= 0 && sourceRevision > lastRev && pendingJobs === 0) {
      const changes = await db.prepare(
        'SELECT domain, affected_dates_json FROM change_log WHERE revision > ? AND revision <= ? ORDER BY revision LIMIT 101'
      ).bind(lastRev, sourceRevision).all<{ domain: string; affected_dates_json: string }>();
      const rows = changes.results || [];
      partial = rows.length > 0 && rows.length <= 100;
      for (const row of rows) {
        const dates: unknown = JSON.parse(row.affected_dates_json);
        if (!Array.isArray(dates) || !dates.length || !dates.every(d => /^\d{4}-\d{2}-\d{2}$/.test(d))) {
          partial = false;
          break;
        }
        const days = dirty.get(row.domain) || new Set<string>();
        for (const date of dates) days.add(date);
        dirty.set(row.domain, days);
      }
    }
  }
  // Cross-domain snapshots are rebuilt lazily after a scoped change.
  const requested = options.customScope?.domain;
  const includes = (domain: AnalyticsDomain) => requested
    ? requested === domain || requested === 'overview'
    : !partial || dirty.has(domain);
  const affected = (domain: string, date: string) => !partial || dirty.get(domain)?.has(date);
  const empty = { results: [] as never[] };
  const dailyOnly = partial && options.deferWindows && !dirty.has('task');
  const facts = (domain: string, field: string, sql: string) => dailyOnly
    ? db.prepare(sql + ' AND ' + field + ' IN (SELECT value FROM json_each(?))')
        .bind(JSON.stringify(Array.from(dirty.get(domain) || [])))
    : db.prepare(sql);

  // 拉取最新基础事实表（仅构建器运行，reader.ts 绝不访问）
  const [billsRes, taskCardsRes, taskRulesRes, taskCheckinsRes, todosRes, notesRes, manifestsRes] = await Promise.all([
    !includes('bill') ? empty : facts('bill', 'bill_date', `SELECT id, flow_type, major_category, minor_category, amount, amount_fen, status, bill_date, note, tags
         FROM bills WHERE status != 'deleted'`,
      )
      .all<BillFactRow>(),
    !includes('task') ? empty : db
      .prepare(
        `SELECT id, name, description, cycle_type, target_count, status, start_date, end_date, final_rate, result_label, tags, created_at
         FROM task_cards WHERE is_deleted = 0`,
      )
      .all<TaskCardFactRow>(),
    !includes('task') ? empty : db
      .prepare(
        `SELECT task_card_id, version, effective_from, effective_to, cycle_type, target_count, status, quality
         FROM task_rule_versions ORDER BY task_card_id ASC, version ASC`,
      )
      .all<TaskRuleFactRow>(),
    !includes('task') ? empty : db
      .prepare(`SELECT id, task_card_id, checkin_date, cycle_key, rule_version FROM task_checkins WHERE is_deleted = 0`)
      .all<TaskCheckinFactRow>(),
    !includes('todo') ? empty : facts('todo', 'todo_date', `SELECT id, title, todo_date, original_date, status, remind_at, reminder_status, completed_at, postpone_count, reopen_count, tags
         FROM todos WHERE is_deleted = 0`,
      )
      .all<TodoFactRow>(),
    !includes('note') ? empty : facts('note', 'target_date', `SELECT id, note_type, target_date, remind_at, reminder_status, content, tags FROM notes WHERE is_deleted = 0`)
      .all<NoteFactRow>(),
    dailyOnly ? empty : db
      .prepare(`SELECT scope_key, generation FROM bi_manifest WHERE metric_version = ?`)
      .bind(METRIC_VERSION)
      .all<{ scope_key: string; generation: number }>(),
  ]);

  const bills = billsRes.results || [];
  const taskCards = taskCardsRes.results || [];
  const taskRules = taskRulesRes.results || [];
  const taskCheckins = taskCheckinsRes.results || [];
  const todos = todosRes.results || [];
  const notes = notesRes.results || [];

  const existingGenMap = new Map<string, number>();
  for (const m of manifestsRes.results || []) {
    existingGenMap.set(m.scope_key, Number(m.generation || 0));
  }

  // ============== 1. 构建账单 bi_day 与历史小类基线（供异常检测） ==============
  const billDayMap = new Map<string, BillDayAgg>();
  const billMajors = new Set<string>();
  const billCatPairs = new Set<string>();
  const minorHistStats = new Map<string, { sumFen: number; count: number }>();

  const addToBillDay = (
    date: string,
    dk: string,
    fen: number,
    isConfirmed: boolean,
    flow: 'expense' | 'income',
    id: number,
    note: string,
  ) => {
    const key = `${date}::${dk}`;
    let agg = billDayMap.get(key);
    if (!agg) {
      agg = emptyBillAgg();
      billDayMap.set(key, agg);
    }
    agg.hasRows = true;
    if (isConfirmed) {
      agg.amountFen += fen;
      agg.confirmedCount += 1;
      if (flow === 'expense') agg.expenseFen += fen;
      else agg.incomeFen += fen;
      if (fen > agg.maxAmountFen) {
        agg.maxAmountFen = fen;
        agg.maxBillId = id;
        agg.maxNote = note;
      }
    } else {
      agg.pendingCount += 1;
    }
  };

  for (const b of bills) {
    const fen = billFenOf(b);
    const confirmed = isBillConfirmed(b);
    billMajors.add(`${b.flow_type}|${b.major_category}`);
    billCatPairs.add(`${b.flow_type}|${b.major_category}|${b.minor_category}`);

    if (confirmed) {
      const mKey = `${b.flow_type}|${b.major_category}|${b.minor_category}`;
      const st = minorHistStats.get(mKey) || { sumFen: 0, count: 0 };
      st.sumFen += fen;
      st.count += 1;
      minorHistStats.set(mKey, st);
    }

    addToBillDay(b.bill_date, dimKeyBill('all'), fen, confirmed, b.flow_type, b.id, b.note);
    addToBillDay(b.bill_date, dimKeyBill(b.flow_type), fen, confirmed, b.flow_type, b.id, b.note);
    addToBillDay(b.bill_date, dimKeyBill(b.flow_type, b.major_category), fen, confirmed, b.flow_type, b.id, b.note);
    addToBillDay(b.bill_date, dimKeyBill(b.flow_type, b.major_category, b.minor_category), fen, confirmed, b.flow_type, b.id, b.note);
  }

  // ============== 2. 构建习惯周期 bi_cycle（对齐起止日期 + 保留已归档历史周期） ==============
  const cycleRows: CycleRow[] = [];
  const taskCyclesById = new Map<number, CycleRow[]>();

  for (const card of taskCards) {
    const rules = taskRules.filter((r) => r.task_card_id === card.id);
    const effectiveRules: TaskRuleFactRow[] =
      rules.length > 0
        ? rules
        : [
            {
              task_card_id: card.id,
              version: 1,
              effective_from: card.start_date || toShanghaiDateStr(card.created_at),
              effective_to: null,
              cycle_type: card.cycle_type,
              target_count: card.target_count,
              status: card.status,
              quality: 'estimated',
            },
          ];

    const cardHits = taskCheckins.filter((h) => h.task_card_id === card.id);
    const cardCycles: CycleRow[] = [];
    const seenCycleStarts = new Set<string>();

    for (const r of effectiveRules) {
      // 保留历史归档前已产生的规则周期（若 rule 本身是归档标记则不向未来扩展）
      if (r.status === 'archived') continue;
      // v1 初始规则若显式指定了更早的 start_date（如补录历史起算日），允许从 start_date 起算；
      // v2+ 规则变更严格遵守 effective_from（保障 T04 不改写历史周期目标）
      const rangeStart =
        card.start_date && r.version === 1
          ? card.start_date
          : card.start_date && card.start_date > r.effective_from
            ? card.start_date
            : r.effective_from;
      let maxEnd = r.effective_to ? addDays(r.effective_to, -1) : asOf;
      if (card.end_date && card.end_date < maxEnd) maxEnd = card.end_date;
      const effEnd = maxEnd < asOf ? maxEnd : asOf;
      if (effEnd < rangeStart) continue;

      let cursor = rangeStart;
      while (cursor <= effEnd) {
        const ck = getTaskCycleKey(r.cycle_type, cursor);
        const cStart =
          r.cycle_type === 'daily'
            ? cursor
            : r.cycle_type === 'weekly'
              ? getWeekBounds(cursor).start
              : `${cursor.slice(0, 7)}-01`;
        if (!seenCycleStarts.has(cStart)) {
          seenCycleStarts.add(cStart);
          const cEnd = getCycleEndFromStart(r.cycle_type, cStart);
          const hits = cardHits.filter((h) => h.cycle_key === ck && h.checkin_date >= cStart && h.checkin_date <= cEnd).length;
          const eff = cappedCount(hits, r.target_count);
          const settled = cEnd < asOf ? 1 : 0;
          const row: CycleRow = {
            taskId: card.id,
            ruleVersion: r.version,
            cycleStart: cStart,
            cycleEnd: cEnd,
            cycleType: r.cycle_type,
            targetCount: r.target_count,
            actualCount: hits,
            effectiveCount: eff,
            achieved: hits >= r.target_count ? 1 : 0,
            settled,
            quality: r.quality,
          };
          cycleRows.push(row);
          cardCycles.push(row);
        }
        cursor =
          r.cycle_type === 'daily'
            ? addDays(cursor, 1)
            : r.cycle_type === 'weekly'
              ? addDays(getWeekBounds(cursor).start, 7)
              : addDays(getMonthBounds(cursor).end, 1);
      }
    }

    taskCyclesById.set(card.id, cardCycles);
  }

  // ============== 3. 构建 todo / note bi_day ==============
  const todoDayMap = new Map<
    string,
    {
      total: number;
      completed: number;
      pending: number;
      postponed: number;
      reopened: number;
      onTime: number;
      dueCount: number;
      remindersTotal: number;
      remindersDue: number;
      remindersDone: number;
      remindersPending: number;
    }
  >();
  for (const t of todos) {
    const planDate = t.todo_date;
    const entry = todoDayMap.get(planDate) || {
      total: 0,
      completed: 0,
      pending: 0,
      postponed: 0,
      reopened: 0,
      onTime: 0,
      dueCount: 0,
      remindersTotal: 0,
      remindersDue: 0,
      remindersDone: 0,
      remindersPending: 0,
    };
    entry.total += 1;
    if (t.status === 'completed') entry.completed += 1;
    else entry.pending += 1;
    entry.postponed += Number(t.postpone_count || 0);
    entry.reopened += Number(t.reopen_count || 0);
    if (planDate <= asOf) {
      entry.dueCount += 1;
      if (t.status === 'completed' && (!t.completed_at || t.completed_at.slice(0, 10) <= planDate)) {
        entry.onTime += 1;
      }
    }
    if (t.remind_at) {
      entry.remindersTotal += 1;
      const remDate = t.remind_at.slice(0, 10);
      if (remDate <= asOf) entry.remindersDue += 1;
      if (t.reminder_status === 'done' || t.status === 'completed') entry.remindersDone += 1;
      else entry.remindersPending += 1;
    }
    todoDayMap.set(planDate, entry);
  }

  // 仅统计纯笔记（提醒已迁至 todos 表）
  const pureNotes = notes.filter((n) => n.note_type === 'note');
  const noteDayMap = new Map<string, { total: number; pureNotes: number; chars: number }>();
  for (const n of pureNotes) {
    const d = n.target_date;
    const entry = noteDayMap.get(d) || { total: 0, pureNotes: 0, chars: 0 };
    entry.total += 1;
    entry.pureNotes += 1;
    entry.chars += noteCharacters(n.content || '');
    noteDayMap.set(d, entry);
  }

  // ============== 4. 辅助函数：生成各域二阶指标 ==============
  const buildBillTrendSeries = (
    w: PeriodWindowSpec,
    flowType: 'expense' | 'income' | 'all',
    major: string | null,
    minor: string | null,
  ) => {
    const dailySeries: Array<{ date: string; amountFen: number; count: number }> = [];
    const dk = dimKeyBill(flowType, major, minor);
    const dailyStart = w.current.days > 31 ? addDays(w.current.end, -30) : w.current.start;
    let cur = dailyStart;
    while (cur <= w.current.end) {
      const e = billDayMap.get(`${cur}::${dk}`);
      dailySeries.push({ date: cur, amountFen: e?.amountFen || 0, count: e?.confirmedCount || 0 });
      cur = addDays(cur, 1);
    }

    const weeklySeries: Array<{ weekStart: string; weekEnd: string; amountFen: number; count: number }> = [];
    const endWb = getWeekBounds(w.current.end);
    for (let i = 3; i >= 0; i--) {
      const ws = addDays(endWb.start, -i * 7);
      const we = addDays(ws, 6);
      const { agg } = sumBillDayRange(billDayMap, flowType, major, minor, ws, we > asOf ? asOf : we);
      weeklySeries.push({ weekStart: ws, weekEnd: we, amountFen: agg.amountFen, count: agg.confirmedCount });
    }

    const monthlySeries: Array<{ month: string; amountFen: number; count: number }> = [];
    if (!minor) {
      const anchor = `${w.current.end.slice(0, 7)}-01`;
      for (let i = 5; i >= 0; i--) {
        const ms = shiftMonthsClamped(anchor, -i);
        const mb = getMonthBounds(ms);
        const me = mb.end > asOf && ms.slice(0, 7) === asOf.slice(0, 7) ? asOf : mb.end;
        const { agg } = sumBillDayRange(billDayMap, flowType, major, minor, mb.start, me);
        monthlySeries.push({ month: ms.slice(0, 7), amountFen: agg.amountFen, count: agg.confirmedCount });
      }
    }

    return { dailySeries, weeklySeries, ...(minor ? {} : { monthlySeries }) };
  };

  const buildBillEnrichments = (
    w: PeriodWindowSpec,
    flowType: 'expense' | 'income' | 'all',
    major: string | null,
    minor: string | null,
    curTotalFen: number,
  ) => {
    const scoped = bills.filter((b) => {
      if (!isBillConfirmed(b)) return false;
      if (b.bill_date < w.current.start || b.bill_date > w.current.end) return false;
      if (flowType !== 'all' && b.flow_type !== flowType) return false;
      if (major && b.major_category !== major) return false;
      if (minor && b.minor_category !== minor) return false;
      return true;
    });

    const outliers: Array<{
      id: number;
      date: string;
      majorCategory: string;
      minorCategory: string;
      amountFen: number;
      note: string;
      triggerReason: string;
      ratioToAvgX100: number | null;
      shareBp: number | null;
    }> = [];
    const tagMap = new Map<string, { amountFen: number; count: number }>();

    for (const b of scoped) {
      const fen = billFenOf(b);
      for (const tg of parseTags(b.tags)) {
        const te = tagMap.get(tg) || { amountFen: 0, count: 0 };
        te.amountFen += fen;
        te.count += 1;
        tagMap.set(tg, te);
      }

      const hist = minorHistStats.get(`${b.flow_type}|${b.major_category}|${b.minor_category}`);
      const minorAvgFen = hist && hist.count >= 2 ? Math.round(hist.sumFen / hist.count) : 0;
      const ratioToAvgX100 = minorAvgFen > 0 ? Math.round((fen * 100) / minorAvgFen) : null;
      const shareBp = curTotalFen > 0 ? Math.round((fen * 10000) / curTotalFen) : null;
      const isSpike = minorAvgFen > 0 && fen >= minorAvgFen * 2 && fen >= 10000;
      const isHighShare = curTotalFen > 0 && fen * 100 >= curTotalFen * 15 && fen >= 5000;
      if (isSpike || isHighShare) {
        outliers.push({
          id: b.id,
          date: b.bill_date,
          majorCategory: b.major_category,
          minorCategory: b.minor_category,
          amountFen: fen,
          note: b.note,
          triggerReason: isSpike ? 'over_2x_category_avg' : 'over_15pct_period_share',
          ratioToAvgX100,
          shareBp,
        });
      }
    }

    outliers.sort((a, b) => b.amountFen - a.amountFen);
    const topTags = Array.from(tagMap.entries())
      .map(([tag, v]) => ({ tag, amountFen: v.amountFen, count: v.count }))
      .sort((a, b) => b.amountFen - a.amountFen || b.count - a.count)
      .slice(0, 10);

    const topTransactions = [...scoped]
      .sort((a, b) => billFenOf(b) - billFenOf(a))
      .slice(0, 5)
      .map((b) => ({
        id: b.id,
        date: b.bill_date,
        majorCategory: b.major_category,
        minorCategory: b.minor_category,
        amountFen: billFenOf(b),
        note: b.note,
      }));

    return {
      outliers: outliers.slice(0, 5),
      topTags,
      topTransactions,
    };
  };

  const sumTaskWindow = (start: string, end: string, taskId: number | null) => {
    const relevant = cycleRows.filter(
      (c) => (taskId === null || c.taskId === taskId) && c.cycleEnd >= start && c.cycleStart <= end,
    );
    let actualCount = 0;
    let effectiveCount = 0;
    let targetSum = 0;
    let settledCycles = 0;
    let achievedCycles = 0;
    for (const c of relevant) {
      actualCount += c.actualCount;
      effectiveCount += c.effectiveCount;
      targetSum += c.targetCount;
      if (c.settled) {
        settledCycles += 1;
        if (c.achieved) achievedCycles += 1;
      }
    }
    return {
      start,
      end,
      actualCount,
      effectiveCount,
      targetCount: targetSum,
      effectiveRateBp: pctBp(effectiveCount, targetSum),
      settledCycles,
      achievedCycles,
      settledAchievedRateBp: pctBp(achievedCycles, settledCycles),
    };
  };

  const archivedSummary = (() => {
    let total = 0;
    let excellent = 0;
    let completed = 0;
    let failed = 0;
    for (const c of taskCards) {
      if (c.status !== 'archived') continue;
      total += 1;
      const lbl =
        c.result_label === '优秀' || c.result_label === '完成' || c.result_label === '失败'
          ? c.result_label
          : gradeFromRate(Number(c.final_rate || 0));
      if (lbl === '优秀') excellent += 1;
      else if (lbl === '完成') completed += 1;
      else failed += 1;
    }
    return { total, excellent, completed, failed };
  })();

  const activeTaskCount = taskCards.filter((c) => c.status === 'active').length;

  const overduePendingCount = todos.filter((t) => t.status === 'pending' && t.todo_date < asOf).length;
  const globalChronicPostponed = todos
    .filter((t) => t.status === 'pending' && (Number(t.postpone_count || 0) >= 1 || t.todo_date < asOf))
    .map((t) => ({
      id: t.id,
      title: t.title,
      originalDate: t.original_date || t.todo_date,
      todoDate: t.todo_date,
      postponeCount: Number(t.postpone_count || 0),
      overdueDays: t.todo_date < asOf ? Math.max(0, daysBetweenInclusive(t.todo_date, asOf) - 1) : 0,
      remindAt: t.remind_at,
    }))
    .sort((a, b) => b.postponeCount - a.postponeCount || b.overdueDays - a.overdueDays)
    .slice(0, 5);

  const sumTodosWindow = (start: string, end: string) => {
    let total = 0;
    let completed = 0;
    let pending = 0;
    let postponed = 0;
    let reopened = 0;
    let onTime = 0;
    let dueCount = 0;
    let remindersTotal = 0;
    let remindersDue = 0;
    let remindersDone = 0;
    let remindersPending = 0;
    const dailySeries: Array<{ date: string; total: number; completed: number; pending: number }> = [];
    const dailyStart = daysBetweenInclusive(start, end) > 31 ? addDays(end, -30) : start;

    let cur = start;
    while (cur <= end) {
      const entry = todoDayMap.get(cur);
      if (entry) {
        total += entry.total;
        completed += entry.completed;
        pending += entry.pending;
        postponed += entry.postponed;
        reopened += entry.reopened;
        onTime += entry.onTime;
        dueCount += entry.dueCount;
        remindersTotal += entry.remindersTotal;
        remindersDue += entry.remindersDue;
        remindersDone += entry.remindersDone;
        remindersPending += entry.remindersPending;
      }
      if (cur >= dailyStart) {
        dailySeries.push({ date: cur, total: entry?.total || 0, completed: entry?.completed || 0, pending: entry?.pending || 0 });
      }
      cur = addDays(cur, 1);
    }

    // 延迟天数 & 标签聚合
    let delaySum = 0;
    let delayedCompletedCount = 0;
    const tagMap = new Map<string, number>();
    for (const t of todos) {
      const planDate = t.todo_date;
      if (planDate < start || planDate > end) continue;
      if (t.status === 'completed' && t.completed_at) {
        const doneDate = t.completed_at.slice(0, 10);
        const due = t.original_date || planDate;
        const delay = doneDate > due ? daysBetweenInclusive(due, doneDate) - 1 : 0;
        delaySum += delay;
        delayedCompletedCount += 1;
      }
      for (const tg of parseTags(t.tags)) {
        tagMap.set(tg, (tagMap.get(tg) || 0) + 1);
      }
    }

    return {
      current: {
        start,
        end,
        totalCount: total,
        completedCount: completed,
        pendingCount: pending,
        overduePendingCount,
        postponeCount: postponed,
        reopenCount: reopened,
        completionRateBp: pctBp(completed, total),
        onTimeRateBp: pctBp(onTime, dueCount),
        reminderStats: {
          total: remindersTotal,
          dueCount: remindersDue,
          doneCount: remindersDone,
          pendingCount: remindersPending,
          onTimeRateBp: pctBp(remindersDone, remindersDue),
        },
        procrastination: {
          avgDelayDays: delayedCompletedCount > 0 ? Math.round((delaySum / delayedCompletedCount) * 100) / 100 : null,
          delayedCompletedCount,
        },
      },
      dailySeries,
      topTags: Array.from(tagMap.entries())
        .map(([tag, count]) => ({ tag, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 8),
    };
  };

  const sumNotesWindow = (start: string, end: string) => {
    let total = 0;
    let chars = 0;
    let activeDays = 0;
    const dailySeries: Array<{ date: string; count: number; chars: number }> = [];
    const dailyStart = daysBetweenInclusive(start, end) > 31 ? addDays(end, -30) : start;

    let cur = start;
    while (cur <= end) {
      const entry = noteDayMap.get(cur);
      if (entry) {
        total += entry.pureNotes;
        chars += entry.chars;
        if (entry.pureNotes > 0) activeDays += 1;
      }
      if (cur >= dailyStart) {
        dailySeries.push({ date: cur, count: entry?.pureNotes || 0, chars: entry?.chars || 0 });
      }
      cur = addDays(cur, 1);
    }

    const tagMap = new Map<string, number>();
    for (const n of pureNotes) {
      if (n.target_date < start || n.target_date > end) continue;
      for (const tg of parseTags(n.tags)) {
        tagMap.set(tg, (tagMap.get(tg) || 0) + 1);
      }
    }

    return {
      current: {
        start,
        end,
        totalCount: total,
        pureNoteCount: total,
        activeDays,
        totalChars: chars,
        avgChars: total > 0 ? Math.round(chars / total) : 0,
        // 兼容旧字段（提醒已迁至 todo 域，不再在 note 域重复计数）
        reminderCount: 0,
        reminderDoneCount: 0,
        reminderPendingCount: 0,
        reminderDueCount: 0,
        reminderHandledRateBp: null as number | null,
      },
      dailySeries,
      topTags: Array.from(tagMap.entries())
        .map(([tag, count]) => ({ tag, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 12),
    };
  };

  const buildCrossDomainTags = (start: string, end: string) => {
    const map = new Map<
      string,
      { billExpenseFen: number; billCount: number; todoCount: number; taskCount: number; noteCount: number }
    >();
    const touch = (tg: string) => {
      let e = map.get(tg);
      if (!e) {
        e = { billExpenseFen: 0, billCount: 0, todoCount: 0, taskCount: 0, noteCount: 0 };
        map.set(tg, e);
      }
      return e;
    };
    for (const b of bills) {
      if (b.bill_date < start || b.bill_date > end || !isBillConfirmed(b)) continue;
      for (const tg of parseTags(b.tags)) {
        const e = touch(tg);
        e.billCount += 1;
        if (b.flow_type === 'expense') e.billExpenseFen += billFenOf(b);
      }
    }
    for (const t of todos) {
      const d = t.todo_date;
      if (d < start || d > end) continue;
      for (const tg of parseTags(t.tags)) touch(tg).todoCount += 1;
    }
    for (const c of taskCards) {
      for (const tg of parseTags(c.tags)) touch(tg).taskCount += 1;
    }
    for (const n of pureNotes) {
      if (n.target_date < start || n.target_date > end) continue;
      for (const tg of parseTags(n.tags)) touch(tg).noteCount += 1;
    }
    return Array.from(map.entries())
      .map(([tag, v]) => ({
        tag,
        ...v,
        totalHits: v.billCount + v.todoCount + v.taskCount + v.noteCount,
      }))
      .sort((a, b) => b.totalHits - a.totalHits || b.billExpenseFen - a.billExpenseFen)
      .slice(0, 10);
  };

  // ============== 5. 准备写入 SQL（bi_day / bi_cycle / bi_snapshot / bi_manifest） ==============
  const stmts: D1PreparedStatement[] = [];
  let daysWritten = 0;

  if (!options.customScope) {
    if (partial) {
      for (const [domain, days] of dirty) {
        if (domain === 'task') {
          stmts.push(db.prepare('DELETE FROM bi_cycle'));
        } else {
          for (const day of days) stmts.push(db.prepare(
            'DELETE FROM bi_day WHERE domain = ? AND business_date = ? AND metric_version = ?'
          ).bind(domain, day, METRIC_VERSION));
        }
      }
    } else {
      stmts.push(
        db.prepare(`DELETE FROM bi_day WHERE metric_version = ?`).bind(METRIC_VERSION),
        db.prepare(`DELETE FROM bi_cycle`),
      );
    }

    for (const [key, agg] of billDayMap.entries()) {
      const [date, dk] = key.split('::');
      if (!affected('bill', date)) continue;
      stmts.push(
        db
          .prepare(
            `INSERT INTO bi_day (domain, business_date, dimension_key, metric_version, payload_json, source_revision, updated_at)
             VALUES ('bill', ?, ?, ?, ?, ?, datetime('now'))
             ON CONFLICT(domain, business_date, dimension_key, metric_version) DO UPDATE SET
               payload_json = excluded.payload_json, source_revision = excluded.source_revision, updated_at = datetime('now')`,
          )
          .bind(date, dk, METRIC_VERSION, JSON.stringify(agg), sourceRevision),
      );
      daysWritten += 1;
    }

    for (const [d, p] of todoDayMap.entries()) {
      if (!affected('todo', d)) continue;
      stmts.push(
        db
          .prepare(
            `INSERT INTO bi_day (domain, business_date, dimension_key, metric_version, payload_json, source_revision, updated_at)
             VALUES ('todo', ?, 'all', ?, ?, ?, datetime('now'))
             ON CONFLICT(domain, business_date, dimension_key, metric_version) DO UPDATE SET
               payload_json = excluded.payload_json, source_revision = excluded.source_revision, updated_at = datetime('now')`,
          )
          .bind(d, METRIC_VERSION, JSON.stringify(p), sourceRevision),
      );
      daysWritten += 1;
    }

    for (const [d, p] of noteDayMap.entries()) {
      if (!affected('note', d)) continue;
      stmts.push(
        db
          .prepare(
            `INSERT INTO bi_day (domain, business_date, dimension_key, metric_version, payload_json, source_revision, updated_at)
             VALUES ('note', ?, 'all', ?, ?, ?, datetime('now'))
             ON CONFLICT(domain, business_date, dimension_key, metric_version) DO UPDATE SET
               payload_json = excluded.payload_json, source_revision = excluded.source_revision, updated_at = datetime('now')`,
          )
          .bind(d, METRIC_VERSION, JSON.stringify(p), sourceRevision),
      );
      daysWritten += 1;
    }

    for (const c of cycleRows) {
      stmts.push(
        db
          .prepare(
            `INSERT INTO bi_cycle (task_id, rule_version, cycle_start, cycle_end, cycle_type, target_count, actual_count, effective_count, achieved, settled, quality, source_revision, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
             ON CONFLICT(task_id, rule_version, cycle_start) DO UPDATE SET
               cycle_end = excluded.cycle_end, target_count = excluded.target_count, actual_count = excluded.actual_count,
               effective_count = excluded.effective_count, achieved = excluded.achieved, settled = excluded.settled,
               quality = excluded.quality, source_revision = excluded.source_revision, updated_at = datetime('now')`,
          )
          .bind(
            c.taskId,
            c.ruleVersion,
            c.cycleStart,
            c.cycleEnd,
            c.cycleType,
            c.targetCount,
            c.actualCount,
            c.effectiveCount,
            c.achieved,
            c.settled,
            c.quality,
            sourceRevision,
          ),
      );
    }
  }

  // ============== 6. 生成热点窗口 / 历史有数据月 / customScope 快照 ==============
  const windows: PeriodWindowSpec[] = [];
  if (options.customScope) {
    const cs = options.customScope;
    const cw = resolveAnalyticsWindow(cs.period || (cs.start && cs.end ? 'custom' : 'mtd'), asOf, cs.start, cs.end);
    if (cw) windows.push(cw);
  } else if (!dailyOnly) {
    const hotKeys = ['today', 'yesterday', 'wtd', 'last_week', 'mtd', 'last_month', 'ytd', 'last_year', 'rolling_7', 'rolling_30'];
    for (const hk of hotKeys) {
      const w = resolveAnalyticsWindow(hk, asOf);
      if (w) windows.push(w);
    }
    const billMonths = new Set<string>();
    for (const b of bills) billMonths.add(b.bill_date.slice(0, 7));
    for (const day of dirty.get('bill') || []) billMonths.add(day.slice(0, 7));
    if (billMonths.size > 0) {
      const sorted = Array.from(billMonths).sort();
      for (const ym of enumerateMonthsBetween(sorted[0], asOf.slice(0, 7))) {
        if (ym === asOf.slice(0, 7)) continue;
        const w = resolveAnalyticsWindow(ym, asOf);
        if (w) windows.push(w);
      }
    }
  }

  const billScopesToCheck: Array<{ flowType: 'expense' | 'income' | 'all'; major: string | null; minor: string | null }> = [
    { flowType: 'all', major: null, minor: null },
    { flowType: 'expense', major: null, minor: null },
    { flowType: 'income', major: null, minor: null },
  ];
  for (const m of billMajors) {
    const [f, maj] = m.split('|');
    billScopesToCheck.push({ flowType: f as 'expense' | 'income', major: maj, minor: null });
  }
  for (const cp of billCatPairs) {
    const [f, maj, min] = cp.split('|');
    billScopesToCheck.push({ flowType: f as 'expense' | 'income', major: maj, minor: min });
  }
  // 将历史 bi_manifest 中已发布过的 bill 分类组合也纳入检测：一旦该分类最后一笔被删空，
  // 必须写入一条 0 值快照覆盖旧 manifest，避免残留幽灵金额！
  for (const scopeKey of existingGenMap.keys()) {
    if (!scopeKey.includes('|d=bill|')) continue;
    const fMatch = scopeKey.match(/\|f=([^|]+)/);
    const majMatch = scopeKey.match(/\|maj=([^|]+)/);
    const minMatch = scopeKey.match(/\|min=([^|]+)/);
    const f = fMatch?.[1] === 'income' || fMatch?.[1] === 'all' ? fMatch[1] : 'expense';
    const maj = majMatch && majMatch[1] !== '_' ? decodeURIComponent(majMatch[1]) : null;
    const min = minMatch && minMatch[1] !== '_' ? decodeURIComponent(minMatch[1]) : null;
    if (!billScopesToCheck.some((s) => s.flowType === f && s.major === maj && s.minor === min)) {
      billScopesToCheck.push({ flowType: f, major: maj, minor: min });
    }
  }

  // 若是 customScope 指定了某个冷门分类（甚至无数据），确保一定落盘 0 值快照以免死循环 pending
  if (options.customScope && options.customScope.domain === 'bill') {
    const cs = options.customScope;
    const f = cs.flowType || 'expense';
    const maj = cs.majorCategory || null;
    const min = cs.minorCategory || null;
    if (!billScopesToCheck.some((s) => s.flowType === f && s.major === maj && s.minor === min)) {
      billScopesToCheck.push({ flowType: f, major: maj, minor: min });
    }
  }

  const beforeSnapshots = stmts.length;
  let snapshotsWritten = 0;

  const publishSnapshot = (params: {
    domain: AnalyticsDomain;
    w: PeriodWindowSpec;
    flowType?: 'expense' | 'income' | 'all';
    majorCategory?: string | null;
    minorCategory?: string | null;
    taskId?: number | null;
    current: Record<string, unknown>;
    comparisons: Record<string, unknown>;
    breakdown?: Record<string, unknown>;
    quality?: Record<string, unknown>;
  }) => {
    const scopeKey = buildScopeKey({
      domain: params.domain,
      periodType: params.w.periodType,
      start: params.w.current.start,
      end: params.w.current.end,
      asOf,
      flowType: params.flowType || 'expense',
      majorCategory: params.majorCategory || null,
      minorCategory: params.minorCategory || null,
      taskId: params.taskId ?? null,
    });
    const nextGen = (existingGenMap.get(scopeKey) || 0) + 1;
    existingGenMap.set(scopeKey, nextGen);
    const snapshotId = buildSnapshotId(scopeKey, nextGen) + '_' + crypto.randomUUID();

    stmts.push(
      db
        .prepare(
          `INSERT INTO bi_snapshot (snapshot_id, scope_key, metric_version, generation, domain, period_type, start_date, end_date, as_of, source_revision, current_json, comparisons_json, breakdown_json, quality_json, generated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          snapshotId,
          scopeKey,
          METRIC_VERSION,
          nextGen,
          params.domain,
          params.w.periodType,
          params.w.current.start,
          params.w.current.end,
          asOf,
          sourceRevision,
          JSON.stringify(params.current),
          JSON.stringify(params.comparisons),
          JSON.stringify(params.breakdown || {}),
          JSON.stringify(params.quality || { coverage: 'recorded_only', metricVersion: METRIC_VERSION }),
          generatedAt,
        ),
      db
        .prepare(
          `INSERT INTO bi_manifest (scope_key, metric_version, snapshot_id, generation, source_revision, status, updated_at)
           VALUES (?, ?, ?, ?, ?, 'ready', datetime('now'))
           ON CONFLICT(scope_key, metric_version) DO UPDATE SET
             snapshot_id = excluded.snapshot_id, generation = excluded.generation,
             source_revision = excluded.source_revision, status = 'ready', updated_at = datetime('now')
             WHERE excluded.source_revision >= bi_manifest.source_revision`,
        )
        .bind(scopeKey, METRIC_VERSION, snapshotId, nextGen, sourceRevision),
    );
    snapshotsWritten += 1;
  };

  for (const w of windows) {
    const cs = options.customScope;

    // ---- 账单快照（仅活跃分类 + 顶层 + 已存在旧 manifest 需归零的范围） ----
    if (cs ? cs.domain === 'bill' : includes('bill')) {
      for (const sc of billScopesToCheck) {
        if (cs) {
          if (
            sc.flowType !== (cs.flowType || 'expense') ||
            sc.major !== (cs.majorCategory || null) ||
            sc.minor !== (cs.minorCategory || null)
          ) {
            continue;
          }
        }

        const cur = sumBillDayRange(billDayMap, sc.flowType, sc.major, sc.minor, w.current.start, w.current.end);
        const prev = sumBillDayRange(billDayMap, sc.flowType, sc.major, sc.minor, w.previous.start, w.previous.end);
        const yoy = sumBillDayRange(billDayMap, sc.flowType, sc.major, sc.minor, w.yearAgo.start, w.yearAgo.end);

        const scopeKey = buildScopeKey({
          domain: 'bill',
          periodType: w.periodType,
          start: w.current.start,
          end: w.current.end,
          asOf,
          flowType: sc.flowType,
          majorCategory: sc.major,
          minorCategory: sc.minor,
          taskId: null,
        });

        const isTopLevel = !sc.major && !sc.minor;
        const hasAnyData = cur.agg.hasRows || prev.agg.hasRows || yoy.agg.hasRows;
        const previouslyPublished = existingGenMap.has(scopeKey);
        if (!cs && !isTopLevel && !hasAnyData && !previouslyPublished) {
          continue;
        }


        const prevMetric = computeChangeBp(cur.agg.amountFen, prev.agg.amountFen, prev.agg.hasRows);
        const yoyMetric = computeChangeBp(cur.agg.amountFen, yoy.agg.amountFen, yoy.agg.hasRows);

        // 预测（Run-rate）
        const winMeta = computeFullWindowMeta(w);
        const isProjected = !w.current.isComplete && w.current.days > 0 && winMeta.totalWindowDays > w.current.days;
        const projectedAmountFen = isProjected
          ? Math.round((cur.agg.amountFen / w.current.days) * winMeta.totalWindowDays)
          : cur.agg.amountFen;
        const prevFull = sumBillDayRange(billDayMap, sc.flowType, sc.major, sc.minor, winMeta.prevFullStart, winMeta.prevFullEnd);
        const projCmp = computeChangeBp(projectedAmountFen, prevFull.agg.amountFen, prevFull.agg.hasRows);

        // 工作日 vs 周末
        const weekdayAvgFen = cur.weekdayDays > 0 ? Math.round(cur.weekdayAmountFen / cur.weekdayDays) : 0;
        const weekendAvgFen = cur.weekendDays > 0 ? Math.round(cur.weekendAmountFen / cur.weekendDays) : 0;
        const weekendVsWeekdayBp =
          weekdayAvgFen > 0 && weekendAvgFen > 0 ? Math.round(((weekendAvgFen - weekdayAvgFen) * 10000) / weekdayAvgFen) : null;

        const breakdown: Record<string, unknown> = {};
        let concentration: { top1RatioBp: number | null; top3RatioBp: number | null } | undefined;

        if (sc.flowType !== 'all' && !sc.minor) {
          if (!sc.major) {
            const majorsList = Array.from(billMajors)
              .filter((k) => k.startsWith(`${sc.flowType}|`))
              .map((k) => k.split('|')[1])
              .map((majName) => {
                const mc = sumBillDayRange(billDayMap, sc.flowType, majName, null, w.current.start, w.current.end).agg;
                const mp = sumBillDayRange(billDayMap, sc.flowType, majName, null, w.previous.start, w.previous.end).agg;
                const ch = computeChangeBp(mc.amountFen, mp.amountFen, mp.hasRows);
                return {
                  majorCategory: majName,
                  amountFen: mc.amountFen,
                  confirmedCount: mc.confirmedCount,
                  ratioBp: cur.agg.amountFen > 0 ? Math.round((mc.amountFen * 10000) / cur.agg.amountFen) : 0,
                  deltaFen: mc.amountFen - mp.amountFen,
                  changeBp: ch.changeBp,
                  reason: ch.reason,
                };
              })
              .filter((x) => x.amountFen > 0 || x.deltaFen !== 0)
              .sort((a, b) => b.amountFen - a.amountFen);
            breakdown.majors = majorsList;
            breakdown.risingCategories = [...majorsList]
              .filter((x) => x.deltaFen > 0)
              .sort((a, b) => b.deltaFen - a.deltaFen)
              .slice(0, 3);
            breakdown.fallingCategories = [...majorsList]
              .filter((x) => x.deltaFen < 0)
              .sort((a, b) => a.deltaFen - b.deltaFen)
              .slice(0, 3);

            const top1 = majorsList[0]?.amountFen || 0;
            const top3 = majorsList.slice(0, 3).reduce((s, x) => s + x.amountFen, 0);
            concentration = {
              top1RatioBp: pctBp(top1, cur.agg.amountFen),
              top3RatioBp: pctBp(top3, cur.agg.amountFen),
            };
          } else {
            const minorsList = Array.from(billCatPairs)
              .filter((k) => k.startsWith(`${sc.flowType}|${sc.major}|`))
              .map((k) => k.split('|')[2])
              .map((minName) => {
                const mc = sumBillDayRange(billDayMap, sc.flowType, sc.major, minName, w.current.start, w.current.end).agg;
                const mp = sumBillDayRange(billDayMap, sc.flowType, sc.major, minName, w.previous.start, w.previous.end).agg;
                const ch = computeChangeBp(mc.amountFen, mp.amountFen, mp.hasRows);
                return {
                  minorCategory: minName,
                  amountFen: mc.amountFen,
                  confirmedCount: mc.confirmedCount,
                  ratioBp: cur.agg.amountFen > 0 ? Math.round((mc.amountFen * 10000) / cur.agg.amountFen) : 0,
                  deltaFen: mc.amountFen - mp.amountFen,
                  changeBp: ch.changeBp,
                  reason: ch.reason,
                };
              })
              .filter((x) => x.amountFen > 0 || x.deltaFen !== 0)
              .sort((a, b) => b.amountFen - a.amountFen);
            breakdown.minors = minorsList;
            const top1 = minorsList[0]?.amountFen || 0;
            const top3 = minorsList.slice(0, 3).reduce((s, x) => s + x.amountFen, 0);
            concentration = {
              top1RatioBp: pctBp(top1, cur.agg.amountFen),
              top3RatioBp: pctBp(top3, cur.agg.amountFen),
            };
          }
        }

        // 二阶趋势、异常、标签、Top 交易（有数据时或顶层/大类挂载，保持快照紧凑）
        if (hasAnyData && (isTopLevel || !sc.minor || Boolean(cs))) {
          const enrich = buildBillEnrichments(w, sc.flowType, sc.major, sc.minor, cur.agg.amountFen);
          breakdown.trends = buildBillTrendSeries(w, sc.flowType, sc.major, sc.minor);
          breakdown.anomalies = { outliers: enrich.outliers };
          breakdown.topTags = enrich.topTags;
          breakdown.topTransactions = enrich.topTransactions;
        }

        const currentObj = {
          ...formatBillWindowMetrics(cur.agg, w.current.days, cur.activeDays, w.current.start, w.current.end, w.current.isComplete),
          projection: {
            isProjected,
            totalWindowDays: winMeta.totalWindowDays,
            elapsedDays: w.current.days,
            projectedAmountFen,
            prevFullPeriodAmountFen: prevFull.agg.amountFen,
            projectedDeltaFen: projCmp.deltaFen,
            projectedChangeBp: projCmp.changeBp,
          },
          structure: {
            weekdayVsWeekend: {
              weekdayDays: cur.weekdayDays,
              weekendDays: cur.weekendDays,
              weekdayAmountFen: cur.weekdayAmountFen,
              weekendAmountFen: cur.weekendAmountFen,
              weekdayAvgFen,
              weekendAvgFen,
              weekendVsWeekdayBp,
            },
            ...(concentration ? { concentration } : {}),
          },
        };
        const prevObj = {
          ...formatBillWindowMetrics(prev.agg, w.previous.days, prev.activeDays, w.previous.start, w.previous.end, w.previous.isComplete),
          ...prevMetric,
        };
        const yoyObj = {
          ...formatBillWindowMetrics(yoy.agg, w.yearAgo.days, yoy.activeDays, w.yearAgo.start, w.yearAgo.end, w.yearAgo.isComplete),
          ...yoyMetric,
        };

        publishSnapshot({
          domain: 'bill',
          w,
          flowType: sc.flowType,
          majorCategory: sc.major,
          minorCategory: sc.minor,
          current: currentObj,
          comparisons: { previous: prevObj, yearAgo: yoyObj },
          breakdown,
        });
      }
    }

    // ---- 习惯快照 ----
    if (cs ? cs.domain === 'task' : includes('task')) {
      const taskIdFilter = cs?.taskId ?? null;
      const taskCurBase = sumTaskWindow(w.current.start, w.current.end, taskIdFilter);
      const taskPrev = sumTaskWindow(w.previous.start, w.previous.end, taskIdFilter);
      const effectiveRateDeltaBp =
        taskCurBase.effectiveRateBp !== null && taskPrev.effectiveRateBp !== null
          ? taskCurBase.effectiveRateBp - taskPrev.effectiveRateBp
          : null;

      // 星期分布（优先窗口内 ≥ 7 次打卡，否则取全部历史）
      const windowHits = taskCheckins.filter(
        (h) => (taskIdFilter === null || h.task_card_id === taskIdFilter) && h.checkin_date >= w.current.start && h.checkin_date <= w.current.end,
      );
      const basis: 'window' | 'all_time' = windowHits.length >= 7 ? 'window' : 'all_time';
      const distSource = basis === 'window' ? windowHits : taskCheckins.filter((h) => taskIdFilter === null || h.task_card_id === taskIdFilter);
      const wdCounts = [0, 0, 0, 0, 0, 0, 0];
      for (const h of distSource) {
        wdCounts[toMonFirstIndex(h.checkin_date)] += 1;
      }
      const weekdayDistribution = WEEKDAY_NAMES_MON_FIRST.map((weekday, idx) => ({
        weekday,
        weekdayIndex: idx,
        count: wdCounts[idx],
      }));
      const weakestWeekday =
        distSource.length > 0
          ? [...weekdayDistribution].sort((a, b) => a.count - b.count || a.weekdayIndex - b.weekdayIndex)[0]
          : null;

      const taskBreakdownList = taskCards
        .filter((c) => taskIdFilter === null || c.id === taskIdFilter)
        .map((c) => {
          const sum = sumTaskWindow(w.current.start, w.current.end, c.id);
          const streak = computeTaskStreaks(taskCyclesById.get(c.id) || []);
          return {
            id: c.id,
            name: c.name,
            status: c.status,
            cycleType: c.cycle_type,
            ruleTargetCount: c.target_count,
            startDate: c.start_date,
            endDate: c.end_date,
            finalRate: c.final_rate,
            resultLabel: c.result_label || null,
            currentStreak: streak.currentStreak,
            bestStreak: streak.bestStreak,
            ...sum,
          };
        });

      const activeWithTarget = taskBreakdownList.filter((t) => t.status === 'active' && t.targetCount > 0 && t.effectiveRateBp !== null);
      const hardestTasks = [...activeWithTarget]
        .sort((a, b) => (a.effectiveRateBp ?? 0) - (b.effectiveRateBp ?? 0) || a.currentStreak - b.currentStreak)
        .slice(0, 3);
      const mostConsistentTasks = [...activeWithTarget]
        .sort((a, b) => (b.effectiveRateBp ?? 0) - (a.effectiveRateBp ?? 0) || b.currentStreak - a.currentStreak)
        .slice(0, 3);

      publishSnapshot({
        domain: 'task',
        w,
        flowType: 'expense',
        taskId: taskIdFilter,
        current: {
          ...taskCurBase,
          activeTaskCount,
          archivedSummary,
          weakestWeekday: weakestWeekday ? { ...weakestWeekday, basis } : null,
        },
        comparisons: {
          previous: {
            ...taskPrev,
            effectiveRateDeltaBp,
          },
        },
        breakdown: {
          tasks: taskBreakdownList,
          weekdayDistribution,
          weekdayBasis: basis,
          hardestTasks,
          mostConsistentTasks,
        },
      });
    }

    // ---- 待办与提醒快照 ----
    if (cs ? cs.domain === 'todo' : includes('todo')) {
      const todoCur = sumTodosWindow(w.current.start, w.current.end);
      const todoPrev = sumTodosWindow(w.previous.start, w.previous.end);
      const completionRateDeltaBp =
        todoCur.current.completionRateBp !== null && todoPrev.current.completionRateBp !== null
          ? todoCur.current.completionRateBp - todoPrev.current.completionRateBp
          : null;

      publishSnapshot({
        domain: 'todo',
        w,
        flowType: 'expense',
        current: todoCur.current,
        comparisons: {
          previous: {
            ...todoPrev.current,
            completionRateDeltaBp,
            postponeDelta: todoCur.current.postponeCount - todoPrev.current.postponeCount,
          },
        },
        breakdown: {
          dailySeries: todoCur.dailySeries,
          chronicPostponed: globalChronicPostponed,
          topTags: todoCur.topTags,
        },
      });
    }

    // ---- 纯笔记快照 ----
    if (cs ? cs.domain === 'note' : includes('note')) {
      const noteCur = sumNotesWindow(w.current.start, w.current.end);
      const notePrev = sumNotesWindow(w.previous.start, w.previous.end);
      publishSnapshot({
        domain: 'note',
        w,
        flowType: 'expense',
        current: noteCur.current,
        comparisons: {
          previous: {
            ...notePrev.current,
            countDelta: noteCur.current.pureNoteCount - notePrev.current.pureNoteCount,
          },
        },
        breakdown: {
          dailySeries: noteCur.dailySeries,
          topTags: noteCur.topTags,
        },
      });
    }

    // ---- 跨域总览快照（含完整四域环比 + 跨域标签 + 客观亮点） ----
    if (cs ? cs.domain === 'overview' : includes('overview')) {
      const expCur = sumBillDayRange(billDayMap, 'expense', null, null, w.current.start, w.current.end).agg;
      const incCur = sumBillDayRange(billDayMap, 'income', null, null, w.current.start, w.current.end).agg;
      const expPrev = sumBillDayRange(billDayMap, 'expense', null, null, w.previous.start, w.previous.end).agg;
      const incPrev = sumBillDayRange(billDayMap, 'income', null, null, w.previous.start, w.previous.end).agg;

      const taskCur = sumTaskWindow(w.current.start, w.current.end, null);
      const taskPrev = sumTaskWindow(w.previous.start, w.previous.end, null);
      const todoCur = sumTodosWindow(w.current.start, w.current.end).current;
      const todoPrev = sumTodosWindow(w.previous.start, w.previous.end).current;
      const noteCur = sumNotesWindow(w.current.start, w.current.end).current;
      const notePrev = sumNotesWindow(w.previous.start, w.previous.end).current;

      const expCmp = computeChangeBp(expCur.amountFen, expPrev.amountFen, expPrev.hasRows);
      const incCmp = computeChangeBp(incCur.amountFen, incPrev.amountFen, incPrev.hasRows);
      const winMeta = computeFullWindowMeta(w);
      const projectedExpenseFen =
        !w.current.isComplete && w.current.days > 0 && winMeta.totalWindowDays > w.current.days
          ? Math.round((expCur.amountFen / w.current.days) * winMeta.totalWindowDays)
          : expCur.amountFen;

      const highlights: Array<{ type: string; severity: 'info' | 'warn' | 'good'; message: string }> = [];
      if (expCmp.changeBp !== null && expCmp.changeBp >= 2000 && expCur.amountFen >= 10000) {
        highlights.push({
          type: 'expense_surge',
          severity: 'warn',
          message: `支出较上期增加 ¥${(expCmp.deltaFen / 100).toFixed(2)}（+${(expCmp.changeBp / 100).toFixed(1)}%）`,
        });
      }
      const pendingBillCount = expCur.pendingCount + incCur.pendingCount;
      if (pendingBillCount > 0) {
        highlights.push({
          type: 'pending_bills',
          severity: 'info',
          message: `有 ${pendingBillCount} 笔账单待补金额`,
        });
      }
      if (overduePendingCount > 0) {
        highlights.push({
          type: 'overdue_todos',
          severity: 'warn',
          message: `有 ${overduePendingCount} 项待办已逾期未完成`,
        });
      }
      if (taskCur.effectiveRateBp !== null && taskCur.effectiveRateBp >= 9000) {
        highlights.push({
          type: 'task_strong',
          severity: 'good',
          message: `习惯综合达标率达 ${(taskCur.effectiveRateBp / 100).toFixed(1)}%`,
        });
      }
      for (const c of taskCards) {
        if (c.status === 'active') {
          const st = computeTaskStreaks(taskCyclesById.get(c.id) || []);
          if (st.currentStreak >= 3) {
            highlights.push({
              type: 'task_streak',
              severity: 'good',
              message: `「${c.name}」已连续达标 ${st.currentStreak} 个周期`,
            });
            break;
          }
        }
      }

      publishSnapshot({
        domain: 'overview',
        w,
        flowType: 'all',
        current: {
          start: w.current.start,
          end: w.current.end,
          days: daysBetweenInclusive(w.current.start, w.current.end),
          expenseFen: expCur.amountFen,
          incomeFen: incCur.amountFen,
          netBalanceFen: incCur.amountFen - expCur.amountFen,
          projectedExpenseFen,
          pendingBillCount,
          taskEffectiveRateBp: taskCur.effectiveRateBp,
          todoTotalCount: todoCur.totalCount,
          todoCompletedCount: todoCur.completedCount,
          todoPendingCount: todoCur.pendingCount,
          todoCompletionRateBp: todoCur.completionRateBp,
          overduePendingCount,
          reminderTotalCount: todoCur.reminderStats.total,
          reminderPendingCount: todoCur.reminderStats.pendingCount,
          noteCount: noteCur.pureNoteCount,
        },
        comparisons: {
          previous: {
            start: w.previous.start,
            end: w.previous.end,
            expenseFen: expPrev.amountFen,
            expenseDeltaFen: expCmp.deltaFen,
            expenseChangeBp: expCmp.changeBp,
            incomeFen: incPrev.amountFen,
            incomeDeltaFen: incCmp.deltaFen,
            incomeChangeBp: incCmp.changeBp,
            netBalanceFen: incPrev.amountFen - expPrev.amountFen,
            netBalanceDeltaFen: incCur.amountFen - expCur.amountFen - (incPrev.amountFen - expPrev.amountFen),
            taskEffectiveRateBp: taskPrev.effectiveRateBp,
            taskEffectiveRateDeltaBp:
              taskCur.effectiveRateBp !== null && taskPrev.effectiveRateBp !== null
                ? taskCur.effectiveRateBp - taskPrev.effectiveRateBp
                : null,
            todoCompletionRateBp: todoPrev.completionRateBp,
            todoCompletionRateDeltaBp:
              todoCur.completionRateBp !== null && todoPrev.completionRateBp !== null
                ? todoCur.completionRateBp - todoPrev.completionRateBp
                : null,
            noteCount: notePrev.pureNoteCount,
            noteCountDelta: noteCur.pureNoteCount - notePrev.pureNoteCount,
          },
        },
        breakdown: {
          crossDomainTags: buildCrossDomainTags(w.current.start, w.current.end),
          highlights,
        },
      });
    }
  }

  // 更新水位元数据 & 标记 bi_dirty 完成（仅全范围刷新时推进水位）
  if (!options.customScope) {
    stmts.push(
      db
        .prepare(
          `INSERT INTO bi_meta (key, value, updated_at) VALUES ('last_source_revision_v2', ?, datetime('now'))
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`,
        )
        .bind(String(sourceRevision)),
      db
        .prepare(
          `INSERT INTO bi_meta (key, value, updated_at) VALUES ('last_as_of', ?, datetime('now'))
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`,
        )
        .bind(asOf),
      db
        .prepare(`UPDATE bi_dirty SET status = 'done' WHERE status = 'pending' AND revision <= ?`)
        .bind(sourceRevision),
    );
  }

  // Do not publish a snapshot built from facts spanning multiple revisions.
  if (await getCurrentRevision(db) !== sourceRevision) throw new Error('analytics_revision_changed');
  // 分批提交避免 D1 单批语句超限
  const CHUNK_SIZE = 100;
  // Keep the snapshot/manifest pairs together even across chunk boundaries.
  for (let i = 0; i < beforeSnapshots; i += CHUNK_SIZE) {
    await db.batch(stmts.slice(i, Math.min(i + CHUNK_SIZE, beforeSnapshots)));
  }
  for (let i = beforeSnapshots; i < stmts.length; i += CHUNK_SIZE) {
    await db.batch(stmts.slice(i, i + CHUNK_SIZE));
  }

  // ============== 7. 原子切换 manifest 后自动 GC 旧版本快照与过期队列 ==============
  let prunedSnapshots = 0;
  if (dailyOnly) {
    return { sourceRevision, snapshotsWritten, daysWritten, cyclesWritten: 0, prunedSnapshots, mode };
  }
  if (!options.customScope) {
    const staleAsOf = addDays(asOf, -1);
    const delExpiredManifest = await db
      .prepare(
        `DELETE FROM bi_manifest
         WHERE metric_version = ?
           AND snapshot_id IN (SELECT snapshot_id FROM bi_snapshot WHERE metric_version = ? AND as_of < ?)`,
      )
      .bind(METRIC_VERSION, METRIC_VERSION, staleAsOf)
      .run();
    const delOrphanSnaps = await db
      .prepare(
        `DELETE FROM bi_snapshot
         WHERE metric_version = ?
           AND NOT EXISTS (SELECT 1 FROM bi_manifest m WHERE m.snapshot_id = bi_snapshot.snapshot_id)`,
      )
      .bind(METRIC_VERSION)
      .run();
    prunedSnapshots = Number(delOrphanSnaps.meta?.changes || 0) + Number(delExpiredManifest.meta?.changes || 0);

    await db.batch([
      db.prepare(`DELETE FROM bi_job WHERE status IN ('done', 'failed') AND updated_at < datetime('now', '-7 days')`),
      db.prepare(`DELETE FROM bi_dirty WHERE status = 'done' AND created_at < datetime('now', '-7 days')`),
    ]);
  } else {
    const delOrphanSnaps = await db
      .prepare(
        `DELETE FROM bi_snapshot
         WHERE metric_version = ?
           AND NOT EXISTS (SELECT 1 FROM bi_manifest m WHERE m.snapshot_id = bi_snapshot.snapshot_id)`,
      )
      .bind(METRIC_VERSION)
      .run();
    prunedSnapshots = Number(delOrphanSnaps.meta?.changes || 0);
  }

  return {
    sourceRevision,
    snapshotsWritten,
    daysWritten,
    cyclesWritten: cycleRows.length,
    prunedSnapshots,
    mode,
  };
}

/**
 * 消费 bi_job 队列（由 /api/analytics/query 的 202 后台 waitUntil、AI 工具与 Cron 调用）
 */
export async function processPendingBiJobs(env: Env, limit = 5): Promise<{ processed: number; failed: number }> {
  const res = await env.DB.prepare(
    `SELECT job_id, scope_key, as_of, params_json FROM bi_job WHERE status = 'pending' ORDER BY created_at ASC LIMIT ?`,
  )
    .bind(limit)
    .all<{ job_id: string; scope_key: string | null; as_of: string; params_json: string }>();

  const jobs = res.results || [];
  let processed = 0;
  let failed = 0;

  for (const job of jobs) {
    const claimed = await env.DB.prepare(
      `UPDATE bi_job SET status = 'running', updated_at = datetime('now') WHERE job_id = ? AND status = 'pending'`,
    )
      .bind(job.job_id)
      .run();
    if (!claimed.meta?.changes) continue;

    try {
      const p = JSON.parse(job.params_json || '{}') as {
        domain?: AnalyticsDomain;
        period?: string;
        startDate?: string;
        endDate?: string;
        flowType?: 'expense' | 'income' | 'all';
        majorCategory?: string | null;
        minorCategory?: string | null;
        taskId?: number | null;
      };
      await refreshAnalytics(env, {
        asOf: job.as_of,
        mode: 'incremental',
        customScope: p.domain
          ? {
              domain: p.domain,
              period: p.period,
              start: p.startDate,
              end: p.endDate,
              flowType: p.flowType,
              majorCategory: p.majorCategory ?? null,
              minorCategory: p.minorCategory ?? null,
              taskId: p.taskId ?? null,
            }
          : undefined,
      });
      await env.DB.prepare(`UPDATE bi_job SET status = 'done', error_message = NULL, updated_at = datetime('now') WHERE job_id = ?`)
        .bind(job.job_id)
        .run();
      processed += 1;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'job_failed';
      await env.DB.prepare(`UPDATE bi_job SET status = 'failed', error_message = ?, updated_at = datetime('now') WHERE job_id = ?`)
        .bind(msg.slice(0, 300), job.job_id)
        .run();
      failed += 1;
    }
  }

  return { processed, failed };
}
