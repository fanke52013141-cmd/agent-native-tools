export type LogLevel = 'info' | 'warn' | 'error';
export type LogSource = 'backend' | 'agent' | 'tool' | 'frontend' | 'android' | 'api' | 'cron';

export interface LogEntry {
  level: LogLevel;
  source: LogSource;
  event: string;
  message: string;
  stack?: string | null;
  context?: Record<string, unknown> | null;
  requestId?: string | null;
  durationMs?: number | null;
}

const SENSITIVE_KEY_RE = /(password|passwd|token|authorization|api[_-]?key|secret|cookie|credential)/i;

function truncate(val: unknown, maxLen: number): string {
  const str = typeof val === 'string' ? val : String(val ?? '');
  return str.length > maxLen ? `${str.slice(0, maxLen)}…` : str;
}

export function sanitizeMeta(input: unknown, depth = 0): unknown {
  if (input === null || input === undefined) return input;
  if (typeof input === 'string') return truncate(input, 500);
  if (typeof input === 'number' || typeof input === 'boolean') return input;
  if (depth >= 3) return '[truncated]';
  if (Array.isArray(input)) {
    return input.slice(0, 20).map((item) => sanitizeMeta(item, depth + 1));
  }
  if (typeof input === 'object') {
    const out: Record<string, unknown> = {};
    let count = 0;
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (count++ >= 30) break;
      out[k] = SENSITIVE_KEY_RE.test(k) ? '[REDACTED]' : sanitizeMeta(v, depth + 1);
    }
    return out;
  }
  return truncate(input, 200);
}

/**
 * 写入 D1 app_logs 并同步输出结构化 console 日志。
 * 绝不抛出异常，避免日志写入失败影响主业务。
 */
export async function logEvent(db: D1Database, entry: LogEntry): Promise<void> {
  const level: LogLevel = entry.level === 'error' || entry.level === 'warn' ? entry.level : 'info';
  const source = truncate(entry.source || 'backend', 32);
  const event = truncate(entry.event || 'event', 64);
  const message = truncate(entry.message || '', 1500);
  const stack = entry.stack ? truncate(entry.stack, 4000) : null;
  const requestId = entry.requestId ? truncate(entry.requestId, 128) : null;
  const durationMs =
    typeof entry.durationMs === 'number' && Number.isFinite(entry.durationMs)
      ? Math.max(0, Math.round(entry.durationMs))
      : null;

  let contextJson: string | null = null;
  if (entry.context) {
    try {
      contextJson = truncate(JSON.stringify(sanitizeMeta(entry.context)), 3000);
    } catch {
      contextJson = null;
    }
  }

  const consolePayload = { level, source, event, message, requestId, durationMs };
  if (level === 'error') console.error('[APP_LOG]', JSON.stringify(consolePayload));
  else if (level === 'warn') console.warn('[APP_LOG]', JSON.stringify(consolePayload));
  else console.log('[APP_LOG]', JSON.stringify(consolePayload));

  try {
    await db
      .prepare(
        `INSERT INTO app_logs (level, source, event, message, stack, context_json, request_id, duration_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(level, source, event, message, stack, contextJson, requestId, durationMs)
      .run();
  } catch (err) {
    console.error('[APP_LOG_WRITE_FAILED]', err instanceof Error ? err.message : String(err));
  }
}

export async function logError(
  db: D1Database,
  source: LogSource,
  event: string,
  err: unknown,
  context?: Record<string, unknown>,
  requestId?: string | null,
): Promise<void> {
  const message = err instanceof Error ? err.message : String(err || 'Unknown error');
  const stack = err instanceof Error ? err.stack || null : null;
  await logEvent(db, { level: 'error', source, event, message, stack, context, requestId });
}

export async function pruneOldLogs(db: D1Database, retainDays = 30): Promise<number> {
  const days = Math.max(1, Math.min(365, Math.floor(retainDays)));
  try {
    const res = await db
      .prepare(`DELETE FROM app_logs WHERE created_at < datetime('now', ?)`)
      .bind(`-${days} days`)
      .run();
    return Number(res.meta?.changes || 0);
  } catch {
    return 0;
  }
}
