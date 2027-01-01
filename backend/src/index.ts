import { purgePreviews, parsePhotos, toolJson, type ChatImage } from './agent/image';
import { loadPreferences, savePreferences, weeklyReview } from './services/personal';
import { saveNoteEdit, removeRecord, saveTodoEdit } from './services/domain';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { getCronTargetDate, recordNegativeFeedback, runWeeklyPromptOptimization } from './agent/optimizer';
import { getRequestStatus, RequestConflictError, retryRequestActions, runAgentTurn } from './agent/runtime';
import { processPendingBiJobs, refreshAnalytics } from './analytics/build';
import { AnalyticsDomain } from './analytics/calendar';
import { readAnalyticsSnapshot } from './analytics/reader';
import { issueToken, resolveAuthSecrets, shouldRenewToken, verifyFixedCredentials, verifyToken } from './auth';
import { ensureCategoriesSeeded } from './db/bootstrap';
import {
  buildChangeLogStmt,
  checkinTaskCardRecord, undoTaskCheckin,
  restoreTaskCard,
  setTodoStatusRecord,
  softDeleteTaskCard,
  updateBillRecord,
  updateTaskCardRecord,
} from './services/domain';
import { ExportDomain, generateDualSheetExcel } from './services/excel';
import { executeRollback, previewRollback } from './services/rollback';
import { getBillStats, getNoteStats, getQuickTodayBaseline, getTaskCardStats, getTodoStats } from './services/stats';
import { ClientTimeInfo, Env } from './types';
import { logError, logEvent, pruneOldLogs } from './utils/logger';
import { normalizeTags } from './utils/tags';
import {
  addDays,
  getMonthBounds,
  getShanghaiDateTime,
  getShanghaiHM,
  getShanghaiYMD,
  getWeekBounds,
  normalizeClientTime,
  resolvePeriodRange,
} from './utils/time';

const app = new Hono<{ Bindings: Env }>();

function scheduleAnalyticsRefresh(
  c: { env: Env; executionCtx: { waitUntil: (p: Promise<unknown>) => void } },
  asOf?: string,
): void {
  const safeAsOf = asOf && /^\d{4}-\d{2}-\d{2}$/.test(asOf) ? asOf : getShanghaiYMD();
  c.executionCtx.waitUntil(
    refreshAnalytics(c.env, { asOf: safeAsOf, mode: 'incremental' }).catch(() => undefined),
  );
}

// 全局未捕获异常兜底：写入 D1 app_logs 并附带 requestId 便于排查
app.onError(async (err, c) => {
  const reqId = c.req.header('X-Request-Id') || `err_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  c.header('X-Request-Id', reqId);
  await logError(
    c.env.DB,
    'backend',
    'unhandled_error',
    err,
    { method: c.req.method, path: c.req.path },
    reqId,
  );
  return c.json({ ok: false, message: '服务器内部异常，错误已记录', requestId: reqId }, 500);
});

// 全链路 API 耗时与错误响应日志中间件（自动跳过 /api/logs 避免递归）
app.use('/api/*', async (c, next) => {
  const start = Date.now();
  const reqId = c.req.header('X-Request-Id') || `req_${start}_${Math.random().toString(36).slice(2, 7)}`;
  c.header('X-Request-Id', reqId);
  await next();
  const status = c.res.status;
  const durationMs = Date.now() - start;
  if (!c.req.path.startsWith('/api/logs') && status >= 400 && status !== 401) {
    c.executionCtx.waitUntil(
      logEvent(c.env.DB, {
        level: status >= 500 ? 'error' : 'warn',
        source: 'api',
        event: 'http_error',
        message: `${c.req.method} ${c.req.path} -> ${status}`,
        context: { method: c.req.method, path: c.req.path, status },
        requestId: reqId,
        durationMs,
      }),
    );
  }
});

// 跨域配置：显式暴露 X-Export-Filename 与 Content-Disposition，并支持 CORS_ORIGINS 环境变量白名单
app.use('*', async (c, next) => {
  const allowedRaw = (c.env.CORS_ORIGINS || '').trim();
  const allowedList = allowedRaw
    ? allowedRaw.split(',').map((s) => s.trim()).filter(Boolean)
    : [];
  const middleware = cors({
    origin: (origin) => {
      if (!origin) return '*';
      if (allowedList.length > 0) {
        return allowedList.includes(origin) ? origin : allowedList[0];
      }
      // 默认放行 Capacitor 原生源、localhost 预览与 Cloudflare Pages
      return origin;
    },
    allowMethods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization'],
    exposeHeaders: ['X-Export-Filename', 'Content-Disposition', 'X-Renewed-Token'],
  });
  return middleware(c, next);
});

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

// ==================== 公共接口 ====================
app.get('/api/health', (c) => {
  return c.json({
    ok: true,
    service: 'ai-life-agent-backend',
    version: '3.3-dev',
    features: ['personal'],
    model: c.env.OPENAI_MODEL || c.env.GEMINI_MODEL || 'gemini-2.5-flash-lite',
  });
});

// APK 版本检查接口（自动读取 GitHub Releases 最新版，免手动改配置）
app.get('/api/app/version', async (c) => {
  const repo = 'fanke52013141-cmd/agent-native-tools';
  // Last verified stable build if GitHub is throttled or still serving a pre-migration release.
  const stable = () => c.json({
    ok: true, available: true, versionCode: 9, versionName: '3.3.9',
    downloadUrl: new URL('/api/app/download/v3.3.9/ai-life-agent.apk', c.req.url).href,
    sizeBytes: 5147587, publishedAt: '2026-12-31T15:59:10Z',
    notes: '正式签名版。首次安装与旧调试版并存，打开 AI随手记·正式版，使用原账号登录并核对提醒。支持周视图、AI 偏好和可选周报。',
  });
  try {
    const resp = await fetch(`https://api.github.com/repos/${repo}/releases/latest?channel=stable`, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'ai-life-agent-backend',
      },
      cf: { cacheTtl: 60, cacheEverything: true } as RequestInitCfProperties,
    });
    if (!resp.ok) return stable();
    const rel = (await resp.json()) as {
      tag_name?: string;
      name?: string;
      body?: string;
      published_at?: string;
      assets?: Array<{ name?: string; browser_download_url?: string; size?: number }>;
    };
    const tag = String(rel.tag_name || '');
    const codeMatch = (rel.body || '').match(/versionCode\s*[:=]\s*(\d+)/i) || tag.match(/(\d+)$/);
    const versionCode = codeMatch ? Number(codeMatch[1]) : 0;
    const apkAsset = (rel.assets || []).find((a) => (a.name || '').toLowerCase().endsWith('.apk'));
    if (versionCode < 9 || !apkAsset?.browser_download_url) return stable();
    return c.json({
      ok: true,
      available: Boolean(apkAsset?.browser_download_url && versionCode > 0),
      versionCode,
      versionName: tag.replace(/^v/i, '') || rel.name || '',
      downloadUrl: apkAsset?.name === 'ai-life-agent.apk' && /^v3\.3\.\d+$/.test(tag)
        ? new URL('/api/app/download/' + tag + '/ai-life-agent.apk', c.req.url).href
        : apkAsset?.browser_download_url || '',
      sizeBytes: apkAsset?.size || 0,
      notes: (rel.body || '').replace(/versionCode\s*[:=]\s*\d+/gi, '').trim(),
      publishedAt: rel.published_at || '',
    });
  } catch {
    return stable();
  }
});

// Immutable release URLs only. Never forward client cookies or authorization to GitHub.
app.get('/api/app/download/:tag/ai-life-agent.apk', async c => {
  const tag = c.req.param('tag');
  if (!/^v3\.3\.[1-9]\d{0,8}$/.test(tag)) return c.notFound();
  const source = 'https://github.com/fanke52013141-cmd/agent-native-tools/releases/download/' + tag + '/ai-life-agent.apk';
  const key = new Request(new URL(c.req.path, c.req.url).href);
  try {
    const cached = await caches.default.match(key);
    if (cached) return cached;
    const headersGit = { 'User-Agent': 'ai-life-agent-backend', Accept: 'application/vnd.github+json' };
    const releases = 'https://api.github.com/repos/fanke52013141-cmd/agent-native-tools/releases';
    const meta = await fetch(releases + '/tags/' + tag, { headers: headersGit });
    if (!meta.ok) return c.redirect(source, 302);
    const release = await meta.json<{ assets: { id: number; name: string; size: number }[] }>();
    const asset = release.assets.find(a => a.name === 'ai-life-agent.apk');
    if (!asset) return c.redirect(source, 302);
    const upstream = await fetch(releases + '/assets/' + asset.id, {
      headers: { ...headersGit, Accept: 'application/octet-stream' },
      redirect: 'follow',
    });
    if (upstream.status !== 200 || !upstream.body || !/^application\/(octet-stream|vnd\.android\.package-archive)/i.test(upstream.headers.get('content-type') || '')) {
      return c.redirect(source, 302);
    }
    const headers = new Headers({
      'Content-Type': 'application/vnd.android.package-archive',
      'Content-Disposition': 'attachment; filename="ai-life-agent.apk"',
      'Cache-Control': 'public, max-age=86400, immutable',
      'X-Content-Type-Options': 'nosniff',
    });
    const length = upstream.headers.get('content-length');
    if (length && !upstream.headers.has('content-encoding')) headers.set('Content-Length', length);
    const result = new Response(upstream.body, { headers });
    c.executionCtx.waitUntil(caches.default.put(key, result.clone()).catch(() => undefined));
    return result;
  } catch {
    return c.redirect(source, 302);
  }
});

