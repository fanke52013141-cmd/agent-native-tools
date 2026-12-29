import { Calendar, Clock, Sparkles } from 'lucide-react';

function formatNiceDate(ymd: string, compact = false): string {
  if (!ymd) return '选择日期';
  const parts = ymd.split('-');
  if (parts.length !== 3) return ymd;
  if (compact) return `${Number(parts[1])}月${Number(parts[2])}日`;
  return `${parts[0]}-${parts[1]}-${parts[2]}`;
}

/** 定制圆角触控日期选择器（无原生灰框，底层呼出系统日历） */
export function DatePillInput({
  value,
  onChange,
  compact = false,
  className = '',
  showIcon = true,
}: {
  value: string;
  onChange: (nextVal: string) => void;
  compact?: boolean;
  className?: string;
  showIcon?: boolean;
}) {
  return (
    <label className={`relative inline-flex items-center justify-center gap-1.5 cursor-pointer select-none ${className}`}>
      {showIcon && <Calendar className="w-3.5 h-3.5 text-[#f59e0b] shrink-0" />}
      <span className="font-semibold text-[#0f172a] tabular-nums whitespace-nowrap">
        {formatNiceDate(value, compact)}
      </span>
      <input
        type="date"
        value={value}
        onChange={(e) => e.target.value && onChange(e.target.value)}
        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
        aria-label="选择日期"
      />
    </label>
  );
}

/** 定制圆角触控时间选择器 */
export function TimePillInput({
  value,
  disabled = false,
  onChange,
  className = '',
}: {
  value: string;
  disabled?: boolean;
  onChange: (nextVal: string) => void;
  className?: string;
}) {
  return (
    <label
      className={`relative inline-flex items-center justify-center gap-1.5 select-none ${
        disabled ? 'opacity-40 pointer-events-none' : 'cursor-pointer'
      } ${className}`}
    >
      <Clock className="w-3.5 h-3.5 text-[#f59e0b] shrink-0" />
      <span className="font-semibold text-[#0f172a] tabular-nums whitespace-nowrap">{value || '09:00'}</span>
      <input
        type="time"
        disabled={disabled}
        value={value}
        onChange={(e) => e.target.value && onChange(e.target.value)}
        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
        aria-label="选择时刻"
      />
    </label>
  );
}

/** 极简滑块开关 */
export function ToggleSwitch({
  checked,
  onChange,
  label,
  activeColor = 'bg-[#ffd84d]',
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  activeColor?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="inline-flex items-center gap-2 text-xs font-medium text-[#475569] active:opacity-80 transition"
    >
      <span
        className={`w-10 h-6 rounded-full p-0.5 transition-colors flex items-center ${
          checked ? activeColor : 'bg-[#e2e8f0]'
        }`}
      >
        <span
          className={`w-5 h-5 rounded-full bg-white shadow-sm transition-transform ${
            checked ? 'translate-x-4' : 'translate-x-0'
          }`}
        />
      </span>
      <span>{label}</span>
    </button>
  );
}

/** 对齐 Stitch 优化版的极简品牌徽标 */
export function BrandMark({ size = 36 }: { size?: number }) {
  const isLarge = size >= 48;
  return (
    <div
      style={{ width: size, height: size }}
      className={`shrink-0 bg-[#ffd84d] flex items-center justify-center ${
        isLarge ? 'rounded-2xl' : 'rounded-lg'
      }`}
    >
      {isLarge ? (
        <div className="w-9 h-9 rounded-lg bg-[#0f172a] flex items-center justify-center">
          <Sparkles className="w-5 h-5 text-[#ffd84d]" />
        </div>
      ) : (
        <Sparkles className="w-4.5 h-4.5 text-black" />
      )}
    </div>
  );
}
