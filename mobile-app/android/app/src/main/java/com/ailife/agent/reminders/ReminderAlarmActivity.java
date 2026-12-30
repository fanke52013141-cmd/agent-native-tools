package com.ailife.agent.reminders;

import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Bundle;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.activity.OnBackPressedCallback;
import androidx.appcompat.app.AppCompatActivity;

import com.ailife.agent.MainActivity;

/**
 * 锁屏全屏强提醒页：亮屏、穿透锁屏并保持屏幕常亮，直到用户明确选择操作。
 */
public class ReminderAlarmActivity extends AppCompatActivity {
    private int alarmId = -1;
    private String alarmTitle = "AI 随手记 · 强提醒";
    private String alarmContent = "";
    private String alarmTimeLabel = "";

    private TextView tvTitle;
    private TextView tvTime;
    private TextView tvContent;

    @SuppressWarnings("deprecation")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        } else {
            getWindow().addFlags(
                WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                    | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
                    | WindowManager.LayoutParams.FLAG_DISMISS_KEYGUARD
            );
        }
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        // 防止误触返回键静默关闭强提醒
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                // 必须点选页面按钮处理
            }
        });

        readExtras(getIntent());
        buildUi();
        renderText();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        readExtras(intent);
        renderText();
    }

    private void readExtras(Intent intent) {
        if (intent == null) return;
        alarmId = intent.getIntExtra(StrongReminderScheduler.EXTRA_ID, -1);
        String t = intent.getStringExtra(StrongReminderScheduler.EXTRA_TITLE);
        String c = intent.getStringExtra(StrongReminderScheduler.EXTRA_CONTENT);
        String tl = intent.getStringExtra(StrongReminderScheduler.EXTRA_TIME_LABEL);
        alarmTitle = (t != null && !t.isEmpty()) ? t : "AI 随手记 · 强提醒";
        alarmContent = c != null ? c : "";
        alarmTimeLabel = tl != null ? tl : "";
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

    private void buildUi() {
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(0xFFFFD84D);
        root.setPadding(dp(24), dp(52), dp(24), dp(36));

        tvTitle = new TextView(this);
        tvTitle.setTextColor(Color.BLACK);
        tvTitle.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        tvTitle.setTypeface(tvTitle.getTypeface(), Typeface.BOLD);
        tvTitle.setGravity(Gravity.CENTER);
        root.addView(tvTitle);

        tvTime = new TextView(this);
        tvTime.setTextColor(0xCC000000);
        tvTime.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        tvTime.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams timeLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        );
        timeLp.topMargin = dp(8);
        root.addView(tvTime, timeLp);

        LinearLayout spacerTop = new LinearLayout(this);
        root.addView(spacerTop, new LinearLayout.LayoutParams(1, 0, 1f));

        // 居中白色主卡
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackground(roundedBg(Color.WHITE, 24, 0x1A000000, 1));
        card.setPadding(dp(24), dp(30), dp(24), dp(30));

        TextView label = new TextView(this);
        label.setText("到期提醒");
        label.setTextColor(0xFFF59E0B);
        label.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        label.setTypeface(label.getTypeface(), Typeface.BOLD);
        label.setGravity(Gravity.CENTER);
        card.addView(label);

        tvContent = new TextView(this);
        tvContent.setTextColor(0xFF0F172A);
        tvContent.setTextSize(TypedValue.COMPLEX_UNIT_SP, 24);
        tvContent.setTypeface(tvContent.getTypeface(), Typeface.BOLD);
        tvContent.setGravity(Gravity.CENTER);
        tvContent.setLineSpacing(dp(6), 1.0f);
        LinearLayout.LayoutParams contentLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        );
        contentLp.topMargin = dp(12);
        card.addView(tvContent, contentLp);

        root.addView(card, new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        ));

        LinearLayout spacerBottom = new LinearLayout(this);
        root.addView(spacerBottom, new LinearLayout.LayoutParams(1, 0, 1f));

        Button btnDone = new Button(this);
        btnDone.setAllCaps(false);
        btnDone.setText("知道了（已完成）");
        btnDone.setTextColor(Color.WHITE);
        btnDone.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        btnDone.setTypeface(btnDone.getTypeface(), Typeface.BOLD);
        btnDone.setBackground(roundedBg(0xFF0F172A, 999, 0, 0));
        btnDone.setOnClickListener(v -> finishWithAction("done", false));
        root.addView(btnDone, new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            dp(54)
        ));

        Button btnSnooze10 = new Button(this);
        btnSnooze10.setAllCaps(false);
        btnSnooze10.setText("10 分钟后再响");
        btnSnooze10.setTextColor(Color.BLACK);
        btnSnooze10.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        btnSnooze10.setTypeface(btnSnooze10.getTypeface(), Typeface.BOLD);
        btnSnooze10.setBackground(roundedBg(Color.WHITE, 999, 0, 0));
        btnSnooze10.setOnClickListener(v -> finishWithAction("snooze_10m", false));
        LinearLayout.LayoutParams s10Lp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            dp(50)
        );
        s10Lp.topMargin = dp(12);
        root.addView(btnSnooze10, s10Lp);

        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout.LayoutParams rowLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        );
        rowLp.topMargin = dp(12);

        Button btn1h = makeSoftButton("1 小时后");
        btn1h.setOnClickListener(v -> finishWithAction("snooze_1h", false));
        LinearLayout.LayoutParams leftLp = new LinearLayout.LayoutParams(0, dp(44), 1f);
        leftLp.rightMargin = dp(6);
        row.addView(btn1h, leftLp);

        Button btnTodo = makeSoftButton("转待办");
        btnTodo.setOnClickListener(v -> finishWithAction("convert_to_todo", false));
        LinearLayout.LayoutParams rightLp = new LinearLayout.LayoutParams(0, dp(44), 1f);
        rightLp.leftMargin = dp(6);
        row.addView(btnTodo, rightLp);
        root.addView(row, rowLp);

        TextView openApp = new TextView(this);
        openApp.setText("打开 AI 随手记查看");
        openApp.setTextColor(0xFF0F172A);
        openApp.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        openApp.setGravity(Gravity.CENTER);
        openApp.setPadding(dp(10), dp(16), dp(10), dp(4));
        openApp.setOnClickListener(v -> finishWithAction("dismiss_ui", true));
        root.addView(openApp);

        setContentView(root);
    }

    private Button makeSoftButton(String text) {
        Button b = new Button(this);
        b.setAllCaps(false);
        b.setText(text);
        b.setTextColor(0xFF0F172A);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        b.setTypeface(b.getTypeface(), Typeface.BOLD);
        b.setBackground(roundedBg(0x66FFFFFF, 999, 0x33000000, 1));
        return b;
    }

    private void renderText() {
        tvTitle.setText(alarmTitle);
        tvTime.setText(alarmTimeLabel.isEmpty() ? "时间到了" : alarmTimeLabel);
        tvContent.setText(alarmContent.isEmpty() ? "你有一条到期提醒待处理" : alarmContent);
    }

    private void finishWithAction(String action, boolean openMain) {
        StrongReminderScheduler.handleReminderDecision(
            getApplicationContext(),
            alarmId,
            alarmTitle,
            alarmContent,
            alarmTimeLabel,
            action,
            false
        );
        if (openMain) {
            Intent main = new Intent(this, MainActivity.class);
            main.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            startActivity(main);
        }
        finish();
    }
}