app.post('/api/auth/login', async (c) => {
  const clientKey = c.req.header('CF-Connecting-IP') || c.req.header('X-Forwarded-For') || 'local';
  const nowSec = Math.floor(Date.now() / 1000);

  // 登录防爆破限流检查（连续失败 5 次冷却 5 分钟）
  try {
    const rate = await c.env.DB.prepare(`SELECT fail_count, locked_until FROM login_rate_limits WHERE client_key = ?`)
      .bind(clientKey)
      .first<{ fail_count: number; locked_until: number }>();
    if (rate && rate.locked_until > nowSec) {
      const waitMin = Math.max(1, Math.ceil((rate.locked_until - nowSec) / 60));
      return c.json({ ok: false, message: `尝试次数过多，请 ${waitMin} 分钟后再试` }, 429);
    }
  } catch {
    // 兼容旧库未建表时平滑降级
  }

  const body = (await c.req.json().catch(() => ({}))) as { username?: string; password?: string };
  const username = String(body.username || '');
  const password = String(body.password || '');

  const check = verifyFixedCredentials(username, password, c.env);
  if (!check.ok || !check.signingKey) {
    try {
      const prev = await c.env.DB.prepare(`SELECT fail_count FROM login_rate_limits WHERE client_key = ?`)
        .bind(clientKey)
        .first<{ fail_count: number }>();
      const nextFails = (prev?.fail_count || 0) + 1;
      const lockedUntil = nextFails >= 5 ? nowSec + 300 : 0;
      await c.env.DB.prepare(
        `INSERT INTO login_rate_limits (client_key, fail_count, locked_until, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(client_key) DO UPDATE SET fail_count = excluded.fail_count, locked_until = excluded.locked_until, updated_at = excluded.updated_at`,
      )
        .bind(clientKey, nextFails >= 5 ? 0 : nextFails, lockedUntil, nowSec)
        .run();
    } catch {
      // 忽略限流写失败
    }
    return c.json({ ok: false, message: check.error || '账号或密码不正确' }, 401);
  }

  try {
    await c.env.DB.prepare(`DELETE FROM login_rate_limits WHERE client_key = ?`).bind(clientKey).run();
  } catch {
    // 忽略
  }

  await ensureCategoriesSeeded(c.env.DB);
  const token = await issueToken(username.trim(), check.signingKey, 30);
  return c.json({ ok: true, token, username: username.trim() });
});

// ==================== 鉴权中间件（支持滑动无感续期） ====================
app.use('/api/*', async (c, next) => {
  if (c.req.path === '/api/health' || c.req.path === '/api/auth/login' || c.req.path === '/api/app/version') {
    return next();
  }
  const secrets = resolveAuthSecrets(c.env);
  if (!secrets.ok) {
    return c.json({ ok: false, message: secrets.error }, 500);
  }

  const authHeader = c.req.header('Authorization') || '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  // 仅保留 Authorization Header 鉴权（彻底移除高风险全局 URL ?token= 泄露面）
  if (!bearerToken) {
    return c.json({ ok: false, message: '未登录，请先登录' }, 401);
  }

  const verified = await verifyToken(bearerToken, secrets.signingKey);
  if (!verified) {
    return c.json({ ok: false, message: '登录已过期，请重新登录' }, 401);
  }

  await ensureCategoriesSeeded(c.env.DB);
  await next();

  // 活跃用户剩余有效期不足 15 天时通过响应头无感签发新 Token
  if (shouldRenewToken(verified.exp)) {
    const renewed = await issueToken(verified.sub, secrets.signingKey, 30);
    c.header('X-Renewed-Token', renewed);
  }
});

app.get('/api/auth/me', (c) => {
  return c.json({ ok: true, username: c.env.ADMIN_USERNAME || 'admin' });
});

app.get('/api/personal', async c => {
  const { style, focus, weekly, report, chat_prompt: chatPrompt, report_prompt: reportPrompt } = await loadPreferences(c.env.DB);
  return c.json({ ok: true, style, focus, chatPrompt, reportPrompt, weekly: Boolean(weekly), report: report ? JSON.parse(report) : null });
});

app.patch('/api/personal', async c => {
  const input = await c.req.json<Record<string, unknown>>().catch(() => null);
  if (!input || !await savePreferences(c.env.DB, input)) return c.json({ ok: false, message: '偏好设置无效' }, 400);
  return c.json({ ok: true });
});

app.delete('/api/personal', async c => {
  await c.env.DB.prepare('DELETE FROM personal_settings WHERE id=1').run();
  return c.json({ ok: true });
});

app.get('/api/baseline', async (c) => {
  const today = c.req.query('date') || getShanghaiYMD();
  const baseline = await getQuickTodayBaseline(c.env.DB, today);
  return c.json({ ok: true, baseline });
});

// ==================== 1. Agent 对话、请求查证与断点重试 ====================
app.post('/api/chat', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    image?: ChatImage;
    message?: string;
    requestId?: string;
    selectedDate?: string;
    source?: string;
    prefillType?: string;
    clientTime?: Partial<ClientTimeInfo>;
  };

  const photos = parsePhotos(body.image);
  if (!photos) return c.json({ ok: false, message: '图片格式无效或过大，请重新选择' }, 400);
  const message = String(body.message || '').trim() || (body.image ? '请识别这张图片' : '');
  if (!message) {
    return c.json({ ok: false, message: '请输入内容' }, 400);
  }

  const clientTime = normalizeClientTime(body.clientTime);
  const contextHint =
    body.selectedDate || body.source || body.prefillType
      ? { selectedDate: body.selectedDate, source: body.source, prefillType: body.prefillType }
      : undefined;

  try {
    const result = await runAgentTurn({
      env: c.env,
      image: photos[0], extraImages: photos.slice(1),
      userMessage: message,
      clientTime,
      requestId: body.requestId,
      contextHint,
      ctx: c.executionCtx,
    });
    if (result.toolCalls.some((t) => !t.startsWith('query_') && t !== 'search_records' && t !== 'get_analytics_snapshot')) {
      c.executionCtx.waitUntil(
        refreshAnalytics(c.env, { asOf: clientTime.date, mode: 'incremental', deferWindows: true }).catch(() => undefined),
      );
    }
    return c.json({ ok: true, ...result });
  } catch (err) {
    if (err instanceof RequestConflictError) {
      return c.json({ ok: false, errorCode: 'request_conflict', message: err.message }, 409);
    }
    const rawMsg = err instanceof Error ? err.message : '';
    c.executionCtx.waitUntil(
      logError(
        c.env.DB,
        'agent',
        'chat_turn_error',
        err,
        { messageLen: message.length, hasContext: Boolean(contextHint) },
        body.requestId || c.req.header('X-Request-Id') || null,
      ),
    );
    const friendly = rawMsg.includes('拥挤') || rawMsg.includes('API Key') || rawMsg.includes('没听清')
      ? rawMsg
      : 'AI 响应有点慢或网络波动，请点重试。';
    return c.json({ ok: false, message: friendly }, 500);
  }
});

