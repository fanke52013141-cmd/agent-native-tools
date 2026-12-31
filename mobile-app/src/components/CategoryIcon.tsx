import { ClayIcon, ClayIconName } from './Pickers';

interface CategoryStyle {
  icon: ClayIconName;
  bg: string;
}

const MAJOR_STYLE_MAP: Record<string, CategoryStyle> = {
  // 支出大类（15 个，全部对应专属 3D 黏土图标 + 柔光底色）
  食品酒水: { icon: 'cat_meal', bg: '#FFF7DF' },
  行车交通: { icon: 'cat_transit', bg: '#EFF5FF' },
  交流通讯: { icon: 'cat_phone', bg: '#ECFBFD' },
  居家物业: { icon: 'home', bg: '#EFFBF3' },
  大宝和小宝: { icon: 'cat_baby', bg: '#FDF0F6' },
  人情往来: { icon: 'cat_heart', bg: '#FFF0F3' },
  衣服饰品: { icon: 'cat_shirt', bg: '#F6F0FF' },
  休闲娱乐: { icon: 'cat_game', bg: '#F2EEFF' },
  学习进修: { icon: 'cat_book', bg: '#EEF2FF' },
  电子产品: { icon: 'cat_laptop', bg: '#F1F5F9' },
  医疗保健: { icon: 'cat_medical', bg: '#ECFDF6' },
  金融保险: { icon: 'cat_bank', bg: '#ECFBF8' },
  其他杂项: { icon: 'cat_box', bg: '#F3F6FA' },
  工作购买: { icon: 'cat_briefcase', bg: '#EEF4FF' },
  出差报销: { icon: 'cat_suitcase', bg: '#FFF3EB' },

  // 收入大类（4 个）
  礼金收入: { icon: 'cat_redpacket', bg: '#FFF0F2' },
  工资收入: { icon: 'cat_salary', bg: '#ECFDF5' },
  中奖收入: { icon: 'cat_trophy', bg: '#FFF8DF' },
  其他收入: { icon: 'cat_coins', bg: '#FEF9E7' },

  // 兼容旧历史分类名兜底
  早午晚餐: { icon: 'cat_meal', bg: '#FFF7DF' },
  买菜菜: { icon: 'cat_veggie', bg: '#EFFBF3' },
  水果零食: { icon: 'cat_fruit', bg: '#FFF3EB' },
  会员费: { icon: 'cat_crown', bg: '#FFF9DE' },
};

