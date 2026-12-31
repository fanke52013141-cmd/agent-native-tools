import { Env } from '../types';

export interface GeminiFunctionDeclaration {
  name: string;
  description: string;
  parameters: {
    type: 'OBJECT';
    properties: Record<string, unknown>;
    required?: string[];
  };
}

export interface GeminiPart {
  text?: string;
  thought?: boolean;
  functionCall?: {
    id?: string;
    name: string;
    args: Record<string, unknown>;
  };
  functionResponse?: {
    id?: string;
    name: string;
    response: Record<string, unknown>;
  };
}

export interface GeminiContent {
  role: 'user' | 'model';
  parts: GeminiPart[];
}

export interface GeminiCallResult {
  text: string;
  functionCalls: Array<{ id?: string; name: string; args: Record<string, unknown> }>;
  rawModelParts: GeminiPart[];
  finishReason: string;
  modelUsed: string;
}

const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models';

export function hasLlmConfigured(env: Env): boolean {
  return Boolean((env.OPENAI_API_KEY && env.OPENAI_BASE_URL) || env.GEMINI_API_KEY);
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs = 20_000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** 递归把 Gemini 大写 JSON Schema type（OBJECT/STRING/...）转为 OpenAI 标准小写 */
function toOpenAiSchema(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(toOpenAiSchema);
  if (!node || typeof node !== 'object') return node;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
    if (k === 'type' && typeof v === 'string') {
      out[k] = v.toLowerCase();
    } else {
      out[k] = toOpenAiSchema(v);
    }
  }
  return out;
}

function stripThinkBlocks(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
}

/** 将内部 GeminiContent 序列无损转换为 OpenAI /chat/completions messages 格式 */
function toOpenAiMessages(systemInstruction: string, contents: GeminiContent[]): Array<Record<string, unknown>> {
  const messages: Array<Record<string, unknown>> = [{ role: 'system', content: systemInstruction }];

  for (const item of contents) {
    if (item.role === 'user') {
      const toolResponses = item.parts.filter((p) => p.functionResponse);
      if (toolResponses.length > 0) {
        for (const p of toolResponses) {
          const fr = p.functionResponse!;
          messages.push({
            role: 'tool',
            tool_call_id: fr.id || `call_${fr.name}`,
            name: fr.name,
            content: JSON.stringify(fr.response?.result ?? fr.response ?? {}),
          });
        }
      }
      const text = item.parts
        .filter((p) => p.text)
        .map((p) => p.text)
        .join('\n')
        .trim();
      if (text) {
        messages.push({ role: 'user', content: text });
      }
    } else {
      const calls = item.parts.filter((p) => p.functionCall);
      const text = item.parts
        .filter((p) => p.text && !p.thought)
        .map((p) => p.text)
        .join('\n')
        .trim();

      if (calls.length > 0) {
        messages.push({
          role: 'assistant',
          content: text || null,
          tool_calls: calls.map((p, idx) => ({
            id: p.functionCall!.id || `call_${p.functionCall!.name}_${idx}`,
            type: 'function',
            function: {
              name: p.functionCall!.name,
              arguments: JSON.stringify(p.functionCall!.args || {}),
            },
          })),
        });
      } else if (text) {
        messages.push({ role: 'assistant', content: text });
      }
    }
  }

  return messages;
}

/** 清理 Gemini REST API 不接受的附加 id 字段 */
function stripIdsForGemini(contents: GeminiContent[]): GeminiContent[] {
  return contents.map((c) => ({
    role: c.role,
    parts: c.parts.map((p) => {
      if (p.functionCall) {
        return { functionCall: { name: p.functionCall.name, args: p.functionCall.args } };
      }
      if (p.functionResponse) {
        return { functionResponse: { name: p.functionResponse.name, response: p.functionResponse.response } };
      }
      return p;
    }),
  }));
}

