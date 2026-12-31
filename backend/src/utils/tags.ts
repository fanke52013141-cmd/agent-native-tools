/**
 * 规范化并自动兜底生成 1~4 个高价值主体搜索标签（不带 # 号，逗号存储），
 * 保留中英文专有名词/品牌/项目名（单标签最长 18 字符），零额外模型耗时。
 */
const MAX_TAGS = 4;
const MAX_TAG_LEN = 18;

export function normalizeTags(rawTags: unknown, fallbacks: string[] = []): string {
  const collected: string[] = [];

  const pushClean = (val: string) => {
    const cleaned = val
      .replace(/^[#＃]+/, '')
      .replace(/[，,、；;\s]+/g, ' ')
      .trim();
    if (!cleaned) return;
    for (const part of cleaned.split(' ')) {
      const t = part.replace(/^[#＃]+/, '').trim().slice(0, MAX_TAG_LEN);
      const dup = collected.some((x) => x.toLowerCase() === t.toLowerCase());
      if (t.length >= 1 && t !== '未细分' && t !== '无' && !dup) {
        collected.push(t);
      }
      if (collected.length >= MAX_TAGS) break;
    }
  };

  if (Array.isArray(rawTags)) {
    for (const item of rawTags) {
      if (collected.length >= MAX_TAGS) break;
      pushClean(String(item || ''));
    }
  } else if (typeof rawTags === 'string' && rawTags.trim()) {
    pushClean(rawTags);
  }

  // 若模型未传或不足 1 个，用分类/关键词兜底补齐 1~2 个实用标签
  if (collected.length === 0) {
    for (const fb of fallbacks) {
      if (collected.length >= 2) break;
      pushClean(fb);
    }
  }

  return collected.slice(0, MAX_TAGS).join(',');
}

export function parseTags(tagsStr?: string | null): string[] {
  if (!tagsStr) return [];
  return tagsStr
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, MAX_TAGS);
}

export function formatTagsInline(tagsStr?: string | null): string {
  const list = parseTags(tagsStr);
  return list.length > 0 ? list.map((t) => `#${t}`).join(' ') : '';
}
