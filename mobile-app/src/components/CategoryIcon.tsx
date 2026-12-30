import {
  Baby,
  Banknote,
  BookOpen,
  Briefcase,
  Building2,
  Car,
  Carrot,
  Coffee,
  Coins,
  Cookie,
  Crown,
  Droplets,
  Dumbbell,
  Flame,
  Footprints,
  Gamepad2,
  Gift,
  GraduationCap,
  HeartHandshake,
  Home,
  Laptop,
  LucideIcon,
  Mail,
  Newspaper,
  Package,
  PiggyBank,
  Pill,
  Plane,
  Receipt,
  Shield,
  Shirt,
  ShoppingBag,
  Smartphone,
  Sparkles,
  Stethoscope,
  TrainFront,
  TrendingDown,
  Trophy,
  Truck,
  Utensils,
  Wifi,
  Wrench,
} from 'lucide-react';

interface CategoryStyle {
  Icon: LucideIcon;
  bg: string;
  color: string;
}

const MAJOR_STYLE_MAP: Record<string, CategoryStyle> = {
  // 支出大类（15 个）
  食品酒水: { Icon: Utensils, bg: '#fef3c7', color: '#d97706' },
  行车交通: { Icon: Car, bg: '#eff6ff', color: '#2563eb' },
  交流通讯: { Icon: Smartphone, bg: '#ecfeff', color: '#0891b2' },
  居家物业: { Icon: Home, bg: '#f0fdf4', color: '#16a34a' },
  大宝和小宝: { Icon: Baby, bg: '#fdf2f8', color: '#db2777' },
  人情往来: { Icon: HeartHandshake, bg: '#fff1f2', color: '#e11d48' },
  衣服饰品: { Icon: Shirt, bg: '#faf5ff', color: '#9333ea' },
  休闲娱乐: { Icon: Gamepad2, bg: '#f5f3ff', color: '#7c3aed' },
  学习进修: { Icon: BookOpen, bg: '#eef2ff', color: '#4f46e5' },
  电子产品: { Icon: Laptop, bg: '#f1f5f9', color: '#334155' },
  医疗保健: { Icon: Stethoscope, bg: '#ecfdf5', color: '#059669' },
  金融保险: { Icon: Shield, bg: '#f0fdfa', color: '#0d9488' },
  其他杂项: { Icon: Package, bg: '#f1f5f9', color: '#64748b' },
  工作购买: { Icon: Briefcase, bg: '#eff6ff', color: '#1d4ed8' },
  出差报销: { Icon: Plane, bg: '#fff7ed', color: '#ea580c' },

  // 收入大类（4 个）
  礼金收入: { Icon: Gift, bg: '#fef2f2', color: '#e11d48' },
  工资收入: { Icon: Banknote, bg: '#ecfdf5', color: '#059669' },
  中奖收入: { Icon: Trophy, bg: '#fef3c7', color: '#d97706' },
  其他收入: { Icon: Coins, bg: '#f0fdfa', color: '#0d9488' },

  // 兼容旧历史分类名兜底
  早午晚餐: { Icon: Utensils, bg: '#fef3c7', color: '#d97706' },
  买菜菜: { Icon: Carrot, bg: '#ecfdf5', color: '#059669' },
  水果零食: { Icon: Cookie, bg: '#fff7ed', color: '#ea580c' },
  会员费: { Icon: Crown, bg: '#fef9c3', color: '#ca8a04' },
};

const MINOR_STYLE_OVERRIDES: Record<string, Partial<CategoryStyle>> = {
  // 食品酒水
  早午晚餐: { Icon: Utensils, bg: '#fef3c7', color: '#d97706' },
  买菜菜: { Icon: Carrot, bg: '#ecfdf5', color: '#059669' },
  水果零食: { Icon: Cookie, bg: '#fff7ed', color: '#ea580c' },
  饮料牛奶: { Icon: Coffee, bg: '#fdf4ff', color: '#c026d3' },
  // 行车交通
  公共交通: { Icon: TrainFront },
  打车租车: { Icon: Car },
  私家车费用: { Icon: Car },
  // 交流通讯
  手机费: { Icon: Smartphone },
  邮寄费: { Icon: Mail },
  上网费: { Icon: Wifi },
  // 居家物业
  日常用品: { Icon: ShoppingBag },
  水电煤气: { Icon: Droplets },
  房租: { Icon: Building2 },
  维修保养: { Icon: Wrench },
  快递费: { Icon: Truck },
  // 大宝和小宝
  大宝经费: { Icon: PiggyBank },
  小宝经费: { Icon: PiggyBank },
  小宝消费: { Icon: Baby },
  // 衣服饰品
  鞋子: { Icon: Footprints },
  // 休闲娱乐
  运动健身: { Icon: Dumbbell },
  旅游度假: { Icon: Plane },
  腐败海吃: { Icon: Flame, bg: '#fef2f2', color: '#dc2626' },
  // 学习进修
  书报杂志: { Icon: Newspaper },
  培训进修: { Icon: GraduationCap },
  // 医疗保健
  药品费: { Icon: Pill },
  治疗费: { Icon: Stethoscope },
  // 金融保险
  投资亏损: { Icon: TrendingDown },
  保险费用: { Icon: Shield },
  // 其他杂项
  会员费: { Icon: Crown, bg: '#fef9c3', color: '#ca8a04' },
  意外丢失: { Icon: Sparkles },
  // 出差报销
  出差交通: { Icon: Car },
  出差住宿: { Icon: Building2 },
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

  const override = MINOR_STYLE_OVERRIDES[minor];
  return override ? { ...base, ...override } : base;
}

/** 统一账单分类图标徽章（覆盖全部 15 支出大类 + 4 收入大类 + 重点二级分类） */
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
