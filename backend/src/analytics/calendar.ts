import {
  addDays,
  daysBetweenInclusive,
  formatYMD,
  getMonthBounds,
  getWeekBounds,
  parseLocalDate,
  shiftMonthsClamped,
  shiftYearsClamped,
} from '../utils/time';

export const METRIC_VERSION = 'v2';

export type AnalyticsDomain = 'bill' | 'task' | 'todo' | 'note' | 'overview';
export type PeriodType =
  | 'today'
  | 'yesterday'
  | 'wtd'
  | 'last_week'
  | 'mtd'
  | 'last_month'
  | 'ytd'
  | 'last_year'
  | 'rolling_7'
  | 'rolling_30'
  | 'month'
  | 'year'
  | 'custom';

export interface WindowRange {
  start: string;
  end: string;
  days: number;
  isComplete: boolean;
}

export interface PeriodWindowSpec {
  periodType: string;
  label: string;
  current: WindowRange;
  previous: WindowRange;
  yearAgo: WindowRange;
}

function makeRange(start: string, end: string, isComplete: boolean): WindowRange {
  return { start, end, days: daysBetweenInclusive(start, end), isComplete };
}

/**
 * 严格遵循《01-实施方案.md》4.2 节时间窗口和对比口径（全业务日按 Asia/Shanghai 闭区间）：
 * - wtd: 本周一..今天 vs 上周一..上周同一星期几；同比往前 52 周保持星期对齐
 * - mtd: 本月1日..今天 vs 上月1日..同一日序（短月截断到月末）；同比去年同月同期
 * - ytd: 本年1月1日..今天 vs 去年1月1日..同月同日（闰年 2-29 钳制为 2-28）
 */
