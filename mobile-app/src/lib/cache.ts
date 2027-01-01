const PREFIX = 'ai_life_cache_v1:';
const DEFAULT_MAX_AGE_MS = 1000 * 60 * 60 * 24 * 7; // 最长保留 7 天，避免展示过久旧缓存

interface CacheEnvelope<T> {
  ts: number;
  data: T;
}

function makeKey(scope: string, key: string): string {
  return `${PREFIX}${scope || 'default'}:${key}`;
}

export function readCache<T>(scope: string, key: string, maxAgeMs = DEFAULT_MAX_AGE_MS): T | null {
  try {
    const raw = localStorage.getItem(makeKey(scope, key));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CacheEnvelope<T>;
    if (!parsed || typeof parsed.ts !== 'number') return null;
    if (Date.now() - parsed.ts > maxAgeMs) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

export function writeCache<T>(scope: string, key: string, data: T): void {
  try {
    const env: CacheEnvelope<T> = { ts: Date.now(), data };
    localStorage.setItem(makeKey(scope, key), JSON.stringify(env));
  } catch {
    // localStorage 满或隐私模式不可用时静默忽略
  }
}

export function clearUserCache(scope?: string): void {
  try {
    const targetPrefix = scope ? `${PREFIX}${scope}:` : PREFIX;
    const toDelete: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(targetPrefix)) {
        toDelete.push(k);
      }
    }
    toDelete.forEach((k) => localStorage.removeItem(k));
  } catch {
    // 忽略清理异常
  }
}

export function invalidateViews(scope: string) {
  try {
    const prefixes = ['schedule:', 'report:'].map(key => makeKey(scope, key));
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k && prefixes.some(prefix => k.startsWith(prefix))) localStorage.removeItem(k);
    }
  } catch { /* The refresh key still triggers a network reload. */ }
}
