import { Env } from './types';

function toBase64Url(input: ArrayBuffer | Uint8Array | string): string {
  const bytes =
    typeof input === 'string'
      ? new TextEncoder().encode(input)
      : input instanceof Uint8Array
        ? input
        : new Uint8Array(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(str: string): string {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (str.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

/** 恒定时间字符串比对，防时序侧信道 */
function timingSafeEqual(a: string, b: string): boolean {
  const ba = new TextEncoder().encode(a);
  const bb = new TextEncoder().encode(b);
  const len = Math.max(ba.length, bb.length);
  let diff = ba.length ^ bb.length;
  for (let i = 0; i < len; i++) {
    diff |= (ba[i] ?? 0) ^ (bb[i] ?? 0);
  }
  return diff === 0;
}

async function signHmac(data: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data));
  return toBase64Url(sig);
}

/**
 * 生产安全检查：必须显式配置 ADMIN_PASSWORD 与 JWT_SECRET（>=16位），绝不默默回退公开默认密码！
 * 并把 ADMIN_PASSWORD 混入派生签名密钥，做到「一旦修改密码，全设备旧 Token 立即作废」。
 */
export function resolveAuthSecrets(env: Env): { ok: true; username: string; password: string; signingKey: string } | { ok: false; error: string } {
  const allowDev = env.ALLOW_DEV_DEFAULTS === 'true';
  const username = (env.ADMIN_USERNAME || (allowDev ? 'admin' : '')).trim();
  const password = env.ADMIN_PASSWORD || (allowDev ? 'admin123456' : '');
  const jwtSecret = env.JWT_SECRET || (allowDev ? 'dev-only-jwt-secret-key-32-chars!!' : '');

  if (!username || !password || !jwtSecret || jwtSecret.length < 16) {
    return {
      ok: false,
      error: '服务尚未完成安全配置：请先通过 wrangler secret put 设置 ADMIN_USERNAME、ADMIN_PASSWORD 和至少 16 位的 JWT_SECRET。',
    };
  }
  return {
    ok: true,
    username,
    password,
    signingKey: `${jwtSecret}::pwd::${password}`,
  };
}

export async function issueToken(username: string, signingKey: string, ttlDays = 30): Promise<string> {
  const header = toBase64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const nowSec = Math.floor(Date.now() / 1000);
  const payload = toBase64Url(
    JSON.stringify({
      sub: username,
      iat: nowSec,
      exp: nowSec + ttlDays * 86400,
    }),
  );
  const sig = await signHmac(`${header}.${payload}`, signingKey);
  return `${header}.${payload}.${sig}`;
}

export async function verifyToken(token: string, signingKey: string): Promise<{ sub: string; exp: number } | null> {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [header, payload, sig] = parts;
    const expected = await signHmac(`${header}.${payload}`, signingKey);
    if (!timingSafeEqual(sig, expected)) return null;
    const decoded = JSON.parse(fromBase64Url(payload)) as { sub?: string; exp?: number };
    if (!decoded.sub || !decoded.exp) return null;
    if (decoded.exp < Math.floor(Date.now() / 1000)) return null;
    return { sub: decoded.sub, exp: decoded.exp };
  } catch {
    return null;
  }
}

export function shouldRenewToken(expSec: number): boolean {
  const nowSec = Math.floor(Date.now() / 1000);
  return expSec - nowSec < 15 * 86400; // 剩余不足 15 天自动无感滑动续期
}

export function verifyFixedCredentials(username: string, password: string, env: Env): { ok: boolean; error?: string; signingKey?: string } {
  const secrets = resolveAuthSecrets(env);
  if (!secrets.ok) {
    return { ok: false, error: secrets.error };
  }
  const matched = timingSafeEqual(username.trim(), secrets.username) && timingSafeEqual(password, secrets.password);
  if (!matched) {
    return { ok: false, error: '账号或密码不正确' };
  }
  return { ok: true, signingKey: secrets.signingKey };
}
