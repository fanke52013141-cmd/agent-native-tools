import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { ClayChevronLeft, ClayChevronRight, ClayX } from './ClayGlyph';

const WEEKDAYS_CN = ['日', '一', '二', '三', '四', '五', '六'];

function fmtYMD(dt: Date): string {
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

function getTodayYMD(): string {
  return fmtYMD(new Date());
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
  const offset = first.getDay(); // 周日起始，对齐 Stitch v2 弹窗规范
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

/** 定制主题风格日期选择器（使用 createPortal 挂载至 body，彻底修复顶栏 backdrop-blur 裁切 Bug） */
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
  const [draft, setDraft] = useState(value || today);

  useEffect(() => {
    if (open) {
      const init = value || today;
      setViewYm(init.slice(0, 7));
      setDraft(init);
    }
  }, [open, value, today]);

  const cells = useMemo(() => buildMonthCells(viewYm), [viewYm]);
  const [vy, vm] = viewYm.split('-').map(Number);

  const confirmPick = (ymd = draft) => {
    onChange(ymd);
    setOpen(false);
  };

  const modalNode = open ? (
    <div
      onClick={() => setOpen(false)}
      className="fixed inset-0 z-[100] bg-[#1E293B]/35 backdrop-blur-[2px] flex items-center justify-center p-5"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[336px] bg-white rounded-3xl border border-[#E8ECF2] shadow-2xl p-5 space-y-4"
      >
        {/* 头部月份切换 */}
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => setViewYm((cur) => shiftYM(cur, -1))}
            className="w-8 h-8 rounded-full bg-[#F8F9FB] hover:bg-[#F1F4F9] flex items-center justify-center text-[#5B677B] transition"
            aria-label="上个月"
          >
            <ClayChevronLeft className="w-4 h-4" />
          </button>
          <span className="text-[15px] font-bold text-[#1E293B] tabular-nums">
            {vy}年{vm}月
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setViewYm((cur) => shiftYM(cur, 1))}
              className="w-8 h-8 rounded-full bg-[#F8F9FB] hover:bg-[#F1F4F9] flex items-center justify-center text-[#5B677B] transition"
              aria-label="下个月"
            >
              <ClayChevronRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="w-8 h-8 rounded-full hover:bg-[#F1F4F9] flex items-center justify-center text-[#94A3B8] transition"
              aria-label="关闭"
            >
              <ClayX className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* 星期表头 */}
        <div className="grid grid-cols-7 text-center">
          {WEEKDAYS_CN.map((w) => (
            <span key={w} className="text-[12px] font-medium text-[#94A3B8] py-1">
              {w}
            </span>
          ))}
        </div>

        {/* 日期网格 */}
        <div className="grid grid-cols-7 gap-y-1.5">
          {cells.map((cell) => {
            const isSelected = cell.date === draft;
            const isToday = cell.date === today;
            return (
              <button
                key={cell.date}
                type="button"
                onClick={() => setDraft(cell.date)}
                className="h-9 flex items-center justify-center"
              >
                <span
                  className={`w-9 h-9 rounded-full flex items-center justify-center text-[13px] tabular-nums transition ${
                    isSelected
                      ? 'bg-[#F5C431] text-[#1E293B] font-bold shadow-xs'
                      : isToday
                        ? 'bg-[#FEF7DC] text-[#A56A07] font-bold ring-1 ring-[#F5C431]/45'
                        : cell.inMonth
                          ? 'text-[#1E293B] hover:bg-[#F1F4F9] font-medium'
                          : 'text-[#CBD5E1] hover:bg-[#F8F9FB]'
                  }`}
                >
                  {cell.day}
                </span>
              </button>
            );
          })}
        </div>

        {/* 底部操作栏：对齐 Stitch 21 · #07 */}
        <div className="pt-3 border-t border-[#F1F4F9] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => {
                setViewYm(today.slice(0, 7));
                setDraft(today);
              }}
              className="text-xs font-semibold text-[#5B677B] hover:text-[#1E293B] px-1 py-1 transition"
            >
              回到今天
            </button>
            {allowClear && value && (
              <button
                type="button"
                onClick={() => {
                  onChange('');
                  setOpen(false);
                }}
                className="text-xs font-medium text-[#94A3B8] hover:text-[#D83D3D] px-1 py-1 transition"
              >
                清除
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => confirmPick(draft)}
            className="px-5 py-2 rounded-full bg-[#F5C431] hover:bg-[#EAB308] text-[#1E293B] text-xs font-bold shadow-xs active:scale-95 transition"
          >
            确定
          </button>
        </div>
      </div>
    </div>
  ) : null;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`relative inline-flex items-center justify-center gap-1.5 cursor-pointer select-none transition active:scale-[0.98] ${className}`}
        aria-label="选择日期"
      >
        {showIcon && <ClayIcon name="schedule" size={16} />}
        <span className={`font-semibold tabular-nums whitespace-nowrap ${value ? 'text-[#1E293B]' : 'text-[#94A3B8]'}`}>
          {formatNiceDate(value, compact)}
        </span>
      </button>

      {modalNode && typeof document !== 'undefined' ? createPortal(modalNode, document.body) : null}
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
      <ClayIcon name="ui_clock" size={16} />
      <span className="font-semibold text-[#1E293B] tabular-nums whitespace-nowrap">{value || '09:00'}</span>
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
  activeColor = 'bg-[#F5C431]',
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
      className="inline-flex items-center gap-2 text-xs font-medium text-[#5B677B] active:opacity-80 transition"
    >
      <span
        className={`w-10 h-6 rounded-full p-0.5 transition-colors flex items-center ${
          checked ? activeColor : 'bg-[#E2E8F0]'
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

/** 新版 3D 黏土小便签品牌徽标（用于顶栏、侧栏、头像等小尺寸场景） */
export function BrandMark({ size = 36, blend = true }: { size?: number; blend?: boolean }) {
  return (
    <img
      src="./mascot.png"
      alt="AI 随手记"
      width={size}
      height={size}
      style={{ width: size, height: size }}
      className={`shrink-0 object-contain select-none rounded-[22%] ${blend ? 'mascot-blend' : ''}`}
      draggable={false}
    />
  );
}

/** 新版 3D 黏土小便签大尺寸插画（用于登录页、灵感空状态） */
export function MascotHero({ size = 132 }: { size?: number }) {
  return (
    <div
      className="flex items-center justify-center shrink-0 select-none"
      style={{ width: size, height: size }}
    >
      <img
        src="./mascot.png"
        alt="AI 随手记吉祥物"
        width={size}
        height={size}
        style={{ width: size, height: size }}
        className="object-contain mascot-blend"
        draggable={false}
      />
    </div>
  );
}

/** 底部/侧栏「灵感」专属可爱小便签笑脸图标（保留兼容） */
export function InspirationNavIcon({ className = 'w-[18px] h-[18px]' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M5 4.5a2 2 0 0 1 2-2h7.5L20 8v11.5a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-15Z" />
      <path d="M14.5 2.5V8H20" />
      <circle cx="9.7" cy="12.5" r="0.85" fill="currentColor" stroke="none" />
      <circle cx="14.3" cy="12.5" r="0.85" fill="currentColor" stroke="none" />
      <path d="M9.6 15.8c.7.9 4.1.9 4.8 0" />
    </svg>
  );
}

export type ClayIconName =
  // 9 个原版 Stitch v6 核心角色图标
  | 'mascot'
  | 'schedule'
  | 'dashboard'
  | 'avatar'
  | 'ledger'
  | 'todo'
  | 'habit'
  | 'home'
  | 'insight'
  // 54 个账单分类 3D 黏土图标
  | 'cat_meal' | 'cat_veggie' | 'cat_fruit' | 'cat_drink' | 'cat_transit' | 'cat_taxi' | 'cat_fuel' | 'cat_phone' | 'cat_mail'
  | 'cat_wifi' | 'cat_daily' | 'cat_furniture' | 'cat_water' | 'cat_rent' | 'cat_property' | 'cat_repair' | 'cat_parcel' | 'cat_wallet'
  | 'cat_baby_bottle' | 'cat_toys' | 'cat_baby' | 'cat_heart' | 'cat_gift' | 'cat_party' | 'cat_charity' | 'cat_coins' | 'cat_shirt'
  | 'cat_shoes' | 'cat_fitness' | 'cat_game' | 'cat_travel' | 'cat_hotpot' | 'cat_book' | 'cat_stationery' | 'cat_edu' | 'cat_laptop'
  | 'cat_pill' | 'cat_medical' | 'cat_loss' | 'cat_bank' | 'cat_percent' | 'cat_shield' | 'cat_warning' | 'cat_crown' | 'cat_box'
  | 'cat_lost' | 'cat_briefcase' | 'cat_suitcase' | 'cat_hotel' | 'cat_tax' | 'cat_redpacket' | 'cat_salary' | 'cat_bonus' | 'cat_trophy'
  // 27 个 UI 语义操作 3D 黏土图标
  | 'ui_bell' | 'ui_note' | 'ui_checklist' | 'ui_target' | 'ui_spreadsheet' | 'ui_feedback' | 'ui_receipt' | 'ui_sparkle' | 'ui_download'
  | 'ui_archive' | 'ui_trash' | 'ui_pencil' | 'ui_lock' | 'ui_server' | 'ui_logout' | 'ui_check' | 'ui_undo' | 'ui_copy'
  | 'ui_eye' | 'ui_eye_off' | 'ui_refresh' | 'ui_alert' | 'ui_search' | 'ui_sliders' | 'ui_clock' | 'ui_calendar_clock' | 'ui_info';

/** Stitch v6 全套 3D 黏土萌系角色图标（单张仅 ~5KB，mix-blend-multiply 无缝融底） */
export function ClayIcon({
  name,
  size = 24,
  className = '',
  alt = '',
}: {
  name: ClayIconName;
  size?: number;
  className?: string;
  alt?: string;
}) {
  return (
    <img
      src={`./clay/${name}.jpg`}
      alt={alt}
      width={size}
      height={size}
      style={{ width: size, height: size }}
      className={`shrink-0 object-contain select-none mascot-blend ${className}`}
      draggable={false}
    />
  );
}
