package com.ailife.agent.reminders;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

import com.ailife.agent.MainActivity;
import com.ailife.agent.R;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.HashSet;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * 强提醒调度器：使用 setAlarmClock 穿透 Doze 休眠模式，
 * 搭配高优先级闹铃通道、FullScreenIntent 与后台快捷回调。
 */
public final class StrongReminderScheduler {
    static int mode(Context ctx) {
        return ctx.getSharedPreferences("reminder_options", Context.MODE_PRIVATE)
            .getInt("vibration", 2);
    }

    static long[] pattern(int mode) {
        switch (mode) {
            case 1: return new long[]{0, 150};
            case 2: return new long[]{0, 350, 180, 350};
            case 3: return new long[]{0, 550, 200, 550, 200, 650};
            default: return null;
        }
    }

    // Android 8+ persists vibration patterns when the channel is created.
    private static String channelId(int mode) {
        return "ai_life_strong_alarm_v3_" + mode;
    }
    public static final String ACTION_FIRE = "com.ailife.agent.ACTION_FIRE_REMINDER";
    public static final String ACTION_REMINDER_BUTTON = "com.ailife.agent.ACTION_REMINDER_BUTTON";

    public static final String EXTRA_ID = "reminder_id";
    public static final String EXTRA_TITLE = "reminder_title";
    public static final String EXTRA_CONTENT = "reminder_content";
    public static final String EXTRA_TIME_LABEL = "reminder_time_label";
    public static final String EXTRA_ACTION = "reminder_action";

    private StrongReminderScheduler() {}

    public static int notifIdFor(int reminderId) {
        if (reminderId < 0) {
            return 990000 + Math.abs(reminderId);
        }
        return 20000 + (reminderId % 800000);
    }

    public static void ensureChannel(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        int mode = mode(ctx);
        String id = channelId(mode);
        NotificationChannel existing = nm.getNotificationChannel(id);
        if (existing != null) return;

        NotificationChannel channel = new NotificationChannel(
            id,
            "强提醒闹钟 · " + new String[]{"无震动", "轻柔", "标准", "强烈"}[mode],
            NotificationManager.IMPORTANCE_HIGH
        );
        channel.setDescription("到点亮屏全屏弹窗、持续响铃与悬浮窗强提醒");
        channel.enableLights(true);
        if (mode != 0) channel.setVibrationPattern(pattern(mode));
        channel.enableVibration(mode != 0);
        channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);

