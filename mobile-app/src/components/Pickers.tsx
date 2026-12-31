import { useEffect, useMemo, useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight, Clock, X } from 'lucide-react';

const WEEKDAYS_CN = ['一', '二', '三', '四', '五', '六', '日'];

function fmtYMD(dt: Date): string {
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

function getTodayYMD(): string {
  return fmtYMD(new Date());
}

function shiftYMD(ymd: string, delta: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(y, m - 1, d + delta);
  return fmtYMD(dt);
}

function formatNiceDate(ymd: string, compact = false): string {
  if (!ymd) return '选择日期';
  const parts = ymd.split('-');
  if (parts.length !== 3) return ymd;
  if (compact) return `${Number(parts[1])}月${Number(parts[2])}日`;
  return `${parts[0]}-${parts[1]}-${parts[2]}`;
}

function buildMonthCells(viewYm: string): Array<{ date: string; day: number; inMonth: boolean }> {
  const [y, m] = viewYm.split('-').map(Number);
  const first = new Date(y, m - 1, 1);
  const firstWeekday = first.getDay();
  const offset = firstWeekday === 0 ? 6 : firstWeekday - 1;
  const daysInMonth = new Date(y, m, 0).getDate();
  const totalCells = Math.ceil((offset + daysInMonth) / 7) * 7;
  const start = new Date(y, m - 1, 1 - offset);
  return Array.from({ length: totalCells }).map((_, i) => {
    const cur = new Date(start);
    cur.setDate(start.getDate() + i);
    return {
      date: fmtYMD(cur),
      day: cur.getDate(),
      inMonth: cur.getMonth() === m - 1 && cur.getFullYear() === y,
    };
  });
}

function shiftYM(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number);
  const dt = new Date(y, m - 1 + delta, 1);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
}

/** #20 定制主题风格日期选择器（白底圆角 + 鹅黄选中态 + 快捷今天/昨天/明天，替代丑陋系统灰弹窗） */
export function DatePillInput({
  value,
  onChange,
  compact = false,
  className = '',
  showIcon = true,
  allowClear = false,
}: {
  value: string;
  onChange: (nextVal: string) => void;
  compact?: boolean;
  className?: string;
  showIcon?: boolean;
  allowClear?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const today = getTodayYMD();
  const [viewYm, setViewYm] = useState((value || today).slice(0, 7));

  useEffect(() => {
    if (open) {
      setViewYm((value || today).slice(0, 7));
    }
  }, [open, value, today]);

  const cells = useMemo(() => buildMonthCells(viewYm), [viewYm]);
  const [vy, vm] = viewYm.split('-').map(Number);

  const pick = (ymd: string) => {
    onChange(ymd);
    setOpen(false);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`relative inline-flex items-center justify-center gap-1.5 cursor-pointer select-none transition active:scale-[0.98] ${className}`}
        aria-label="选择日期"
      >
        {showIcon && <Calendar className="w-3.5 h-3.5 text-[#f59e0b] shrink-0" />}
        <span className={`font-semibold tabular-nums whitespace-nowrap ${value ? 'text-[#0f172a]' : 'text-[#94a3b8]'}`}>
          {formatNiceDate(value, compact)}
        </span>
      </button>

      {open && (
        <div
          onClick={() => setOpen(false)}
          className="fixed inset-0 z-[70] bg-[#0f172a]/35 backdrop-blur-[2px] flex items-center justify-center p-5"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[332px] bg-white rounded-2xl border border-[#e2e8f0] shadow-2xl p-4 space-y-3"
          >
            {/* 头部月份切换 */}
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => setViewYm((cur) => shiftYM(cur, -1))}
                className="w-8 h-8 rounded-full bg-[#f8fafc] hover:bg-[#f1f5f9] flex items-center justify-center text-[#475569] transition"
                aria-label="上个月"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="text-sm font-bold text-[#0f172a] tabular-nums">
                {vy}年{vm}月
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setViewYm((cur) => shiftYM(cur, 1))}
                  className="w-8 h-8 rounded-full bg-[#f8fafc] hover:bg-[#f1f5f9] flex items-center justify-center text-[#475569] transition"
                  aria-label="下个月"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="w-8 h-8 rounded-full hover:bg-[#f1f5f9] flex items-center justify-center text-[#94a3b8] transition"
                  aria-label="关闭"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* 快捷日期芯片 */}
            <div className="flex items-center gap-1.5">
              {[
                { label: '昨天', ymd: shiftYMD(today, -1) },
                { label: '今天', ymd: today },
                { label: '明天', ymd: shiftYMD(today, 1) },
              ].map((q) => {
                const active = value === q.ymd;
                return (
                  <button
                    key={q.label}
                    type="button"
                    onClick={() => pick(q.ymd)}
                    className={`flex-1 py-1.5 rounded-full text-xs font-semibold transition ${
                      active
                        ? 'bg-[#ffd84d] text-[#0f172a]'
                        : 'bg-[#f8fafc] text-[#475569] hover:bg-[#f1f5f9]'
                    }`}
                  >
                    {q.label}
                  </button>
                );
              })}
            </div>

            {/* 星期表头 */}
            <div className="grid grid-cols-7 text-center">
              {WEEKDAYS_CN.map((w) => (
                <span key={w} className="text-[11px] font-medium text-[#94a3b8] py-1">
                  {w}
                </span>
              ))}
            </div>

            {/* 日期网格 */}
            <div className="grid grid-cols-7 gap-y-1">
              {cells.map((cell) => {
                const isSelected = cell.date === value;
                const isToday = cell.date === today;
                return (
                  <button
                    key={cell.date}
                    type="button"
                    onClick={() => pick(cell.date)}
                    className="h-9 flex items-center justify-center"
                  >
                    <span
                      className={`w-8 h-8 rounded-full flex items-center justify-center text-xs tabular-nums transition ${
                        isSelected
                          ? 'bg-[#ffd84d] text-[#0f172a] font-bold shadow-xs'
                          : isToday
                            ? 'bg-[#fff8d6] text-[#d97706] font-bold ring-1 ring-[#f5e19a]'
                            : cell.inMonth
                              ? 'text-[#0f172a] hover:bg-[#f1f5f9] font-medium'
                              : 'text-[#cbd5e1] hover:bg-[#f8fafc]'
                      }`}
                    >
                      {cell.day}
                    </span>
                  </button>
                );
              })}
            </div>

            {allowClear && value && (
              <div className="pt-2 border-t border-[#f1f5f9] flex justify-center">
                <button
                  type="button"
                  onClick={() => {
                    onChange('');
                    setOpen(false);
                  }}
                  className="text-xs font-medium text-[#94a3b8] hover:text-[#dc2626] px-3 py-1"
                >
                  清除日期
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </>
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

/** 方案 A 极简鹅黄折角便签品牌徽标（与安卓桌面图标 & 网页 Favicon 统一） */
export function BrandMark({ size = 36 }: { size?: number }) {
  return (
    <img
      src="./app-icon.png"
      alt="AI 随手记"
      width={size}
      height={size}
      style={{ width: size, height: size }}
      className={`shrink-0 object-cover select-none ${size >= 48 ? 'rounded-[22%] shadow-sm' : 'rounded-[22%]'}`}
      draggable={false}
    />
  );
}
