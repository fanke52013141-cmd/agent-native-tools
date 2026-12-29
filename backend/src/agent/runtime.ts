import { getQuickTodayBaseline } from '../services/stats';
import { AgentCard, AgentChatResponse, ClientTimeInfo, Env, ToolExecutionResult } from '../types';
import { loadCompressedHistory, maybeCompressSessionSummary } from './compressor';
import { assembleDynamicContext } from './context';
import { callGeminiWithRetry, GeminiContent, GeminiPart } from './gemini';
import { AGENT_TOOL_DECLARATIONS } from './tools/declarations';
import { executeAgentTool } from './tools/index';

const READ_TOOLS = new Set([
  'query_bills_stats',
  'query_notes',
  'query_todos_stats',
  'query_task_cards_stats',
  'search_records',
  'export_report',
]);
const MAX_TOOL_ROUNDS = 2;

/** 工具执行优先级：先建任务卡 -> 其他写操作 -> 任务打卡 -> 统计/导出读操作，确保单轮“建卡+打卡”和“记账+查统计”一次成功 */
function getToolPriority(name: string): number {
  if (name === 'create_task_card') return 0;
  if (name === 'checkin_task_card') return 2;
  if (READ_TOOLS.has(name)) return 3;
  return 1;
}

function sortToolCallsWriteFirst(calls: Array<{ id?: string; name: string; args: Record<string, unknown> }>) {
  return [...calls].sort((a, b) => getToolPriority(a.name) - getToolPriority(b.name));
}

/** 剥离模型可能模仿历史压缩上下文而输出的内部方括号日志标记（如 [记账 B20: ...]） */
function stripInternalLogMarkers(text: string): string {
  return text
    .split('\n')
    .filter(
      (line) =>
        !/^\s*\[(?:记账|改账|删账|提醒|记事|待办|新增待办|改待办|删待办|新建任务卡|任务卡|打卡|撤销打卡|创建任务卡|查账|查待办|查任务|导出)[^\]]*\]/.test(
          line,
        ),
    )
    .join('\n')
    .trim();
}

/** 识别模型在不调工具时“口头假装已执行写入或已搜索查账”的典型幻觉话术 */
function looksLikeHallucinatedAction(text: string): boolean {
  return /(已记下|已记录|已创建|任务卡已创建|已打卡|打卡完成|打卡成功|已更新|已修改|已删除|已添加到|提醒已设|已设置提醒|已勾选|已顺延|已归档|已恢复|已找到|共找到|为你找到|查到\s*\d+|合计\s*¥)/.test(
    text,
  );
}

/** 识别偶发超短异常截断（如仅输出1~2个残字“已”），重试时绝不强行调用工具 */
function looksLikeTruncatedReply(text: string): boolean {
  if (!text) return true;
  return text.length <= 2 && !/^(好的|收到|明白|嗯|行|好|OK)$/i.test(text);
}

/** 识别明确指向“搜索历史流水/标签/导出报表”的指令，首轮即启用 tool_choice=required，一次直出零幻觉 */
function isDirectSearchOrExportCommand(userMessage: string): boolean {
  return /^(请)?(帮我|给我)?(搜一下|搜一搜|搜索|找一下|找一找|查找|查一下.+流水|导出.*(报表|excel|账单))/i.test(
    userMessage.trim(),
  );
}

/** 识别明显需要调用工具的用户意图（若首轮返回 0 工具调用则自动强制重试） */
function looksLikeToolIntent(userMessage: string): boolean {
  return /(搜一下|搜索|找一下|查找|带.+标签|#\S+|超过\s*\d+|高于\s*\d+|低于\s*\d+|花了多少|多少钱|花了\s*\d+|块|元|提醒我|建个.+任务|任务卡|打卡|待办|导出)/.test(
    userMessage,
  );
}

/**
 * Pure Agent 有界循环主引擎（V3.2 终审加固版）：
 * 1. 先加载历史再调模型，最后 DB.batch 成对落库 user + assistant（彻底杜绝第4轮角色错位与失败脏行！）
 * 2. 多 Tool Call 按 建卡 -> 写操作 -> 打卡 -> 读操作 排序，单轮复合意图一次成功
 * 3. 反幻觉硬拦截：若模型 0 工具调用却口头声称“已记下/已创建/已打卡”，自动强制重试并要求真实调工具
 * 4. 剥离内部方括号压缩标记，防止历史格式泄漏到气泡
 * 5. 返回最新 baseline，免除前端重复拉全量历史
 */
