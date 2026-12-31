/** 统一可爱吉祥物空状态组件（真透明 3D 黏土小便签 + 空纸箱，无多余边框卡片） */
export function EmptyState({
  title = '这里空空的',
  subtitle,
  compact = false,
  className = '',
}: {
  title?: string;
  subtitle?: string;
  compact?: boolean;
  className?: string;
}) {
  return (
    <div
      className={`flex flex-col items-center justify-center text-center select-none ${
        compact ? 'py-6 px-4' : 'py-9 px-4'
      } ${className}`}
    >
      <img
        src="./clay/empty_state.webp"
        alt={title}
        width={compact ? 112 : 140}
        height={compact ? 78 : 98}
        className={`object-contain ${compact ? 'w-[112px] h-[78px]' : 'w-[140px] h-[98px]'}`}
        draggable={false}
      />
      <div className={`${compact ? 'text-xs' : 'text-[13px]'} font-semibold text-[#5B677B] mt-2`}>
        {title}
      </div>
      {subtitle && (
        <div className="text-[11px] text-[#94A3B8] mt-0.5 leading-relaxed">{subtitle}</div>
      )}
    </div>
  );
}