async function callSingleOpenAiCompatibleModel(params: {
  baseUrl: string;
  apiKey: string;
  model: string;
  systemInstruction: string;
  contents: GeminiContent[];
  tools?: GeminiFunctionDeclaration[];
  forceToolCall?: boolean;
  disableThinking?: boolean;
  temperature?: number;
  maxOutputTokens?: number;
  responseMimeType?: string;
}): Promise<GeminiCallResult> {
  const {
    baseUrl,
    apiKey,
    model,
    systemInstruction,
    contents,
    tools,
    forceToolCall = false,
    disableThinking = true,
    temperature = 0.2,
    maxOutputTokens = 2048,
    responseMimeType,
  } = params;

  const url = `${baseUrl.replace(/\/+$/, '')}/chat/completions`;
  // 当未关闭思考时给思考模型留足 2400 tokens 缓冲；关闭思考后按常规上限极速直出
  const effectiveMaxTokens = disableThinking ? Math.max(maxOutputTokens, 1024) : Math.max(maxOutputTokens, 2400);
  const body: Record<string, unknown> = {
    model,
    messages: toOpenAiMessages(systemInstruction, contents),
    temperature,
    max_tokens: effectiveMaxTokens,
  };

  if (disableThinking) {
    if (/^seed/i.test(model)) {
      body.reasoning_effort = 'minimal';
    } else {
      // Qwen3.x Flash 等原生支持 enable_thinking=false 实现 0 思考 1 秒级极速响应
      body.enable_thinking = false;
    }
  }

  if (tools && tools.length > 0) {
    body.tools = tools.map((t) => ({
      type: 'function',
      function: {
        name: t.name,
        description: t.description,
        parameters: toOpenAiSchema(t.parameters),
      },
    }));
    body.tool_choice = forceToolCall ? 'required' : 'auto';
  } else if (responseMimeType === 'application/json') {
    body.response_format = { type: 'json_object' };
  }

  let resp = await fetchWithTimeout(
    url,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
    },
    35_000,
  );

  // 部分 OpenAI 兼容网关不支持 response_format / enable_thinking / reasoning_effort，400 时自动剥离重试
  if (!resp.ok && resp.status === 400 && (body.response_format || body.enable_thinking !== undefined || body.reasoning_effort)) {
    delete body.response_format;
    delete body.enable_thinking;
    delete body.reasoning_effort;
    body.max_tokens = Math.max(maxOutputTokens, 2400);
    resp = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(body),
      },
      35_000,
    );
  }

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    const statusHint =
      resp.status === 429
        ? 'AI 模型通道当前较拥挤，请稍等几秒再试'
        : resp.status === 401 || resp.status === 403
          ? '模型 API Key 无效或权限不足'
          : `模型服务暂不可用 (${resp.status})`;
    throw new Error(`${statusHint}: ${errText.slice(0, 140)}`);
  }

  const json = (await resp.json()) as {
    choices?: Array<{
      finish_reason?: string;
      message?: {
        content?: string | null;
        tool_calls?: Array<{
          id?: string;
          function?: { name?: string; arguments?: string | Record<string, unknown> };
        }>;
      };
    }>;
  };

  const choice = json.choices?.[0];
  const msg = choice?.message;
  const finishReason = choice?.finish_reason || 'stop';
  const cleanText = msg?.content ? stripThinkBlocks(msg.content) : '';
  const rawModelParts: GeminiPart[] = [];
  const functionCalls: Array<{ id?: string; name: string; args: Record<string, unknown> }> = [];

  if (cleanText) {
    rawModelParts.push({ text: cleanText });
  }

  for (let i = 0; i < (msg?.tool_calls?.length || 0); i++) {
    const tc = msg!.tool_calls![i];
    const name = tc.function?.name;
    if (!name) continue;
    let parsedArgs: Record<string, unknown> = {};
    const rawArgs = tc.function?.arguments;
    if (typeof rawArgs === 'string' && rawArgs.trim()) {
      try {
        parsedArgs = JSON.parse(rawArgs) as Record<string, unknown>;
      } catch {
        parsedArgs = {};
      }
    } else if (rawArgs && typeof rawArgs === 'object') {
      parsedArgs = rawArgs;
    }
    const callId = tc.id || `call_${name}_${i}`;
    functionCalls.push({ id: callId, name, args: parsedArgs });
    rawModelParts.push({ functionCall: { id: callId, name, args: parsedArgs } });
  }

  return {
    text: cleanText,
    functionCalls,
    rawModelParts,
    finishReason,
    modelUsed: model,
  };
}

