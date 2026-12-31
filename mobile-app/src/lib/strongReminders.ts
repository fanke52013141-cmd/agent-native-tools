import { Capacitor, registerPlugin } from '@capacitor/core';
import { DueReminder } from './api';

export interface StrongReminderPermissionStatus {
  vibrationMode?: number;
  notifications: boolean;
  exactAlarm: boolean;
  fullScreenIntent: boolean;
  overlay: boolean;
  batteryOptimization: boolean;
}

export type StrongReminderPermissionTarget =
  | 'notifications'
  | 'exactAlarm'
  | 'fullScreenIntent'
  | 'overlay'
  | 'batteryOptimization'
  | 'appDetails';

interface NativeAlarmItem {
  id: number;
  title: string;
  content: string;
  fireAtMs: number;
  timeLabel: string;
}

interface StrongRemindersPluginInterface {
  vibration(options: { mode: number; preview: boolean }): Promise<void>;
  syncAuth(options: { apiBase: string; token: string }): Promise<void>;
  clearAuth(): Promise<void>;
  syncReminders(options: { reminders: NativeAlarmItem[] }): Promise<void>;
  cancelReminder(options: { id: number }): Promise<void>;
  testAlarm(options: { delaySeconds: number; title?: string; content?: string }): Promise<{ scheduledAt: number }>;
  getPermissionStatus(): Promise<StrongReminderPermissionStatus>;
  openPermissionSettings(options: { target: StrongReminderPermissionTarget }): Promise<void>;
}

export const StrongReminders = registerPlugin<StrongRemindersPluginInterface>('StrongReminders');

/**
 * 安全解析提醒时间为本地时间戳，兼容 YYYY-MM-DD HH:mm / YYYY-MM-DD HH:mm:ss / ISO 格式，
 * 避免直接拼 ':00' 导致带秒字符串解析成 NaN。
 */
export function parseReminderTimestampMs(dtStr: string): number {
  const trimmed = (dtStr || '').trim();
  if (!trimmed) return Number.NaN;

  const matched = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (matched) {
    const [, y, m, d, hh = '09', mm = '00', ss = '00'] = matched;
    return new Date(Number(y), Number(m) - 1, Number(d), Number(hh), Number(mm), Number(ss), 0).getTime();
  }
  return Date.parse(trimmed);
}

export function isAndroidNative(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export async function syncStrongReminderAuth(apiBase: string, token: string): Promise<void> {
  if (!isAndroidNative() || !token) return;
  try {
    await StrongReminders.syncAuth({ apiBase, token });
  } catch {
    // 旧版 APK 或插件不可用时静默降级
  }
}

export async function clearStrongReminderAuth(): Promise<void> {
  if (!isAndroidNative()) return;
  try {
    await StrongReminders.clearAuth();
  } catch {
    // ignore
  }
}

export async function syncStrongReminders(upcoming: DueReminder[]): Promise<boolean> {
  if (!isAndroidNative()) return false;
  try {
    const nowMs = Date.now();
    const reminders: NativeAlarmItem[] = upcoming
      .map((r) => {
        const dtStr = r.remind_at || `${r.target_date} 09:00`;
        const fireAtMs = parseReminderTimestampMs(dtStr);
        if (Number.isNaN(fireAtMs) || fireAtMs <= nowMs + 1000) return null;
        return {
          id: r.id,
          title: 'AI 随手记 · 强提醒',
          content: r.content,
          fireAtMs,
          timeLabel: dtStr.replace(/^20\d{2}-/, '').slice(0, 11),
        };
      })
      .filter((x): x is NativeAlarmItem => x !== null);

    await StrongReminders.syncReminders({ reminders });
    return true;
  } catch {
    return false;
  }
}

export async function cancelStrongReminder(id: number): Promise<void> {
  if (!isAndroidNative()) return;
  try {
    await StrongReminders.cancelReminder({ id });
  } catch {
    // ignore
  }
}

export async function triggerTestStrongAlarm(delaySeconds = 5): Promise<number> {
  if (!isAndroidNative()) {
    throw new Error('仅在安卓 App 内支持系统级强提醒测试');
  }
  const res = await StrongReminders.testAlarm({
    delaySeconds,
    title: 'AI 随手记 · 测试强提醒',
    content: '到点响铃 + 亮屏全屏/悬浮窗弹窗正常生效！',
  });
  return res.scheduledAt;
}

export async function getStrongReminderPermissions(): Promise<StrongReminderPermissionStatus | null> {
  if (!isAndroidNative()) return null;
  try {
    return await StrongReminders.getPermissionStatus();
  } catch {
    return null;
  }
}

export async function openStrongReminderPermission(target: StrongReminderPermissionTarget): Promise<void> {
  if (!isAndroidNative()) return;
  await StrongReminders.openPermissionSettings({ target });
}
