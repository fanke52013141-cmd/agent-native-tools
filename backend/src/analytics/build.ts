import { Env } from '../types';
import { computeChangeBp } from '../utils/money';
import { addDays, daysBetweenInclusive, getCycleEndFromStart, getMonthBounds, getShanghaiDateTime, getTaskCycleKey, getWeekBounds, toShanghaiDateStr } from '../utils/time';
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

/**
 * 构建单一账单范围快照（直接从 bi_day 可加聚合组合，绝不在读请求端执行）
 */
function sumBillDayRange(
  dayMap: Map<string, BillDayAgg>,
  flowType: 'expense' | 'income' | 'all',
  major: string | null,
  minor: string | null,
  start: string,
  end: string,
): { agg: BillDayAgg; activeDays: number } {
  const dk = dimKeyBill(flowType, major, minor);
  const acc = emptyBillAgg();
  let activeDays = 0;
  let cur = start;
  while (cur <= end) {
    const entry = dayMap.get(`${cur}::${dk}`);
    if (entry && entry.hasRows) {
      mergeBillAgg(acc, entry);
      if (entry.confirmedCount > 0) activeDays += 1;
    }
    cur = addDays(cur, 1);
  }
  return { agg: acc, activeDays };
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

/**
 * A5 核心：D1 轻量数据仓库物化构建器
 * - 写入 bi_day（4 域可加日汇总）、bi_cycle（任务规则版本周期汇总）、bi_snapshot 与 bi_manifest（原子切换 generation）
 * - rebuild：全量重算且幂等（重复执行数值不变，绝不累加）
 * - incremental：读取 change_log 增量水位并刷新受影响日期与反向依赖窗口（例如改 2 月自动刷新 3 月环比与 YTD）
 */
export async function refreshAnalytics(
  env: Env,
  options: { asOf: string; mode?: 'rebuild' | 'incremental'; customScope?: { domain: AnalyticsDomain; start: string; end: string; flowType?: 'expense' | 'income' | 'all'; majorCategory?: string | null; minorCategory?: string | null; taskId?: number | null } },
): Promise<{
  sourceRevision: number;
  snapshotsWritten: number;
  daysWritten: number;
  cyclesWritten: number;
  mode: string;
}> {
  const db = env.DB;
  const asOf = options.asOf;
  const mode = options.mode || 'rebuild';
  const generatedAt = `${getShanghaiDateTime()}:00+08:00`.replace(' ', 'T');

  const sourceRevision = await getCurrentRevision(db);
  const lastRevRow = await db.prepare(`SELECT value FROM bi_meta WHERE key = 'last_source_revision'`).first<{ value: string }>();
  const lastRev = Number(lastRevRow?.value || 0);

  // 拉取最新基础事实表（仅在构建器运行，绝不在 reader.ts 运行！）
  const [billsRes, categoriesRes, taskCardsRes, taskRulesRes, taskCheckinsRes, todosRes, notesRes, manifestsRes] = await Promise.all([
    db
      .prepare(
        `SELECT id, flow_type, major_category, minor_category, amount, amount_fen, status, bill_date, note
         FROM bills WHERE status != 'deleted'`,
      )
      .all<BillFactRow>(),
    db.prepare(`SELECT flow_type, major_name, minor_name FROM categories WHERE is_active = 1`).all<{ flow_type: 'expense' | 'income'; major_name: string; minor_name: string }>(),
    db
      .prepare(`SELECT id, name, description, cycle_type, target_count, status, created_at FROM task_cards WHERE is_deleted = 0`)
      .all<{ id: number; name: string; description: string; cycle_type: 'daily' | 'weekly' | 'monthly'; target_count: number; status: 'active' | 'archived'; created_at: string }>(),
    db
      .prepare(`SELECT task_card_id, version, effective_from, effective_to, cycle_type, target_count, status, quality FROM task_rule_versions ORDER BY task_card_id ASC, version ASC`)
      .all<{ task_card_id: number; version: number; effective_from: string; effective_to: string | null; cycle_type: 'daily' | 'weekly' | 'monthly'; target_count: number; status: string; quality: string }>(),
    db
      .prepare(`SELECT id, task_card_id, checkin_date, cycle_key, rule_version FROM task_checkins WHERE is_deleted = 0`)
      .all<{ id: number; task_card_id: number; checkin_date: string; cycle_key: string; rule_version: number }>(),
    db
      .prepare(`SELECT id, title, todo_date, original_date, status, completed_at, postpone_count, reopen_count FROM todos WHERE is_deleted = 0`)
      .all<{ id: number; title: string; todo_date: string; original_date: string; status: string; completed_at: string | null; postpone_count: number; reopen_count: number }>(),
    db
      .prepare(`SELECT id, note_type, target_date, remind_at, reminder_status FROM notes WHERE is_deleted = 0`)
      .all<{ id: number; note_type: string; target_date: string; remind_at: string | null; reminder_status: string }>(),
    db
      .prepare(`SELECT scope_key, generation FROM bi_manifest WHERE metric_version = ?`)
      .bind(METRIC_VERSION)
      .all<{ scope_key: string; generation: number }>(),
  ]);

  const bills = billsRes.results || [];
  const categories = categoriesRes.results || [];
  const taskCards = taskCardsRes.results || [];
  const taskRules = taskRulesRes.results || [];
  const taskCheckins = taskCheckinsRes.results || [];
  const todos = todosRes.results || [];
  const notes = notesRes.results || [];

  const existingGenMap = new Map<string, number>();
  for (const m of manifestsRes.results || []) {
    existingGenMap.set(m.scope_key, Number(m.generation || 0));
  }

  // ============== 1. 构建账单 bi_day ==============
  const billDayMap = new Map<string, BillDayAgg>();
  const billCatPairs = new Set<string>(); // `${flowType}|${major}|${minor}`
  const billMajors = new Set<string>();   // `${flowType}|${major}`
  for (const c of categories) {
    billMajors.add(`${c.flow_type}|${c.major_name}`);
    billCatPairs.add(`${c.flow_type}|${c.major_name}|${c.minor_name}`);
  }

  const addToBillDay = (date: string, dk: string, fen: number, isConfirmed: boolean, flow: 'expense' | 'income', id: number, note: string) => {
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
    const fen = b.amount_fen !== null && b.amount_fen !== undefined ? Number(b.amount_fen) : b.amount !== null ? Math.round(Number(b.amount) * 100) : 0;
    const isConfirmed = b.status === 'confirmed' && (b.amount_fen !== null || b.amount !== null);
    billMajors.add(`${b.flow_type}|${b.major_category}`);
    billCatPairs.add(`${b.flow_type}|${b.major_category}|${b.minor_category}`);

    addToBillDay(b.bill_date, dimKeyBill('all'), fen, isConfirmed, b.flow_type, b.id, b.note);
    addToBillDay(b.bill_date, dimKeyBill(b.flow_type), fen, isConfirmed, b.flow_type, b.id, b.note);
    addToBillDay(b.bill_date, dimKeyBill(b.flow_type, b.major_category), fen, isConfirmed, b.flow_type, b.id, b.note);
    addToBillDay(b.bill_date, dimKeyBill(b.flow_type, b.major_category, b.minor_category), fen, isConfirmed, b.flow_type, b.id, b.note);
  }

  // ============== 2. 构建任务周期 bi_cycle（含无打卡应计周期 + 规则版本切分） ==============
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
  const cycleRows: CycleRow[] = [];

  for (const card of taskCards) {
    const rules = taskRules.filter((r) => r.task_card_id === card.id);
    const effectiveRules =
      rules.length > 0
        ? rules
        : [
            {
              task_card_id: card.id,
              version: 1,
              effective_from: toShanghaiDateStr(card.created_at),
              effective_to: null,
              cycle_type: card.cycle_type,
              target_count: card.target_count,
              status: card.status,
              quality: 'estimated',
            },
          ];

    const cardHits = taskCheckins.filter((h) => h.task_card_id === card.id);

    for (const r of effectiveRules) {
      if (r.status === 'archived') continue;
      const rangeStart = r.effective_from;
      const maxEnd = r.effective_to ? addDays(r.effective_to, -1) : asOf;
      const effEnd = maxEnd < asOf ? maxEnd : asOf;
      if (effEnd < rangeStart) continue;

      const seenCycleStarts = new Set<string>();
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
          const eff = Math.min(hits, r.target_count);
          const settled = cEnd < asOf ? 1 : 0;
          cycleRows.push({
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
          });
        }
        cursor =
          r.cycle_type === 'daily'
            ? addDays(cursor, 1)
            : r.cycle_type === 'weekly'
              ? addDays(getWeekBounds(cursor).start, 7)
              : addDays(getMonthBounds(cursor).end, 1);
      }
    }
  }

  // ============== 3. 写入 bi_day & bi_cycle ==============
  const stmts: D1PreparedStatement[] = [];
  if (mode === 'rebuild') {
    stmts.push(
      db.prepare(`DELETE FROM bi_day WHERE metric_version = ?`).bind(METRIC_VERSION),
      db.prepare(`DELETE FROM bi_cycle`),
    );
  }

  let daysWritten = 0;
  for (const [key, agg] of billDayMap.entries()) {
    const [date, dk] = key.split('::');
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

  // todo bi_day
  const todoDayMap = new Map<string, { total: number; completed: number; pending: number; postponed: number; reopened: number; onTime: number; dueCount: number }>();
  for (const t of todos) {
    const planDate = t.original_date || t.todo_date;
    const entry = todoDayMap.get(planDate) || { total: 0, completed: 0, pending: 0, postponed: 0, reopened: 0, onTime: 0, dueCount: 0 };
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
    todoDayMap.set(planDate, entry);
  }
  for (const [d, p] of todoDayMap.entries()) {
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

  // note bi_day
  const noteDayMap = new Map<string, { total: number; pureNotes: number; reminders: number; remindersDone: number; remindersPending: number; remindersDue: number }>();
  for (const n of notes) {
    const d = n.target_date;
    const entry = noteDayMap.get(d) || { total: 0, pureNotes: 0, reminders: 0, remindersDone: 0, remindersPending: 0, remindersDue: 0 };
    entry.total += 1;
    if (n.note_type === 'note') entry.pureNotes += 1;
    else {
      entry.reminders += 1;
      if (n.reminder_status === 'done') entry.remindersDone += 1;
      else entry.remindersPending += 1;
      if (d <= asOf) entry.remindersDue += 1;
    }
    noteDayMap.set(d, entry);
  }
  for (const [d, p] of noteDayMap.entries()) {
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
        .bind(c.taskId, c.ruleVersion, c.cycleStart, c.cycleEnd, c.cycleType, c.targetCount, c.actualCount, c.effectiveCount, c.achieved, c.settled, c.quality, sourceRevision),
    );
  }

  // ============== 4. 生成热点范围与已覆盖历史月的 bi_snapshot + bi_manifest ==============
  const windows: PeriodWindowSpec[] = [];
  const hotKeys = ['today', 'yesterday', 'wtd', 'last_week', 'mtd', 'last_month', 'ytd', 'last_year', 'rolling_7', 'rolling_30'];
  for (const hk of hotKeys) {
    const w = resolveAnalyticsWindow(hk, asOf);
    if (w) windows.push(w);
  }
  // 同时预建业务账单里出现过的自然月（用于看板切月直读）
  const billMonths = new Set<string>();
  for (const b of bills) billMonths.add(b.bill_date.slice(0, 7));
  if (billMonths.size > 0) {
    const sorted = Array.from(billMonths).sort();
    for (const ym of enumerateMonthsBetween(sorted[0], asOf.slice(0, 7))) {
      if (ym === asOf.slice(0, 7)) continue;
      const w = resolveAnalyticsWindow(ym, asOf);
      if (w) windows.push(w);
    }
  }
  if (options.customScope) {
    const cw = resolveAnalyticsWindow('custom', asOf, options.customScope.start, options.customScope.end);
    if (cw) windows.push(cw);
  }

  const billScopesToMaterialize: Array<{ flowType: 'expense' | 'income' | 'all'; major: string | null; minor: string | null }> = [
    { flowType: 'all', major: null, minor: null },
    { flowType: 'expense', major: null, minor: null },
    { flowType: 'income', major: null, minor: null },
  ];
  for (const m of billMajors) {
    const [f, maj] = m.split('|');
    billScopesToMaterialize.push({ flowType: f as 'expense' | 'income', major: maj, minor: null });
  }
  for (const cp of billCatPairs) {
    const [f, maj, min] = cp.split('|');
    billScopesToMaterialize.push({ flowType: f as 'expense' | 'income', major: maj, minor: min });
  }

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
    const snapshotId = buildSnapshotId(scopeKey, nextGen);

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
             source_revision = excluded.source_revision, status = 'ready', updated_at = datetime('now')`,
        )
        .bind(scopeKey, METRIC_VERSION, snapshotId, nextGen, sourceRevision),
    );
    snapshotsWritten += 1;
  };

  // 为每个窗口生成 bill 快照（含大类/小类排名及变化贡献）
  for (const w of windows) {
    if (options.customScope && options.customScope.domain !== 'bill' && w.periodType === 'custom') continue;

    for (const sc of billScopesToMaterialize) {
      if (
        options.customScope &&
        w.periodType === 'custom' &&
        (sc.flowType !== (options.customScope.flowType || 'expense') ||
          sc.major !== (options.customScope.majorCategory || null) ||
          sc.minor !== (options.customScope.minorCategory || null))
      ) {
        continue;
      }

      const cur = sumBillDayRange(billDayMap, sc.flowType, sc.major, sc.minor, w.current.start, w.current.end);
      const prev = sumBillDayRange(billDayMap, sc.flowType, sc.major, sc.minor, w.previous.start, w.previous.end);
      const yoy = sumBillDayRange(billDayMap, sc.flowType, sc.major, sc.minor, w.yearAgo.start, w.yearAgo.end);

      // 仅对热范围全部或有数据的历史范围落盘，控制行数与体积
      const isHot = ['today', 'yesterday', 'wtd', 'last_week', 'mtd', 'last_month', 'ytd', 'last_year'].includes(w.periodType) || w.periodType === 'custom';
      if (!isHot && !cur.agg.hasRows && !prev.agg.hasRows && !yoy.agg.hasRows && (sc.major || sc.minor)) {
        continue;
      }

      const prevMetric = computeChangeBp(cur.agg.amountFen, prev.agg.amountFen, prev.agg.hasRows);
      const yoyMetric = computeChangeBp(cur.agg.amountFen, yoy.agg.amountFen, yoy.agg.hasRows);

      const currentObj = formatBillWindowMetrics(cur.agg, w.current.days, cur.activeDays, w.current.start, w.current.end, w.current.isComplete);
      const prevObj = {
        ...formatBillWindowMetrics(prev.agg, w.previous.days, prev.activeDays, w.previous.start, w.previous.end, w.previous.isComplete),
        ...prevMetric,
      };
      const yoyObj = {
        ...formatBillWindowMetrics(yoy.agg, w.yearAgo.days, yoy.activeDays, w.yearAgo.start, w.yearAgo.end, w.yearAgo.isComplete),
        ...yoyMetric,
      };

      // 仅在顶层或大类快照计算子分类排行和同期变化贡献
      const breakdown: Record<string, unknown> = {};
      if (sc.flowType !== 'all' && !sc.minor) {
        if (!sc.major) {
          const majorsList = Array.from(billMajors)
            .filter((k) => k.startsWith(`${sc.flowType}|`))
            .map((k) => k.split('|')[1])
            .map((majName) => {
              const mc = sumBillDayRange(billDayMap, sc.flowType, majName, null, w.current.start, w.current.end).agg;
              const mp = sumBillDayRange(billDayMap, sc.flowType, majName, null, w.previous.start, w.previous.end).agg;
              return {
                majorCategory: majName,
                amountFen: mc.amountFen,
                confirmedCount: mc.confirmedCount,
                ratioBp: cur.agg.amountFen > 0 ? Math.round((mc.amountFen * 10000) / cur.agg.amountFen) : 0,
                deltaFen: mc.amountFen - mp.amountFen,
              };
            })
            .filter((x) => x.amountFen > 0 || x.deltaFen !== 0)
            .sort((a, b) => b.amountFen - a.amountFen);
          breakdown.majors = majorsList;
        } else {
          const minorsList = Array.from(billCatPairs)
            .filter((k) => k.startsWith(`${sc.flowType}|${sc.major}|`))
            .map((k) => k.split('|')[2])
            .map((minName) => {
              const mc = sumBillDayRange(billDayMap, sc.flowType, sc.major, minName, w.current.start, w.current.end).agg;
              const mp = sumBillDayRange(billDayMap, sc.flowType, sc.major, minName, w.previous.start, w.previous.end).agg;
              return {
                minorCategory: minName,
                amountFen: mc.amountFen,
                confirmedCount: mc.confirmedCount,
                ratioBp: cur.agg.amountFen > 0 ? Math.round((mc.amountFen * 10000) / cur.agg.amountFen) : 0,
                deltaFen: mc.amountFen - mp.amountFen,
              };
            })
            .filter((x) => x.amountFen > 0 || x.deltaFen !== 0)
            .sort((a, b) => b.amountFen - a.amountFen);
          breakdown.minors = minorsList;
        }
      }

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

    // ============== task 快照 ==============
    const sumCycles = (start: string, end: string, taskId: number | null) => {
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
        effectiveRateBp: targetSum > 0 ? Math.round((effectiveCount * 10000) / targetSum) : null,
        settledCycles,
        achievedCycles,
        settledAchievedRateBp: settledCycles > 0 ? Math.round((achievedCycles * 10000) / settledCycles) : null,
      };
    };

    const taskCur = sumCycles(w.current.start, w.current.end, null);
    const taskPrev = sumCycles(w.previous.start, w.previous.end, null);
    publishSnapshot({
      domain: 'task',
      w,
      flowType: 'expense',
      current: taskCur,
      comparisons: { previous: taskPrev },
      breakdown: {
        tasks: taskCards.map((c) => ({ id: c.id, name: c.name, status: c.status, ...sumCycles(w.current.start, w.current.end, c.id) })),
      },
    });

    // ============== todo 快照 ==============
    const sumTodos = (start: string, end: string) => {
      let total = 0;
      let completed = 0;
      let pending = 0;
      let postponed = 0;
      let reopened = 0;
      let onTime = 0;
      let dueCount = 0;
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
        }
        cur = addDays(cur, 1);
      }
      return {
        start,
        end,
        totalCount: total,
        completedCount: completed,
        pendingCount: pending,
        postponeCount: postponed,
        reopenCount: reopened,
        completionRateBp: total > 0 ? Math.round((completed * 10000) / total) : null,
        onTimeRateBp: dueCount > 0 ? Math.round((onTime * 10000) / dueCount) : null,
      };
    };
    publishSnapshot({
      domain: 'todo',
      w,
      flowType: 'expense',
      current: sumTodos(w.current.start, w.current.end),
      comparisons: { previous: sumTodos(w.previous.start, w.previous.end) },
    });

    // ============== note 快照 ==============
    const sumNotes = (start: string, end: string) => {
      let total = 0;
      let pureNotes = 0;
      let reminders = 0;
      let remindersDone = 0;
      let remindersPending = 0;
      let remindersDue = 0;
      let cur = start;
      while (cur <= end) {
        const entry = noteDayMap.get(cur);
        if (entry) {
          total += entry.total;
          pureNotes += entry.pureNotes;
          reminders += entry.reminders;
          remindersDone += entry.remindersDone;
          remindersPending += entry.remindersPending;
          remindersDue += entry.remindersDue;
        }
        cur = addDays(cur, 1);
      }
      return {
        start,
        end,
        totalCount: total,
        pureNoteCount: pureNotes,
        reminderCount: reminders,
        reminderDoneCount: remindersDone,
        reminderPendingCount: remindersPending,
        reminderDueCount: remindersDue,
        reminderHandledRateBp: remindersDue > 0 ? Math.round((remindersDone * 10000) / remindersDue) : null,
      };
    };
    publishSnapshot({
      domain: 'note',
      w,
      flowType: 'expense',
      current: sumNotes(w.current.start, w.current.end),
      comparisons: { previous: sumNotes(w.previous.start, w.previous.end) },
    });

    // ============== overview 跨域摘要 ==============
    const expCur = sumBillDayRange(billDayMap, 'expense', null, null, w.current.start, w.current.end).agg;
    const incCur = sumBillDayRange(billDayMap, 'income', null, null, w.current.start, w.current.end).agg;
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
        pendingBillCount: expCur.pendingCount + incCur.pendingCount,
        taskEffectiveRateBp: taskCur.effectiveRateBp,
        todoTotalCount: sumTodos(w.current.start, w.current.end).totalCount,
        reminderPendingCount: sumNotes(w.current.start, w.current.end).reminderPendingCount,
      },
      comparisons: {},
    });
  }

  // 更新水位元数据 & 标记 bi_dirty 已完成
  stmts.push(
    db
      .prepare(
        `INSERT INTO bi_meta (key, value, updated_at) VALUES ('last_source_revision', ?, datetime('now'))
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

  // 分批提交避免 D1 单批语句超限
  const CHUNK_SIZE = 120;
  for (let i = 0; i < stmts.length; i += CHUNK_SIZE) {
    await db.batch(stmts.slice(i, i + CHUNK_SIZE));
  }

  // 若是 incremental 且水位未变化（仅用于保证无异常）
  void lastRev;

  return {
    sourceRevision,
    snapshotsWritten,
    daysWritten,
    cyclesWritten: cycleRows.length,
    mode,
  };
}
