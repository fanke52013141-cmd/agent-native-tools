import { useMemo } from 'react';

/** 严格对齐 DESIGN.md 的主色/强调色/成功色/柔和中性色板 */
export const EXPENSE_PALETTE = [
  '#ffd84d', // primary
  '#f59e0b', // accent
  '#10b981', // success
  '#64748b', // slate
  '#3b82f6', // soft blue
  '#8b5cf6', // soft violet
  '#f97316', // warm orange
  '#94a3b8', // muted slate
];

export const INCOME_PALETTE = [
  '#10b981', // success
  '#0d9488', // teal
  '#ffd84d', // primary
  '#3b82f6', // blue
  '#64748b', // slate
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

/** 对齐 Stitch 优化版看板的极简环形图（左环右图例 2 列网格） */
export function DonutChart({
  slices,
  onSelectSlice,
}: {
  slices: DonutSlice[];
  onSelectSlice?: (label: string) => void;
}) {
  const size = 128;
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
          <circle cx="60" cy="60" r={radius} fill="none" stroke="#f1f5f9" strokeWidth={strokeWidth} />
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
                <span className="text-xs text-[#475569] truncate">{s.label}</span>
              </div>
              <span className="text-xs font-semibold text-[#0f172a] tabular-nums shrink-0">{s.ratio.toFixed(1)}%</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** 极简环形进度仪表（任务 / 待办 / 记事看板） */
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
  const strokeColor = color || (clamped >= 100 ? '#10b981' : '#ffd84d');

  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="#f1f5f9" strokeWidth={strokeWidth} />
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
        <span className="text-sm font-bold text-[#0f172a] tabular-nums leading-none">
          {Number.isFinite(percent) ? `${Math.round(percent)}%` : '--'}
        </span>
        {label ? <span className="text-[10px] font-medium text-[#475569] mt-1 leading-none">{label}</span> : null}
      </div>
    </div>
  );
}

/** 液态水波纹进度球：用球内液面面积直观表示任务完成度（如 1/3、2/3、3/3） */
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
  const waveColor = achieved ? '#10b981' : '#ffd84d';
  const waveBackColor = achieved ? '#6ee7b7' : '#fde68a';
  const ringColor = achieved ? '#a7f3d0' : safeDone > 0 ? '#fde68a' : '#e2e8f0';
  const bgColor = achieved ? '#ecfdf5' : '#f8fafc';
  const textColor = achieved && ratio >= 0.5 ? '#ffffff' : '#0f172a';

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
          {/* 后层浅色波浪 */}
          {ratio < 1 && (
            <div className="wave-drift-back absolute -top-[5px] left-0 w-[200%] h-[8px] pointer-events-none">
              <svg viewBox="0 0 120 12" preserveAspectRatio="none" className="w-full h-full block">
                <path
                  d="M0 6 Q 15 0, 30 6 T 60 6 T 90 6 T 120 6 V12 H0 Z"
                  fill={waveBackColor}
                />
              </svg>
            </div>
          )}
          {/* 前层主色波浪 */}
          {ratio < 1 && (
            <div className="wave-drift-front absolute -top-[4px] left-0 w-[200%] h-[7px] pointer-events-none">
              <svg viewBox="0 0 120 12" preserveAspectRatio="none" className="w-full h-full block">
                <path
                  d="M0 6 Q 15 11, 30 6 T 60 6 T 90 6 T 120 6 V12 H0 Z"
                  fill={waveColor}
                />
              </svg>
            </div>
          )}
          {/* 液面以下实体填充 */}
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