// SSE 流式对话接口：首字 ~0.8s 实时输出，工具执行完毕立即推送卡片，分析文字逐字吐出
app.post('/api/chat/stream', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    image?: ChatImage;
    message?: string;
    requestId?: string;
    selectedDate?: string;
    source?: string;
    prefillType?: string;
    clientTime?: Partial<ClientTimeInfo>;
  };

  const photos = parsePhotos(body.image);
  if (!photos) return c.json({ ok: false, message: '图片格式无效或过大，请重新选择' }, 400);
  const message = String(body.message || '').trim() || (body.image ? '请识别这张图片' : '');
  if (!message) {
    return c.json({ ok: false, message: '请输入内容' }, 400);
  }

  const clientTime = normalizeClientTime(body.clientTime);
  const contextHint =
    body.selectedDate || body.source || body.prefillType
      ? { selectedDate: body.selectedDate, source: body.source, prefillType: body.prefillType }
      : undefined;

  const encoder = new TextEncoder();
  const renewedToken = c.res.headers.get('X-Renewed-Token');

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const sendEvent = (payload: Record<string, unknown>) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
        } catch {
          closed = true;
        }
      };

      const task = (async () => {
        try {
          const result = await runAgentTurn({
            env: c.env,
            image: photos[0], extraImages: photos.slice(1),
            userMessage: message,
            clientTime,
            requestId: body.requestId,
            contextHint,
            ctx: c.executionCtx,
            onEvent: (ev) => {
              if (ev.type === 'done') return; // 末尾统一携带 ok:true + 完整响应
              sendEvent(ev as Record<string, unknown>);
            },
          });
          if (result.toolCalls.some((t) => !t.startsWith('query_') && t !== 'search_records' && t !== 'get_analytics_snapshot')) {
            c.executionCtx.waitUntil(
              refreshAnalytics(c.env, { asOf: clientTime.date, mode: 'incremental', deferWindows: true }).catch(() => undefined),
            );
          }
          sendEvent({ type: 'done', data: { ok: true, ...result } });
        } catch (err) {
          if (err instanceof RequestConflictError) {
            sendEvent({ type: 'error', status: 409, message: err.message });
          } else {
            const rawMsg = err instanceof Error ? err.message : '';
            c.executionCtx.waitUntil(
              logError(
                c.env.DB,
                'agent',
                'chat_stream_error',
                err,
                { messageLen: message.length, hasContext: Boolean(contextHint) },
                body.requestId || c.req.header('X-Request-Id') || null,
              ),
            );
            const friendly = rawMsg.includes('拥挤') || rawMsg.includes('API Key') || rawMsg.includes('没听清')
              ? rawMsg
              : 'AI 响应有点慢或网络波动，请点重试。';
            sendEvent({ type: 'error', status: 500, message: friendly });
          }
        } finally {
          if (!closed) {
            closed = true;
            try {
              controller.close();
            } catch {
              // ignore
            }
          }
        }
      })();

      c.executionCtx.waitUntil(task);
    },
  });

  const headers: Record<string, string> = {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  };
  if (renewedToken) headers['X-Renewed-Token'] = renewedToken;
  return new Response(stream, { status: 200, headers });
});

app.get('/api/requests/:requestId', async (c) => {
  const requestId = c.req.param('requestId');
  const status = await getRequestStatus(c.env, requestId);
  if (!status) return c.json({ ok: false, message: '请求记录不存在' }, 404);
  return c.json({ ok: true, ...status });
});

// ==================== 1.1 对话回溯（预览 + 执行撤销并回显原消息） ====================
app.post('/api/chat/rollback/preview', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { messageId?: number };
  const messageId = Number(body.messageId || 0);
  if (!Number.isFinite(messageId) || messageId <= 0) {
    return c.json({ ok: false, message: '消息编号无效' }, 400);
  }
  const res = await previewRollback(c.env.DB, messageId);
  if (!res.ok) return c.json({ ok: false, message: res.message }, (res.status || 400) as 400 | 404);
  return c.json(res);
});

app.post('/api/chat/rollback', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { messageId?: number; today?: string };
  const messageId = Number(body.messageId || 0);
  if (!Number.isFinite(messageId) || messageId <= 0) {
    return c.json({ ok: false, message: '消息编号无效' }, 400);
  }
  const res = await executeRollback(c.env.DB, messageId);
  if (!res.ok) return c.json({ ok: false, message: res.message }, (res.status || 400) as 400 | 404);
  const asOf = body.today && /^\d{4}-\d{2}-\d{2}$/.test(body.today) ? body.today : getShanghaiYMD();
  c.executionCtx.waitUntil(
    refreshAnalytics(c.env, { asOf, mode: 'incremental' }).catch(() => undefined),
  );
  return c.json(res);
});

app.post('/api/requests/:requestId/retry', async (c) => {
  const requestId = c.req.param('requestId');
  const body = (await c.req.json().catch(() => ({}))) as {
    actionIds?: string[];
    clientTime?: Partial<ClientTimeInfo>;
  };
  const clientTime = normalizeClientTime(body.clientTime);
  const res = await retryRequestActions(c.env, requestId, clientTime, body.actionIds);
  if (!res) return c.json({ ok: false, message: '请求记录不存在' }, 404);
  if (res.toolCalls.some((t) => !t.startsWith('query_') && t !== 'search_records' && t !== 'get_analytics_snapshot')) {
    scheduleAnalyticsRefresh(c, clientTime.date);
  }
  return c.json({ ok: true, ...res });
});

// ==================== 1.5 只读预计算分析快照接口（W01–W06） ====================
app.post('/api/analytics/query', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    domain?: AnalyticsDomain;
    period?: string;
    asOf?: string;
    startDate?: string;
    endDate?: string;
    flowType?: 'expense' | 'income' | 'all';
    majorCategory?: string | null;
    minorCategory?: string | null;
    taskId?: number | null;
    compareMode?: string;
    minRevision?: number;
    snapshotId?: string;
  };
  const res = await readAnalyticsSnapshot(c.env.DB, {
    domain: (body.domain || 'bill') as AnalyticsDomain,
    period: String(body.period || 'mtd'),
    asOf: String(body.asOf || getShanghaiYMD()),
    startDate: body.startDate,
    endDate: body.endDate,
    flowType: body.flowType,
    majorCategory: body.majorCategory,
    minorCategory: body.minorCategory,
    taskId: body.taskId,
    compareMode: body.compareMode,
    minRevision: body.minRevision,
    snapshotId: body.snapshotId,
  });
  if (res.httpStatus === 202 && !body.snapshotId) {
    // 读路径仍 100% 严格只读（满足 W01），延后到异步微任务消费刚入队的 bi_job
    c.executionCtx.waitUntil(
      Promise.resolve()
        .then(() => processPendingBiJobs(c.env, 3))
        .catch(() => undefined),
    );
  }
  return c.json(res.body, res.httpStatus);
});

app.post('/api/analytics/refresh', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    asOf?: string;
    mode?: 'rebuild' | 'incremental';
  };
  const result = await refreshAnalytics(c.env, {
    asOf: body.asOf && /^\d{4}-\d{2}-\d{2}$/.test(body.asOf) ? body.asOf : getShanghaiYMD(),
    mode: body.mode === 'incremental' ? 'incremental' : 'rebuild',
  });
  return c.json({ ok: true, ...result });
});

app.get('/api/chat/preview/:id', async c => {
  c.header('Cache-Control', 'private, no-store');
  const id = Number(c.req.param('id'));
  if (!Number.isSafeInteger(id) || id < 1) return c.notFound();
  const row = await c.env.DB.prepare('SELECT preview, expires_at FROM chat_previews WHERE message_id=? AND expires_at>?')
    .bind(id, Date.now()).first<{preview:string; expires_at:number}>();
  const previews: string[] = !row ? [] : row.preview.startsWith('[') ? JSON.parse(row.preview) : [row.preview];
  return c.json({ ok:true, preview: previews[0] || null, previews, ttl: row ? row.expires_at - Date.now() : 0 });
});

app.get('/api/chat/history', async (c) => {
  const limit = Math.min(80, Math.max(10, Number(c.req.query('limit') || 30)));
  const beforeId = Number(c.req.query('beforeId') || 0);

  const sql =
    beforeId > 0
      ? `SELECT id, session_date, role, content, cards_json, created_at, request_id FROM chat_messages WHERE id < ? ORDER BY id DESC LIMIT ?`
      : `SELECT id, session_date, role, content, cards_json, created_at, request_id FROM chat_messages ORDER BY id DESC LIMIT ?`;

  const stmt = beforeId > 0 ? c.env.DB.prepare(sql).bind(beforeId, limit + 1) : c.env.DB.prepare(sql).bind(limit + 1);
  const res = await stmt.all<{
    id: number;
    session_date: string;
    request_id: string | null;
    role: string;
    content: string;
    cards_json: string;
    created_at: string;
  }>();

  const rows = res.results || [];
  const hasMore = rows.length > limit;
  const sliced = (hasMore ? rows.slice(0, limit) : rows).reverse();

  const messages = sliced.map((m, index) => ({
    id: m.id,
    sessionDate: m.session_date,
    isWeekly: m.request_id?.startsWith('weekly-review:') || undefined,
    role: m.role,
    content: m.role === 'assistant' && sliced[index - 1]?.content.startsWith('🖼️ ') &&
      m.cards_json === '[]' && toolJson(m.content)
      ? '这次只生成了操作描述，未收到工具回执。请核对记录后再操作。' : m.content,
    cards: (() => {
      try {
        return JSON.parse(m.cards_json || '[]');
      } catch {
        return [];
      }
    })(),
    createdAt: m.created_at,
  }));

  const today = c.req.query('date') || getShanghaiYMD();
  const baseline = await getQuickTodayBaseline(c.env.DB, today);

  return c.json({ ok: true, messages, hasMore, baseline });
});

