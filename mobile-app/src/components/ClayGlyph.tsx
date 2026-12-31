import type { SVGProps } from 'react';

export interface ClayGlyphProps extends Omit<SVGProps<SVGSVGElement>, 'strokeWidth'> {
  className?: string;
  strokeWidth?: number;
}

/**
 * 圆润立体软糖/黏土微控件图标（仅用于 12–18px 的方向箭头、加减、关闭、勾选等极小 chrome 控件）
 * 特点：粗圆笔画 + 顶部柔光高光层 + 柔和底投影，彻底告别扁平细线 lucide 风格。
 */
function PuffyPath({
  d,
  className = 'w-4 h-4',
  strokeWidth = 3.2,
  viewBox = '0 0 24 24',
  fillOnly = false,
  ...rest
}: ClayGlyphProps & { d: string; strokeWidth?: number; fillOnly?: boolean }) {
  return (
    <svg
      viewBox={viewBox}
      fill="none"
      className={`shrink-0 overflow-visible ${className}`}
      aria-hidden="true"
      {...rest}
    >
      {fillOnly ? (
        <>
          <path d={d} fill="currentColor" opacity="0.2" transform="translate(0,1.2)" />
          <path d={d} fill="currentColor" />
        </>
      ) : (
        <>
          <path
            d={d}
            stroke="currentColor"
            strokeWidth={strokeWidth + 0.5}
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity="0.16"
            transform="translate(0,1.35)"
          />
          <path
            d={d}
            stroke="currentColor"
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      )}
    </svg>
  );
}

export function ClayChevronLeft(props: ClayGlyphProps) {
  return <PuffyPath d="M14.8 6.2 9 12l5.8 5.8" strokeWidth={3.3} {...props} />;
}

export function ClayChevronRight(props: ClayGlyphProps) {
  return <PuffyPath d="M9.2 6.2 15 12l-5.8 5.8" strokeWidth={3.3} {...props} />;
}

export function ClayChevronUp(props: ClayGlyphProps) {
  return <PuffyPath d="M6.2 14.8 12 9l5.8 5.8" strokeWidth={3.3} {...props} />;
}

export function ClayChevronDown(props: ClayGlyphProps) {
  return <PuffyPath d="M6.2 9.2 12 15l5.8-5.8" strokeWidth={3.3} {...props} />;
}

export function ClayArrowLeft(props: ClayGlyphProps) {
  return <PuffyPath d="M18.2 12H6.4M11.6 6.8 6 12l5.6 5.2" strokeWidth={3.1} {...props} />;
}

export function ClayArrowUp(props: ClayGlyphProps) {
  return <PuffyPath d="M12 18.2V6.4M6.8 11.6 12 6l5.2 5.6" strokeWidth={3.2} {...props} />;
}

export function ClayPlus(props: ClayGlyphProps) {
  return <PuffyPath d="M12 6v12M6 12h12" strokeWidth={3.4} {...props} />;
}

export function ClayMinus(props: ClayGlyphProps) {
  return <PuffyPath d="M6 12h12" strokeWidth={3.6} {...props} />;
}

export function ClayX(props: ClayGlyphProps) {
  return <PuffyPath d="M7.2 7.2l9.6 9.6M16.8 7.2l-9.6 9.6" strokeWidth={3.2} {...props} />;
}

export function ClayCheck(props: ClayGlyphProps) {
  return <PuffyPath d="M5.8 12.6l4.1 4.1 8.3-9" strokeWidth={3.5} {...props} />;
}

/** 柔弹立体未勾选圆环按钮 */
export function ClayCircle({ className = 'w-5 h-5', ...rest }: ClayGlyphProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={`shrink-0 ${className}`} aria-hidden="true" {...rest}>
      <circle cx="12" cy="12.7" r="8.2" stroke="currentColor" strokeWidth="2.8" opacity="0.16" />
      <circle cx="12" cy="11.8" r="8.2" fill="#FFFFFF" fillOpacity="0.65" stroke="currentColor" strokeWidth="2.6" />
      <path d="M8.6 8.3a5.8 5.8 0 0 1 6.2-.5" stroke="#FFFFFF" strokeWidth="1.8" strokeLinecap="round" opacity="0.85" />
    </svg>
  );
}

/** 圆润立体加载泡泡环 */
export function ClaySpinner({ className = 'w-4 h-4', ...rest }: ClayGlyphProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={`shrink-0 animate-spin ${className}`} aria-hidden="true" {...rest}>
      <circle cx="12" cy="12" r="8" stroke="currentColor" strokeWidth="3.2" opacity="0.2" />
      <path d="M12 4a8 8 0 0 1 8 8" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" />
      <circle cx="12" cy="4" r="1.4" fill="#FFFFFF" opacity="0.7" />
    </svg>
  );
}

