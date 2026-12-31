import { Capacitor } from '@capacitor/core';

export type ClientLogLevel = 'info' | 'warn' | 'error';

interface QueuedLog {
  level: ClientLogLevel;
  source: 'frontend' | 'android';
  event: string;
  message: string;
  stack?: string;
  requestId?: string;
  durationMs?: number;
  context?: Record<string, unknown>;
}

const MAX_QUEUE = 40;
let queue: QueuedLog[] = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let flushing = false;
let installed = false;
let authApiBase = '';
let authToken = '';

function resolveLoggerOrigin(): string {
  if (authApiBase) return authApiBase.replace(/\/+$/, '');
  if (typeof window !== 'undefined' && /^https?:\/\//.test(window.location.origin)) {
    return window.location.origin;
  }
  return '';
}

export function setLoggerAuth(apiBase: string, token: string): void {
  authApiBase = apiBase || '';
  authToken = token || '';
  if (authToken && resolveLoggerOrigin() && queue.length > 0) {
    flushLogs().catch(() => undefined);
  }
}

function getPlatformSource(): 'frontend' | 'android' {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android' ? 'android' : 'frontend';
  } catch {
    return 'frontend';
  }
}

function baseContext(): Record<string, unknown> {
  return {
    platform: (() => {
      try {
        return Capacitor.isNativePlatform() ? Capacitor.getPlatform() : 'web';
      } catch {
        return 'web';
      }
    })(),
    url: typeof window !== 'undefined' ? window.location.pathname : '',
    ua: typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 160) : '',
    ts: new Date().toISOString(),
  };
}

export async function flushLogs(): Promise<void> {
  const origin = resolveLoggerOrigin();
  if (flushing || queue.length === 0 || !origin || !authToken) return;
  flushing = true;
  const batch = queue.splice(0, 20);
  try {
    const resp = await fetch(`${origin}/api/logs/client`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({ entries: batch }),
    });
    if (!resp.ok && resp.status >= 500) {
      queue = [...batch, ...queue].slice(-MAX_QUEUE);
    }
  } catch {
    // 日志上报失败绝不影响用户操作，最多保留最近条目等待下次重试
    queue = [...batch, ...queue].slice(-MAX_QUEUE);
  } finally {
    flushing = false;
  }
}

function scheduleFlush(immediate = false): void {
  if (immediate) {
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    flushLogs().catch(() => undefined);
    return;
  }
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    flushLogs().catch(() => undefined);
  }, 5000);
}

function push(
  level: ClientLogLevel,
  event: string,
  message: string,
  options?: { stack?: string; context?: Record<string, unknown>; requestId?: string; durationMs?: number },
): void {
  const entry: QueuedLog = {
    level,
    source: getPlatformSource(),
    event,
    message: String(message || '').slice(0, 1200),
    stack: options?.stack ? String(options.stack).slice(0, 3000) : undefined,
    requestId: options?.requestId,
    durationMs: options?.durationMs,
    context: { ...baseContext(), ...(options?.context || {}) },
  };
  if (queue.length >= MAX_QUEUE) queue.shift();
  queue.push(entry);
  scheduleFlush(level === 'error');
}

export const clientLogger = {
  info(event: string, message: string, context?: Record<string, unknown>) {
    push('info', event, message, { context });
  },
  warn(event: string, message: string, context?: Record<string, unknown>) {
    push('warn', event, message, { context });
  },
  error(event: string, err: unknown, context?: Record<string, unknown>, requestId?: string) {
    const message = err instanceof Error ? err.message : String(err || 'Unknown client error');
    const stack = err instanceof Error ? err.stack : undefined;
    push('error', event, message, { stack, context, requestId });
  },
};

/** 安装全局 JS 未捕获异常与 Promise 拒绝监听 */
export function installGlobalErrorListeners(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;

  window.addEventListener('error', (ev) => {
    const err = ev.error || new Error(ev.message || 'Window error');
    clientLogger.error('window_error', err, {
      filename: ev.filename,
      lineno: ev.lineno,
      colno: ev.colno,
    });
  });

  window.addEventListener('unhandledrejection', (ev) => {
    const reason = ev.reason;
    const msg = reason instanceof Error ? reason.message : String(reason || 'Unhandled rejection');
    // 忽略纯 401 登录过期提示，避免刷屏
    if (msg.includes('登录已过期')) return;
    clientLogger.error('unhandled_rejection', reason instanceof Error ? reason : new Error(msg));
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && queue.length > 0) {
      flushLogs().catch(() => undefined);
    }
  });
}