export function resolveAnalyticsWindow(
  periodRaw: string,
  asOf: string,
  customStart?: string,
  customEnd?: string,
): PeriodWindowSpec | null {
  const p = (periodRaw || 'mtd').trim().toLowerCase();

  if (customStart || customEnd) {
    if (!customStart || !customEnd || !/^\d{4}-\d{2}-\d{2}$/.test(customStart) || !/^\d{4}-\d{2}-\d{2}$/.test(customEnd)) {
      return null;
    }
    const [s, e] = customStart <= customEnd ? [customStart, customEnd] : [customEnd, customStart];
    const days = daysBetweenInclusive(s, e);
    const prevEnd = addDays(s, -1);
    const prevStart = addDays(prevEnd, -(days - 1));
    return {
      periodType: 'custom',
      label: `${s} 至 ${e}`,
      current: makeRange(s, e, e < asOf),
      previous: makeRange(prevStart, prevEnd, true),
      yearAgo: makeRange(shiftYearsClamped(s, -1), shiftYearsClamped(e, -1), true),
    };
  }

  if (p === 'today' || p === 'day') {
    const prev = addDays(asOf, -1);
    return {
      periodType: 'today',
      label: `${asOf}（今日）`,
      current: makeRange(asOf, asOf, false),
      previous: makeRange(prev, prev, true),
      yearAgo: makeRange(shiftYearsClamped(asOf, -1), shiftYearsClamped(asOf, -1), true),
    };
  }

  if (p === 'yesterday') {
    const yd = addDays(asOf, -1);
    const prev = addDays(yd, -1);
    return {
      periodType: 'yesterday',
      label: `${yd}（昨日）`,
      current: makeRange(yd, yd, true),
      previous: makeRange(prev, prev, true),
      yearAgo: makeRange(shiftYearsClamped(yd, -1), shiftYearsClamped(yd, -1), true),
    };
  }

  if (p === 'wtd' || p === 'week' || p === 'this_week') {
    const wb = getWeekBounds(asOf);
    const elapsedDays = daysBetweenInclusive(wb.start, asOf);
    const prevStart = addDays(wb.start, -7);
    const prevEnd = addDays(prevStart, elapsedDays - 1);
    const yStart = addDays(wb.start, -52 * 7);
    const yEnd = addDays(yStart, elapsedDays - 1);
    return {
      periodType: 'wtd',
      label: `本周至今 (${wb.start} ~ ${asOf})`,
      current: makeRange(wb.start, asOf, asOf === wb.end),
      previous: makeRange(prevStart, prevEnd, true),
      yearAgo: makeRange(yStart, yEnd, true),
    };
  }

  if (p === 'last_week') {
    const wb = getWeekBounds(addDays(asOf, -7));
    const prevStart = addDays(wb.start, -7);
    const prevEnd = addDays(prevStart, 6);
    const yStart = addDays(wb.start, -52 * 7);
    const yEnd = addDays(yStart, 6);
    return {
      periodType: 'last_week',
      label: `上周 (${wb.start} ~ ${wb.end})`,
      current: makeRange(wb.start, wb.end, true),
      previous: makeRange(prevStart, prevEnd, true),
      yearAgo: makeRange(yStart, yEnd, true),
    };
  }

  if (p === 'mtd' || p === 'month' || p === 'this_month') {
    const mb = getMonthBounds(asOf);
    const dayOfMonth = Number(asOf.slice(8, 10));
    const prevMonthRef = addDays(mb.start, -1);
    const prevMb = getMonthBounds(prevMonthRef);
    const prevMaxDay = Number(prevMb.end.slice(8, 10));
    const prevEnd = `${prevMb.start.slice(0, 7)}-${String(Math.min(dayOfMonth, prevMaxDay)).padStart(2, '0')}`;
    const yStart = shiftYearsClamped(mb.start, -1);
    const yEnd = shiftYearsClamped(asOf, -1);
    return {
      periodType: 'mtd',
      label: `本月至今 (${mb.start} ~ ${asOf})`,
      current: makeRange(mb.start, asOf, asOf === mb.end),
      previous: makeRange(prevMb.start, prevEnd, true),
      yearAgo: makeRange(yStart, yEnd, true),
    };
  }

  if (p === 'last_month') {
    const curMb = getMonthBounds(asOf);
    const lastMb = getMonthBounds(addDays(curMb.start, -1));
    const prevMb = getMonthBounds(addDays(lastMb.start, -1));
    const yStart = shiftYearsClamped(lastMb.start, -1);
    const yEnd = getMonthBounds(yStart).end;
    return {
      periodType: 'last_month',
      label: `${lastMb.start.slice(0, 7)}（上月）`,
      current: makeRange(lastMb.start, lastMb.end, true),
      previous: makeRange(prevMb.start, prevMb.end, true),
      yearAgo: makeRange(yStart, yEnd, true),
    };
  }

  if (p === 'ytd' || p === 'year' || p === 'this_year') {
    const year = asOf.slice(0, 4);
    const yStart = `${year}-01-01`;
    const prevStart = `${Number(year) - 1}-01-01`;
    const prevEnd = shiftYearsClamped(asOf, -1);
    return {
      periodType: 'ytd',
      label: `${year}年至今`,
      current: makeRange(yStart, asOf, asOf === `${year}-12-31`),
      previous: makeRange(prevStart, prevEnd, true),
      yearAgo: makeRange(prevStart, prevEnd, true),
    };
  }

  if (p === 'last_year') {
    const ly = Number(asOf.slice(0, 4)) - 1;
    const py = ly - 1;
    return {
      periodType: 'last_year',
      label: `${ly}年`,
      current: makeRange(`${ly}-01-01`, `${ly}-12-31`, true),
      previous: makeRange(`${py}-01-01`, `${py}-12-31`, true),
      yearAgo: makeRange(`${py}-01-01`, `${py}-12-31`, true),
    };
  }

  if (p === 'rolling_7' || p === 'last_7_days') {
    const start = addDays(asOf, -6);
    const prevEnd = addDays(start, -1);
    const prevStart = addDays(prevEnd, -6);
    return {
      periodType: 'rolling_7',
      label: `近7天 (${start} ~ ${asOf})`,
      current: makeRange(start, asOf, true),
      previous: makeRange(prevStart, prevEnd, true),
      yearAgo: makeRange(shiftYearsClamped(start, -1), shiftYearsClamped(asOf, -1), true),
    };
  }

  if (p === 'rolling_30' || p === 'last_30_days') {
    const start = addDays(asOf, -29);
    const prevEnd = addDays(start, -1);
    const prevStart = addDays(prevEnd, -29);
    return {
      periodType: 'rolling_30',
      label: `近30天 (${start} ~ ${asOf})`,
      current: makeRange(start, asOf, true),
      previous: makeRange(prevStart, prevEnd, true),
      yearAgo: makeRange(shiftYearsClamped(start, -1), shiftYearsClamped(asOf, -1), true),
    };
  }

  if (/^\d{4}-\d{2}$/.test(p)) {
    const mb = getMonthBounds(`${p}-01`);
    const prevMb = getMonthBounds(addDays(mb.start, -1));
    const yStart = shiftYearsClamped(mb.start, -1);
    const yEnd = getMonthBounds(yStart).end;
    const isCurrentMonth = p === asOf.slice(0, 7);
    const curEnd = isCurrentMonth ? asOf : mb.end;
    const prevEnd = isCurrentMonth
      ? `${prevMb.start.slice(0, 7)}-${String(Math.min(Number(asOf.slice(8, 10)), Number(prevMb.end.slice(8, 10)))).padStart(2, '0')}`
      : prevMb.end;
    return {
      periodType: isCurrentMonth ? 'mtd' : 'month',
      label: isCurrentMonth ? `${p}（本月至今）` : p,
      current: makeRange(mb.start, curEnd, !isCurrentMonth || asOf === mb.end),
      previous: makeRange(prevMb.start, prevEnd, true),
      yearAgo: makeRange(yStart, isCurrentMonth ? shiftYearsClamped(asOf, -1) : yEnd, true),
    };
  }

  if (/^\d{4}$/.test(p)) {
    const isCurrentYear = p === asOf.slice(0, 4);
    const curEnd = isCurrentYear ? asOf : `${p}-12-31`;
    const py = Number(p) - 1;
    const prevEnd = isCurrentYear ? shiftYearsClamped(asOf, -1) : `${py}-12-31`;
    return {
      periodType: isCurrentYear ? 'ytd' : 'year',
      label: isCurrentYear ? `${p}年至今` : `${p}年`,
      current: makeRange(`${p}-01-01`, curEnd, !isCurrentYear || asOf === `${p}-12-31`),
      previous: makeRange(`${py}-01-01`, prevEnd, true),
      yearAgo: makeRange(`${py}-01-01`, prevEnd, true),
    };
  }

  // 非法日期/周期严格返回 null（由接口返回 400）
  return null;
}