/** 日程视图切换：柔弹 3D 糖果日历图标（日 / 周 / 月，告别扁平细线框） */
export function ClayCalendarDay({ active = false, dayNum }: { active?: boolean; dayNum?: number }) {
  return (
    <svg viewBox="0 0 28 28" fill="none" className="w-[22px] h-[22px] shrink-0" aria-hidden="true">
      <defs>
        <linearGradient id="cd-body" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={active ? '#FFE27A' : '#E2E8F0'} />
          <stop offset="100%" stopColor={active ? '#F5C431' : '#CBD5E1'} />
        </linearGradient>
      </defs>
      <rect x="3" y="6.5" width="22" height="19.2" rx="6.2" fill="#1E293B" opacity={active ? 0.14 : 0.08} />
      <rect x="3" y="5" width="22" height="19.5" rx="6.2" fill="url(#cd-body)" />
      <rect x="6" y="10.8" width="16" height="11" rx="3.4" fill="#FFFDF6" opacity={active ? 0.96 : 0.85} />
      <rect x="8.2" y="2.6" width="3.4" height="5.4" rx="1.7" fill={active ? '#D99A08' : '#94A3B8'} />
      <rect x="16.4" y="2.6" width="3.4" height="5.4" rx="1.7" fill={active ? '#D99A08' : '#94A3B8'} />
      <text
        x="14"
        y="19.4"
        textAnchor="middle"
        fontSize="8.8"
        fontWeight="800"
        fill={active ? '#713F12' : '#64748B'}
        fontFamily="ui-rounded, system-ui, sans-serif"
      >
        {dayNum ? dayNum : '日'}
      </text>
    </svg>
  );
}

export function ClayCalendarWeek({ active = false }: { active?: boolean }) {
  return (
    <svg viewBox="0 0 28 28" fill="none" className="w-[22px] h-[22px] shrink-0" aria-hidden="true">
      <defs>
        <linearGradient id="cw-body" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={active ? '#C3C9FF' : '#E2E8F0'} />
          <stop offset="100%" stopColor={active ? '#8F9BFF' : '#CBD5E1'} />
        </linearGradient>
      </defs>
      <rect x="3" y="6.5" width="22" height="19.2" rx="6.2" fill="#1E293B" opacity={active ? 0.14 : 0.08} />
      <rect x="3" y="5" width="22" height="19.5" rx="6.2" fill="url(#cw-body)" />
      <rect x="8.2" y="2.6" width="3.4" height="5.4" rx="1.7" fill={active ? '#6366F1' : '#94A3B8'} />
      <rect x="16.4" y="2.6" width="3.4" height="5.4" rx="1.7" fill={active ? '#6366F1' : '#94A3B8'} />
      <rect x="6" y="10.8" width="4.4" height="10.8" rx="2" fill="#FFFFFF" opacity={active ? 0.94 : 0.78} />
      <rect x="11.8" y="10.8" width="4.4" height="10.8" rx="2" fill="#FFFFFF" opacity={active ? 0.98 : 0.88} />
      <rect x="17.6" y="10.8" width="4.4" height="10.8" rx="2" fill="#FFFFFF" opacity={active ? 0.94 : 0.78} />
    </svg>
  );
}

export function ClayCalendarMonth({ active = false }: { active?: boolean }) {
  return (
    <svg viewBox="0 0 28 28" fill="none" className="w-[22px] h-[22px] shrink-0" aria-hidden="true">
      <defs>
        <linearGradient id="cm-body" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={active ? '#A7EFCF' : '#E2E8F0'} />
          <stop offset="100%" stopColor={active ? '#5FD3A2' : '#CBD5E1'} />
        </linearGradient>
      </defs>
      <rect x="3" y="6.5" width="22" height="19.2" rx="6.2" fill="#1E293B" opacity={active ? 0.14 : 0.08} />
      <rect x="3" y="5" width="22" height="19.5" rx="6.2" fill="url(#cm-body)" />
      <rect x="8.2" y="2.6" width="3.4" height="5.4" rx="1.7" fill={active ? '#059669' : '#94A3B8'} />
      <rect x="16.4" y="2.6" width="3.4" height="5.4" rx="1.7" fill={active ? '#059669' : '#94A3B8'} />
      <circle cx="9.2" cy="13.8" r="2" fill="#FFFFFF" opacity={active ? 0.95 : 0.85} />
      <circle cx="14" cy="13.8" r="2" fill="#FFFFFF" opacity={active ? 0.95 : 0.85} />
      <circle cx="18.8" cy="13.8" r="2" fill="#FFFFFF" opacity={active ? 0.95 : 0.85} />
      <circle cx="9.2" cy="19.2" r="2" fill="#FFFFFF" opacity={active ? 0.95 : 0.85} />
      <circle cx="14" cy="19.2" r="2" fill="#FFFFFF" opacity={active ? 0.95 : 0.85} />
      <circle cx="18.8" cy="19.2" r="2" fill="#FFFFFF" opacity={active ? 0.95 : 0.85} />
    </svg>
  );
}

