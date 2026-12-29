import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { DueReminder } from './api';

/**
 * 将后端的「待提醒」事项同步注册到 Android 系统本地通知，
 * 让 App 退到后台或锁屏时也能准点响铃提醒（Web 端静默跳过）。
 */
export async function syncNativeReminderNotifications(upcoming: DueReminder[]): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    let perm = await LocalNotifications.checkPermissions();
    if (perm.display === 'prompt') {
      perm = await LocalNotifications.requestPermissions();
    }
    if (perm.display !== 'granted') return;

    const existing = await LocalNotifications.getPending();
    if (existing.notifications.length > 0) {
      await LocalNotifications.cancel({ notifications: existing.notifications.map((n) => ({ id: n.id })) });
    }

    const nowMs = Date.now();
    const toSchedule = upcoming
      .map((r) => {
        const dtStr = r.remind_at || `${r.target_date} 09:00`;
        const normalized = dtStr.replace(' ', 'T') + ':00';
        const fireMs = Date.parse(normalized);
        if (Number.isNaN(fireMs) || fireMs <= nowMs + 5000) return null;
        return {
          id: 10000 + (r.id % 900000),
          title: 'AI 随手记 · 提醒',
          body: r.content,
          schedule: { at: new Date(fireMs) },
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    if (toSchedule.length > 0) {
      await LocalNotifications.schedule({ notifications: toSchedule });
    }
  } catch {
    // 忽略部分定制 ROM 通知调度限制，不影响主流程
  }
}
