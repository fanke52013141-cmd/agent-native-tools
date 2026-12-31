export type NavDestination = 'chat' | 'schedule' | 'report' | 'profile';

const BOTTOM_ITEMS: Array<{
  id: NavDestination;
  label: string;
  src: string;
  activeH: number;
  inactiveH: number;
}> = [
  { id: 'chat', label: '灵感', src: './clay/nav_mascot.webp', activeH: 48, inactiveH: 34 },
  { id: 'schedule', label: '日程', src: './clay/nav_schedule.webp', activeH: 56, inactiveH: 38 },
  { id: 'report', label: '看板', src: './clay/nav_dashboard.webp', activeH: 56, inactiveH: 38 },
  { id: 'profile', label: '我的', src: './clay/nav_avatar.webp', activeH: 52, inactiveH: 36 },
];

/**
 * 日程 / 看板 / 我的 底部大号 4 角色导航栏（移动端专属）：
 * - 使用 0px 底部留白的紧致裁切真透明 WebP（nav_*.webp），配合 items-end 严格底部对齐在一条水平线上
 * - 当前页面角色：大号全亮 + 轻微柔和投影
 * - 其余 3 个角色：小一号柔暗淡化，单手拇指直接切换
 */
export function ClayBottomNav({
  active,
  onSelect,
  hasReminderDot = false,
  hasUpdateDot = false,
  className = '',
}: {
  active: NavDestination;
  onSelect: (dest: NavDestination) => void;
  hasReminderDot?: boolean;
  hasUpdateDot?: boolean;
  className?: string;
}) {
  return (
    <nav
      aria-label="页面切换"
      className={`lg:hidden absolute inset-x-0 bottom-0 z-20 pointer-events-none bg-transparent border-t border-transparent px-4 pt-2 pb-2 safe-pb select-none ${className}`}
    >
      <div className="max-w-md mx-auto flex items-end justify-around h-[60px]">
        {BOTTOM_ITEMS.map((item) => {
          const isActive = item.id === active;
          const h = isActive ? item.activeH : item.inactiveH;
          const showRedDot = item.id === 'profile' && hasReminderDot;
          const showGreenDot = item.id === 'profile' && !hasReminderDot && hasUpdateDot;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                if (!isActive) onSelect(item.id);
              }}
              aria-label={item.label}
              aria-current={isActive ? 'page' : undefined}
              title={item.label}
              className={`pointer-events-auto relative min-w-[60px] flex items-end justify-center px-2 transition-all duration-200 active:scale-95 ${
                isActive
                  ? 'opacity-100 cursor-default drop-shadow-[0_3px_6px_rgba(30,41,59,0.16)]'
                  : 'opacity-48 grayscale-[25%] saturate-[0.72] hover:opacity-85 hover:grayscale-0 hover:saturate-100'
              }`}
            >
              <img
                src={item.src}
                alt={item.label}
                style={{ height: h, width: 'auto' }}
                className="block object-contain transition-all duration-200"
                draggable={false}
              />
              {showRedDot && (
                <span
                  className={`absolute rounded-full bg-[#D83D3D] ring-2 ring-white ${
                    isActive ? 'top-0 right-1.5 w-2.5 h-2.5' : 'top-0 right-2 w-2 h-2'
                  }`}
                />
              )}
              {showGreenDot && (
                <span
                  className={`absolute rounded-full bg-[#0C875E] ring-2 ring-white ${
                    isActive ? 'top-0 right-1.5 w-2.5 h-2.5' : 'top-0 right-2 w-2 h-2'
                  }`}
                />
              )}
            </button>
          );
        })}
      </div>
    </nav>
  );
}

/**
 * 灵感页输入框上边缘专属挂件（移动端）：
 * 将另外 3 个真透明背景角色（日历 / 看板 / 小熊）做成「两只小爪子趴在输入框上边框」的模样，
 * 停靠在圆角胶囊上沿的平直区域，既不遮挡气泡内容，又方便单手拇指秒切页面。
 */
export function PeekingInputDock({
  onSelect,
  hasReminderDot = false,
  hasUpdateDot = false,
}: {
  onSelect: (dest: NavDestination) => void;
  hasReminderDot?: boolean;
  hasUpdateDot?: boolean;
}) {
  return (
    <div
      aria-label="快捷切换"
      className="lg:hidden relative z-10 flex items-end justify-end gap-2.5 pr-12 -mb-[2px] pointer-events-none select-none"
    >
      {/* 日程小日历趴框 */}
      <button
        type="button"
        onClick={() => onSelect('schedule')}
        aria-label="日程"
        title="日程"
        className="pointer-events-auto group relative inline-flex items-end justify-center px-0.5 transition-transform duration-200 hover:-translate-y-1 active:translate-y-0.5"
      >
        <img
          src="./clay/peek_schedule.webp"
          alt="日程"
          width={38}
          height={33}
          className="h-[33px] w-auto object-contain drop-shadow-[0_1px_2px_rgba(30,41,59,0.08)]"
          draggable={false}
        />
      </button>

      {/* 看板小柱状图趴框（手手垂下来搭在边框上） */}
      <button
        type="button"
        onClick={() => onSelect('report')}
        aria-label="看板"
        title="看板"
        className="pointer-events-auto group relative inline-flex items-end justify-center px-0.5 translate-y-[3px] transition-transform duration-200 hover:-translate-y-0.5 active:translate-y-1"
      >
        <img
          src="./clay/peek_dashboard.webp"
          alt="看板"
          width={48}
          height={40}
          className="h-[40px] w-auto object-contain drop-shadow-[0_1px_2px_rgba(30,41,59,0.08)]"
          draggable={false}
        />
      </button>

      {/* 个人中心小熊趴框 */}
      <button
        type="button"
        onClick={() => onSelect('profile')}
        aria-label="个人中心"
        title="个人中心"
        className="pointer-events-auto group relative inline-flex items-end justify-center px-0.5 transition-transform duration-200 hover:-translate-y-1 active:translate-y-0.5"
      >
        <img
          src="./clay/peek_avatar.webp"
          alt="个人中心"
          width={46}
          height={30}
          className="h-[30px] w-auto object-contain drop-shadow-[0_1px_2px_rgba(30,41,59,0.08)]"
          draggable={false}
        />
        {hasReminderDot && (
          <span className="absolute -top-0.5 right-0 w-2.5 h-2.5 rounded-full bg-[#D83D3D] ring-2 ring-[#F8F9FB]" />
        )}
        {!hasReminderDot && hasUpdateDot && (
          <span className="absolute -top-0.5 right-0 w-2.5 h-2.5 rounded-full bg-[#0C875E] ring-2 ring-[#F8F9FB]" />
        )}
      </button>
    </div>
  );
}