export async function runAgentTurn(params: {
  env: Env;
  userMessage: string;
  clientTime: ClientTimeInfo;
  ctx?: { waitUntil: (promise: Promise<unknown>) => void };
}): Promise<AgentChatResponse> {
  const { env, clientTime, ctx } = params;
  const userMessage = params.userMessage.trim();
  const sessionDate = clientTime.date;

  // 1. 并行装配上下文 & 加载归一化压缩历史（不提前写脏 user 行！）
  const [systemInstruction, history] = await Promise.all([
    assembleDynamicContext(env.DB, clientTime),
    loadCompressedHistory(env.DB, sessionDate),
  ]);

  const workingContents: GeminiContent[] = [
    ...history.contents,
    { role: 'user', parts: [{ text: userMessage }] },
  ];

  const collectedCards: AgentCard[] = [];
  const calledTools: string[] = [];
  const compactTokens: string[] = [];
  let finalReply = '';
  let modelUsed = env.OPENAI_MODEL || env.GEMINI_MODEL || 'gemini-2.5-flash-lite';

  let forceNextToolCall = isDirectSearchOrExportCommand(userMessage);

  // 2. 最多 MAX_TOOL_ROUNDS 轮有界 Agent Loop
  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const turn = await callGeminiWithRetry({
      env,
      systemInstruction,
      contents: workingContents,
      tools: AGENT_TOOL_DECLARATIONS,
      forceToolCall: forceNextToolCall,
      temperature: round === 0 ? 0.2 : 0.3,
      maxOutputTokens: 2048,
    });
    forceNextToolCall = false;
    modelUsed = turn.modelUsed;

    if (turn.functionCalls.length === 0) {
      const cleaned = stripInternalLogMarkers(turn.text);
      // 反幻觉拦截：第 1 轮 0 工具调用却口头宣称“已创建/已记账/已找到”或明显需要调工具 -> 强制第 2 轮调用工具！
      if (round === 0 && calledTools.length === 0) {
        if (looksLikeHallucinatedAction(cleaned) || looksLikeToolIntent(userMessage)) {
          workingContents.push({ role: 'model', parts: [{ text: cleaned || '（未调用工具）' }] });
          workingContents.push({
            role: 'user',
            parts: [
              {
                text: '【系统校验拦截】你刚才未调用任何工具函数，数据并未写入也未查询真实数据库。请立即调用对应工具真实执行！',
              },
            ],
          });
          forceNextToolCall = true;
          continue;
        }
        // 偶发超短残字截断（如闲聊“你好”被截成“已”）-> 不强行调工具，要求完整回复
        if (looksLikeTruncatedReply(cleaned)) {
          workingContents.push({
            role: 'user',
            parts: [{ text: `请完整自然地回答用户的问题：${userMessage}` }],
          });
          forceNextToolCall = false;
          continue;
        }
      }
      finalReply = cleaned;
      break;
    }

    const orderedCalls = sortToolCallsWriteFirst(turn.functionCalls);
    const results: Array<{ callId?: string; res: ToolExecutionResult }> = [];
    for (const fc of orderedCalls) {
      calledTools.push(fc.name);
      const res = await executeAgentTool(fc.name, fc.args, env, clientTime, userMessage);
      results.push({ callId: fc.id, res });
      if (res.cards) collectedCards.push(...res.cards);
      compactTokens.push(res.compactSummary);
    }

    const hasFailure = results.some((x) => !x.res.success && !x.res.needConfirmation);
    const needsSynthesis = results.some((x) => x.res.needsLlmSynthesis) || hasFailure;

    // 确定性写操作全部成功：直接拼友好短句（若模型在首轮顺带附了安慰/回答文本也保留，但剔除内部方括号日志标记！）
    if (!needsSynthesis) {
      const toolReply = results.map((x) => x.res.directReply).join('\n');
      const cleanedText = stripInternalLogMarkers(turn.text);
      finalReply =
        cleanedText && !toolReply.includes(cleanedText.slice(0, 10)) ? `${toolReply}\n${cleanedText}` : toolReply;
      break;
    }

    // 需要查询综合分析或工具失败自纠：把结构化载荷回传模型（携带精确 callId 兼容 OpenAI 工具链）
    const toolResponseParts: GeminiPart[] = results.map((x) => ({
      functionResponse: {
        id: x.callId,
        name: x.res.toolName,
        response: { result: x.res.llmPayload },
      },
    }));
    workingContents.push({ role: 'model', parts: turn.rawModelParts });
    workingContents.push({ role: 'user', parts: toolResponseParts });

    // 若已是最后一轮，强制不传 tools 做纯文本总结收尾
    if (round === MAX_TOOL_ROUNDS - 1) {
      try {
        const finalTurn = await callGeminiWithRetry({
          env,
          systemInstruction,
          contents: workingContents,
          temperature: 0.3,
          maxOutputTokens: 1200,
        });
        modelUsed = finalTurn.modelUsed;
        finalReply = stripInternalLogMarkers(finalTurn.text) || results.map((x) => x.res.directReply).join('\n');
      } catch {
        finalReply = results.map((x) => x.res.directReply).join('\n');
      }
    }
  }

  // 严禁 0 工具空返回假报“已处理完成！”
  if (!finalReply) {
    if (calledTools.length > 0) {
      finalReply = '已完成处理。';
    } else {
      throw new Error('刚刚走神没听清，麻烦再说一次～');
    }
  }

  // 3. 凭证上限放宽至 600 字，杜绝大批量记账截断 ID
  const compactContext = compactTokens.join(' ').slice(0, 600);

  // 4. 原子成对写入 user + assistant，彻底消灭孤立脏消息！
  const batchRes = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO chat_messages (session_date, role, content, compact_context, cards_json)
       VALUES (?, 'user', ?, ?, '[]')`,
    ).bind(sessionDate, userMessage, userMessage.slice(0, 180)),
    env.DB.prepare(
      `INSERT INTO chat_messages (session_date, role, content, compact_context, cards_json)
       VALUES (?, 'assistant', ?, ?, ?)`,
    ).bind(sessionDate, finalReply, compactContext, JSON.stringify(collectedCards)),
  ]);

  const messageId = Number((batchRes[1] as { meta?: { last_row_id?: number } })?.meta?.last_row_id || 0);
  const baseline = await getQuickTodayBaseline(env.DB, sessionDate);

  // 5. 异步触发第三层滚动摘要压缩
  if (ctx && typeof ctx.waitUntil === 'function') {
    ctx.waitUntil(maybeCompressSessionSummary(env, sessionDate));
  } else {
    maybeCompressSessionSummary(env, sessionDate).catch(() => undefined);
  }

  return {
    reply: finalReply,
    cards: collectedCards,
    toolCalls: calledTools,
    modelUsed,
    compressed: history.summaryUsed,
    messageId,
    baseline,
  };
}
