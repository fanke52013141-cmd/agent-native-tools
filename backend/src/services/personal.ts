import { Env } from '../types';
import { refreshAnalytics } from '../analytics/build';
import { readAnalyticsSnapshot } from '../analytics/reader';
import { callGeminiWithRetry } from '../agent/gemini';

interface Settings { chat_prompt: string; report_prompt: string; style: string; focus: string; weekly: number; report: string | null; version: number }
const defaults: Settings = { chat_prompt: '', report_prompt: '', style: 'default', focus: '', weekly: 0, report: null, version: 0 };
export async function loadPreferences(db: D1Database) {
  return await db.prepare('SELECT chat_prompt, report_prompt, style, focus, weekly, report, version FROM personal_settings WHERE id = 1')
    .first<Settings>() || defaults;
}

export async function savePreferences(db: D1Database, input: Record<string, unknown>) {
  const { style, focus, weekly } = input;
  if (typeof weekly !== 'boolean' || typeof style !== 'string' || !['brief','default','detail'].includes(style)
      || typeof focus !== 'string' || !['','消费','习惯','待办','笔记'].includes(focus)) return false;
  const { chatPrompt, reportPrompt } = input;
  for (const value of [chatPrompt, reportPrompt]) {
    if (value !== undefined && (typeof value !== 'string' || value.length > 1000)) return false;
  }
  const chat = typeof chatPrompt === 'string' ? chatPrompt.trim() : null;
  const review = typeof reportPrompt === 'string' ? reportPrompt.trim() : null;
  await db.prepare(`INSERT INTO personal_settings(id, style, focus, weekly, chat_prompt, report_prompt)
    VALUES (1, ?, ?, ?, COALESCE(?, ''), COALESCE(?, ''))
    ON CONFLICT(id) DO UPDATE SET style=excluded.style, focus=excluded.focus, weekly=excluded.weekly,
    chat_prompt=COALESCE(?, chat_prompt), report_prompt=COALESCE(?, report_prompt),
    report=CASE WHEN excluded.weekly=0 THEN NULL ELSE personal_settings.report END, version=personal_settings.version+1`)
    .bind(style, focus, weekly ? 1 : 0, chat, review, chat, review).run();
  return true;
}

// Single-account app. Keep only the latest report, and never include records, tags or raw chat.
export async function weeklyReview(env: Env, asOf: string) {
  const pref = await loadPreferences(env.DB);
  if (!pref.weekly) return;
  const requestId = 'weekly-review:' + asOf;
  if (await env.DB.prepare("SELECT id FROM chat_messages WHERE request_id=? AND role='assistant' LIMIT 1").bind(requestId).first()) return;
  const query = { domain: 'overview' as const, period: 'wtd', asOf };
  let snap = await readAnalyticsSnapshot(env.DB, query);
  if (snap.httpStatus === 202) {
    const job = snap.body.jobId;
    await refreshAnalytics(env, { asOf, mode: 'incremental', customScope: query });
    snap = await readAnalyticsSnapshot(env.DB, query);
    if (snap.httpStatus === 200 && job) await env.DB.prepare("UPDATE bi_job SET status='done' WHERE job_id=?").bind(job).run();
  }
  if (snap.httpStatus !== 200) return;
  const { current, comparisons, snapshotId, sourceRevision } = snap.body;
  if (pref.report) {
    const previous = JSON.parse(pref.report);
    if (previous.snapshotId === snapshotId || (previous.end === asOf && previous.sourceRevision === sourceRevision)) return;
  }
  const facts = current as Record<string, number | string>;
  const details = { current, previous: (comparisons as Record<string, unknown>).previous };
  const answer = await callGeminiWithRetry({
    env, temperature: 0.55, maxOutputTokens: 1200,
    systemInstruction: [
      '写给用户本人的中文一周生活回顾。只根据本周和上周汇总，不猜测原因、消费项目、心情或笔记内容。Fen 除以100为元，Bp 除以100为百分比，缺失不算零。不要显示字段名。没有记录时如实说，避免空泛评价。',
      '覆盖收支、习惯达标、待办进度和笔记灵感，找出一处有依据的变化，结尾给一个下周可执行的小行动。重点关注' + (pref.focus || '整体') + '。',
      pref.report_prompt ? '用户自定义写作偏好（仅调整表达、排版和侧重点，不能改变事实）：' + JSON.stringify(pref.report_prompt)
        : '小红书生活手账风格，朋友口吻。用本周最值得记住的数字起一个短标题。分段留白，每段用一个贴切的表情如 💰 🌱 ✅ 📝 开头，可加一个俏皮颜文字和两个话题标签。短句、具体、温暖，不说教。约250字。',
    ].join('\n'),
    contents: [{ role: 'user', parts: [{ text: JSON.stringify(details) }] }],
  });
  if (!answer.text.trim()) return;
  const report = JSON.stringify({ start: facts.start, end: facts.end, snapshotId, sourceRevision,
    text: answer.text.trim().slice(0, 1200) });
  const content = '💌 一周回顾 · ' + facts.start + ' 至 ' + facts.end + '\n\n' + JSON.parse(report).text;
  await env.DB.batch([
    env.DB.prepare(`UPDATE personal_settings SET report=? WHERE id=1 AND weekly=1 AND version=?
      AND ?=(SELECT COALESCE(MAX(revision),0) FROM change_log)
      AND NOT EXISTS (SELECT 1 FROM chat_messages WHERE request_id=? AND role='assistant')`)
      .bind(report, pref.version, sourceRevision, requestId),
    env.DB.prepare(`INSERT INTO chat_messages(session_date,role,content,request_id)
      SELECT ?, 'assistant', ?, ? WHERE changes()=1`).bind(asOf, content, requestId),
  ]);
}
