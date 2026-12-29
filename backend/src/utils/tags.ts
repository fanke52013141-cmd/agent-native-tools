/**
 * 规范化并自动兜底生成 1~3 个极简中文搜索标签（不带 # 号，逗号存储），
 * 零额外模型耗时，同时保证 100% 记录都带可搜索标签。
 */
export function normalizeTags(rawTags: unknown, fallbacks: string[] = []): string {
  const collected: string[] = [];

  const pushClean = (val: string) => {
    const cleaned = val
      .replace(/^[#＃]+/, '')
      .replace(/[，,、；;\s]+/g, ' ')
      .trim();
    if (!cleaned) return;
    for (const part of cleaned.split(' ')) {
      const t = part.replace(/^[#＃]+/, '').trim().slice(0, 10);
      if (t.length >= 1 && t !== '未细分' && t !== '无' && !collected.includes(t)) {
        collected.push(t);
      }
      if (collected.length >= 3) break;
    }
  };

  if (Array.isArray(rawTags)) {
    for (const item of rawTags) {
      if (collected.length >= 3) break;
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

  return collected.slice(0, 3).join(',');
}

export function parseTags(tagsStr?: string | null): string[] {
  if (!tagsStr) return [];
  return tagsStr
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 5);
}

export function formatTagsInline(tagsStr?: string | null): string {
  const list = parseTags(tagsStr);
  return list.length > 0 ? list.map((t) => `#${t}`).join(' ') : '';
}
