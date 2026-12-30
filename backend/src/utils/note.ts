/**
 * 账单备注自动提炼与长度/串项守卫（A2）：
 * - 显式备注（note_source='user'）原样保留
 * - 自动备注建议 4~20 字，硬上限 32 个 Unicode 码点
 * - 缺失时只从本项 source_text 提炼，严禁回退整句 raw_input 造成跨事项串项！
 */
const MAX_AUTO_NOTE_CODEPOINTS = 32;

export function sliceCodepoints(text: string, maxLen: number): string {
  const chars = [...text];
  return chars.length <= maxLen ? text : chars.slice(0, maxLen).join('');
}

export function cleanFragmentToNote(fragment: string): string {
  let s = fragment.trim();
  if (!s) return '';
  // 若片段含多个逗号/分号子句，仅保留第一段
  s = s.split(/[，,；;。\n]/)[0].trim();
  // 去掉开头寒暄/时间词
  s = s
    .replace(/^(我|今天|昨天|前天|明天|后天|刚才|刚刚|早上|中午|晚上|昨晚|今早|上午|下午|在|于|帮我|请帮我|先|再|顺便|另外|还有|哦|不对)+/g, '')
    .trim();
  // 去掉动词前缀（仅当后面仍有实质内容时）
  const strippedVerb = s.replace(/^(吃了|喝了|买了|花了|交了|付了|给了|记一下|记作|记|消费了?|支出|收入|收到)+/g, '').trim();
  if (strippedVerb.length >= 2) s = strippedVerb;
  // 去掉金额表达
  s = s
    .replace(/[，,、]?\s*(一共|总共|合计|共|约|花费?了?|用了?|付了?)?\s*¥?\s*\d+(?:\.\d{1,2})?\s*(?:元|块钱?|块\d*|毛|角|分)?/g, '')
    .replace(/(一共|总共|合计|共)?\s*[零一二两三四五六七八九十百千]+(?:块|元)[零一二两三四五六七八九十半]*/g, '')
    .replace(/[，,、。\s]*(帮我记一下|记一下|记下来|记账|谢谢|吧|呀|啊|呢|了)+$/g, '')
    .replace(/^(一个|一杯|一份|一碗|一瓶|一只|一条|一件|两杯|两个|两份|一盒|一袋|一下|一笔)/g, '')
    .replace(/^[的了把给为、，,\s]+|[的了、，,\s]+$/g, '')
    .trim();

  return sliceCodepoints(s, MAX_AUTO_NOTE_CODEPOINTS);
}

export function distillBillNote(params: {
  note?: string;
  explicitNote?: boolean;
  sourceText?: string;
  rawInput?: string;
  minorCategory: string;
}): { note: string; noteSource: 'auto' | 'user'; needsReview: boolean } {
  const rawNote = (params.note || '').trim();
  const isExplicit = params.explicitNote === true;

  if (isExplicit && rawNote) {
    return { note: rawNote, noteSource: 'user', needsReview: false };
  }

  if (rawNote) {
    const cleaned = sliceCodepoints(rawNote, MAX_AUTO_NOTE_CODEPOINTS);
    return { note: cleaned, noteSource: 'auto', needsReview: false };
  }

  // 只允许从本项 source_text 提炼，禁止拿含其他消费/待办的整句 rawInput 回退！
  const src = (params.sourceText || '').trim();
  if (src) {
    const extracted = cleanFragmentToNote(src);
    if (extracted) {
      return { note: extracted, noteSource: 'auto', needsReview: false };
    }
  }

  // 如果 rawInput 明显是单句（无分隔多个动作），才尝试提炼；否则回退准确小类名并标记待核
  const whole = (params.rawInput || '').trim();
  if (whole && !/[，,；;]/.test(whole)) {
    const extracted = cleanFragmentToNote(whole);
    if (extracted) {
      return { note: extracted, noteSource: 'auto', needsReview: false };
    }
  }

  return {
    note: params.minorCategory && params.minorCategory !== '未细分' ? params.minorCategory : '待补充备注',
    noteSource: 'auto',
    needsReview: true,
  };
}