async function callSingleGeminiModel(params: {
  apiKey: string;
  model: string;
  systemInstruction: string;
  contents: GeminiContent[];
  tools?: GeminiFunctionDeclaration[];
  forceToolCall?: boolean;
  temperature?: number;
  maxOutputTokens?: number;
  responseMimeType?: string;
}): Promise<GeminiCallResult> {
  const {
    apiKey,
    model,
    systemInstruction,
    contents,
    tools,
    forceToolCall = false,
    temperature = 0.2,
    maxOutputTokens = 2048,
    responseMimeType,
  } = params;
  const url = `${GEMINI_BASE_URL}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const generationConfig: Record<string, unknown> = {
    temperature,
    maxOutputTokens,
    thinkingConfig: /^gemini-3/i.test(model) ? { thinkingLevel: 'MINIMAL' } : { thinkingBudget: 0 },
  };
  if (responseMimeType) {
    generationConfig.responseMimeType = responseMimeType;
  }

  const body: Record<string, unknown> = {
    system_instruction: { parts: [{ text: systemInstruction }] },
    contents: stripIdsForGemini(contents),
    generationConfig,
  };

  if (tools && tools.length > 0) {
    body.tools = [{ function_declarations: tools }];
    body.tool_config = {
      function_calling_config: {
        mode: forceToolCall ? 'ANY' : 'AUTO',
      },
    };
  }

  const resp = await fetchWithTimeout(
    url,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
    18_000,
  );

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    const statusHint =
      resp.status === 429
        ? 'AI 免费通道当前较拥挤，请稍等几秒再试'
        : resp.status === 401 || resp.status === 403
          ? 'Gemini API Key 无效或未开启权限'
          : `模型服务暂不可用 (${resp.status})`;
    throw new Error(`${statusHint}: ${errText.slice(0, 120)}`);
  }

  const json = (await resp.json()) as {
    candidates?: Array<{
      content?: { parts?: GeminiPart[] };
      finishReason?: string;
    }>;
  };

  const cand = json.candidates?.[0];
  const finishReason = cand?.finishReason || 'STOP';
  const rawParts = cand?.content?.parts || [];
  const cleanParts = rawParts.filter((p) => !p.thought);

  const texts: string[] = [];
  const functionCalls: Array<{ id?: string; name: string; args: Record<string, unknown> }> = [];

  for (let i = 0; i < cleanParts.length; i++) {
    const part = cleanParts[i];
    if (part.text) texts.push(part.text);
    if (part.functionCall?.name) {
      functionCalls.push({
        id: `call_${part.functionCall.name}_${i}`,
        name: part.functionCall.name,
        args: part.functionCall.args || {},
      });
    }
  }

  return {
    text: texts.join('\n').trim(),
    functionCalls,
    rawModelParts: cleanParts,
    finishReason,
    modelUsed: model,
  };
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isTransientLlmError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return /(503|502|504|429|high demand|overloaded|timeout|abort|fetch failed|network)/i.test(msg);
}

/**
 * 统一 LLM 调度引擎：
 * - 若配置了 OPENAI_BASE_URL + OPENAI_API_KEY（如 glm-5.3-flash 等 OpenAI 兼容通道），优先走兼容通道；
 * - 否则默认走 Google AI Studio 免费 Gemini（gemini-3.5-flash-lite + gemini-3.5-flash 回退，遇 503/429 自动退避重试）。
 */
export async function callGeminiWithRetry(params: {
  env: Env;
  systemInstruction: string;
  contents: GeminiContent[];
  tools?: GeminiFunctionDeclaration[];
  forceToolCall?: boolean;
  temperature?: number;
  maxOutputTokens?: number;
  preferFallback?: boolean;
  responseMimeType?: string;
}): Promise<GeminiCallResult> {
  if (params.env.OPENAI_API_KEY && params.env.OPENAI_BASE_URL) {
    const primary = params.env.OPENAI_MODEL || 'qwen3.8-flash';
    const fallback = params.env.OPENAI_FALLBACK_MODEL || primary;
    const disableThinking = params.env.OPENAI_DISABLE_THINKING !== 'false';
    const attempts =
      primary === fallback ? [primary, primary] : params.preferFallback ? [fallback, primary] : [primary, fallback];
    let lastError: unknown;
    for (let i = 0; i < attempts.length; i++) {
      const model = attempts[i];
      if (i > 0 && isTransientLlmError(lastError)) {
        await sleepMs(700 * i);
      }
      try {
        const res = await callSingleOpenAiCompatibleModel({
          baseUrl: params.env.OPENAI_BASE_URL,
          apiKey: params.env.OPENAI_API_KEY,
          model,
          systemInstruction: params.systemInstruction,
          contents: params.contents,
          tools: params.tools,
          forceToolCall: params.forceToolCall,
          disableThinking,
          temperature: params.temperature,
          maxOutputTokens: params.maxOutputTokens,
          responseMimeType: params.responseMimeType,
        });
        if (!res.text && res.functionCalls.length === 0) {
          throw new Error(`模型返回空内容 (${res.finishReason})`);
        }
        return res;
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError instanceof Error ? lastError : new Error('AI 识别失败，请稍后重试');
  }

  const primaryModel = params.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
  const fallbackModel = params.env.GEMINI_FALLBACK_MODEL || 'gemini-3.5-flash';
  const apiKey = params.env.GEMINI_API_KEY;

  if (!apiKey) {
    throw new Error('后端尚未配置模型 API Key，请配置 GEMINI_API_KEY 或 OPENAI_API_KEY。');
  }

  const first = params.preferFallback ? fallbackModel : primaryModel;
  const second = params.preferFallback ? primaryModel : fallbackModel;
  const attempts = [first, second, first];
  let lastError: unknown;

  for (let i = 0; i < attempts.length; i++) {
    const model = attempts[i];
    if (i > 0 && isTransientLlmError(lastError)) {
      await sleepMs(i === 1 ? 800 : 1500);
    }
    try {
      const res = await callSingleGeminiModel({
        apiKey,
        model,
        systemInstruction: params.systemInstruction,
        contents: params.contents,
        tools: params.tools,
        forceToolCall: params.forceToolCall,
        temperature: params.temperature,
        maxOutputTokens: params.maxOutputTokens,
        responseMimeType: params.responseMimeType,
      });
      if (!res.text && res.functionCalls.length === 0) {
        throw new Error(`模型返回空内容 (${res.finishReason})`);
      }
      return res;
    } catch (err) {
      lastError = err;
      if (!isTransientLlmError(err) && i >= 1) break;
    }
  }

  throw lastError instanceof Error ? lastError : new Error('AI 识别失败，请稍后重试');
}
