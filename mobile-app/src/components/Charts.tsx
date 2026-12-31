import { useMemo } from 'react';

/** 严格对齐 DESIGN.md v2.0.0 的主色/次色/成功色/柔和色板 */
export const EXPENSE_PALETTE = [
  '#F5C431', // primary warm butter yellow
  '#6366F1', // secondary soft indigo
  '#A56A07', // warm ochre
  '#0C875E', // success emerald
  '#FB923C', // accent peach
  '#5B677B', // slate
  '#94A3B8', // muted slate
];

export const INCOME_PALETTE = [
  '#0C875E', // success
  '#10B981', // emerald
  '#F5C431', // primary
  '#6366F1', // indigo
  '#5B677B', // slate
];

export function getCategoryColor(index: number, flowType: 'expense' | 'income' = 'expense'): string {
  const palette = flowType === 'income' ? INCOME_PALETTE : EXPENSE_PALETTE;
  return palette[index % palette.length];
}

export interface DonutSlice {
  label: string;
  value: number;
  ratio: number;
  color: string;
  clickable?: boolean;
}

export function DonutChart({
  slices,
  onSelectSlice,
}: {
  slices: DonutSlice[];
  onSelectSlice?: (label: string) => void;
}) {
  const strokeWidth = 15;
  const radius = 46;
  const circumference = 2 * Math.PI * radius;

  const segments = useMemo(() => {
    const valid = slices.filter((s) => s.value > 0);
    const total = valid.reduce((sum, s) => sum + s.value, 0);
    if (total <= 0) return [];

    let accRatio = 0;
    return valid.map((s) => {
      const frac = s.value / total;
      const segLen = Math.max(2, frac * circumference);
      const offset = -accRatio * circumference;
      accRatio += frac;
      return {
        ...s,
        dashArray: `${segLen} ${circumference}`,
        dashOffset: offset,
      };
    });
  }, [slices, circumference]);

  return (
    <div className="grid grid-cols-2 items-center gap-4">
      <div className="flex items-center justify-center">
        <svg viewBox="0 0 120 120" className="w-32 h-32 -rotate-90" role="img" aria-label="分类占比环形图">
          <circle cx="60" cy="60" r={radius} fill="none" stroke="#F1F4F9" strokeWidth={strokeWidth} />
          {segments.map((seg) => (
            <circle
              key={seg.label}
              cx="60"
              cy="60"
              r={radius}
              fill="none"
              stroke={seg.color}
              strokeWidth={strokeWidth}
              strokeDasharray={seg.dashArray}
              strokeDashoffset={seg.dashOffset}
              className={seg.clickable && onSelectSlice ? 'cursor-pointer transition-opacity hover:opacity-80' : ''}
              onClick={() => seg.clickable && onSelectSlice?.(seg.label)}
            />
          ))}
        </svg>
      </div>

      <ul className="flex flex-col gap-2.5 min-w-0">
        {slices.slice(0, 4).map((s) => (
          <li key={s.label}>
            <button
              type="button"
              disabled={!s.clickable || !onSelectSlice}
              onClick={() => s.clickable && onSelectSlice?.(s.label)}
              className="w-full flex items-center justify-between gap-2 text-left disabled:cursor-default active:opacity-70 transition"
            >
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: s.color }} />
                <span className="text-xs text-[#5B677B] truncate">{s.label}</span>
              </div>
              <span className="text-xs font-semibold text-[#1E293B] tabular-nums shrink-0">{s.ratio.toFixed(1)}%</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** 对齐 Stitch v2 看板（17 · 分类下钻 & 19 · 待办统计）的圆角柱状周度趋势图 */
export function WeeklyBarChart({
  bars,
  formatValue = (v: number) => String(v),
}: {
  bars: Array<{ label: string; value: number }>;
  formatValue?: (v: number) => string;
}) {
  const maxVal = Math.max(1, ...bars.map((b) => b.value));
  const peakIdx = bars.reduce((best, b, idx) => (b.value > bars[best].value ? idx : best), 0);

  return (
    <div className="grid gap-4 items-end pt-3" style={{ gridTemplateColumns: `repeat(${Math.max(1, bars.length)}, minmax(0, 1fr))` }}>
      {bars.map((b, idx) => {
        const isPeak = b.value > 0 && idx === peakIdx;
        const heightPct = b.value <= 0 ? 8 : Math.max(18, Math.round((b.value / maxVal) * 100));
        return (
          <div key={b.label} className="flex flex-col items-center gap-2">
            <span className={`text-[12px] tabular-nums leading-none ${isPeak ? 'font-bold text-[#1E293B]' : 'font-medium text-[#5B677B]'}`}>
              {formatValue(b.value)}
            </span>
            <div className="w-full h-[88px] flex items-end justify-center">
              <div
                className="w-9 sm:w-10 rounded-t-2xl rounded-b-lg transition-all duration-300"
                style={{
                  height: `${heightPct}%`,
                  backgroundColor: b.value <= 0 ? '#F1F4F9' : isPeak ? '#F5C431' : '#FDE8A2',
                }}
              />
            </div>
            <span className="text-[11px] text-[#5B677B] font-medium whitespace-nowrap">{b.label}</span>
          </div>
        );
      })}
    </div>
  );
}

/** 极简环形进度仪表 */
export function ProgressRing({
  percent,
  label,
  size = 76,
  strokeWidth = 8,
  color,
}: {
  percent: number;
  label: string;
  size?: number;
  strokeWidth?: number;
  color?: string;
}) {
  const clamped = Math.max(0, Math.min(100, percent));
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - clamped / 100);
  const strokeColor = color || (clamped >= 100 ? '#0C875E' : '#F5C431');

  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="#F1F4F9" strokeWidth={strokeWidth} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={strokeColor}
          strokeWidth={strokeWidth}
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          strokeLinecap="round"
          className="transition-all duration-300"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none">
        <span className="text-sm font-bold text-[#1E293B] tabular-nums leading-none">
          {Number.isFinite(percent) ? `${Math.round(percent)}%` : '--'}
        </span>
        {label ? <span className="text-[10px] font-medium text-[#5B677B] mt-1 leading-none">{label}</span> : null}
      </div>
    </div>
  );
}

/** 液态水波纹进度球：用球内液面面积直观表示习惯完成度 */
export function WaterWaveOrb({
  done,
  target,
  size = 42,
}: {
  done: number;
  target: number;
  size?: number;
}) {
  const safeTarget = Math.max(1, Number.isFinite(target) ? target : 1);
  const safeDone = Math.max(0, Number.isFinite(done) ? done : 0);
  const ratio = Math.max(0, Math.min(1, safeDone / safeTarget));
  const achieved = safeDone >= safeTarget;
  const waveColor = achieved ? '#0C875E' : '#F5C431';
  const waveBackColor = achieved ? '#6EE7B7' : '#FDE8A2';
  const ringColor = achieved ? '#A7F3D0' : safeDone > 0 ? '#FDE68A' : '#E8ECF2';
  const bgColor = achieved ? '#ECFDF5' : '#FEF7DC';
  const textColor = achieved && ratio >= 0.5 ? '#FFFFFF' : '#1E293B';

  return (
    <div
      className="relative rounded-full overflow-hidden shrink-0 flex items-center justify-center select-none"
      style={{
        width: size,
        height: size,
        backgroundColor: bgColor,
        boxShadow: `inset 0 0 0 1.5px ${ringColor}`,
      }}
      role="img"
      aria-label={`已完成 ${safeDone}/${safeTarget}`}
    >
      {ratio > 0 && (
        <div
          className="absolute inset-x-0 bottom-0 transition-all duration-500 ease-out"
          style={{ height: `${Math.min(100, ratio * 100)}%` }}
        >
          {ratio < 1 && (
            <div className="wave-drift-back absolute -top-[5px] left-0 w-[200%] h-[8px] pointer-events-none">
              <svg viewBox="0 0 120 12" preserveAspectRatio="none" className="w-full h-full block">
                <path d="M0 6 Q 15 0, 30 6 T 60 6 T 90 6 T 120 6 V12 H0 Z" fill={waveBackColor} />
              </svg>
            </div>
          )}
          {ratio < 1 && (
            <div className="wave-drift-front absolute -top-[4px] left-0 w-[200%] h-[7px] pointer-events-none">
              <svg viewBox="0 0 120 12" preserveAspectRatio="none" className="w-full h-full block">
                <path d="M0 6 Q 15 11, 30 6 T 60 6 T 90 6 T 120 6 V12 H0 Z" fill={waveColor} />
              </svg>
            </div>
          )}
          <div className="w-full h-full" style={{ backgroundColor: waveColor }} />
        </div>
      )}
      <span
        className="relative z-10 font-bold tabular-nums leading-none"
        style={{
          fontSize: size >= 40 ? 11 : 10,
          color: textColor,
        }}
      >
        {safeDone}/{safeTarget}
      </span>
    </div>
  );
}
