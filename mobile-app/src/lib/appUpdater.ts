import { Capacitor, registerPlugin } from '@capacitor/core';

export interface LocalAppInfo {
  versionCode: number;
  versionName: string;
  packageName: string;
  installedAt?: number;
}

export interface RemoteVersionInfo {
  ok: boolean;
  available: boolean;
  versionCode: number;
  versionName: string;
  downloadUrl: string;
  sizeBytes?: number;
  notes?: string;
  publishedAt?: string;
}

interface AppUpdaterPlugin {
  getAppInfo(): Promise<LocalAppInfo>;
  downloadAndInstall(opts: { url: string; fileName?: string }): Promise<{ status: string; message?: string }>;
  addListener(
    eventName: 'downloadProgress',
    listenerFunc: (data: { percent: number; receivedBytes: number; totalBytes: number }) => void,
  ): Promise<{ remove: () => Promise<void> }>;
}

export const AppUpdater = registerPlugin<AppUpdaterPlugin>('AppUpdater');

export function isUpdaterSupported(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export async function getLocalAppInfo(): Promise<LocalAppInfo | null> {
  if (!isUpdaterSupported()) return null;
  try {
    return await AppUpdater.getAppInfo();
  } catch {
    return null;
  }
}

export async function fetchLatestAppVersion(apiBase: string): Promise<RemoteVersionInfo> {
  const cleanBase = apiBase.replace(/\/+$/, '');
  const resp = await fetch(`${cleanBase}/api/app/version`, { cache: 'no-store' });
  if (!resp.ok) {
    throw new Error(`检查更新失败 (${resp.status})`);
  }
  return (await resp.json()) as RemoteVersionInfo;
}