// ==================== 2. 人工轻改、待办手勾、任务卡打卡与软删撤销 ====================
app.get('/api/meta/categories', async (c) => {
  const res = await c.env.DB.prepare(
    `SELECT flow_type, major_name, minor_name FROM categories WHERE is_active = 1 ORDER BY flow_type ASC, sort_order ASC, id ASC`,
  ).all<{ flow_type: 'expense' | 'income'; major_name: string; minor_name: string }>();
  return c.json({ ok: true, categories: res.results || [] });
});

app.patch('/api/bills/:id', async (c) => {
  const id = Number(c.req.param('id'));
  const body = (await c.req.json().catch(() => ({}))) as {
    flowType?: 'expense' | 'income';
    majorCategory?: string;
    minorCategory?: string;
    amount?: number;
    billDate?: string;
    note?: string;
    tags?: string | string[];
    expectedVersion?: number;
    actionId?: string;
  };

  const res = await updateBillRecord(c.env.DB, {
    id,
    actionId: body.actionId,
    expectedVersion: typeof body.expectedVersion === 'number' ? body.expectedVersion : undefined,
    flowType: body.flowType,
    majorCategory: body.majorCategory,
    minorCategory: body.minorCategory,
    amountRaw: body.amount,
    hasAmountField: body.amount !== undefined,
    billDate: body.billDate,
    note: body.note,
    tags: body.tags,
  });

  if (!res.ok) {
    const statusCode = (res.status || 400) as 400 | 404 | 409;
    return c.json(
      { ok: false, errorCode: res.errorCode, message: res.message, latest: res.latest },
      statusCode,
    );
  }

  const u = res.data!;
  if (u.diffOld.length > 0 && !res.replayed) {
    await recordNegativeFeedback({
      db: c.env.DB,
      entityType: 'bill',
      entityId: id,
      rawInput: u.source_text || u.note,
      aiOutput: u.diffOld.join(' '),
      userCorrected: u.diffNew.join(' '),
    });
  }
  scheduleAnalyticsRefresh(c);

  return c.json({
    ok: true,
    bill: {
      id: u.id,
      version: u.version,
      flow_type: u.flow_type,
      major_category: u.major_category,
      minor_category: u.minor_category,
      amount: u.amount,
      amount_fen: u.amount_fen,
      status: u.status,
      bill_date: u.bill_date,
      note: u.note,
      tags: u.tags,
    },
  });
});

app.delete('/api/bills/:id', async (c) => {
  const id = Number(c.req.param('id'));
  const existing = await c.env.DB.prepare(
    `SELECT bill_date, flow_type, major_category, minor_category FROM bills WHERE id = ? AND status != 'deleted'`,
  )
    .bind(id)
    .first<{ bill_date: string; flow_type: string; major_category: string; minor_category: string }>();
  if (existing) {
    await removeRecord(c.env.DB, 'bill', id, [existing.bill_date], { flowType: existing.flow_type, major: existing.major_category, minor: existing.minor_category });
    scheduleAnalyticsRefresh(c);
  }
  return c.json({ ok: true, id });
});

app.post('/api/todos/:id/set-status', async (c) => {
  const id = Number(c.req.param('id'));
  const body = (await c.req.json().catch(() => ({}))) as { completed?: boolean; actionId?: string };
  const res = await setTodoStatusRecord(c.env.DB, {
    id,
    completed: Boolean(body.completed),
    actionId: body.actionId,
  });
  if (!res.ok) return c.json({ ok: false, message: res.message }, (res.status || 404) as 400 | 404);
  if (!res.replayed) scheduleAnalyticsRefresh(c);
  return c.json({ ok: true, id, status: res.data!.status, version: res.data!.version });
});

app.patch('/api/todos/:id/toggle', async (c) => {
  const id = Number(c.req.param('id'));
  const existing = await c.env.DB.prepare(`SELECT id, status FROM todos WHERE id = ? AND is_deleted = 0`)
    .bind(id)
    .first<{ id: number; status: 'pending' | 'completed' }>();
  if (!existing) return c.json({ ok: false, message: '待办不存在' }, 404);

  const res = await setTodoStatusRecord(c.env.DB, {
    id,
    completed: existing.status !== 'completed',
  });
  if (!res.ok || !res.data) return c.json({ ok: false, message: res.message || '操作失败' }, 404);
  scheduleAnalyticsRefresh(c);
  return c.json({ ok: true, id, status: res.data.status });
});

app.post('/api/todos/postpone-overdue', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { today?: string; todoId?: number };
  const today = body.today && /^\d{4}-\d{2}-\d{2}$/.test(body.today) ? body.today : getShanghaiYMD();

  if (body.todoId) {
    const row = await c.env.DB.prepare(
      `SELECT id, todo_date, original_date FROM todos WHERE id = ? AND is_deleted = 0`,
    )
      .bind(Number(body.todoId))
      .first<{ id: number; todo_date: string; original_date: string }>();
    if (row) {
      await c.env.DB.batch([
        c.env.DB.prepare(
          `UPDATE todos SET todo_date = ?, original_date = CASE WHEN original_date = '' THEN todo_date ELSE original_date END, postpone_count = postpone_count + 1, version = version + 1, updated_at = datetime('now') WHERE id = ? AND is_deleted = 0`,
        ).bind(today, row.id),
        c.env.DB.prepare(
          `INSERT INTO todo_events (todo_id, event_type, from_date, to_date, event_date) VALUES (?, 'rescheduled', ?, ?, ?)`,
        ).bind(row.id, row.todo_date, today, today),
        buildChangeLogStmt(c.env.DB, {
          domain: 'todo',
          entityType: 'todo',
          entityId: row.id,
          op: 'postpone',
          affectedDates: [row.original_date || row.todo_date, row.todo_date, today],
        }),
      ]);
      scheduleAnalyticsRefresh(c, today);
      return c.json({ ok: true, postponedCount: 1 });
    }
    return c.json({ ok: true, postponedCount: 0 });
  }

  const overdueRows = (
    await c.env.DB.prepare(
      `SELECT id, todo_date, original_date FROM todos WHERE is_deleted = 0 AND status = 'pending' AND todo_date < ?`,
    )
      .bind(today)
      .all<{ id: number; todo_date: string; original_date: string }>()
  ).results || [];

  if (overdueRows.length === 0) {
    return c.json({ ok: true, postponedCount: 0 });
  }

  const batchStmts: D1PreparedStatement[] = [];
  const affectedDates = new Set<string>([today]);
  for (const r of overdueRows) {
    affectedDates.add(r.original_date || r.todo_date);
    affectedDates.add(r.todo_date);
    batchStmts.push(
      c.env.DB.prepare(
        `UPDATE todos SET todo_date = ?, original_date = CASE WHEN original_date = '' THEN todo_date ELSE original_date END, postpone_count = postpone_count + 1, version = version + 1, updated_at = datetime('now') WHERE id = ?`,
      ).bind(today, r.id),
      c.env.DB.prepare(
        `INSERT INTO todo_events (todo_id, event_type, from_date, to_date, event_date) VALUES (?, 'rescheduled', ?, ?, ?)`,
      ).bind(r.id, r.todo_date, today, today),
    );
  }
  batchStmts.push(
    buildChangeLogStmt(c.env.DB, {
      domain: 'todo',
      entityType: 'todo',
      entityId: null,
      op: 'postpone_batch',
      affectedDates: Array.from(affectedDates),
    }),
  );
  await c.env.DB.batch(batchStmts);
  scheduleAnalyticsRefresh(c, today);

  return c.json({ ok: true, postponedCount: overdueRows.length });
});

