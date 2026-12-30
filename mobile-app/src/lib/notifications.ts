import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { DueReminder } from './api';
import { parseReminderTimestampMs, syncStrongReminders } from './strongReminders';

/**
 * 将后端的「待提醒」事项同步注册到系统级提醒：
 * - Android 端优先使用原生 StrongReminders（setAlarmClock + 亮屏全屏 + 悬浮窗 + 持续响铃）；
 *   同时清理旧版 LocalNotifications 残留，防止重复双响。
 * - 若原生插件不可用则自动降级回 Capacitor LocalNotifications。
 */
export async function syncNativeReminderNotifications(upcoming: DueReminder[]): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;

  const syncedByNative = await syncStrongReminders(upcoming);
  if (syncedByNative) {
    try {
      const existing = await LocalNotifications.getPending();
      if (existing.notifications.length > 0) {
        await LocalNotifications.cancel({ notifications: existing.notifications.map((n) => ({ id: n.id })) });
      }
    } catch {
      // ignore
    }
    return;
  }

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
        const fireMs = parseReminderTimestampMs(dtStr);
        if (Number.isNaN(fireMs) || fireMs <= nowMs + 5000) return null;
        return {
          id: 10000 + (r.id % 900000),
          title: 'AI 随手记 · 提醒',
          body: r.content,
          schedule: { at: new Date(fireMs), allowWhileIdle: true },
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
