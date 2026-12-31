import type { CSSProperties } from 'react';

interface ProgressiveBlurEdgeProps {
  edge: 'top' | 'bottom';
  className?: string;
  /** 可选直接指定总高度（px），用于动态贴合对话框上边缘等场景 */
  exactHeight?: number;
  /** 可选覆盖渐变底色强度（默认偏通透，让下方内容模糊轮廓清晰可见） */
  tintStrength?: 'soft' | 'medium';
}

const LAYERS_TOP: Array<{ blur: string; mask: string }> = [
  { blur: '2px', mask: 'linear-gradient(to bottom, #000 0%, #000 78%, transparent 100%)' },
  { blur: '6px', mask: 'linear-gradient(to bottom, #000 0%, #000 62%, transparent 90%)' },
  { blur: '12px', mask: 'linear-gradient(to bottom, #000 0%, #000 44%, transparent 74%)' },
  { blur: '22px', mask: 'linear-gradient(to bottom, #000 0%, #000 26%, transparent 56%)' },
];

const LAYERS_BOTTOM: Array<{ blur: string; mask: string }> = [
  { blur: '2px', mask: 'linear-gradient(to top, #000 0%, #000 78%, transparent 100%)' },
  { blur: '6px', mask: 'linear-gradient(to top, #000 0%, #000 62%, transparent 90%)' },
  { blur: '12px', mask: 'linear-gradient(to top, #000 0%, #000 44%, transparent 74%)' },
  { blur: '22px', mask: 'linear-gradient(to top, #000 0%, #000 26%, transparent 56%)' },
];

/**
 * 渐进式高斯模糊边缘层（Progressive Blur / Scroll Edge Variable Blur）：
 * 通过 4 层递增模糊半径 + 错位渐变蒙版叠加，避免单层 blur() + mask 造成的重影。
 * 放在滚动内容（z-0）上方、悬浮图标/标题/导航（z-20）下方，且 pointer-events-none 不拦截滚动。
 */
export function ProgressiveBlurEdge({
  edge,
  className = '',
  exactHeight,
  tintStrength = 'soft',
}: ProgressiveBlurEdgeProps) {
  const isTop = edge === 'top';
  const layers = isTop ? LAYERS_TOP : LAYERS_BOTTOM;
  const dir = isTop ? 'to bottom' : 'to top';

  const tintGradient =
    tintStrength === 'medium'
      ? `linear-gradient(${dir}, rgba(248, 249, 251, 0.88) 0%, rgba(248, 249, 251, 0.62) 38%, rgba(248, 249, 251, 0.24) 72%, rgba(248, 249, 251, 0) 100%)`
      : `linear-gradient(${dir}, rgba(248, 249, 251, 0.78) 0%, rgba(248, 249, 251, 0.50) 40%, rgba(248, 249, 251, 0.16) 74%, rgba(248, 249, 251, 0) 100%)`;

  const containerStyle: CSSProperties =
    typeof exactHeight === 'number'
      ? { height: `${exactHeight}px` }
      : isTop
        ? { height: 'calc(var(--safe-top) + var(--pbe-h, 88px))' }
        : { height: 'calc(var(--safe-bottom) + var(--pbe-h, 112px))' };

  return (
    <div
      aria-hidden="true"
      style={containerStyle}
      className={`pointer-events-none select-none absolute inset-x-0 z-10 ${isTop ? 'top-0' : 'bottom-0'} ${className}`}
    >
      {layers.map((layer, idx) => (
        <div
          key={idx}
          className="absolute inset-0"
          style={{
            backdropFilter: `blur(${layer.blur})`,
            WebkitBackdropFilter: `blur(${layer.blur})`,
            maskImage: layer.mask,
            WebkitMaskImage: layer.mask,
          }}
        />
      ))}
      <div className="absolute inset-0" style={{ background: tintGradient }} />
    </div>
  );
}
