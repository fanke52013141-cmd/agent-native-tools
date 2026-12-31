import { Preferences } from '@capacitor/preferences';
import { Capacitor } from '@capacitor/core';

const TOKEN_KEY = 'ai_life_jwt_token';
const API_BASE_KEY = 'ai_life_api_base';
const USER_KEY = 'ai_life_username';

const DEFAULT_API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined) || '';
const SAME_ORIGIN_WEB_HOSTS = new Set(['ai-life-agent-web.ai-life-agent-backend.workers.dev']);
const LEGACY_BACKEND_ORIGIN = 'https://ai-life-agent-backend.ai-life-agent-backend.workers.dev';

export function isSameOriginProxyHost(): boolean {
  if (typeof window === 'undefined') return false;
  return SAME_ORIGIN_WEB_HOSTS.has(window.location.hostname);
}

async function setItem(key: string, value: string): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    await Preferences.set({ key, value });
  } else {
    localStorage.setItem(key, value);
  }
}

async function getItem(key: string): Promise<string> {
  if (Capacitor.isNativePlatform()) {
    const res = await Preferences.get({ key });
    return res.value || '';
  }
  return localStorage.getItem(key) || '';
}

async function removeItem(key: string): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    await Preferences.remove({ key });
  } else {
    localStorage.removeItem(key);
  }
}

export async function saveAuthSession(token: string, username: string): Promise<void> {
  await Promise.all([setItem(TOKEN_KEY, token), setItem(USER_KEY, username)]);
}

export async function loadAuthSession(): Promise<{ token: string; username: string; apiBase: string }> {
  const [token, username, savedBase] = await Promise.all([
    getItem(TOKEN_KEY),
    getItem(USER_KEY),
    getItem(API_BASE_KEY),
  ]);
  const cleanSaved = (savedBase || DEFAULT_API_BASE).replace(/\/+$/, '');
  // 命中已绑定 Service Binding 的同源宿主（含 APK server.url）时，自动切为相对路径 /api/*：零双 TLS、零 CORS 预检！
  const useSameOrigin = isSameOriginProxyHost() && (!cleanSaved || cleanSaved === LEGACY_BACKEND_ORIGIN);
  return {
    token,
    username,
    apiBase: useSameOrigin ? '' : cleanSaved,
  };
}

export async function saveApiBase(apiBase: string): Promise<void> {
  await setItem(API_BASE_KEY, apiBase.trim().replace(/\/+$/, ''));
}

export async function clearAuthSession(): Promise<void> {
  await Promise.all([removeItem(TOKEN_KEY), removeItem(USER_KEY)]);
}
