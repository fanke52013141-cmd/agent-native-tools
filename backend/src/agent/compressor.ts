import { Env } from '../types';
import { addDays } from '../utils/time';
import { callGeminiWithRetry, GeminiContent } from './gemini';

const MAX_RECENT_MESSAGES = 16; // 保留最近 16 条（8 问 8 答）

export interface CompressedHistory {
  contents: GeminiContent[];
  summaryUsed: boolean;
  totalSessionMessages: number;
}

/** 归一化对话角色序列：丢弃开头孤立 model、合并连续同 role，确保 100% 合法的 user -> model 交替 */
export function normalizeGeminiContents(raw: GeminiContent[]): GeminiContent[] {
  const cleaned: GeminiContent[] = [];
  for (const item of raw) {
    const text = item.parts
      .map((p) => p.text || '')
      .join('\n')
      .trim();
    if (!text) continue;
    if (cleaned.length === 0 && item.role === 'model') {
      continue;
    }
    const prev = cleaned[cleaned.length - 1];
    if (prev && prev.role === item.role) {
      prev.parts[0].text = `${prev.parts[0].text || ''}\n${text}`.slice(0, 600);
    } else {
      cleaned.push({ role: item.role, parts: [{ text }] });
    }
  }
  // 历史必须以 model 结尾（因为后面会追加本轮 user 消息），若末尾残留孤立失败 user，剥离或补占位
  if (cleaned.length > 0 && cleaned[cleaned.length - 1].role === 'user') {
    cleaned.pop();
  }
  return cleaned;
}

/**
 * 三层对话压缩引擎（V3.1 加固版）：
 * 1. 凭证优先：compact_context 放前面，杜绝 320 字截断把实体 ID 切丢
 * 2. 跨午夜桥接：今日不足 4 条时，自动补读昨日最近 2 小时内至多 4 条消息（标 [昨日] 防日期错乱）
 * 3. 角色归一化：100% 防止第 4 轮起出现 model 开头或连续 model, model
 */
export async function loadCompressedHistory(db: D1Database, sessionDate: string): Promise<CompressedHistory> {
  const yesterday = addDays(sessionDate, -1);

  const [summaryRow, countRow, recentRes] = await Promise.all([
    db
      .prepare(`SELECT summary_text, last_compressed_msg_id FROM chat_summaries WHERE session_date = ?`)
      .bind(sessionDate)
      .first<{ summary_text: string; last_compressed_msg_id: number }>(),
    db
      .prepare(`SELECT COUNT(*) AS cnt FROM chat_messages WHERE session_date = ?`)
      .bind(sessionDate)
      .first<{ cnt: number }>(),
    db
      .prepare(
        `SELECT id, session_date, role, content, compact_context
         FROM chat_messages
         WHERE session_date = ?
         ORDER BY id DESC LIMIT ?`,
      )
      .bind(sessionDate, MAX_RECENT_MESSAGES)
      .all<{ id: number; session_date: string; role: 'user' | 'assistant'; content: string; compact_context: string }>(),
  ]);

  let recentRows = (recentRes.results || []).reverse();

  // 跨午夜 0 点保护：若今日消息不足 4 条，桥接昨日最近 2 小时内的至多 4 条对话，防止 23:59 -> 00:01 瞬间失忆
  if (recentRows.length < 4) {
    const bridgeNeed = Math.min(4, MAX_RECENT_MESSAGES - recentRows.length);
    const bridgeRes = await db
      .prepare(
        `SELECT id, session_date, role, content, compact_context
         FROM chat_messages
         WHERE session_date = ? AND created_at >= datetime('now', '-2 hours')
         ORDER BY id DESC LIMIT ?`,
      )
      .bind(yesterday, bridgeNeed)
      .all<{ id: number; session_date: string; role: 'user' | 'assistant'; content: string; compact_context: string }>();
    const bridgeRows = (bridgeRes.results || []).reverse();
    if (bridgeRows.length > 0) {
      recentRows = [...bridgeRows, ...recentRows];
    }
  }

  const rawContents: GeminiContent[] = [];
  let summaryUsed = false;

  if (summaryRow?.summary_text && summaryRow.summary_text.trim()) {
    summaryUsed = true;
    rawContents.push({
      role: 'user',
      parts: [{ text: `【今日早前对话压缩摘要】${summaryRow.summary_text.trim()}` }],
    });
    rawContents.push({
      role: 'model',
      parts: [{ text: '明白，已记住早前上下文。' }],
    });
  }

  for (const row of recentRows) {
    const dayPrefix = row.session_date === yesterday ? '[昨日] ' : '';
    if (row.role === 'user') {
      rawContents.push({ role: 'user', parts: [{ text: `${dayPrefix}${row.content.slice(0, 260)}` }] });
    } else {
      // 过滤历史中偶发的超短截断脏消息，防止上下文少样本污染后续轮次
      if (!row.compact_context && row.content.trim().length <= 2) continue;
      // 保留凭证编号防截断，同时加明确隔离说明，防止模型模仿方括号伪造 tool 执行结果
      const text = row.compact_context
        ? `${dayPrefix}（系统已完成工具记录，勿模仿输出方括号格式）${row.compact_context}\n${row.content.slice(0, 320)}`.slice(0, 600)
        : `${dayPrefix}${row.content.slice(0, 420)}`;
      rawContents.push({ role: 'model', parts: [{ text }] });
    }
  }

  return {
    contents: normalizeGeminiContents(rawContents),
    summaryUsed,
    totalSessionMessages: Number(countRow?.cnt || 0),
  };
}

