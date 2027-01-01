export type ChatImage = { data: string; preview: string };

// JPEG payloads only. Reject excess data before decoding, including oversized previews.
function jpeg(value: unknown, limit: number): value is string {
  if (typeof value !== 'string' || value.length > limit || !value.startsWith('/9j/') ||
      value.length % 4 || /[^A-Za-z0-9+/=]/.test(value) || value.slice(0, -2).includes('=')) return false;
  try { return atob(value.slice(-8)).endsWith('\xff\xd9'); } catch { return false; }
}
export function validImage(value: unknown): value is ChatImage {
  const img = value as ChatImage;
  return !!img && jpeg(img.data, 4 * 1024 * 1024) && jpeg(img.preview, 24000);
}

export function previewExpiry(now = Date.now()) {
  const sh = new Date(now + 8 * 3600000);
  sh.setUTCHours(23, 55, 0, 0);
  sh.setUTCDate(sh.getUTCDate() + (7 - sh.getUTCDay()) % 7);
  const deadline = sh.getTime() - 8 * 3600000;
  return deadline <= now ? deadline + 7 * 86400000 : deadline;
}

// The image supplies facts only. Tool authorization comes from the typed caption.
export function imageTools(text: string) {
  const tools = new Set<string>();
  if (/不要|别记|不记|不保存|仅识别|只识别|不用|别存|只看|取消|删除|移除|不打卡|不需要|不想|怎么|如何|能否|能不能|可不可以|可以吗|[?？]/.test(text)) return tools;
  if (/记账|入账|记一笔|记录.*账|记到.*账|记下.*账|记下.*支出|记录.*消费|记.*账单/.test(text)) tools.add('add_bill');
  if (/笔记|备忘|记事/.test(text) && /存|记下|记成|记录|添加|新增|整理|转为|写|做成|记个笔记|记笔记/.test(text)) tools.add('add_note');
  if (/提醒我|(?:添加|新增|创建|转为|设为|记为|生成|安排|加入).*?(?:待办|提醒|日程)/.test(text)) tools.add('add_todos');
  if (/打卡/.test(text)) tools.add('checkin_task_card');
  if (/(?:添加|新增|创建|建立).*习惯/.test(text)) tools.add('create_task_card');
  return tools;
}

export async function purgePreviews(db: D1Database, now = Date.now()) {
  return db.prepare('DELETE FROM chat_previews WHERE expires_at <= ?').bind(now).run();
}