app.patch('/api/todos/:id', async (c) => {
  const id = Number(c.req.param('id'));
  const body = (await c.req.json().catch(() => ({}))) as {
    title?: string;
    todoDate?: string;
    remindTime?: string | null;
    reminderStatus?: 'none' | 'pending' | 'done';
    tags?: string | string[];
  };
  if (body.title !== undefined && !String(body.title).trim()) {
    return c.json({ ok: false, message: '待办内容不能为空' }, 400);
  }
  const existing = await c.env.DB.prepare(
    `SELECT id, title, todo_date, original_date, remind_at, reminder_status, tags, raw_input, created_at FROM todos WHERE id = ? AND is_deleted = 0`,
  )
    .bind(id)
    .first<{
      id: number;
      title: string;
      todo_date: string;
      original_date: string;
      remind_at: string | null;
      reminder_status: 'none' | 'pending' | 'done';
      tags: string;
      raw_input: string;
      created_at: string;
    }>();
  if (!existing) return c.json({ ok: false, message: '待办不存在' }, 404);

  const nextTitle = body.title !== undefined ? String(body.title).trim() : existing.title;
  const nextDate = body.todoDate && /^\d{4}-\d{2}-\d{2}$/.test(body.todoDate) ? body.todoDate : existing.todo_date;
  const nextTags = body.tags !== undefined ? normalizeTags(body.tags) : existing.tags || '';

  let nextRemindAt: string | null = existing.remind_at;
  let nextReminderStatus: 'none' | 'pending' | 'done' = existing.reminder_status || 'none';
  if (body.remindTime === null || body.remindTime === '') {
    nextRemindAt = null;
    nextReminderStatus = 'none';
  } else if (typeof body.remindTime === 'string' && /^\d{2}:\d{2}$/.test(body.remindTime)) {
    nextRemindAt = `${nextDate} ${body.remindTime}`;
    const nowKey = `${getShanghaiYMD()} ${getShanghaiHM()}`;
    nextReminderStatus =
      body.reminderStatus ||
      (nextRemindAt !== existing.remind_at && nextRemindAt > nowKey ? 'pending' : existing.reminder_status === 'done' ? 'done' : 'pending');
  } else if (existing.remind_at && nextDate !== existing.todo_date) {
    const tPart = existing.remind_at.split(' ')[1] || '09:00';
    nextRemindAt = `${nextDate} ${tPart}`;
    nextReminderStatus = body.reminderStatus || 'pending';
  } else if (body.reminderStatus) {
    nextReminderStatus = nextRemindAt ? body.reminderStatus : 'none';
  }

  await saveTodoEdit(c.env.DB, id, existing, nextTitle, nextDate, nextRemindAt, nextReminderStatus, getShanghaiYMD(), nextTags);

  const today = getShanghaiYMD();
  const isNormalPostpone = existing.todo_date < today && nextDate >= today && nextTitle === existing.title;
  if (!isNormalPostpone && (nextTitle !== existing.title || nextDate !== existing.todo_date)) {
    await recordNegativeFeedback({
      db: c.env.DB,
      entityType: 'todo',
      entityId: id,
      rawInput: existing.raw_input || existing.title,
      aiOutput: `${existing.todo_date} ${existing.title}`,
      userCorrected: `${nextDate} ${nextTitle}`,
      createdAtUtc: existing.created_at,
    });
  }
  scheduleAnalyticsRefresh(c, today);

  return c.json({ ok: true, id, tags: nextTags, remindAt: nextRemindAt, reminderStatus: nextReminderStatus });
});

app.delete('/api/todos/:id', async (c) => {
  const id = Number(c.req.param('id'));
  const existing = await c.env.DB.prepare(
    `SELECT todo_date, original_date FROM todos WHERE id = ? AND is_deleted = 0`,
  )
    .bind(id)
    .first<{ todo_date: string; original_date: string }>();
  if (existing) {
    await removeRecord(c.env.DB, 'todo', id, [existing.original_date || existing.todo_date, existing.todo_date]);
    scheduleAnalyticsRefresh(c);
  }
  return c.json({ ok: true, id });
});

app.patch('/api/notes/:id', async (c) => {
  const id = Number(c.req.param('id'));
  const body = (await c.req.json().catch(() => ({}))) as {
    content?: string;
    targetDate?: string;
    noteType?: 'note' | 'reminder';
    remindTime?: string;
    reminderStatus?: 'none' | 'pending' | 'done';
    tags?: string | string[];
  };
  if (body.content !== undefined && !String(body.content).trim()) {
    return c.json({ ok: false, message: '记录内容不能为空' }, 400);
  }

  const existing = await c.env.DB.prepare(
    `SELECT id, note_type, target_date, remind_at, content, tags, raw_input, reminder_status, created_at FROM notes WHERE id = ? AND is_deleted = 0`,
  )
    .bind(id)
    .first<{
      id: number;
      note_type: 'note' | 'reminder';
      target_date: string;
      remind_at: string | null;
      content: string;
      tags: string;
      raw_input: string;
      reminder_status: 'none' | 'pending' | 'done';
      created_at: string;
    }>();

  if (!existing) return c.json({ ok: false, message: '记录不存在' }, 404);

  const nextContent = body.content !== undefined ? String(body.content).trim() : existing.content;
  const nextDate = body.targetDate && /^\d{4}-\d{2}-\d{2}$/.test(body.targetDate) ? body.targetDate : existing.target_date;
  const nextTags = body.tags !== undefined ? normalizeTags(body.tags) : existing.tags || '';

  await saveNoteEdit(c.env.DB, id, existing.target_date, nextDate, nextContent, nextTags);

  const nextType = 'note';
  const nextRemindAt = null;
  const nextStatus = 'none';

  if (nextType !== existing.note_type || nextDate !== existing.target_date || nextRemindAt !== existing.remind_at || nextContent !== existing.content) {
    await recordNegativeFeedback({
      db: c.env.DB,
      entityType: 'note',
      entityId: id,
      rawInput: existing.raw_input || existing.content,
      aiOutput: `${existing.note_type} ${existing.remind_at || existing.target_date} ${existing.content}`,
      userCorrected: `${nextType} ${nextRemindAt || nextDate} ${nextContent}`,
      createdAtUtc: existing.created_at,
    });
  }
  scheduleAnalyticsRefresh(c);

  return c.json({ ok: true, id, tags: nextTags });
});

app.delete('/api/notes/:id', async (c) => {
  const id = Number(c.req.param('id'));
  const existing = await c.env.DB.prepare(`SELECT target_date FROM notes WHERE id = ? AND is_deleted = 0`)
    .bind(id)
    .first<{ target_date: string }>();
  if (existing) {
    await removeRecord(c.env.DB, 'note', id, [existing.target_date]);
    scheduleAnalyticsRefresh(c);
  }
  return c.json({ ok: true, id });
});

// ==================== 任务卡轻操作：手动打卡 / 补卡 / 撤卡 / 编辑 / 归档 / 删除 ====================
app.post('/api/task-cards/:id/checkins', async (c) => {
  const cardId = Number(c.req.param('id'));
  const body = await c.req.json<{date?: string; note?: string; actionId?: string; expectedDone?:number; extra?: boolean}>().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body) || !Number.isSafeInteger(cardId) || (body.date !== undefined && typeof body.date !== 'string') ||
      (body.expectedDone !== undefined && (!Number.isSafeInteger(body.expectedDone) || body.expectedDone < 0)) ||
      (body.actionId !== undefined && (typeof body.actionId !== 'string' || !body.actionId || body.actionId.length > 180))) {
    return c.json({ok:false,message:'打卡请求无效'},400);
  }
  const checkinDate = body.date ?? getShanghaiYMD();
  const note = String(body.note || '').trim().slice(0,120);
  const actionId = body.actionId || crypto.randomUUID();
  const started = Date.now();
  const res = await checkinTaskCardRecord(c.env.DB, {
    taskCardId: cardId,
    checkinDate,
    today: getShanghaiYMD(),
    note, actionId, expectedDone: body.expectedDone, extra: body.extra === true,
  });
  c.executionCtx.waitUntil(logEvent(c.env.DB, {
    source:'api', event:'task_checkin', level:res.ok ? 'info' : 'warn',
    message:res.errorCode || (res.replayed ? 'replayed' : 'saved'), requestId:actionId,
    durationMs:Date.now()-started,
    context:{cardId,checkinDate,expectedDone:body.expectedDone,extra:body.extra,
      previous:res.data && !res.replayed ? res.data.done-1 : undefined, ...res.data},
  }).catch(() => undefined));
  if (!res.ok || !res.data) {
    return c.json({ ok: false, errorCode: res.errorCode, message: res.message }, (res.status || 400) as 400 | 404);
  }

  if (!res.replayed) scheduleAnalyticsRefresh(c);
  return c.json({
    ok: true,
    requestId: actionId, checkinDate, cycleKey: res.data.cycleKey,
    replayed: Boolean(res.replayed),
    checkinId: res.data.checkinId,
    done: res.data.done,
    target: res.data.target,
    achieved: res.data.achieved,
  });
});

app.delete('/api/task-cards/:id/checkins/:checkinId', async (c) => {
  const cardId = Number(c.req.param('id'));
  const checkinId = Number(c.req.param('checkinId'));
  if (await undoTaskCheckin(c.env.DB,cardId,checkinId)) scheduleAnalyticsRefresh(c);
  return c.json({ ok: true });
});

