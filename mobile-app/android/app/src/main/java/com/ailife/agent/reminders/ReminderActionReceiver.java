package com.ailife.agent.reminders;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * 处理通知栏上的快捷按钮（「已完成」「10分钟后」「1小时后」），
 * 无需打开 App 即可关铃、延后或回写云端状态。
 */
public class ReminderActionReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || !StrongReminderScheduler.ACTION_REMINDER_BUTTON.equals(intent.getAction())) return;

        final int id = intent.getIntExtra(StrongReminderScheduler.EXTRA_ID, -1);
        final String title = intent.getStringExtra(StrongReminderScheduler.EXTRA_TITLE);
        final String content = intent.getStringExtra(StrongReminderScheduler.EXTRA_CONTENT);
        final String timeLabel = intent.getStringExtra(StrongReminderScheduler.EXTRA_TIME_LABEL);
        final String action = intent.getStringExtra(StrongReminderScheduler.EXTRA_ACTION);

        final PendingResult pr = goAsync();
        final Context appCtx = context.getApplicationContext();
        new Thread(() -> {
            try {
                StrongReminderScheduler.handleReminderDecision(
                    appCtx,
                    id,
                    title != null ? title : "AI 随手记 · 强提醒",
                    content != null ? content : "",
                    timeLabel != null ? timeLabel : "",
                    action != null ? action : "done",
                    true
                );
            } finally {
                pr.finish();
            }
        }).start();
    }
}
