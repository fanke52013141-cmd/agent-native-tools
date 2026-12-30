import {
  Baby,
  Banknote,
  Bike,
  BookOpen,
  CakeSlice,
  Car,
  Carrot,
  Cherry,
  Coffee,
  Coins,
  Cookie,
  Crown,
  Flame,
  Gift,
  LucideIcon,
  Package,
  PiggyBank,
  Plane,
  Receipt,
  ShoppingBag,
  TrainFront,
  Trophy,
  Utensils,
} from 'lucide-react';

interface CategoryStyle {
  Icon: LucideIcon;
  bg: string;
  color: string;
}

const MAJOR_STYLE_MAP: Record<string, CategoryStyle> = {
  // 支出大类（11 个）
  买菜菜: { Icon: Carrot, bg: '#ecfdf5', color: '#059669' },
  早午晚餐: { Icon: Utensils, bg: '#fef3c7', color: '#d97706' },
  小宝消费: { Icon: Baby, bg: '#fdf2f8', color: '#db2777' },
  公共交通: { Icon: TrainFront, bg: '#eff6ff', color: '#2563eb' },
  日常用品: { Icon: ShoppingBag, bg: '#f1f5f9', color: '#475569' },
  学习用品: { Icon: BookOpen, bg: '#eef2ff', color: '#4f46e5' },
  水果零食: { Icon: Cookie, bg: '#fff7ed', color: '#ea580c' },
  腐败海吃: { Icon: Flame, bg: '#fef2f2', color: '#dc2626' },
  小宝经费: { Icon: PiggyBank, bg: '#faf5ff', color: '#9333ea' },
  会员费: { Icon: Crown, bg: '#fef9c3', color: '#ca8a04' },
  其他: { Icon: Package, bg: '#f1f5f9', color: '#64748b' },

  // 收入大类（4 个）
  礼金收入: { Icon: Gift, bg: '#fef2f2', color: '#e11d48' },
  工资收入: { Icon: Banknote, bg: '#ecfdf5', color: '#059669' },
  中奖收入: { Icon: Trophy, bg: '#fef3c7', color: '#d97706' },
  其他收入: { Icon: Coins, bg: '#f0fdfa', color: '#0d9488' },
};

const MINOR_ICON_OVERRIDES: Record<string, LucideIcon> = {
  水果: Cherry,
  奶茶饮品: Coffee,
  打车网约车: Car,
  共享单车: Bike,
  长途出行: Plane,
  甜品下午茶: CakeSlice,
};

export function resolveCategoryStyle(
  majorCategory?: string,
  minorCategory?: string,
  flowType?: 'expense' | 'income',
): CategoryStyle {
  const major = (majorCategory || '').trim();
  const minor = (minorCategory || '').trim();
  const base =
    MAJOR_STYLE_MAP[major] ||
    (flowType === 'income'
      ? { Icon: Coins, bg: '#ecfdf5', color: '#059669' }
      : { Icon: Receipt, bg: '#fef3c7', color: '#d97706' });

  const MinorIcon = MINOR_ICON_OVERRIDES[minor];
  return MinorIcon ? { ...base, Icon: MinorIcon } : base;
}

/** 统一账单分类图标徽章（按大类 + 重点小类细分语义与柔和配色） */
export function CategoryBadge({
  majorCategory,
  minorCategory,
  flowType,
  size = 36,
  rounded = 'full',
}: {
  majorCategory?: string;
  minorCategory?: string;
  flowType?: 'expense' | 'income';
  size?: number;
  rounded?: 'full' | 'lg';
}) {
  const { Icon, bg, color } = resolveCategoryStyle(majorCategory, minorCategory, flowType);
  const iconSize = Math.max(14, Math.round(size * 0.5));

  return (
    <span
      className={`inline-flex items-center justify-center shrink-0 ${rounded === 'lg' ? 'rounded-lg' : 'rounded-full'}`}
      style={{ width: size, height: size, backgroundColor: bg, color }}
      aria-hidden="true"
    >
      <Icon style={{ width: iconSize, height: iconSize }} className="stroke-[2.1]" />
    </span>
  );
}
