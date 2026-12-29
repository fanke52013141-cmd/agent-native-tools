import { Env } from '../types';
import { addDays, getShanghaiYMD, getWeekBounds } from '../utils/time';
import { callGeminiWithRetry, hasLlmConfigured } from './gemini';

/**
 * 记录一条 AI 反面示例（当用户纠正 AI 记错的分类/收支/日期/时刻/备注/任务周期时触发）
 * 防污染守卫：
 * - 仅在传入的 aiOutput 与 userCorrected 实质不同时写入；
 * - 若传入 createdAtUtc 且记录创建超过 48 小时（通常是用户事后主动改计划而非 AI 识别错），自动跳过防污染！
 */
export async function recordNegativeFeedback(params: {
  db: D1Database;
  entityType: 'bill' | 'note' | 'todo' | 'task';
  entityId: number;
  rawInput: string;
  aiOutput: string;
  userCorrected: string;
  createdAtUtc?: string;
  today?: string;
}): Promise<boolean> {
  if (params.aiOutput.trim() === params.userCorrected.trim()) return false;

  // 超过 48 小时的历史记录改期/编辑通常是用户计划变更而非 AI 识错，不污染反面示例库
  if (params.createdAtUtc) {
    const normalized = params.createdAtUtc.includes('T')
      ? params.createdAtUtc
      : params.createdAtUtc.replace(' ', 'T') + 'Z';
    const createdMs = Date.parse(normalized);
    if (!Number.isNaN(createdMs) && Date.now() - createdMs > 48 * 3600_000) {
      return false;
    }
  }

  const dateStr = params.today || getShanghaiYMD();
  const weekKey = getWeekBounds(dateStr).cycleKey;

  await params.db
    .prepare(
      `INSERT INTO ai_feedback_samples (entity_type, entity_id, raw_input, ai_output, user_corrected, week_key, optimized)
       VALUES (?, ?, ?, ?, ?, ?, 0)`,
    )
    .bind(
      params.entityType,
      params.entityId,
      params.rawInput.slice(0, 160),
      params.aiOutput.slice(0, 160),
      params.userCorrected.slice(0, 160),
      weekKey,
    )
    .run();
  return true;
}

/**
 * 每周自动提示词自优化任务（Cloudflare Cron Trigger 每周日 23:55 东八区执行，后台静默）
 * V3.1 加固：
 * 1. 失败不消费原则：若无 GEMINI_API_KEY 或模型限流/异常，绝不把样本标为 optimized=1，保留供下次重试与实时注入！
 * 2. 使用强模型（fallbackModel）输出严格 JSON `{ rules, negativeExamples }`，校验非空后再 DB.batch 原子切换。
 * 3. 支持测试/离线显式传入 `allowOfflineFallback: true`（仅用于单测）。
 */