app.patch('/api/task-cards/:id', async (c) => {
  const id = Number(c.req.param('id'));
  const body = (await c.req.json().catch(() => ({}))) as {
    name?: string;
    description?: string;
    cycleType?: 'daily' | 'weekly' | 'monthly';
    targetCount?: number;
    status?: 'active' | 'archived';
    startDate?: string | null;
    endDate?: string | null;
    tags?: string | string[];
    expectedVersion?: number;
    actionId?: string;
  };
  if (body.name !== undefined && !String(body.name).trim()) {
    return c.json({ ok: false, message: '任务名称不能为空' }, 400);
  }
  const res = await updateTaskCardRecord(c.env.DB, {
    id,
    actionId: body.actionId,
    expectedVersion: typeof body.expectedVersion === 'number' ? body.expectedVersion : undefined,
    today: getShanghaiYMD(),
    name: body.name,
    description: body.description,
    cycleType: body.cycleType,
    targetCount: body.targetCount,
    status: body.status,
    startDate: body.startDate,
    endDate: body.endDate,
    tags: body.tags,
  });
  if (!res.ok || !res.data) {
    return c.json(
      { ok: false, errorCode: res.errorCode, message: res.message, latest: res.latest },
      (res.status || 400) as 400 | 404 | 409,
    );
  }
  scheduleAnalyticsRefresh(c);
  return c.json({
    ok: true,
    id,
    tags: res.data.tags,
    version: res.data.version,
    effectiveFrom: res.data.effectiveFrom,
    startDate: res.data.start_date,
    endDate: res.data.end_date,
  });
});

app.delete('/api/task-cards/:id', async (c) => {
  const id = Number(c.req.param('id'));
  await softDeleteTaskCard(c.env.DB, id);
  scheduleAnalyticsRefresh(c);
  return c.json({ ok: true, id });
});

// ==================== 软删 5 秒撤销恢复接口 ====================
app.post('/api/restore/:entity/:id', async (c) => {
  const entity = c.req.param('entity');
  const id = Number(c.req.param('id'));
  if (entity === 'bill') {
    const row = await c.env.DB.prepare(`SELECT bill_date, flow_type, major_category, minor_category FROM bills WHERE id = ?`)
      .bind(id)
      .first<{ bill_date: string; flow_type: string; major_category: string; minor_category: string }>();
    if (row) {
      await c.env.DB.batch([
        c.env.DB.prepare(
          `UPDATE bills SET status = CASE WHEN amount IS NULL THEN 'pending_amount' ELSE 'confirmed' END, version = version + 1, updated_at = datetime('now') WHERE id = ?`,
        ).bind(id),
        buildChangeLogStmt(c.env.DB, {
          domain: 'bill',
          entityType: 'bill',
          entityId: id,
          op: 'restore',
          affectedDates: [row.bill_date],
          affectedDims: { flowType: row.flow_type, major: row.major_category, minor: row.minor_category },
        }),
      ]);
      scheduleAnalyticsRefresh(c);
    }
    return c.json({ ok: true });
  }
  if (entity === 'todo') {
    const row = await c.env.DB.prepare(`SELECT todo_date, original_date FROM todos WHERE id = ?`)
      .bind(id)
      .first<{ todo_date: string; original_date: string }>();
    if (row) {
      await c.env.DB.batch([
        c.env.DB.prepare(`UPDATE todos SET is_deleted = 0, version = version + 1, updated_at = datetime('now') WHERE id = ?`).bind(id),
        buildChangeLogStmt(c.env.DB, {
          domain: 'todo',
          entityType: 'todo',
          entityId: id,
          op: 'restore',
          affectedDates: [row.original_date || row.todo_date, row.todo_date],
        }),
      ]);
      scheduleAnalyticsRefresh(c);
    }
    return c.json({ ok: true });
  }
  if (entity === 'note') {
    const row = await c.env.DB.prepare(`SELECT target_date FROM notes WHERE id = ?`)
      .bind(id)
      .first<{ target_date: string }>();
    if (row) {
      await c.env.DB.batch([
        c.env.DB.prepare(`UPDATE notes SET is_deleted = 0, version = version + 1, updated_at = datetime('now') WHERE id = ?`).bind(id),
        buildChangeLogStmt(c.env.DB, {
          domain: 'note',
          entityType: 'note',
          entityId: id,
          op: 'restore',
          affectedDates: [row.target_date],
        }),
      ]);
      scheduleAnalyticsRefresh(c);
    }
    return c.json({ ok: true });
  }
  if (entity === 'task') {
    await restoreTaskCard(c.env.DB, id);
    scheduleAnalyticsRefresh(c);
    return c.json({ ok: true });
  }
  return c.json({ ok: false, message: '不支持的恢复类型' }, 400);
});

// ==================== 3. 到期提醒拉取 & 确定性快捷操作（已迁移至待办 todos 表！） ====================
app.get('/api/reminders/due', async (c) => {
  const today = c.req.query('date') || getShanghaiYMD();
  const nowHm = c.req.query('time') || getShanghaiHM();
  const currentKey = `${today} ${nowHm}`;

  const [dueRes, upcomingRes] = await Promise.all([
    c.env.DB.prepare(
      `SELECT id, todo_date AS target_date, remind_at, title AS content, reminder_status
       FROM todos
       WHERE is_deleted = 0
         AND remind_at IS NOT NULL
         AND reminder_status = 'pending'
         AND (todo_date < ? OR (todo_date = ? AND remind_at <= ?))
       ORDER BY todo_date ASC, remind_at ASC`,
    )
      .bind(today, today, currentKey)
      .all(),
    c.env.DB.prepare(
      `SELECT id, todo_date AS target_date, remind_at, title AS content, reminder_status
       FROM todos
       WHERE is_deleted = 0
         AND remind_at IS NOT NULL
         AND reminder_status = 'pending'
         AND todo_date >= ?
       ORDER BY todo_date ASC, remind_at ASC LIMIT 20`,
    )
      .bind(today)
      .all(),
  ]);

  return c.json({
    ok: true,
    reminders: dueRes.results || [],
    upcomingReminders: upcomingRes.results || [],
  });
});