/**
 * 第三层对话压缩引擎（写入侧异步维护）：
 * 仅在模型返回非空有效摘要且乐观锁命中时推进游标，防止并发覆盖与漏压。
 */
export async function maybeCompressSessionSummary(env: Env, sessionDate: string): Promise<boolean> {
  const allRes = await env.DB.prepare(
    `SELECT id, role, content, compact_context FROM chat_messages WHERE session_date = ? ORDER BY id ASC`,
  )
    .bind(sessionDate)
    .all<{ id: number; role: string; content: string; compact_context: string }>();

  const rows = allRes.results || [];
  if (rows.length <= MAX_RECENT_MESSAGES + 2) {
    return false;
  }

  const overflowRows = rows.slice(0, rows.length - MAX_RECENT_MESSAGES);
  const lastOverflowId = overflowRows[overflowRows.length - 1].id;

  const existing = await env.DB.prepare(
    `SELECT summary_text, last_compressed_msg_id FROM chat_summaries WHERE session_date = ?`,
  )
    .bind(sessionDate)
    .first<{ summary_text: string; last_compressed_msg_id: number }>();

  const lastCompressedId = existing?.last_compressed_msg_id || 0;
  const newToCompress = overflowRows.filter((r) => r.id > lastCompressedId);
  if (newToCompress.length < 2) {
    return false;
  }

  const dialogueText = newToCompress
    .map((r) => `${r.role === 'user' ? '用户' : '助手'}: ${r.compact_context || r.content.slice(0, 120)}`)
    .join('\n');

  try {
    const result = await callGeminiWithRetry({
      env,
      systemInstruction:
        '你是极简对话压缩器。将已有摘要与新增对话合并压缩为不超过140字的纯事实摘要，仅保留未完结事项、查询时间段结论与实体编号（如B88/T1/D15），删除寒暄。',
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: `旧摘要：${existing?.summary_text || '无'}\n\n新增滑出对话：\n${dialogueText}`,
            },
          ],
        },
      ],
      temperature: 0.1,
      maxOutputTokens: 1200,
    });

    const newSummary = result.text.trim().slice(0, 260);
    if (!newSummary) return false;

    if (!existing) {
      await env.DB.prepare(
        `INSERT OR IGNORE INTO chat_summaries (session_date, summary_text, last_compressed_msg_id, updated_at)
         VALUES (?, ?, ?, datetime('now'))`,
      )
        .bind(sessionDate, newSummary, lastOverflowId)
        .run();
    } else {
      // 乐观锁：防止并发请求覆盖更新的游标
      await env.DB.prepare(
        `UPDATE chat_summaries
         SET summary_text = ?, last_compressed_msg_id = ?, updated_at = datetime('now')
         WHERE session_date = ? AND last_compressed_msg_id = ?`,
      )
        .bind(newSummary, lastOverflowId, sessionDate, lastCompressedId)
        .run();
    }

    return true;
  } catch {
    return false;
  }
}
