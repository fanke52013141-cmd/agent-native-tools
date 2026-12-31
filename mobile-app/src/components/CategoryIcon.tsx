import {
  AlertTriangle,
  Apple,
  Baby,
  BadgeDollarSign,
  Banknote,
  BookOpen,
  Briefcase,
  Building2,
  CarTaxiFront,
  Carrot,
  Coins,
  Crown,
  CupSoda,
  Droplets,
  Dumbbell,
  FileMinus2,
  Flame,
  Footprints,
  Fuel,
  Gamepad2,
  Gift,
  GraduationCap,
  HeartHandshake,
  HelpCircle,
  Home,
  KeyRound,
  Landmark,
  Laptop,
  LucideIcon,
  Mail,
  Newspaper,
  Package,
  PackageCheck,
  PenTool,
  Percent,
  PiggyBank,
  Pill,
  Plane,
  PlaneTakeoff,
  Receipt,
  ShieldCheck,
  Shirt,
  ShoppingBag,
  Smartphone,
  Sofa,
  Sparkles,
  Stethoscope,
  ToyBrick,
  TramFront,
  TrendingDown,
  Trophy,
  UtensilsCrossed,
  Wallet,
  Wifi,
  Wrench,
} from 'lucide-react';

interface CategoryStyle {
  Icon: LucideIcon;
  bg: string;
  color: string;
  ring: string;
}

const MAJOR_STYLE_MAP: Record<string, CategoryStyle> = {
  // 支出大类（15 个，零撞色、强辨识度）
  食品酒水: { Icon: UtensilsCrossed, bg: '#fff3d6', color: '#d97706', ring: '#fde68a' },
  行车交通: { Icon: TramFront, bg: '#e8f1ff', color: '#2563eb', ring: '#bfdbfe' },
  交流通讯: { Icon: Smartphone, bg: '#e0f7fa', color: '#0891b2', ring: '#a5f3fc' },
  居家物业: { Icon: Home, bg: '#e8faee', color: '#16a34a', ring: '#bbf7d0' },
  大宝和小宝: { Icon: Baby, bg: '#fce8f3', color: '#db2777', ring: '#fbcfe8' },
  人情往来: { Icon: HeartHandshake, bg: '#ffe8ec', color: '#e11d48', ring: '#fecdd3' },
  衣服饰品: { Icon: Shirt, bg: '#f3e8ff', color: '#9333ea', ring: '#e9d5ff' },
  休闲娱乐: { Icon: Gamepad2, bg: '#eee8ff', color: '#6d28d9', ring: '#ddd6fe' },
  学习进修: { Icon: BookOpen, bg: '#e8ecff', color: '#4338ca', ring: '#c7d2fe' },
  电子产品: { Icon: Laptop, bg: '#eef2f6', color: '#334155', ring: '#cbd5e1' },
  医疗保健: { Icon: Stethoscope, bg: '#e6faf3', color: '#059669', ring: '#a7f3d0' },
  金融保险: { Icon: Landmark, bg: '#e6f7f5', color: '#0f766e', ring: '#99f6e4' },
  其他杂项: { Icon: Package, bg: '#f1f5f9', color: '#475569', ring: '#e2e8f0' },
  工作购买: { Icon: Briefcase, bg: '#e8f0ff', color: '#1d4ed8', ring: '#bfdbfe' },
  出差报销: { Icon: PlaneTakeoff, bg: '#ffefe3', color: '#ea580c', ring: '#fed7aa' },

  // 收入大类（4 个）
  礼金收入: { Icon: Gift, bg: '#ffe8ec', color: '#e11d48', ring: '#fecdd3' },
  工资收入: { Icon: Banknote, bg: '#e6faf3', color: '#059669', ring: '#a7f3d0' },
  中奖收入: { Icon: Trophy, bg: '#fff3d6', color: '#d97706', ring: '#fde68a' },
  其他收入: { Icon: Coins, bg: '#e6f7f5', color: '#0f766e', ring: '#99f6e4' },

  // 兼容旧历史分类名兜底
  早午晚餐: { Icon: UtensilsCrossed, bg: '#fff3d6', color: '#d97706', ring: '#fde68a' },
  买菜菜: { Icon: Carrot, bg: '#e8faee', color: '#16a34a', ring: '#bbf7d0' },
  水果零食: { Icon: Apple, bg: '#ffefe3', color: '#ea580c', ring: '#fed7aa' },
  会员费: { Icon: Crown, bg: '#fef9c3', color: '#b45309', ring: '#fde047' },
};