        Uri alarmUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
        if (alarmUri == null) {
            alarmUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
        }
        AudioAttributes attrs = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ALARM)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build();
        // 声音统一由 ReminderOverlayService 控制持续循环播放，避免与系统通知音双响
        channel.setSound(null, attrs);
        if (alarmUri == null) {
            channel.setSound(null, null);
        }

        nm.createNotificationChannel(channel);
    }

    public static boolean canScheduleExact(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return true;
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        return am != null && am.canScheduleExactAlarms();
    }

    public static boolean canUseFullScreen(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) return true;
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        return nm != null && nm.canUseFullScreenIntent();
    }

    private static PendingIntent buildFireIntent(Context ctx, int id, String title, String content, String timeLabel) {
        Intent intent = new Intent(ctx, ReminderAlarmReceiver.class);
        intent.setAction(ACTION_FIRE);
        intent.putExtra(EXTRA_ID, id);
        intent.putExtra(EXTRA_TITLE, title);
        intent.putExtra(EXTRA_CONTENT, content);
        intent.putExtra(EXTRA_TIME_LABEL, timeLabel);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        return PendingIntent.getBroadcast(ctx, notifIdFor(id), intent, flags);
    }

    public static void scheduleAlarm(Context ctx, int id, String title, String content, long fireAtMs, String timeLabel) {
        long now = System.currentTimeMillis();
        if (fireAtMs <= now + 500L) return;

        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;

        PendingIntent firePi = buildFireIntent(ctx, id, title, content, timeLabel);
        Intent showIntent = new Intent(ctx, MainActivity.class);
        showIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent showPi = PendingIntent.getActivity(
            ctx,
            notifIdFor(id),
            showIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        try {
            if (canScheduleExact(ctx)) {
                AlarmManager.AlarmClockInfo info = new AlarmManager.AlarmClockInfo(fireAtMs, showPi);
                am.setAlarmClock(info, firePi);
            } else {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, fireAtMs, firePi);
            }
        } catch (SecurityException ignored) {
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, fireAtMs, firePi);
        }
    }

    public static void cancelAlarm(Context ctx, int id) {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am != null) {
            Intent intent = new Intent(ctx, ReminderAlarmReceiver.class);
            intent.setAction(ACTION_FIRE);
            PendingIntent pi = PendingIntent.getBroadcast(
                ctx,
                notifIdFor(id),
                intent,
                PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE
            );
            if (pi != null) {
                am.cancel(pi);
                pi.cancel();
            }
        }
        NotificationManagerCompat.from(ctx).cancel(notifIdFor(id));
    }

    public static void syncAlarms(Context ctx, JSONArray alarms) {
        ensureChannel(ctx);
        JSONArray prev = StrongReminderStore.loadAlarms(ctx);
        Map<Integer, Long> futureSnoozes = StrongReminderStore.loadFutureSnoozes(ctx);

        Set<Integer> nextIds = new HashSet<>();
        for (int i = 0; i < alarms.length(); i++) {
            JSONObject obj = alarms.optJSONObject(i);
            if (obj != null) nextIds.add(obj.optInt("id"));
        }

        // 取消已删除或已完成提醒的本地闹钟
        for (int i = 0; i < prev.length(); i++) {
            JSONObject obj = prev.optJSONObject(i);
            if (obj == null) continue;
            int oldId = obj.optInt("id");
            if (!nextIds.contains(oldId) && !futureSnoozes.containsKey(oldId)) {
                cancelAlarm(ctx, oldId);
            }
        }

        StrongReminderStore.saveAlarms(ctx, alarms);
        long now = System.currentTimeMillis();

        for (int i = 0; i < alarms.length(); i++) {
            JSONObject obj = alarms.optJSONObject(i);
            if (obj == null) continue;
            int id = obj.optInt("id");
            String title = obj.optString("title", "AI 随手记 · 强提醒");
            String content = obj.optString("content", "");
            long fireAtMs = obj.optLong("fireAtMs", 0L);
            String timeLabel = obj.optString("timeLabel", "");

            // 若用户刚点了“10分钟后再响”，优先保留延后闹钟，不被旧时间覆盖
            Long snoozeAt = futureSnoozes.get(id);
            if (snoozeAt != null && snoozeAt > now + 1000L) {
                scheduleAlarm(ctx, id, title, content, snoozeAt, "已延后提醒");
                continue;
            }
            if (fireAtMs > now + 1000L) {
                scheduleAlarm(ctx, id, title, content, fireAtMs, timeLabel);
            }
        }
    }

    public static void rescheduleAllFromStore(Context ctx) {
        ensureChannel(ctx);
        JSONArray stored = StrongReminderStore.loadAlarms(ctx);
        syncAlarms(ctx, stored);
    }

    public static Notification buildOngoingAlarmNotification(
        Context ctx,
        int id,
        String title,
        String content,
        String timeLabel
    ) {
        ensureChannel(ctx);

        Intent fullIntent = new Intent(ctx, ReminderAlarmActivity.class);
        fullIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        fullIntent.putExtra(EXTRA_ID, id);
        fullIntent.putExtra(EXTRA_TITLE, title);
        fullIntent.putExtra(EXTRA_CONTENT, content);
        fullIntent.putExtra(EXTRA_TIME_LABEL, timeLabel);
        PendingIntent fullPi = PendingIntent.getActivity(
            ctx,
            notifIdFor(id) + 1,
            fullIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        PendingIntent donePi = buildActionPi(ctx, id, title, content, timeLabel, "done", 2);
        PendingIntent snooze10Pi = buildActionPi(ctx, id, title, content, timeLabel, "snooze_10m", 3);
        PendingIntent snooze1hPi = buildActionPi(ctx, id, title, content, timeLabel, "snooze_1h", 4);

        String sub = (timeLabel != null && !timeLabel.isEmpty()) ? ("时间：" + timeLabel) : "点击查看或处理";

        return new NotificationCompat.Builder(ctx, channelId(mode(ctx)))
            .setOnlyAlertOnce(true)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(title != null && !title.isEmpty() ? title : "AI 随手记 · 提醒")
            .setContentText(content != null && !content.isEmpty() ? content : sub)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(
                (content != null ? content : "") + "\n" + sub
            ))
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setAutoCancel(false)
            .setColor(0xFFFFD84D)
            .setContentIntent(fullPi)
            .setFullScreenIntent(fullPi, true)
            .addAction(0, "已完成", donePi)
            .addAction(0, "10分钟后", snooze10Pi)
            .addAction(0, "1小时后", snooze1hPi)
            .build();
    }

    private static PendingIntent buildActionPi(
        Context ctx,
        int id,
        String title,
        String content,
        String timeLabel,
        String action,
        int offset
    ) {
        Intent intent = new Intent(ctx, ReminderActionReceiver.class);
        intent.setAction(ACTION_REMINDER_BUTTON);
        intent.putExtra(EXTRA_ID, id);
        intent.putExtra(EXTRA_TITLE, title);
        intent.putExtra(EXTRA_CONTENT, content);
        intent.putExtra(EXTRA_TIME_LABEL, timeLabel);
        intent.putExtra(EXTRA_ACTION, action);
        return PendingIntent.getBroadcast(
            ctx,
            notifIdFor(id) + offset,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    public static void stopAlertService(Context ctx) {
        Intent stop = new Intent(ctx, ReminderOverlayService.class);
        stop.setAction(ReminderOverlayService.ACTION_STOP);
        try {
            ctx.startService(stop);
        } catch (Exception ignored) {
            ctx.stopService(new Intent(ctx, ReminderOverlayService.class));
        }
    }

    public static void handleReminderDecision(
        Context ctx,
        int id,
        String title,
        String content,
        String timeLabel,
        String action,
        boolean runSyncNetwork
    ) {
        stopAlertService(ctx);
        NotificationManagerCompat.from(ctx).cancel(notifIdFor(id));

        if ("dismiss_ui".equals(action)) {
            return;
        }

        long now = System.currentTimeMillis();
        if ("snooze_10m".equals(action)) {
            long nextMs = now + 10 * 60_000L;
            StrongReminderStore.saveSnooze(ctx, id, nextMs);
            scheduleAlarm(ctx, id, title, content, nextMs, "延后 10 分钟");
            return;
        }

        if ("snooze_1h".equals(action)) {
            long nextMs = now + 60 * 60_000L;
            StrongReminderStore.saveSnooze(ctx, id, nextMs);
            scheduleAlarm(ctx, id, title, content, nextMs, "延后 1 小时");
        } else {
            // done / convert_to_todo / snooze_tomorrow
            StrongReminderStore.removeAlarm(ctx, id);
            cancelAlarm(ctx, id);
        }

        if (id > 0 && ("done".equals(action) || "convert_to_todo".equals(action) || "snooze_1h".equals(action) || "snooze_tomorrow".equals(action))) {
            if (runSyncNetwork) {
                callBackendAction(ctx, id, action);
            } else {
                new Thread(() -> callBackendAction(ctx, id, action)).start();
            }
        }
    }

    public static void callBackendAction(Context ctx, int id, String action) {
        String apiBase = StrongReminderStore.getApiBase(ctx);
        String token = StrongReminderStore.getAuthToken(ctx);
        if (apiBase.isEmpty() || token.isEmpty() || id <= 0) return;

        HttpURLConnection conn = null;
        try {
            URL url = new URL(apiBase + "/api/reminders/" + id + "/action");
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(8000);
            conn.setReadTimeout(8000);
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "application/json; charset=UTF-8");
            conn.setRequestProperty("Authorization", "Bearer " + token);

            String today = new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date());
            String time = new SimpleDateFormat("HH:mm", Locale.US).format(new Date());
            JSONObject payload = new JSONObject();
            payload.put("action", action);
            payload.put("today", today);
            payload.put("time", time);

            byte[] bytes = payload.toString().getBytes(StandardCharsets.UTF_8);
            try (OutputStream os = conn.getOutputStream()) {
                os.write(bytes);
            }
            conn.getResponseCode();
        } catch (Exception ignored) {
        } finally {
            if (conn != null) conn.disconnect();
        }
    }
}
