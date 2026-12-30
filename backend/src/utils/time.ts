import { ClientTimeInfo } from '../types';

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const SHANGHAI_OFFSET_MS = 8 * 3600_000;

/** 纯 UTC 偏移计算东八区时间，避免本地夏令时偏差 */
export function getShanghaiParts(ms = Date.now()): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  weekdayIndex: number;
} {
  const d = new Date(ms + SHANGHAI_OFFSET_MS);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    second: d.getUTCSeconds(),
    weekdayIndex: d.getUTCDay(),
  };
}

export function getShanghaiYMD(ms = Date.now()): string {
  const p = getShanghaiParts(ms);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

export function getShanghaiHM(ms = Date.now()): string {
  const p = getShanghaiParts(ms);
  return `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
}

export function getShanghaiDateTime(ms = Date.now()): string {
  const p = getShanghaiParts(ms);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')} ${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
}

/** 将 SQLite UTC datetime('now') 或 ISO UTC 字符串统一转为东八区 YYYY-MM-DD HH:mm */
export function toShanghaiDateTimeStr(raw?: string | null): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  // 已是 YYYY-MM-DD HH:mm（如 remind_at）且无 Z/T
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(trimmed)) return trimmed;
  let parsedMs: number;
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(trimmed)) {
    parsedMs = Date.parse(trimmed.replace(' ', 'T') + 'Z');
  } else {
    parsedMs = Date.parse(trimmed);
  }
  if (Number.isNaN(parsedMs)) return trimmed;
  return getShanghaiDateTime(parsedMs);
}

/** 将 SQLite UTC created_at 转为东八区日期 YYYY-MM-DD */
export function toShanghaiDateStr(raw?: string | null): string {
  const dt = toShanghaiDateTimeStr(raw);
  return dt ? dt.slice(0, 10) : getShanghaiYMD();
}

export function formatYMD(d: Date): string {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function parseLocalDate(ymd: string): Date {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1, 12, 0, 0));
}

export function normalizeClientTime(input?: Partial<ClientTimeInfo>): ClientTimeInfo {
  const fallbackDate = getShanghaiYMD();
  const fallbackHM = getShanghaiHM();
  const date = input?.date && /^\d{4}-\d{2}-\d{2}$/.test(input.date) ? input.date : fallbackDate;
  const time = input?.time && /^\d{2}:\d{2}$/.test(input.time) ? input.time : fallbackHM;
  const parsed = parseLocalDate(date);
  const weekday = input?.weekday || WEEKDAYS[parsed.getUTCDay()];
  const timezone = input?.timezone || 'Asia/Shanghai';
  return {
    iso: input?.iso || `${date}T${time}:00+08:00`,
    date,
    time,
    weekday,
    timezone,
  };
}

export function addDays(ymd: string, delta: number): string {
  const d = parseLocalDate(ymd);
  d.setUTCDate(d.getUTCDate() + delta);
  return formatYMD(d);
}

/** 自然周起止（周一 ~ 周日） */
export function getWeekBounds(ymd: string): { start: string; end: string; cycleKey: string } {
  const d = parseLocalDate(ymd);
  const day = d.getUTCDay();
  const diffToMon = day === 0 ? -6 : 1 - day;
  const mon = new Date(d);
  mon.setUTCDate(d.getUTCDate() + diffToMon);
  const sun = new Date(mon);
  sun.setUTCDate(mon.getUTCDate() + 6);
  const start = formatYMD(mon);
  const end = formatYMD(sun);
  return { start, end, cycleKey: `W:${start}` };
}

/** 自然月起止 */
export function getMonthBounds(ymd: string): { start: string; end: string; cycleKey: string } {
  const [y, m] = ymd.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1, 12, 0, 0));
  const last = new Date(Date.UTC(y, m, 0, 12, 0, 0));
  const ym = `${y}-${String(m).padStart(2, '0')}`;
  return { start: formatYMD(first), end: formatYMD(last), cycleKey: `M:${ym}` };
}

export function getYearBounds(ymd: string): { start: string; end: string } {
  const y = ymd.slice(0, 4);
  return { start: `${y}-01-01`, end: `${y}-12-31` };
}

export function getTaskCycleKey(cycleType: 'daily' | 'weekly' | 'monthly', ymd: string): string {
  if (cycleType === 'daily') return `D:${ymd}`;
  if (cycleType === 'weekly') return getWeekBounds(ymd).cycleKey;
  return getMonthBounds(ymd).cycleKey;
}

/** 列出指定闭区间内涵盖的全部自然周期 cycle_key（无硬编码 400 天截断，支持任意跨度分段枚举） */
export function enumerateCycleKeys(cycleType: 'daily' | 'weekly' | 'monthly', start: string, end: string): string[] {
  if (end < start) return [];
  const keys: string[] = [];
  if (cycleType === 'daily') {
    let cur = start;
    while (cur <= end) {
      keys.push(`D:${cur}`);
      cur = addDays(cur, 1);
    }
  } else if (cycleType === 'weekly') {
    let cur = getWeekBounds(start).start;
    const endMon = getWeekBounds(end).start;
    while (cur <= endMon) {
      keys.push(`W:${cur}`);
      cur = addDays(cur, 7);
    }
  } else {
    let [y, m] = start.split('-').map(Number);
    const endYM = end.slice(0, 7);
    while (true) {
      const ym = `${y}-${String(m).padStart(2, '0')}`;
      if (ym > endYM) break;
      keys.push(`M:${ym}`);
      m += 1;
      if (m > 12) {
        m = 1;
        y += 1;
      }
    }
  }
  return keys;
}

/** 获取指定日期所在周期的下一周期起始日（周一 / 下月1日 / 明日） */
export function getNextCycleStart(cycleType: 'daily' | 'weekly' | 'monthly', ymd: string): string {
  if (cycleType === 'daily') return addDays(ymd, 1);
  if (cycleType === 'weekly') return addDays(getWeekBounds(ymd).start, 7);
  const mb = getMonthBounds(ymd);
  return addDays(mb.end, 1);
}

/** 将 YYYY-MM-DD 按年偏移并安全处理闰年 2 月 29 日 -> 2 月 28 日 */
export function shiftYearsClamped(ymd: string, deltaYears: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const targetYear = y + deltaYears;
  const maxDay = new Date(Date.UTC(targetYear, m, 0, 12, 0, 0)).getUTCDate();
  return `${targetYear}-${String(m).padStart(2, '0')}-${String(Math.min(d, maxDay)).padStart(2, '0')}`;
}

/** 将 YYYY-MM-DD 按月偏移并安全截断短月（如 3月31日 -> 2月28日） */
export function shiftMonthsClamped(ymd: string, deltaMonths: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const totalMonths = y * 12 + (m - 1) + deltaMonths;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = (totalMonths % 12) + 1;
  const maxDay = new Date(Date.UTC(targetYear, targetMonth, 0, 12, 0, 0)).getUTCDate();
  return `${targetYear}-${String(targetMonth).padStart(2, '0')}-${String(Math.min(d, maxDay)).padStart(2, '0')}`;
}

export function getCycleEndFromStart(cycleType: 'daily' | 'weekly' | 'monthly', cycleStart: string): string {
  if (cycleType === 'daily') return cycleStart;
  if (cycleType === 'weekly') return addDays(cycleStart, 6);
  return getMonthBounds(cycleStart).end;
}

/** 支持按月/按年/自定义及常见口语（昨天/前天/近7天/近30天/上周/上月/去年），并自动纠正倒序区间 */
export function resolvePeriodRange(
  period: string | undefined,
  today: string,
  customStart?: string,
  customEnd?: string,
): { start: string; end: string; label: string } {
  if (customStart && customEnd && /^\d{4}-\d{2}-\d{2}$/.test(customStart) && /^\d{4}-\d{2}-\d{2}$/.test(customEnd)) {
    const [s, e] = customStart <= customEnd ? [customStart, customEnd] : [customEnd, customStart];
    return { start: s, end: e, label: `${s} 至 ${e}` };
  }
  const p = (period || 'month').trim().toLowerCase();
  if (p === 'today' || p === 'day') {
    return { start: today, end: today, label: `${today}（今日）` };
  }
  if (p === 'yesterday') {
    const yd = addDays(today, -1);
    return { start: yd, end: yd, label: `${yd}（昨日）` };
  }
  if (p === 'day_before_yesterday') {
    const d2 = addDays(today, -2);
    return { start: d2, end: d2, label: `${d2}（前天）` };
  }
  if (p === 'last_7_days' || p === 'recent_7_days') {
    const s = addDays(today, -6);
    return { start: s, end: today, label: `近7天 (${s} ~ ${today})` };
  }
  if (p === 'last_30_days' || p === 'recent_30_days') {
    const s = addDays(today, -29);
    return { start: s, end: today, label: `近30天 (${s} ~ ${today})` };
  }
  if (p === 'wtd') {
    const wb = getWeekBounds(today);
    return { start: wb.start, end: today, label: `本周至今 (${wb.start} ~ ${today})` };
  }
  if (p === 'mtd') {
    const mb = getMonthBounds(today);
    return { start: mb.start, end: today, label: `本月至今 (${mb.start} ~ ${today})` };
  }
  if (p === 'ytd') {
    const yb = getYearBounds(today);
    return { start: yb.start, end: today, label: `${today.slice(0, 4)}年至今` };
  }
  if (p === 'week' || p === 'this_week') {
    const wb = getWeekBounds(today);
    return { start: wb.start, end: wb.end, label: `本周 (${wb.start} ~ ${wb.end})` };
  }
  if (p === 'last_week') {
    const wb = getWeekBounds(addDays(today, -7));
    return { start: wb.start, end: wb.end, label: `上周 (${wb.start} ~ ${wb.end})` };
  }
  if (p === 'last_month') {
    const d = parseLocalDate(today);
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() - 1);
    const mb = getMonthBounds(formatYMD(d));
    return { start: mb.start, end: mb.end, label: `${mb.start.slice(0, 7)}（上月）` };
  }
  if (p === 'year' || p === 'this_year') {
    const yb = getYearBounds(today);
    return { start: yb.start, end: yb.end, label: `${today.slice(0, 4)}年` };
  }
  if (p === 'last_year') {
    const y = Number(today.slice(0, 4)) - 1;
    return { start: `${y}-01-01`, end: `${y}-12-31`, label: `${y}年（去年）` };
  }
  if (/^\d{4}-\d{2}$/.test(p)) {
    const mb = getMonthBounds(`${p}-01`);
    return { start: mb.start, end: mb.end, label: p };
  }
  if (/^\d{4}$/.test(p)) {
    return { start: `${p}-01-01`, end: `${p}-12-31`, label: `${p}年` };
  }
  const mb = getMonthBounds(today);
  return { start: mb.start, end: mb.end, label: `${mb.start.slice(0, 7)}（本月）` };
}

/** 计算给定区间的上一个等长对比周期（用于 AI 环比归因“为什么这个月贵了”） */
export function getPreviousPeriodRange(start: string, end: string): { start: string; end: string; label: string } {
  const days = daysBetweenInclusive(start, end);
  // 若恰好是整月，按自然上月对比
  if (start.endsWith('-01') && end === getMonthBounds(start).end) {
    const prevMonthEnd = addDays(start, -1);
    const prevMb = getMonthBounds(prevMonthEnd);
    return { start: prevMb.start, end: prevMb.end, label: prevMb.start.slice(0, 7) };
  }
  const prevEnd = addDays(start, -1);
  const prevStart = addDays(prevEnd, -(days - 1));
  return { start: prevStart, end: prevEnd, label: `${prevStart}~${prevEnd}` };
}

export function buildDateAnchorText(ct: ClientTimeInfo): string {
  const wb = getWeekBounds(ct.date);
  const prevWb = getWeekBounds(addDays(ct.date, -7));
  const mb = getMonthBounds(ct.date);
  const prevMb = getMonthBounds(addDays(mb.start, -1));
  const lastYear = Number(ct.date.slice(0, 4)) - 1;

  const upcoming: string[] = [];
  for (let i = 1; i <= 7; i++) {
    const ymd = addDays(ct.date, i);
    const wd = WEEKDAYS[parseLocalDate(ymd).getUTCDay()];
    const alias = i === 1 ? '明天' : i === 2 ? '后天' : `+${i}天`;
    upcoming.push(`${alias}=${ymd}(${wd})`);
  }
  return [
    `当前时刻: ${ct.date} ${ct.time} (${ct.weekday}, ${ct.timezone})`,
    `前天=${addDays(ct.date, -2)}; 昨天=${addDays(ct.date, -1)}; ${upcoming.join('; ')}`,
    `本周=${wb.start}~${wb.end}; 上周=${prevWb.start}~${prevWb.end}`,
    `本月=${mb.start}~${mb.end}; 上月=${prevMb.start}~${prevMb.end}; 去年=${lastYear}-01-01~${lastYear}-12-31`,
  ].join('\n');
}

export function daysBetweenInclusive(start: string, end: string): number {
  const s = parseLocalDate(start).getTime();
  const e = parseLocalDate(end).getTime();
  if (e < s) return 1;
  return Math.max(1, Math.round((e - s) / 86_400_000) + 1);
}