/** 柔弹 3D 暖珊瑚奶油「待办清单」图标（替代暗淡灰绿旧图标） */
export function ClayTodoListIcon({ size = 24 }: { size?: number }) {
  return (
    <svg
      viewBox="0 0 32 32"
      width={size}
      height={size}
      fill="none"
      className="shrink-0 drop-shadow-[0_1.5px_2px_rgba(249,115,22,0.18)]"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="tdl-card" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#FFFDF5" />
          <stop offset="100%" stopColor="#FFF0DC" />
        </linearGradient>
        <linearGradient id="tdl-clip" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#FFB36B" />
          <stop offset="100%" stopColor="#FF7E5F" />
        </linearGradient>
      </defs>
      {/* 底托卡片 */}
      <rect x="4" y="6" width="24" height="23" rx="6.5" fill="url(#tdl-card)" stroke="#FFD7B5" strokeWidth="1.2" />
      {/* 顶部暖橙夹扣 */}
      <rect x="10.5" y="2.8" width="11" height="5.5" rx="2.75" fill="url(#tdl-clip)" />
      <circle cx="16" cy="5.5" r="1.2" fill="#FFFDF5" />
      {/* 第一行：珊瑚橙实心打勾点 + 暖色短条 */}
      <circle cx="10.2" cy="14" r="2.7" fill="url(#tdl-clip)" />
      <path d="M9 14l0.9 1 1.7-1.9" stroke="#FFFFFF" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="14.8" y="12.7" width="9.2" height="2.6" rx="1.3" fill="#F5C431" />
      {/* 第二行：鹅黄勾选点 + 柔和条 */}
      <circle cx="10.2" cy="20.8" r="2.7" fill="#FFD166" />
      <path d="M9 20.8l0.9 1 1.7-1.9" stroke="#713F12" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="14.8" y="19.5" width="7.2" height="2.6" rx="1.3" fill="#FFB39B" />
    </svg>
  );
}

/** 可爱立体黏土按键徽章（日 / 周 / 月）：拟物圆润果冻键帽 + 高光泡泡 + 底边厚唇 */
export function ClayViewToken({ mode, active = false }: { mode: 'day' | 'week' | 'month'; active?: boolean }) {
  const cfg = {
    day: { label: '日', top: '#FFF0A8', mid: '#F5C431', rim: '#D99B08', ink: '#6B3E07', shadow: 'rgba(245,196,49,0.34)' },
    week: { label: '周', top: '#D8DCFF', mid: '#929EFF', rim: '#6572DE', ink: '#FFFFFF', shadow: 'rgba(99,102,241,0.30)' },
    month: { label: '月', top: '#C4F7DF', mid: '#5CD19C', rim: '#34A874', ink: '#FFFFFF', shadow: 'rgba(16,185,129,0.30)' },
  }[mode];
  const gid = `cvt-${mode}-${active ? 'a' : 'i'}`;
  return (
    <svg
      viewBox="0 0 36 32"
      width={36}
      height={32}
      fill="none"
      className={`shrink-0 transition-transform duration-150 ${active ? 'scale-105' : 'scale-95 opacity-80'}`}
      style={active ? { filter: `drop-shadow(0 2px 4px ${cfg.shadow})` } : undefined}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={active ? cfg.top : '#F8FAFC'} />
          <stop offset="65%" stopColor={active ? cfg.mid : '#EEF2F6'} />
          <stop offset="100%" stopColor={active ? cfg.mid : '#E2E8F0'} />
        </linearGradient>
      </defs>
      {/* 厚实黏土底唇 */}
      <rect x="2" y="4.5" width="32" height="25.5" rx="10.5" fill={active ? cfg.rim : '#CBD5E1'} />
      {/* 饱满主体软糖面 */}
      <rect x="2" y="2" width="32" height="25" rx="10.5" fill={`url(#${gid})`} />
      {/* 左上柔光小泡泡 */}
      <ellipse cx="10.5" cy="7.2" rx="4.6" ry="1.9" fill="#FFFFFF" opacity={active ? 0.55 : 0.7} transform="rotate(-14 10.5 7.2)" />
      <circle cx="17.2" cy="5.6" r="1.15" fill="#FFFFFF" opacity={active ? 0.48 : 0.65} />
      {/* 圆润居中汉字 */}
      <text
        x="18"
        y="19.8"
        textAnchor="middle"
        fontSize="13.5"
        fontWeight="800"
        fill={active ? cfg.ink : '#64748B'}
        fontFamily="ui-rounded, 'PingFang SC', 'Microsoft YaHei', system-ui, sans-serif"
      >
        {cfg.label}
      </text>
    </svg>
  );
}
