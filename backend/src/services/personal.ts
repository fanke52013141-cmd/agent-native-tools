import { Env } from '../types';
import { refreshAnalytics } from '../analytics/build';
import { readAnalyticsSnapshot } from '../analytics/reader';
import { callGeminiWithRetry } from '../agent/gemini';

interface Settings { style: string; focus: string; weekly: number; report: string | null; version: number }
const defaults: Settings = { style: 'default', focus: '', weekly: 0, report: null, version: 0 };
export async function loadPreferences(db: D1Database) {
  return await db.prepare('SELECT style, focus, weekly, report, version FROM personal_settings WHERE id = 1')
    .first<Settings>() || defaults;
}

export async function savePreferences(db: D1Database, input: Record<string, unknown>) {
  const { style, focus, weekly } = input;
  if (typeof weekly !== 'boolean' || typeof style !== 'string' || !['brief','default','detail'].includes(style)
      || typeof focus !== 'string' || !['','消费','习惯','待办','笔记'].includes(focus)) return false;
  await db.prepare(`INSERT INTO personal_settings(id, style, focus, weekly) VALUES (1, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET style=excluded.style, focus=excluded.focus, weekly=excluded.weekly,
    report=CASE WHEN excluded.weekly=0 THEN NULL ELSE personal_settings.report END, version=personal_settings.version+1`)
    .bind(style, focus, weekly ? 1 : 0).run();
  return true;
}

// Single-account app. Keep only the latest report, and never include records, tags or raw chat.
export async function weeklyReview(env: Env, asOf: string) {
  const pref = await loadPreferences(env.DB);
  if (!pref.weekly) return;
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
    env, temperature: 0.1, maxOutputTokens: 500,
    systemInstruction: '仅使用给定统计生成本周简短中文回顾和一条建议。Fen 表示分，Bp 表示万分比。不要编造原因或将缺失值视为零。重点关注' + (pref.focus || '整体') + '。',
    contents: [{ role: 'user', parts: [{ text: JSON.stringify(details) }] }],
  });
  if (!answer.text.trim()) return;
  const report = JSON.stringify({ start: facts.start, end: facts.end, snapshotId, sourceRevision,
    text: answer.text.trim().slice(0, 1200) });
  await env.DB.prepare(`UPDATE personal_settings SET report=? WHERE id=1 AND weekly=1 AND version=?
    AND ?=(SELECT COALESCE(MAX(revision),0) FROM change_log)`).bind(report, pref.version, sourceRevision).run();
}
