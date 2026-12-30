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
