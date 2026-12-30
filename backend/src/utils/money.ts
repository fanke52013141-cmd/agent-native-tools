/**
 * 人民币整数分解析与格式化工具（彻底消除浮点精度误差）
 */
export type ParsedAmount =
  | { kind: 'missing' }
  | { kind: 'ok'; fen: number; yuan: number }
  | { kind: 'invalid'; reason: string };

/**
 * 严格区分「未报金额(missing)」与「显式非法金额(invalid: 负数/零/非数字/超过2位小数)」
 */
export function parseAmountInput(raw: unknown): ParsedAmount {
  if (raw === undefined || raw === null) return { kind: 'missing' };
  if (typeof raw === 'string' && raw.trim() === '') return { kind: 'missing' };

  const str = String(raw).trim().replace(/^¥\s*/, '');
  if (!/^[+-]?\d+(?:\.\d+)?$/.test(str)) {
    return { kind: 'invalid', reason: '金额格式无效，请提供大于 0 的数字' };
  }
  if (str.startsWith('-')) {
    return { kind: 'invalid', reason: '金额必须大于 0；如果是退款或收入，请明确说明' };
  }
  const normalized = str.startsWith('+') ? str.slice(1) : str;
  const [intPart, fracPart = ''] = normalized.split('.');
  if (fracPart.length > 2) {
    // 忽略末尾多余 0（如 12.500）
    const trimmedFrac = fracPart.replace(/0+$/, '');
    if (trimmedFrac.length > 2) {
      return { kind: 'invalid', reason: '金额最多支持两位小数，请确认精确金额' };
    }
  }
  const frac2 = (fracPart + '00').slice(0, 2);
  const fen = Number(intPart) * 100 + Number(frac2);
  if (!Number.isSafeInteger(fen) || fen <= 0) {
    return { kind: 'invalid', reason: '金额必须大于 0' };
  }
  return { kind: 'ok', fen, yuan: fenToYuan(fen) };
}

export function fenToYuan(fen: number): number {
  return Math.round(fen) / 100;
}

export function yuanToFen(yuan: number | null | undefined): number | null {
  if (yuan === null || yuan === undefined || Number.isNaN(Number(yuan))) return null;
  return Math.round(Number(yuan) * 100);
}

export function formatYuanFromFen(fen: number): string {
  return `¥${fenToYuan(fen).toFixed(2)}`;
}

export type ChangeReason = 'ok' | 'no_base' | 'zero_base' | 'negative_base' | 'incomplete';

export interface ChangeMetric {
  deltaFen: number;
  changeBp: number | null;
  reason: ChangeReason;
}

/**
 * 统一计算变化额与基点增长率（10000 bp = 100.00%）。
 * 严禁在无基期/零基期/负基期时输出伪增长率。
 */
export function computeChangeBp(currentVal: number, baseVal: number, hasBaseRecords: boolean, incomplete = false): ChangeMetric {
  const delta = Math.round(currentVal - baseVal);
  if (incomplete) {
    return { deltaFen: delta, changeBp: null, reason: 'incomplete' };
  }
  if (!hasBaseRecords && baseVal === 0) {
    return { deltaFen: delta, changeBp: null, reason: 'no_base' };
  }
  if (baseVal === 0) {
    return { deltaFen: delta, changeBp: null, reason: 'zero_base' };
  }
  if (baseVal < 0) {
    return { deltaFen: delta, changeBp: null, reason: 'negative_base' };
  }
  const changeBp = Math.round((delta * 10000) / baseVal);
  return { deltaFen: delta, changeBp, reason: 'ok' };
}
