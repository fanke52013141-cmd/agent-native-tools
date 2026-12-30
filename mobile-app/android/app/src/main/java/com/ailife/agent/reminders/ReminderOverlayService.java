package com.ailife.agent.reminders;

import android.app.KeyguardManager;
import android.app.Notification;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import android.provider.Settings;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

/**
 * 强提醒前台服务：
 * 1) 以 mediaPlayback 前台通知常驻保活并播放循环闹铃 + 持续震动（2分钟自动静音省电，但通知与弹窗保持可见）；
 * 2) 当手机处于解锁状态且授予 SYSTEM_ALERT_WINDOW 时，在所有 App 之上居中弹出不可点空白关闭的悬浮卡片。
 */
public class ReminderOverlayService extends Service {
    public static final String ACTION_START = "com.ailife.agent.OVERLAY_START";
    public static final String ACTION_STOP = "com.ailife.agent.OVERLAY_STOP";

    private static final long AUTO_SILENCE_MS = 120_000L;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private MediaPlayer mediaPlayer;
    private Vibrator vibrator;
    private WindowManager windowManager;
    private View overlayView;
    private int currentAlarmId = -1;

    private final Runnable silenceRunnable = this::stopSoundAndVibration;

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null || ACTION_STOP.equals(intent.getAction())) {
            cleanupOverlay();
            stopSoundAndVibration();
            stopForegroundCompat();
            stopSelf();
            return START_NOT_STICKY;
        }

        int id = intent.getIntExtra(StrongReminderScheduler.EXTRA_ID, -1);
        String title = intent.getStringExtra(StrongReminderScheduler.EXTRA_TITLE);
        String content = intent.getStringExtra(StrongReminderScheduler.EXTRA_CONTENT);
        String timeLabel = intent.getStringExtra(StrongReminderScheduler.EXTRA_TIME_LABEL);

        if (title == null || title.isEmpty()) title = "AI 随手记 · 强提醒";
        if (content == null) content = "";
        if (timeLabel == null) timeLabel = "";

        currentAlarmId = id;
        Notification notification = StrongReminderScheduler.buildOngoingAlarmNotification(
            this, id, title, content, timeLabel
        );
        int notifId = StrongReminderScheduler.notifIdFor(id);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(notifId, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
        } else {
            startForeground(notifId, notification);
        }

        startSoundAndVibration();
        handler.removeCallbacks(silenceRunnable);
        handler.postDelayed(silenceRunnable, AUTO_SILENCE_MS);

        KeyguardManager km = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
        boolean locked = km != null && km.isKeyguardLocked();
        boolean canOverlay = Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(this);

        if (!locked && canOverlay) {
            showOverlayPopup(id, title, content, timeLabel);
        }

        return START_NOT_STICKY;
    }

    @SuppressWarnings("deprecation")
    private void startSoundAndVibration() {
        stopSoundAndVibration();
        try {
            Uri uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
            if (uri == null) {
                uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
            }
            if (uri != null) {
                mediaPlayer = new MediaPlayer();
                mediaPlayer.setAudioAttributes(
                    new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_ALARM)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build()
                );
                mediaPlayer.setDataSource(this, uri);
                mediaPlayer.setLooping(true);
                mediaPlayer.prepare();
                mediaPlayer.start();
            }
        } catch (Exception ignored) {
            releasePlayer();
        }

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                VibratorManager vm = (VibratorManager) getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
                vibrator = vm != null ? vm.getDefaultVibrator() : null;
            } else {
                vibrator = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
            }
            if (vibrator != null && vibrator.hasVibrator()) {
                long[] pattern = new long[]{0, 600, 350, 600, 450};
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    AudioAttributes attrs = new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_ALARM)
                        .build();
                    vibrator.vibrate(VibrationEffect.createWaveform(pattern, 0), attrs);
                } else {
                    vibrator.vibrate(pattern, 0);
                }
            }
        } catch (Exception ignored) {
        }
    }

    private void releasePlayer() {
        if (mediaPlayer != null) {
            try {
                if (mediaPlayer.isPlaying()) mediaPlayer.stop();
            } catch (Exception ignored) {
            }
            try {
                mediaPlayer.reset();
                mediaPlayer.release();
            } catch (Exception ignored) {
            }
            mediaPlayer = null;
        }
    }

    private void stopSoundAndVibration() {
        handler.removeCallbacks(silenceRunnable);
        releasePlayer();
        if (vibrator != null) {
            try {
                vibrator.cancel();
            } catch (Exception ignored) {
            }
        }
    }

    private int dp(int value) {
        return (int) TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value,
            getResources().getDisplayMetrics()
        );
    }

    private GradientDrawable roundedBg(int fillColor, int radiusDp, int strokeColor, int strokeDp) {
        GradientDrawable gd = new GradientDrawable();
        gd.setColor(fillColor);
        gd.setCornerRadius(dp(radiusDp));
        if (strokeDp > 0) {
            gd.setStroke(dp(strokeDp), strokeColor);
        }
        return gd;
    }

    @SuppressWarnings("deprecation")
    private void showOverlayPopup(int id, String title, String content, String timeLabel) {
        cleanupOverlay();
        windowManager = (WindowManager) getSystemService(Context.WINDOW_SERVICE);
        if (windowManager == null) return;

        // 半透明遮罩拦截外部点击，强制必须选择处理动作
        LinearLayout backdrop = new LinearLayout(this);
        backdrop.setOrientation(LinearLayout.VERTICAL);
        backdrop.setGravity(Gravity.CENTER);
        backdrop.setBackgroundColor(0x990F172A);
        backdrop.setPadding(dp(22), dp(24), dp(22), dp(24));
        backdrop.setOnClickListener(v -> {
            // 故意忽略空白区域点击，防止误关强提醒
        });

        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackground(roundedBg(Color.WHITE, 20, 0xFFE2E8F0, 1));
        card.setElevation(dp(16));
        card.setClipToOutline(true);

        // 顶部鹅黄提醒栏（严格对齐 DESIGN.md）
        LinearLayout header = new LinearLayout(this);
        header.setOrientation(LinearLayout.VERTICAL);
        header.setBackgroundColor(0xFFFFD84D);
        header.setPadding(dp(22), dp(20), dp(22), dp(18));

        TextView badge = new TextView(this);
        badge.setText(title.isEmpty() ? "AI 随手记 · 强提醒" : title);
        badge.setTextColor(Color.BLACK);
        badge.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        badge.setTypeface(badge.getTypeface(), Typeface.BOLD);
        header.addView(badge);

        if (!timeLabel.isEmpty()) {
            TextView tvTime = new TextView(this);
            tvTime.setText(timeLabel);
            tvTime.setTextColor(0xCC000000);
            tvTime.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
            LinearLayout.LayoutParams tlp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            );
            tlp.topMargin = dp(4);
            header.addView(tvTime, tlp);
        }
        card.addView(header);

        // 内容区
        LinearLayout body = new LinearLayout(this);
        body.setOrientation(LinearLayout.VERTICAL);
        body.setPadding(dp(22), dp(22), dp(22), dp(20));

        TextView tvContent = new TextView(this);
        tvContent.setText(content.isEmpty() ? "你有一条到期提醒待处理" : content);
        tvContent.setTextColor(0xFF0F172A);
        tvContent.setTextSize(TypedValue.COMPLEX_UNIT_SP, 20);
        tvContent.setTypeface(tvContent.getTypeface(), Typeface.BOLD);
        tvContent.setLineSpacing(dp(4), 1.0f);
        body.addView(tvContent);

        LinearLayout.LayoutParams btnParams = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            dp(48)
        );
        btnParams.topMargin = dp(20);

        Button btnDone = new Button(this);
        btnDone.setAllCaps(false);
        btnDone.setText("知道了（已完成）");
        btnDone.setTextColor(Color.WHITE);
        btnDone.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        btnDone.setTypeface(btnDone.getTypeface(), Typeface.BOLD);
        btnDone.setBackground(roundedBg(0xFF0F172A, 999, 0, 0));
        btnDone.setOnClickListener(v -> actAndClose(id, title, content, timeLabel, "done"));
        body.addView(btnDone, btnParams);

        LinearLayout.LayoutParams snoozeParams = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            dp(46)
        );
        snoozeParams.topMargin = dp(10);

        Button btnSnooze10 = new Button(this);
        btnSnooze10.setAllCaps(false);
        btnSnooze10.setText("10 分钟后再响");
        btnSnooze10.setTextColor(Color.BLACK);
        btnSnooze10.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        btnSnooze10.setTypeface(btnSnooze10.getTypeface(), Typeface.BOLD);
        btnSnooze10.setBackground(roundedBg(0xFFFFD84D, 999, 0, 0));
        btnSnooze10.setOnClickListener(v -> actAndClose(id, title, content, timeLabel, "snooze_10m"));
        body.addView(btnSnooze10, snoozeParams);

        // 次要操作行
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout.LayoutParams rowLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        );
        rowLp.topMargin = dp(10);

        Button btn1h = makeSecondaryButton("1 小时后");
        btn1h.setOnClickListener(v -> actAndClose(id, title, content, timeLabel, "snooze_1h"));
        LinearLayout.LayoutParams halfLeft = new LinearLayout.LayoutParams(0, dp(42), 1f);
        halfLeft.rightMargin = dp(6);
        row.addView(btn1h, halfLeft);

        Button btnTodo = makeSecondaryButton("转待办");
        btnTodo.setOnClickListener(v -> actAndClose(id, title, content, timeLabel, "convert_to_todo"));
        LinearLayout.LayoutParams halfRight = new LinearLayout.LayoutParams(0, dp(42), 1f);
        halfRight.leftMargin = dp(6);
        row.addView(btnTodo, halfRight);
        body.addView(row, rowLp);

        TextView tvHint = new TextView(this);
        tvHint.setText("仅关闭响铃（保留通知栏提醒）");
        tvHint.setTextColor(0xFF64748B);
        tvHint.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        tvHint.setGravity(Gravity.CENTER);
        tvHint.setPadding(dp(8), dp(12), dp(8), dp(4));
        tvHint.setOnClickListener(v -> {
            cleanupOverlay();
            stopSoundAndVibration();
            stopForegroundCompat();
            stopSelf();
        });
        body.addView(tvHint);

        card.addView(body);
        LinearLayout.LayoutParams cardLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        );
        backdrop.addView(card, cardLp);

        int type = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
            : WindowManager.LayoutParams.TYPE_PHONE;
        WindowManager.LayoutParams lp = new WindowManager.LayoutParams(
            WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.MATCH_PARENT,
            type,
            WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN | WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON,
            PixelFormat.TRANSLUCENT
        );
        lp.gravity = Gravity.CENTER;

        try {
            windowManager.addView(backdrop, lp);
            overlayView = backdrop;
        } catch (Exception ignored) {
            overlayView = null;
        }
    }

    private Button makeSecondaryButton(String text) {
        Button b = new Button(this);
        b.setAllCaps(false);
        b.setText(text);
        b.setTextColor(0xFF475569);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        b.setTypeface(b.getTypeface(), Typeface.BOLD);
        b.setBackground(roundedBg(0xFFF8FAFC, 999, 0xFFE2E8F0, 1));
        return b;
    }

    private void actAndClose(int id, String title, String content, String timeLabel, String action) {
        cleanupOverlay();
        StrongReminderScheduler.handleReminderDecision(
            getApplicationContext(), id, title, content, timeLabel, action, false
        );
        stopSoundAndVibration();
        stopForegroundCompat();
        stopSelf();
    }

    private void cleanupOverlay() {
        if (overlayView != null && windowManager != null) {
            try {
                windowManager.removeView(overlayView);
            } catch (Exception ignored) {
            }
            overlayView = null;
        }
    }

    @SuppressWarnings("deprecation")
    private void stopForegroundCompat() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            stopForeground(STOP_FOREGROUND_DETACH);
        } else {
            stopForeground(false);
        }
    }

    @Override
    public void onDestroy() {
        cleanupOverlay();
        stopSoundAndVibration();
        super.onDestroy();
    }
}