app.post('/api/reminders/:id/action', async (c) => {
  const id = Number(c.req.param('id'));
  const body = (await c.req.json().catch(() => ({}))) as {
    action?: 'done' | 'convert_to_todo' | 'snooze_tomorrow' | 'snooze_1h';
    today?: string;
    time?: string;
  };
  const action = body.action || 'done';
  const today = body.today && /^\d{4}-\d{2}-\d{2}$/.test(body.today) ? body.today : getShanghaiYMD();

  const existing = await c.env.DB.prepare(
    `SELECT id, todo_date, remind_at, title FROM todos WHERE id = ? AND is_deleted = 0`,
  )
    .bind(id)
    .first<{ id: number; todo_date: string; remind_at: string | null; title: string }>();

  if (!existing) return c.json({ ok: false, message: '提醒待办不存在' }, 404);

  if (action === 'done') {
    await c.env.DB.batch([
      c.env.DB.prepare(
        `UPDATE todos SET reminder_status = 'done', status = 'completed', completed_at = ?, version = version + 1, updated_at = datetime('now') WHERE id = ?`,
      ).bind(getShanghaiDateTime(), id),
      c.env.DB.prepare(
        `INSERT INTO todo_events (todo_id, event_type, from_date, to_date, event_date) VALUES (?, 'completed', ?, ?, ?)`,
      ).bind(id, existing.todo_date, existing.todo_date, today),
      buildChangeLogStmt(c.env.DB, {
        domain: 'todo',
        entityType: 'todo',
        entityId: id,
        op: 'reminder_done',
        affectedDates: [existing.todo_date, today],
      }),
    ]);
    scheduleAnalyticsRefresh(c, today);
    return c.json({ ok: true, message: '已确认并完成该待办' });
  }

  if (action === 'convert_to_todo') {
    await c.env.DB.batch([
      c.env.DB.prepare(
        `UPDATE todos SET reminder_status = 'done', todo_date = ?, original_date = CASE WHEN original_date = '' THEN todo_date ELSE original_date END, status = 'pending', version = version + 1, updated_at = datetime('now') WHERE id = ?`,
      ).bind(today, id),
      buildChangeLogStmt(c.env.DB, {
        domain: 'todo',
        entityType: 'todo',
        entityId: id,
        op: 'reminder_to_todo',
        affectedDates: [existing.todo_date, today],
      }),
    ]);
    scheduleAnalyticsRefresh(c, today);
    return c.json({ ok: true, message: '已留在今日待办清单' });
  }

  if (action === 'snooze_1h') {
    const plus1h = getShanghaiDateTime(Date.now() + 3600_000);
    const nextDate = plus1h.slice(0, 10);
    const movedDay = nextDate > existing.todo_date ? 1 : 0;
    await c.env.DB.batch([
      c.env.DB.prepare(
        `UPDATE todos SET todo_date = ?, original_date = CASE WHEN original_date = '' THEN todo_date ELSE original_date END, remind_at = ?, reminder_status = 'pending', postpone_count = postpone_count + ?, version = version + 1, updated_at = datetime('now') WHERE id = ?`,
      ).bind(nextDate, plus1h, movedDay, id),
      buildChangeLogStmt(c.env.DB, {
        domain: 'todo',
        entityType: 'todo',
        entityId: id,
        op: 'reminder_snooze_1h',
        affectedDates: [existing.todo_date, nextDate],
      }),
    ]);
    scheduleAnalyticsRefresh(c, today);
    return c.json({ ok: true, message: `已推迟至 ${plus1h.slice(11)}` });
  }

  // snooze_tomorrow
  const nextDate = addDays(today, 1);
  const timePart = existing.remind_at?.split(' ')[1] || '09:00';
  const nextRemindAt = `${nextDate} ${timePart}`;
  await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE todos SET todo_date = ?, original_date = CASE WHEN original_date = '' THEN todo_date ELSE original_date END, remind_at = ?, reminder_status = 'pending', postpone_count = postpone_count + 1, version = version + 1, updated_at = datetime('now') WHERE id = ?`,
    ).bind(nextDate, nextRemindAt, id),
    c.env.DB.prepare(
      `INSERT INTO todo_events (todo_id, event_type, from_date, to_date, event_date) VALUES (?, 'rescheduled', ?, ?, ?)`,
    ).bind(id, existing.todo_date, nextDate, today),
    buildChangeLogStmt(c.env.DB, {
      domain: 'todo',
      entityType: 'todo',
      entityId: id,
      op: 'reminder_snooze_tomorrow',
      affectedDates: [existing.todo_date, nextDate],
    }),
  ]);
  scheduleAnalyticsRefresh(c, today);
  return c.json({ ok: true, message: `已推迟至明天 ${timePart}` });
});

// ==================== 4. 日程视图 & 四板块看板（消除 -31 硬编码 Bug！） ====================
app.get('/api/views/schedule', async (c) => {
  const today = c.req.query('today') || getShanghaiYMD();
  const selectedDate = c.req.query('date') || today;
  const cycleDate = c.req.query('cycleDate') || selectedDate;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cycleDate)) return c.json({ok:false,message:'日期无效'},400);
  const rawRange = (c.req.query('range') || 'day').toLowerCase();
  const range: 'day' | 'week' | 'month' =
    rawRange === 'week' ? 'week' : rawRange === 'month' ? 'month' : 'day';

  const bounds =
    range === 'week'
      ? getWeekBounds(selectedDate)
      : range === 'month'
        ? getMonthBounds(selectedDate)
        : { start: selectedDate, end: selectedDate };

  const [rangeTodosRes, overdueTodosRes, taskStats, notesRes, upcomingRes] = await Promise.all([
    c.env.DB.prepare(
      `SELECT id, title, todo_date, status, remind_at, reminder_status, tags, completed_at, created_at
       FROM todos WHERE is_deleted = 0 AND todo_date BETWEEN ? AND ?
       ORDER BY todo_date ASC, status DESC, id DESC`,
    )
      .bind(bounds.start, bounds.end)
      .all(),
    c.env.DB.prepare(
      `SELECT id, title, todo_date, status, remind_at, reminder_status, tags, completed_at, created_at
       FROM todos WHERE is_deleted = 0 AND status = 'pending' AND todo_date < ?
       ORDER BY todo_date ASC, id DESC`,
    )
      .bind(today)
      .all(),
    getTaskCardStats(c.env.DB, bounds.start, bounds.end, getShanghaiYMD(), cycleDate),
    range === 'day'
      ? c.env.DB.prepare(
          `SELECT id, note_type, target_date, remind_at, content, tags, reminder_status, created_at
           FROM notes WHERE is_deleted = 0 AND note_type = 'note'
           ORDER BY target_date DESC, id DESC LIMIT 100`,
        ).all()
      : c.env.DB.prepare(
          `SELECT id, note_type, target_date, remind_at, content, tags, reminder_status, created_at
           FROM notes WHERE is_deleted = 0 AND note_type = 'note' AND target_date BETWEEN ? AND ?
           ORDER BY target_date ASC, id DESC LIMIT 300`,
        )
          .bind(bounds.start, bounds.end)
          .all(),
    c.env.DB.prepare(
      `SELECT id, title, todo_date, status, remind_at, reminder_status, tags, completed_at, created_at
       FROM todos WHERE is_deleted = 0 AND remind_at IS NOT NULL AND reminder_status = 'pending'
       ORDER BY todo_date ASC, remind_at ASC LIMIT 20`,
    ).all(),
  ]);

  return c.json({
    ok: true,
    today,
    selectedDate, cycleDate,
    range,
    rangeStart: bounds.start,
    rangeEnd: bounds.end,
    todos: rangeTodosRes.results || [],
    overdueTodos: overdueTodosRes.results || [],
    taskCards: taskStats.cards,
    notes: notesRes.results || [],
    upcomingReminders: upcomingRes.results || [],
  });
});

app.get('/api/views/task-cards/:id', async (c) => {
  const id = Number(c.req.param('id'));
  const today = c.req.query('today') || getShanghaiYMD();
  const mb = getMonthBounds(today);
  const card = await c.env.DB.prepare(
    `SELECT id, name, description, cycle_type, target_count, status, start_date, end_date, final_rate, result_label, tags, created_at
     FROM task_cards WHERE id = ? AND is_deleted = 0`,
  )
    .bind(id)
    .first();

  if (!card) return c.json({ ok: false, message: '任务卡不存在' }, 404);

  const checkinsRes = await c.env.DB.prepare(
    `SELECT id, checkin_date, cycle_key, note, created_at,
       (unixepoch(created_at) - unixepoch(lag(created_at) OVER (PARTITION BY checkin_date ORDER BY id)) BETWEEN 0 AND 5) AS suspected
     FROM task_checkins WHERE task_card_id = ? AND is_deleted = 0
     ORDER BY checkin_date DESC, id DESC LIMIT 120`,
  )
    .bind(id)
    .all();

  const stats = await getTaskCardStats(c.env.DB, mb.start, mb.end, getShanghaiYMD(), today);
  const matchedStat = stats.cards.find((x) => x.id === id) || null;

  return c.json({ ok: true, card, cycleDate: today, stat: matchedStat, checkins: checkinsRes.results || [] });
});

app.get('/api/views/stats/bills', async (c) => {
  const today = c.req.query('today') || getShanghaiYMD();
  const period = c.req.query('period') || 'month';
  const flowType: 'expense' | 'income' = c.req.query('flowType') === 'income' ? 'income' : 'expense';
  const major = c.req.query('major') || undefined;
  const minor = c.req.query('minor') || undefined;
  const startParam = c.req.query('start') || undefined;
  const endParam = c.req.query('end') || undefined;

  const range = resolvePeriodRange(period, today, startParam, endParam);
  const otherFlow: 'expense' | 'income' = flowType === 'expense' ? 'income' : 'expense';
  const [stats, otherSumRow] = await Promise.all([
    getBillStats(c.env.DB, range.start, range.end, flowType, today, major, minor),
    c.env.DB.prepare(
      `SELECT COALESCE(SUM(amount), 0) AS total FROM bills WHERE status = 'confirmed' AND flow_type = ? AND bill_date >= ? AND bill_date <= ?`,
    )
      .bind(otherFlow, range.start, range.end)
      .first<{ total: number }>(),
  ]);

  return c.json({
    ok: true,
    periodLabel: range.label,
    otherFlowTotal: Math.round(Number(otherSumRow?.total || 0) * 100) / 100,
    ...stats,
  });
});

app.get('/api/views/stats/tasks', async (c) => {
  const today = c.req.query('today') || getShanghaiYMD();
  const period = c.req.query('period') || 'month';
  const startParam = c.req.query('start') || undefined;
  const endParam = c.req.query('end') || undefined;
  const range = resolvePeriodRange(period, today, startParam, endParam);
  const stats = await getTaskCardStats(c.env.DB, range.start, range.end, today);
  return c.json({ ok: true, periodLabel: range.label, ...stats });
});

app.get('/api/views/stats/todos', async (c) => {
  const today = c.req.query('today') || getShanghaiYMD();
  const period = c.req.query('period') || 'month';
  const startParam = c.req.query('start') || undefined;
  const endParam = c.req.query('end') || undefined;
  const range = resolvePeriodRange(period, today, startParam, endParam);
  const stats = await getTodoStats(c.env.DB, range.start, range.end);
  return c.json({ ok: true, periodLabel: range.label, ...stats });
});

app.get('/api/views/stats/notes', async (c) => {
  const today = c.req.query('today') || getShanghaiYMD();
  const period = c.req.query('period') || 'month';
  const startParam = c.req.query('start') || undefined;
  const endParam = c.req.query('end') || undefined;
  const range = resolvePeriodRange(period, today, startParam, endParam);
  const stats = await getNoteStats(c.env.DB, range.start, range.end);
  return c.json({ ok: true, periodLabel: range.label, ...stats });
});

// ==================== 5. 纯数据 Excel 报表直出（含全量备份支持） ====================
app.get('/api/reports/export', async (c) => {
  const today = c.req.query('today') || getShanghaiYMD();
  const domainRaw = c.req.query('domain') || 'all';
  const domain: ExportDomain =
    domainRaw === 'bill' || domainRaw === 'task' || domainRaw === 'todo' || domainRaw === 'note' ? domainRaw : 'all';
  const period = c.req.query('period') || 'month';
  const startParam = c.req.query('start') || undefined;
  const endParam = c.req.query('end') || undefined;

  const range =
    period === 'all_time'
      ? { start: '2020-01-01', end: '2099-12-31', label: '全量历史备份' }
      : resolvePeriodRange(period, today, startParam, endParam);

  const report = await generateDualSheetExcel({
    db: c.env.DB,
    domain,
    contentType: 'both',
    start: range.start,
    end: range.end,
    periodLabel: range.label,
    today,
  });

  const encodedName = encodeURIComponent(report.filename);
  return new Response(report.bytes, {
    status: 200,
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="report.xlsx"; filename*=UTF-8''${encodedName}`,
      'Content-Length': String(report.sizeBytes),
      'X-Export-Filename': encodedName,
    },
  });
});

