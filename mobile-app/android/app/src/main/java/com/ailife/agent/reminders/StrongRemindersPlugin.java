package com.ailife.agent.reminders;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;

import androidx.core.app.NotificationManagerCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;

/**
 * Capacitor 原生桥接插件：提供强提醒调度、测试响铃、鉴权同步及系统权限体检/一键跳转。
 */
@CapacitorPlugin(name = "StrongReminders")
public class StrongRemindersPlugin extends Plugin {
    @PluginMethod
    public void syncAuth(PluginCall call) {
        String apiBase = call.getString("apiBase", "");
        String token = call.getString("token", "");
        StrongReminderStore.saveAuth(getContext(), apiBase, token);
        call.resolve();
    }

    @PluginMethod
    public void clearAuth(PluginCall call) {
        StrongReminderStore.clearAuth(getContext());
        call.resolve();
    }

    @PluginMethod
    public void syncReminders(PluginCall call) {
        JSArray arr = call.getArray("reminders", new JSArray());
        try {
            JSONArray jsonArray = new JSONArray(arr.toString());
            StrongReminderScheduler.syncAlarms(getContext(), jsonArray);
            call.resolve();
        } catch (Exception e) {
            call.reject("同步强提醒失败: " + e.getMessage());
        }
    }

    @PluginMethod
    public void cancelReminder(PluginCall call) {
        int id = call.getInt("id", -1);
        if (id != -1) {
            StrongReminderStore.removeAlarm(getContext(), id);
            StrongReminderScheduler.cancelAlarm(getContext(), id);
        }
        call.resolve();
    }

    @PluginMethod
    public void testAlarm(PluginCall call) {
        int delaySeconds = call.getInt("delaySeconds", 5);
        if (delaySeconds < 2) delaySeconds = 2;
        String title = call.getString("title", "AI 随手记 · 测试强提醒");
        String content = call.getString("content", "这是一条系统级强制提醒测试，锁屏亮屏与桌面悬浮窗都会弹出。");
        long fireAt = System.currentTimeMillis() + delaySeconds * 1000L;
        StrongReminderScheduler.ensureChannel(getContext());
        StrongReminderScheduler.scheduleAlarm(getContext(), -999, title, content, fireAt, "测试响铃");
        JSObject ret = new JSObject();
        ret.put("scheduledAt", fireAt);
        call.resolve(ret);
    }

    @PluginMethod
    public void vibration(PluginCall call) {
        Context ctx = getContext();
        int mode = call.getInt("mode", -1);
        if (mode < 0 || mode > 3) { call.reject("无效震动模式"); return; }
        try {
            if (call.getBoolean("preview", false)) {
                android.os.Vibrator motor = (android.os.Vibrator) ctx.getSystemService(Context.VIBRATOR_SERVICE);
                if (mode == 0 || motor == null || !motor.hasVibrator()) {
                    call.reject("设备不支持震动"); return;
                }
                motor.vibrate(StrongReminderScheduler.pattern(mode), -1);
            } else {
                ctx.getSharedPreferences("reminder_options", Context.MODE_PRIVATE)
                    .edit().putInt("vibration", mode).apply();
                StrongReminderScheduler.ensureChannel(ctx);
            }
            call.resolve();
        } catch (Exception e) { call.reject("震动设置失败", e); }
    }

    @PluginMethod
    public void getPermissionStatus(PluginCall call) {
        Context ctx = getContext();
        boolean notifications = NotificationManagerCompat.from(ctx).areNotificationsEnabled();
        boolean exactAlarm = StrongReminderScheduler.canScheduleExact(ctx);
        boolean fullScreenIntent = StrongReminderScheduler.canUseFullScreen(ctx);
        boolean overlay = Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(ctx);

        boolean batteryOptimization = true;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
            batteryOptimization = pm != null && pm.isIgnoringBatteryOptimizations(ctx.getPackageName());
        }

        JSObject ret = new JSObject();
        android.os.Vibrator motor = (android.os.Vibrator) ctx.getSystemService(Context.VIBRATOR_SERVICE);
        if (motor != null && motor.hasVibrator()) ret.put("vibrationMode", StrongReminderScheduler.mode(ctx));
        ret.put("notifications", notifications);
        ret.put("exactAlarm", exactAlarm);
        ret.put("fullScreenIntent", fullScreenIntent);
        ret.put("overlay", overlay);
        ret.put("batteryOptimization", batteryOptimization);
        call.resolve(ret);
    }

    @PluginMethod
    public void openPermissionSettings(PluginCall call) {
        Context ctx = getContext();
        String pkg = ctx.getPackageName();
        String target = call.getString("target", "appDetails");
        Intent intent = null;

        try {
            if ("notifications".equals(target) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                    .putExtra(Settings.EXTRA_APP_PACKAGE, pkg);
            } else if ("exactAlarm".equals(target) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                intent = new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM)
                    .setData(Uri.parse("package:" + pkg));
            } else if ("fullScreenIntent".equals(target) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                intent = new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT)
                    .setData(Uri.parse("package:" + pkg));
            } else if ("overlay".equals(target) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                intent = new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION)
                    .setData(Uri.parse("package:" + pkg));
            } else if ("batteryOptimization".equals(target) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS)
                    .setData(Uri.parse("package:" + pkg));
            }
        } catch (Exception ignored) {
            intent = null;
        }

        if (intent == null) {
            intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
                .setData(Uri.parse("package:" + pkg));
        }

        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            ctx.startActivity(intent);
        } catch (Exception e) {
            try {
                Intent fallback = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
                    .setData(Uri.parse("package:" + pkg));
                fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(fallback);
            } catch (Exception ignored) {
            }
        }
        call.resolve();
    }
}