/** 全部小类独立专属图标（#11 重做：同大类下零重复图标，语义一眼可辨） */
const MINOR_STYLE_OVERRIDES: Record<string, Partial<CategoryStyle>> = {
  // 食品酒水
  早午晚餐: { Icon: UtensilsCrossed, bg: '#fff3d6', color: '#d97706', ring: '#fde68a' },
  买菜菜: { Icon: Carrot, bg: '#e8faee', color: '#16a34a', ring: '#bbf7d0' },
  水果零食: { Icon: Apple, bg: '#ffefe3', color: '#ea580c', ring: '#fed7aa' },
  饮料牛奶: { Icon: CupSoda, bg: '#fae8ff', color: '#a21caf', ring: '#f0abfc' },
  // 行车交通（地铁 / 打车 / 私家车 三者彻底区分）
  公共交通: { Icon: TramFront, bg: '#e8f1ff', color: '#2563eb', ring: '#bfdbfe' },
  打车租车: { Icon: CarTaxiFront, bg: '#fff3d6', color: '#ca8a04', ring: '#fde68a' },
  私家车费用: { Icon: Fuel, bg: '#eef2ff', color: '#4f46e5', ring: '#c7d2fe' },
  // 交流通讯
  手机费: { Icon: Smartphone, bg: '#e0f7fa', color: '#0891b2', ring: '#a5f3fc' },
  邮寄费: { Icon: Mail, bg: '#f0f9ff', color: '#0284c7', ring: '#bae6fd' },
  上网费: { Icon: Wifi, bg: '#eef2ff', color: '#4f46e5', ring: '#c7d2fe' },
  // 居家物业
  日常用品: { Icon: ShoppingBag, bg: '#e8faee', color: '#16a34a', ring: '#bbf7d0' },
  大件: { Icon: Sofa, bg: '#fef3c7', color: '#b45309', ring: '#fde68a' },
  水电煤气: { Icon: Droplets, bg: '#e0f2fe', color: '#0284c7', ring: '#bae6fd' },
  房租: { Icon: KeyRound, bg: '#f1f5f9', color: '#334155', ring: '#cbd5e1' },
  物业管理: { Icon: Building2, bg: '#ecfdf5', color: '#047857', ring: '#a7f3d0' },
  维修保养: { Icon: Wrench, bg: '#fff7ed', color: '#c2410c', ring: '#fed7aa' },
  快递费: { Icon: PackageCheck, bg: '#eef2ff', color: '#4338ca', ring: '#c7d2fe' },
  // 大宝和小宝
  大宝经费: { Icon: Wallet, bg: '#fce8f3', color: '#be185d', ring: '#fbcfe8' },
  小宝经费: { Icon: PiggyBank, bg: '#fdf2f8', color: '#db2777', ring: '#fbcfe8' },
  小宝消费: { Icon: ToyBrick, bg: '#ffe4e6', color: '#e11d48', ring: '#fecdd3' },
  // 人情往来
  孝敬父母: { Icon: HeartHandshake, bg: '#ffe8ec', color: '#e11d48', ring: '#fecdd3' },
  孝敬亲家: { Icon: Gift, bg: '#fff1f2', color: '#be123c', ring: '#fecdd3' },
  送礼请客: { Icon: Sparkles, bg: '#ffedd5', color: '#c2410c', ring: '#fed7aa' },
  慈善捐助: { Icon: BadgeDollarSign, bg: '#ecfdf5', color: '#059669', ring: '#a7f3d0' },
  借钱: { Icon: Coins, bg: '#fef9c3', color: '#a16207', ring: '#fde047' },
  // 衣服饰品
  衣服裤子: { Icon: Shirt, bg: '#f3e8ff', color: '#9333ea', ring: '#e9d5ff' },
  鞋子: { Icon: Footprints, bg: '#faf5ff', color: '#7e22ce', ring: '#e9d5ff' },
  // 休闲娱乐
  运动健身: { Icon: Dumbbell, bg: '#ecfdf5', color: '#059669', ring: '#a7f3d0' },
  休闲玩乐: { Icon: Gamepad2, bg: '#eee8ff', color: '#6d28d9', ring: '#ddd6fe' },
  旅游度假: { Icon: Plane, bg: '#e0f2fe', color: '#0284c7', ring: '#bae6fd' },
  腐败海吃: { Icon: Flame, bg: '#ffe8ec', color: '#dc2626', ring: '#fecaca' },
  // 学习进修
  书报杂志: { Icon: Newspaper, bg: '#e8ecff', color: '#4338ca', ring: '#c7d2fe' },
  学习用品: { Icon: PenTool, bg: '#f1f5f9', color: '#334155', ring: '#cbd5e1' },
  培训进修: { Icon: GraduationCap, bg: '#eef2ff', color: '#4f46e5', ring: '#c7d2fe' },
  // 电子产品
  电子设备: { Icon: Laptop, bg: '#eef2f6', color: '#334155', ring: '#cbd5e1' },
  // 医疗保健
  药品费: { Icon: Pill, bg: '#e6faf3', color: '#059669', ring: '#a7f3d0' },
  治疗费: { Icon: Stethoscope, bg: '#e0f2fe', color: '#0369a1', ring: '#bae6fd' },
  // 金融保险
  投资亏损: { Icon: TrendingDown, bg: '#fee2e2', color: '#dc2626', ring: '#fecaca' },
  按揭还款: { Icon: Landmark, bg: '#e6f7f5', color: '#0f766e', ring: '#99f6e4' },
  消费税收: { Icon: Percent, bg: '#f1f5f9', color: '#475569', ring: '#e2e8f0' },
  保险费用: { Icon: ShieldCheck, bg: '#ecfdf5', color: '#047857', ring: '#a7f3d0' },
  赔偿罚款: { Icon: AlertTriangle, bg: '#fff7ed', color: '#ea580c', ring: '#fed7aa' },
  // 其他杂项
  会员费: { Icon: Crown, bg: '#fef9c3', color: '#b45309', ring: '#fde047' },
  其他支出: { Icon: Package, bg: '#f1f5f9', color: '#64748b', ring: '#e2e8f0' },
  意外丢失: { Icon: HelpCircle, bg: '#ffe4e6', color: '#e11d48', ring: '#fecdd3' },
  // 工作购买
  办公物品: { Icon: Briefcase, bg: '#e8f0ff', color: '#1d4ed8', ring: '#bfdbfe' },
  // 出差报销
  出差交通: { Icon: PlaneTakeoff, bg: '#ffefe3', color: '#ea580c', ring: '#fed7aa' },
  出差住宿: { Icon: Building2, bg: '#e0f2fe', color: '#0284c7', ring: '#bae6fd' },
  扣税: { Icon: FileMinus2, bg: '#f1f5f9', color: '#475569', ring: '#cbd5e1' },
  // 收入细项
  红包礼金: { Icon: Gift, bg: '#ffe8ec', color: '#e11d48', ring: '#fecdd3' },
  基本工资: { Icon: Banknote, bg: '#e6faf3', color: '#059669', ring: '#a7f3d0' },
  奖金补贴: { Icon: BadgeDollarSign, bg: '#fef9c3', color: '#b45309', ring: '#fde047' },
  抽奖返现: { Icon: Trophy, bg: '#fff3d6', color: '#d97706', ring: '#fde68a' },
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
      ? { Icon: Coins, bg: '#e6faf3', color: '#059669', ring: '#a7f3d0' }
      : { Icon: Receipt, bg: '#fff3d6', color: '#d97706', ring: '#fde68a' });

  const override = MINOR_STYLE_OVERRIDES[minor];
  return override ? { ...base, ...override } : base;
}

/** 统一账单分类图标徽章（精细描边 + 柔光底色 + 内环质感） */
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
  const { Icon, bg, color, ring } = resolveCategoryStyle(majorCategory, minorCategory, flowType);
  const iconSize = Math.max(15, Math.round(size * 0.52));

  return (
    <span
      className={`inline-flex items-center justify-center shrink-0 border ${
        rounded === 'lg' ? 'rounded-xl' : 'rounded-full'
      }`}
      style={{
        width: size,
        height: size,
        backgroundColor: bg,
        color,
        borderColor: ring,
      }}
      aria-hidden="true"
    >
      <Icon style={{ width: iconSize, height: iconSize }} className="stroke-[2]" />
    </span>
  );
}
