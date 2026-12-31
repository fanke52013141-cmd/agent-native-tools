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
