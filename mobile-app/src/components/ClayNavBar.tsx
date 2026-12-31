import { ClayIcon, ClayIconName } from './Pickers';

export type NavDestination = 'chat' | 'schedule' | 'report' | 'profile';

const HEADER_ITEMS: Array<{ id: NavDestination; label: string; clay: ClayIconName }> = [
  { id: 'chat', label: '灵感', clay: 'mascot' },
  { id: 'schedule', label: '日程', clay: 'schedule' },
  { id: 'report', label: '看板', clay: 'dashboard' },
  { id: 'profile', label: '我的', clay: 'avatar' },
];

/**
 * 统一放在顶栏左侧的 4 角色萌系导航（日程 / 看板 / 我的 共用，移动端专属）：
 * - 当前页面图标：放大 + 高亮 + 轻微抬升
 * - 其他 3 个图标：缩小 + 柔暗淡化，点击直接切换过去
 */
export function ClayHeaderNav({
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
      className={`flex items-end gap-1 shrink-0 select-none ${className}`}
    >
      {HEADER_ITEMS.map((item) => {
        const isActive = item.id === active;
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
            className={`relative inline-flex items-end justify-center mix-blend-multiply transition-all duration-200 active:scale-95 ${
              isActive
                ? 'w-10 h-10 opacity-100 -translate-y-0.5 cursor-default'
                : 'w-7 h-7 opacity-55 grayscale-[20%] saturate-[0.78] hover:opacity-85 hover:grayscale-0 hover:saturate-100 hover:-translate-y-0.5'
            }`}
          >
            <ClayIcon
              name={item.clay}
              size={isActive ? 38 : 23}
              className={`transition-all duration-200 ${item.clay === 'avatar' ? 'rounded-full' : ''}`}
            />
            {showRedDot && (
              <span
                className={`absolute rounded-full bg-[#D83D3D] ring-2 ring-[#F8F9FB] ${
                  isActive ? 'top-0.5 right-0.5 w-2.5 h-2.5' : 'top-0 right-0 w-2 h-2'
                }`}
              />
            )}
            {showGreenDot && (
              <span
                className={`absolute rounded-full bg-[#0C875E] ring-2 ring-[#F8F9FB] ${
                  isActive ? 'top-0.5 right-0.5 w-2.5 h-2.5' : 'top-0 right-0 w-2 h-2'
                }`}
              />
            )}
          </button>
        );
      })}
    </nav>
  );
}

/**
 * 灵感页输入框上边缘专属挂件（移动端）：
 * 将另外 3 个角色（日历 / 看板 / 小熊）做成「两只小爪子趴在输入框上边框」的模样，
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
      className="lg:hidden relative z-10 flex items-end justify-end gap-2.5 pr-12 -mb-[3px] pointer-events-none select-none"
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
          src="./clay/peek_schedule.jpg"
          alt="日程"
          width={38}
          height={33}
          className="h-[33px] w-auto object-contain mascot-blend drop-shadow-[0_1px_2px_rgba(30,41,59,0.06)]"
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
          src="./clay/peek_dashboard.jpg"
          alt="看板"
          width={48}
          height={40}
          className="h-[40px] w-auto object-contain mascot-blend drop-shadow-[0_1px_2px_rgba(30,41,59,0.06)]"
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
          src="./clay/peek_avatar.jpg"
          alt="个人中心"
          width={46}
          height={30}
          className="h-[30px] w-auto object-contain mascot-blend drop-shadow-[0_1px_2px_rgba(30,41,59,0.06)]"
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