/** 全部小类独立专属 3D 黏土图标（同大类下零重复，语义一眼可辨） */
const MINOR_STYLE_OVERRIDES: Record<string, Partial<CategoryStyle>> = {
  // 食品酒水
  早午晚餐: { icon: 'cat_meal', bg: '#FFF7DF' },
  买菜菜: { icon: 'cat_veggie', bg: '#EFFBF3' },
  水果零食: { icon: 'cat_fruit', bg: '#FFF3EB' },
  饮料牛奶: { icon: 'cat_drink', bg: '#FDF0FA' },
  // 行车交通
  公共交通: { icon: 'cat_transit', bg: '#EFF5FF' },
  打车租车: { icon: 'cat_taxi', bg: '#FFF8DC' },
  私家车费用: { icon: 'cat_fuel', bg: '#EEF2FF' },
  // 交流通讯
  手机费: { icon: 'cat_phone', bg: '#ECFBFD' },
  邮寄费: { icon: 'cat_mail', bg: '#EFF8FF' },
  上网费: { icon: 'cat_wifi', bg: '#F0F2FF' },
  // 居家物业
  日常用品: { icon: 'cat_daily', bg: '#EFFBF3' },
  大件: { icon: 'cat_furniture', bg: '#FFF8E6' },
  水电煤气: { icon: 'cat_water', bg: '#EDF7FF' },
  房租: { icon: 'cat_rent', bg: '#FFF8DF' },
  物业管理: { icon: 'cat_property', bg: '#EDFCF6' },
  维修保养: { icon: 'cat_repair', bg: '#FFF3EB' },
  快递费: { icon: 'cat_parcel', bg: '#FAF4E8' },
  // 大宝和小宝
  大宝经费: { icon: 'cat_wallet', bg: '#FDF0F6' },
  小宝经费: { icon: 'cat_baby_bottle', bg: '#FEF1F6' },
  小宝消费: { icon: 'cat_toys', bg: '#FFF5E8' },
  // 人情往来
  孝敬父母: { icon: 'cat_heart', bg: '#FFF0F3' },
  孝敬亲家: { icon: 'cat_gift', bg: '#FFF1F4' },
  送礼请客: { icon: 'cat_party', bg: '#FFF4EB' },
  慈善捐助: { icon: 'cat_charity', bg: '#EDFCF5' },
  借钱: { icon: 'cat_coins', bg: '#FFF9DF' },
  // 衣服饰品
  衣服裤子: { icon: 'cat_shirt', bg: '#F6F0FF' },
  鞋子: { icon: 'cat_shoes', bg: '#F7F2FF' },
  // 休闲娱乐
  运动健身: { icon: 'cat_fitness', bg: '#EDFCF6' },
  休闲玩乐: { icon: 'cat_game', bg: '#F3EEFF' },
  旅游度假: { icon: 'cat_travel', bg: '#EDF7FF' },
  腐败海吃: { icon: 'cat_hotpot', bg: '#FFF1EE' },
  // 学习进修
  书报杂志: { icon: 'cat_book', bg: '#EEF2FF' },
  学习用品: { icon: 'cat_stationery', bg: '#FAF6EE' },
  培训进修: { icon: 'cat_edu', bg: '#EEF2FF' },
  // 电子产品
  电子设备: { icon: 'cat_laptop', bg: '#F1F5F9' },
  // 医疗保健
  药品费: { icon: 'cat_pill', bg: '#ECFDF6' },
  治疗费: { icon: 'cat_medical', bg: '#EDF7FF' },
  // 金融保险
  投资亏损: { icon: 'cat_loss', bg: '#FFF0F0' },
  按揭还款: { icon: 'cat_bank', bg: '#ECFAF7' },
  消费税收: { icon: 'cat_percent', bg: '#F1F5F9' },
  保险费用: { icon: 'cat_shield', bg: '#EDFCF6' },
  赔偿罚款: { icon: 'cat_warning', bg: '#FFF4EB' },
  // 其他杂项
  会员费: { icon: 'cat_crown', bg: '#FFF9DF' },
  其他支出: { icon: 'cat_box', bg: '#F3F6FA' },
  意外丢失: { icon: 'cat_lost', bg: '#FFF0F2' },
  // 工作购买
  办公物品: { icon: 'cat_briefcase', bg: '#EEF4FF' },
  // 出差报销
  出差交通: { icon: 'cat_suitcase', bg: '#FFF3EB' },
  出差住宿: { icon: 'cat_hotel', bg: '#EFF3FF' },
  扣税: { icon: 'cat_tax', bg: '#FAF5EC' },
  // 收入细项
  红包礼金: { icon: 'cat_redpacket', bg: '#FFF0F2' },
  基本工资: { icon: 'cat_salary', bg: '#ECFDF5' },
  奖金补贴: { icon: 'cat_bonus', bg: '#FFF9E0' },
  抽奖返现: { icon: 'cat_trophy', bg: '#FFF8DF' },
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
      ? { icon: 'cat_coins', bg: '#ECFDF5' }
      : { icon: 'ledger', bg: '#FFF7DF' });

  const override = MINOR_STYLE_OVERRIDES[minor];
  return override ? { ...base, ...override } : base;
}

/** 统一账单分类 3D 黏土徽章（柔光底托 + 3D 黏土实体模型） */
export function CategoryBadge({
  majorCategory,
  minorCategory,
  flowType,
  size = 38,
  rounded = 'full',
}: {
  majorCategory?: string;
  minorCategory?: string;
  flowType?: 'expense' | 'income';
  size?: number;
  rounded?: 'full' | 'lg';
}) {
  const { icon, bg } = resolveCategoryStyle(majorCategory, minorCategory, flowType);
  const innerSize = Math.round(size * 0.78);

  return (
    <span
      className={`inline-flex items-center justify-center shrink-0 overflow-hidden shadow-[inset_0_1px_0_rgba(255,255,255,0.85),0_1px_3px_rgba(30,41,59,0.06)] ${
        rounded === 'lg' ? 'rounded-2xl' : 'rounded-full'
      }`}
      style={{
        width: size,
        height: size,
        backgroundColor: bg,
      }}
      aria-hidden="true"
    >
      <ClayIcon name={icon} size={innerSize} />
    </span>
  );
}