app.get('/api/exports/:id/download', async (c) => {
  const id = c.req.param('id');
  const row = await c.env.DB.prepare(`SELECT filename, file_base64 FROM exports WHERE id = ?`)
    .bind(id)
    .first<{ filename: string; file_base64: string }>();

  if (!row) {
    return c.json({ ok: false, message: '文件不存在或已过期' }, 404);
  }

  const bytes = base64ToUint8Array(row.file_base64);
  const encodedName = encodeURIComponent(row.filename);

  return new Response(bytes, {
    status: 200,
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="report.xlsx"; filename*=UTF-8''${encodedName}`,
      'Content-Length': String(bytes.byteLength),
      'X-Export-Filename': encodedName,
    },
  });
});

// ==================== 6. 用户反馈后台查询与定期清理接口（供编程侧拉取与核销） ====================
app.get('/api/feedback', async (c) => {
  const statusParam = (c.req.query('status') || 'open').toLowerCase();
  const limitRaw = Number(c.req.query('limit') || 100);
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(1, limitRaw), 200) : 100;

  let res;
  if (statusParam === 'all') {
    res = await c.env.DB.prepare(
      `SELECT id, content, category, severity, page_context, raw_input, status, resolution_note, created_at, cleaned_at
       FROM user_feedback ORDER BY id DESC LIMIT ?`,
    )
      .bind(limit)
      .all();
  } else {
    const valid = statusParam === 'cleaned' || statusParam === 'resolved' ? statusParam : 'open';
    res = await c.env.DB.prepare(
      `SELECT id, content, category, severity, page_context, raw_input, status, resolution_note, created_at, cleaned_at
       FROM user_feedback WHERE status = ? ORDER BY id DESC LIMIT ?`,
    )
      .bind(valid, limit)
      .all();
  }

  const items = res.results || [];
  return c.json({ ok: true, count: items.length, items });
});

app.patch('/api/feedback/:id', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isFinite(id) || id <= 0) {
    return c.json({ ok: false, message: '反馈 ID 无效' }, 400);
  }
  const body = (await c.req.json().catch(() => ({}))) as {
    status?: 'open' | 'cleaned' | 'resolved';
    resolutionNote?: string;
  };
  const nextStatus =
    body.status === 'cleaned' || body.status === 'resolved' || body.status === 'open' ? body.status : undefined;

  const existing = await c.env.DB.prepare(
    `SELECT id, status, resolution_note FROM user_feedback WHERE id = ?`,
  )
    .bind(id)
    .first<{ id: number; status: string; resolution_note: string }>();

  if (!existing) {
    return c.json({ ok: false, message: '用户反馈不存在' }, 404);
  }

  const finalStatus = nextStatus || existing.status;
  const finalNote = body.resolutionNote !== undefined ? String(body.resolutionNote).slice(0, 500) : existing.resolution_note;

  await c.env.DB.prepare(
    `UPDATE user_feedback
     SET status = ?,
         resolution_note = ?,
         cleaned_at = CASE WHEN ? IN ('cleaned', 'resolved') THEN datetime('now') ELSE NULL END
     WHERE id = ?`,
  )
    .bind(finalStatus, finalNote, finalStatus, id)
    .run();

  return c.json({ ok: true, id, status: finalStatus, resolutionNote: finalNote });
});

app.delete('/api/feedback/:id', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isFinite(id) || id <= 0) {
    return c.json({ ok: false, message: '反馈 ID 无效' }, 400);
  }
  await c.env.DB.prepare(`DELETE FROM user_feedback WHERE id = ?`).bind(id).run();
  return c.json({ ok: true, id });
});

// ==================== 7. 全链路错误与运行日志接口（前端上报 / 后台排查 / 定期清理） ====================
app.post('/api/logs/client', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    entries?: Array<{
      level?: string;
      source?: string;
      event?: string;
      message?: string;
      stack?: string;
      requestId?: string;
      durationMs?: number;
      context?: Record<string, unknown>;
    }>;
  };
  const entries = Array.isArray(body.entries) ? body.entries.slice(0, 20) : [];
  if (entries.length === 0) return c.json({ ok: true, accepted: 0 });

  for (const e of entries) {
    const level = e.level === 'error' || e.level === 'warn' ? e.level : 'info';
    const source = e.source === 'android' ? 'android' : 'frontend';
    await logEvent(c.env.DB, {
      level,
      source,
      event: String(e.event || 'client_event'),
      message: String(e.message || ''),
      stack: e.stack ? String(e.stack) : null,
      requestId: e.requestId ? String(e.requestId) : null,
      durationMs: typeof e.durationMs === 'number' ? e.durationMs : null,
      context: e.context || null,
    });
  }
  return c.json({ ok: true, accepted: entries.length });
});

app.get('/api/logs', async (c) => {
  const level = (c.req.query('level') || '').toLowerCase();
  const source = (c.req.query('source') || '').toLowerCase();
  const requestId = (c.req.query('requestId') || '').trim();
  const q = (c.req.query('q') || '').trim();
  const limitRaw = Number(c.req.query('limit') || 100);
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(1, limitRaw), 500) : 100;

  const conds: string[] = [];
  const binds: unknown[] = [];
  if (level === 'info' || level === 'warn' || level === 'error') {
    conds.push('level = ?');
    binds.push(level);
  }
  if (source) {
    conds.push('source = ?');
    binds.push(source);
  }
  if (requestId) {
    conds.push('request_id = ?');
    binds.push(requestId);
  }
  if (q) {
    conds.push('(message LIKE ? OR event LIKE ? OR stack LIKE ?)');
    const like = `%${q}%`;
    binds.push(like, like, like);
  }

  const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
  const sql = `SELECT id, level, source, event, message, stack, context_json, request_id, duration_ms, created_at
               FROM app_logs ${where} ORDER BY id DESC LIMIT ?`;
  binds.push(limit);

  const res = await c.env.DB.prepare(sql).bind(...binds).all();
  const items = res.results || [];
  return c.json({ ok: true, count: items.length, items });
});

app.delete('/api/logs', async (c) => {
  const clearAll = c.req.query('clearAll') === 'true';
  if (clearAll) {
    const res = await c.env.DB.prepare(`DELETE FROM app_logs`).run();
    return c.json({ ok: true, deleted: Number(res.meta?.changes || 0) });
  }
  const days = Number(c.req.query('beforeDays') || 30);
  const deleted = await pruneOldLogs(c.env.DB, Number.isFinite(days) ? days : 30);
  return c.json({ ok: true, deleted, retainedDays: Math.max(1, Math.floor(Number.isFinite(days) ? days : 30)) });
});

export default {
  fetch: app.fetch,
  /** Cloudflare Workers 每周日 23:55 (东八区) 定时任务：基于本周人工修改反面示例静默自优化提示词 + 清理30天前日志 */
  async scheduled(_controller: ScheduledController, env: Env, _ctx: ExecutionContext) {
    await ensureCategoriesSeeded(env.DB);
    if (_controller.cron === '55 15 * * SUN') {
      await purgePreviews(env.DB);
    }
    const today = getCronTargetDate();
    await weeklyReview(env, today).catch(() => console.warn('weekly review unavailable'));
    if (_controller.cron === '50 15 * * SUN') return;
    await runWeeklyPromptOptimization(env, { todayOverride: today });
    const jobRes = await processPendingBiJobs(env, 10).catch(() => ({ processed: 0, failed: 0 }));
    const biRes = await refreshAnalytics(env, { asOf: today, mode: 'incremental' }).catch(() => ({
      prunedSnapshots: 0,
      snapshotsWritten: 0,
    }));
    const pruned = await pruneOldLogs(env.DB, 30);
    await logEvent(env.DB, {
      level: 'info',
      source: 'cron',
      event: 'weekly_maintenance',
      message: `每周自优化与维护完成（清理旧日志 ${pruned} 条，处理 bi_job ${jobRes.processed} 个，刷新快照 ${biRes.snapshotsWritten} 个，清理过期快照 ${biRes.prunedSnapshots} 个）`,
    });
  },
};