export interface ScopeParams {
  domain: AnalyticsDomain;
  periodType: string;
  start: string;
  end: string;
  asOf: string;
  timezone?: string;
  flowType?: 'expense' | 'income' | 'all';
  majorCategory?: string | null;
  minorCategory?: string | null;
  taskId?: number | null;
  compareMode?: string;
  metricVersion?: string;
}

/** 规范化 scope_key（固定字段顺序，杜绝显示名漂移与误合并） */
export function buildScopeKey(params: ScopeParams): string {
  const parts = [
    `v=${params.metricVersion || METRIC_VERSION}`,
    `d=${params.domain}`,
    `p=${params.periodType}`,
    `s=${params.start}`,
    `e=${params.end}`,
    `a=${params.asOf}`,
    `tz=${params.timezone || 'Asia/Shanghai'}`,
    `f=${params.flowType || 'expense'}`,
    `maj=${params.majorCategory ? encodeURIComponent(params.majorCategory) : '_'}`,
    `min=${params.minorCategory ? encodeURIComponent(params.minorCategory) : '_'}`,
    `t=${params.taskId ?? '_'}`,
    `cmp=${params.compareMode || 'default'}`,
  ];
  return parts.join('|');
}

export function enumerateMonthsBetween(start: string, end: string): string[] {
  const out: string[] = [];
  let [y, m] = start.split('-').map(Number);
  const endYm = end.slice(0, 7);
  while (true) {
    const ym = `${y}-${String(m).padStart(2, '0')}`;
    if (ym > endYm) break;
    out.push(ym);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
}

export function shiftMonthKey(ym: string, delta: number): string {
  return shiftMonthsClamped(`${ym}-01`, delta).slice(0, 7);
}

export function dateStrFromUtc(utc: string): string {
  const d = parseLocalDate(utc.slice(0, 10));
  return formatYMD(d);
}
