import { Env, ToolExecutionResult } from '../../types';

const VALID_CATEGORIES = new Set(['bug', 'ux', 'feature', 'other']);
const VALID_SEVERITIES = new Set(['low', 'normal', 'high']);

const CATEGORY_LABELS: Record<string, string> = {
  bug: '缺陷',
  ux: '体验',
  feature: '建议',
  other: '其他',
};

/**
 * 收集「用户反馈」写入后台 user_feedback 表，供定期从编程侧拉取、清理与迭代优化。
 */
export async function toolSubmitUserFeedback(
  env: Env,
  args: Record<string, unknown>,
  rawInput: string,
): Promise<ToolExecutionResult> {
  const content = String(args.content || '').trim() || rawInput.trim();
  const catRaw = String(args.category || 'bug').trim().toLowerCase();
  const category = VALID_CATEGORIES.has(catRaw) ? catRaw : 'other';
  const sevRaw = String(args.severity || 'normal').trim().toLowerCase();
  const severity = VALID_SEVERITIES.has(sevRaw) ? sevRaw : 'normal';
  const pageContext = String(args.page_context || '').trim().slice(0, 40);

  const insert = await env.DB.prepare(
    `INSERT INTO user_feedback (content, category, severity, page_context, raw_input, status)
     VALUES (?, ?, ?, ?, ?, 'open')`,
  )
    .bind(content.slice(0, 1000), category, severity, pageContext, rawInput.slice(0, 500))
    .run();

  const feedbackId = Number(insert.meta.last_row_id);
  const catLabel = CATEGORY_LABELS[category] || '反馈';
  const subtitle = pageContext ? `${catLabel} · ${pageContext}` : catLabel;

  return {
    toolName: 'submit_user_feedback',
    success: true,
    cards: [
      {
        type: 'feedback',
        title: content,
        subtitle: `用户反馈 #${feedbackId} · ${subtitle}`,
        statusTag: '已收集',
        badgeColor: 'amber',
        data: {
          id: feedbackId,
          shortId: `F${feedbackId}`,
          content,
          category,
          severity,
          pageContext,
          status: 'open',
        },
      },
    ],
    compactSummary: `[用户反馈 F${feedbackId}: ${catLabel} ${content.slice(0, 28)}]`,
    directReply: `已收集到「用户反馈」（#${feedbackId}），后续会从后台定期清理并优化。`,
    needsLlmSynthesis: false,
    llmPayload: { id: feedbackId, content, category, severity, pageContext, status: 'open' },
  };
}
