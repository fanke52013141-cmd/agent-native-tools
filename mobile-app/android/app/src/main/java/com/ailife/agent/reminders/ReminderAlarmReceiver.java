package com.ailife.agent.reminders;

import android.app.KeyguardManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;

import androidx.core.content.ContextCompat;

/**
 * 闹钟触发广播接收器：短暂唤醒 CPU，启动响铃+悬浮窗前台服务，并在锁屏/无悬浮窗时调起全屏闹钟页。
 */
public class ReminderAlarmReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || !StrongReminderScheduler.ACTION_FIRE.equals(intent.getAction())) return;

        int id = intent.getIntExtra(StrongReminderScheduler.EXTRA_ID, -1);
        String title = intent.getStringExtra(StrongReminderScheduler.EXTRA_TITLE);
        String content = intent.getStringExtra(StrongReminderScheduler.EXTRA_CONTENT);
        String timeLabel = intent.getStringExtra(StrongReminderScheduler.EXTRA_TIME_LABEL);

        if (title == null || title.isEmpty()) title = "AI 随手记 · 强提醒";
        if (content == null) content = "";
        if (timeLabel == null) timeLabel = "";

        // 本次触发已兑现，清除一次性 snooze 记录
        StrongReminderStore.removeSnooze(context, id);

        PowerManager pm = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
        PowerManager.WakeLock wakeLock = null;
        try {
            if (pm != null) {
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ailife:reminder_fire");
                wakeLock.acquire(15_000L);
            }

            Intent svc = new Intent(context, ReminderOverlayService.class);
            svc.setAction(ReminderOverlayService.ACTION_START);
            svc.putExtra(StrongReminderScheduler.EXTRA_ID, id);
            svc.putExtra(StrongReminderScheduler.EXTRA_TITLE, title);
            svc.putExtra(StrongReminderScheduler.EXTRA_CONTENT, content);
            svc.putExtra(StrongReminderScheduler.EXTRA_TIME_LABEL, timeLabel);
            ContextCompat.startForegroundService(context, svc);

            KeyguardManager km = (KeyguardManager) context.getSystemService(Context.KEYGUARD_SERVICE);
            boolean locked = km != null && km.isKeyguardLocked();
            boolean screenOff = pm != null && !pm.isInteractive();
            boolean canOverlay = Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(context);

            // 锁屏/熄屏或未开悬浮窗时尝试直接拉起全屏闹钟页（同时 FullScreenIntent 通知也会兜底）
            if (locked || screenOff || !canOverlay) {
                Intent act = new Intent(context, ReminderAlarmActivity.class);
                act.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
                act.putExtra(StrongReminderScheduler.EXTRA_ID, id);
                act.putExtra(StrongReminderScheduler.EXTRA_TITLE, title);
                act.putExtra(StrongReminderScheduler.EXTRA_CONTENT, content);
                act.putExtra(StrongReminderScheduler.EXTRA_TIME_LABEL, timeLabel);
                try {
                    context.startActivity(act);
                } catch (Exception ignored) {
                    // Android 10+ 后台限制时由通知的 FullScreenIntent 负责弹出
                }
            }
        } finally {
            if (wakeLock != null && wakeLock.isHeld()) {
                try {
                    wakeLock.release();
                } catch (Exception ignored) {
                }
            }
        }
    }
}