export async function runWeeklyPromptOptimization(
  env: Env,
  options?: { todayOverride?: string; allowOfflineFallback?: boolean },
): Promise<{
  optimizedCount: number;
  weekKey: string;
  promptPatch: string;
  skippedReason?: string;
}> {
  const today = options?.todayOverride || getShanghaiYMD();
  // 若恰在周一 00:xx 延迟触发，归属到刚结束的周日所在周
  const weekKey = getWeekBounds(today).cycleKey;

  const [samplesRes, prevPatch] = await Promise.all([
    env.DB.prepare(
      `SELECT id, entity_type, raw_input, ai_output, user_corrected
       FROM ai_feedback_samples WHERE optimized = 0 ORDER BY id ASC LIMIT 60`,
    ).all<{ id: number; entity_type: string; raw_input: string; ai_output: string; user_corrected: string }>(),
    env.DB.prepare(
      `SELECT prompt_patch, negative_examples_text FROM weekly_prompt_patches WHERE is_active = 1 ORDER BY id DESC LIMIT 1`,
    ).first<{ prompt_patch: string; negative_examples_text: string }>(),
  ]);

  const samples = samplesRes.results || [];
  if (samples.length === 0) {
    return {
      optimizedCount: 0,
      weekKey,
      promptPatch: prevPatch?.prompt_patch || '',
      skippedReason: 'no_new_samples',
    };
  }

  const sampleText = samples
    .map(
      (s, i) =>
        `${i + 1}. [${s.entity_type}] 原话：“${s.raw_input || '无'}” | 反面(误判)：${s.ai_output} -> 正解：${s.user_corrected}`,
    )
    .join('\n');

  let rules: string[] = [];
  let negativeExamples: string[] = [];

  if (hasLlmConfigured(env)) {
    try {
      const res = await callGeminiWithRetry({
        env,
        preferFallback: true,
        responseMimeType: 'application/json',
        systemInstruction:
          '你是提示词自优化引擎。请将“上周生效补丁”与“本周人工修改的反面示例”合并去重，保留上周仍有价值的高频规律并融入本周新教训，输出严格 JSON：{"rules":["最多10条极简规则，每条<=35字"],"negativeExamples":["最多6条典型反面示例，格式：原话->勿判X，应判Y"]}。',
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: `上周生效补丁：\n${prevPatch?.prompt_patch || '无'}\n\n本周新增反面示例（共${samples.length}条）：\n${sampleText}`,
              },
            ],
          },
        ],
        temperature: 0.1,
        maxOutputTokens: 2048,
      });

      const cleanedJson = res.text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
      const jsonMatch = cleanedJson.match(/\{[\s\S]*\}/);
      const parsed = JSON.parse(jsonMatch ? jsonMatch[0] : cleanedJson) as { rules?: unknown; negativeExamples?: unknown };
      if (Array.isArray(parsed.rules)) {
        rules = parsed.rules.map((x) => String(x).trim()).filter((x) => x.length >= 4).slice(0, 10);
      }
      if (Array.isArray(parsed.negativeExamples)) {
        negativeExamples = parsed.negativeExamples.map((x) => String(x).trim()).filter((x) => x.length >= 4).slice(0, 6);
      }
    } catch {
      // 生产环境调用失败绝不消费样本，等待下次重试！
      if (!options?.allowOfflineFallback) {
        return {
          optimizedCount: 0,
          weekKey,
          promptPatch: prevPatch?.prompt_patch || '',
          skippedReason: 'llm_failed_preserved_samples',
        };
      }
    }
  } else if (!options?.allowOfflineFallback) {
    return {
      optimizedCount: 0,
      weekKey,
      promptPatch: prevPatch?.prompt_patch || '',
      skippedReason: 'no_api_key_preserved_samples',
    };
  }

  // 仅当离线测试模式或 LLM 返回为空且显式允许兜底时构建本地规则
  if (rules.length === 0 && negativeExamples.length === 0) {
    if (!options?.allowOfflineFallback) {
      return {
        optimizedCount: 0,
        weekKey,
        promptPatch: prevPatch?.prompt_patch || '',
        skippedReason: 'empty_llm_output_preserved_samples',
      };
    }
    negativeExamples = samples
      .slice(-6)
      .map((s) => `原话“${s.raw_input.slice(0, 18)}”->勿判[${s.ai_output}]，应判[${s.user_corrected}]`);
  }

  const patchLines: string[] = [];
  if (rules.length > 0) {
    patchLines.push('【个人习惯规则】');
    rules.forEach((r, idx) => patchLines.push(`${idx + 1}. ${r}`));
  }
  if (negativeExamples.length > 0) {
    patchLines.push('【典型反面示例警示】');
    negativeExamples.forEach((n) => patchLines.push(`- ${n}`));
  }
  const nextPatch = patchLines.join('\n').slice(0, 750);
  const negativeSummary = negativeExamples.join('\n').slice(0, 400);
  const maxId = samples[samples.length - 1].id;

  // 原子事务：同时切换生效补丁并标记已消费样本，杜绝半截状态
  await env.DB.batch([
    env.DB.prepare(`UPDATE weekly_prompt_patches SET is_active = 0 WHERE is_active = 1`),
    env.DB.prepare(
      `INSERT INTO weekly_prompt_patches (week_key, sample_count, prompt_patch, negative_examples_text, is_active)
       VALUES (?, ?, ?, ?, 1)`,
    ).bind(weekKey, samples.length, nextPatch, negativeSummary),
    env.DB.prepare(`UPDATE ai_feedback_samples SET optimized = 1 WHERE optimized = 0 AND id <= ?`).bind(maxId),
  ]);

  return {
    optimizedCount: samples.length,
    weekKey,
    promptPatch: nextPatch,
  };
}

/** 供 Cron 在周一 00:00 前后归属上周的辅助 */
export function getCronTargetDate(): string {
  const nowYmd = getShanghaiYMD();
  const d = new Date(Date.now() + 8 * 3600_000);
  return d.getUTCHours() < 3 && d.getUTCDay() === 1 ? addDays(nowYmd, -1) : nowYmd;
}
