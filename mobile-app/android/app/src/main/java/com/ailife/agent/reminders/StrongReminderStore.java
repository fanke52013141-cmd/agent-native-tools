package com.ailife.agent.reminders;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.HashMap;
import java.util.Iterator;
import java.util.Map;

/**
 * 持久化保存待触发闹钟、临时延后记录与后台回调所需的鉴权信息。
 */
public final class StrongReminderStore {
    private static final String PREFS = "ai_life_strong_reminders";
    private static final String KEY_API_BASE = "api_base";
    private static final String KEY_AUTH_TOKEN = "auth_token";
    private static final String KEY_ALARMS = "alarms_json";
    private static final String KEY_SNOOZES = "snoozes_json";

    private StrongReminderStore() {}

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    public static void saveAuth(Context ctx, String apiBase, String token) {
        prefs(ctx).edit()
            .putString(KEY_API_BASE, apiBase == null ? "" : apiBase.trim().replaceAll("/+$", ""))
            .putString(KEY_AUTH_TOKEN, token == null ? "" : token)
            .apply();
    }

    public static void clearAuth(Context ctx) {
        prefs(ctx).edit()
            .remove(KEY_AUTH_TOKEN)
            .apply();
    }

    public static String getApiBase(Context ctx) {
        return prefs(ctx).getString(KEY_API_BASE, "");
    }

    public static String getAuthToken(Context ctx) {
        return prefs(ctx).getString(KEY_AUTH_TOKEN, "");
    }

    public static JSONArray loadAlarms(Context ctx) {
        String raw = prefs(ctx).getString(KEY_ALARMS, "[]");
        try {
            return new JSONArray(raw);
        } catch (Exception ignored) {
            return new JSONArray();
        }
    }

    public static void saveAlarms(Context ctx, JSONArray alarms) {
        prefs(ctx).edit().putString(KEY_ALARMS, alarms == null ? "[]" : alarms.toString()).apply();
    }

    public static void removeAlarm(Context ctx, int id) {
        JSONArray existing = loadAlarms(ctx);
        JSONArray next = new JSONArray();
        for (int i = 0; i < existing.length(); i++) {
            JSONObject obj = existing.optJSONObject(i);
            if (obj != null && obj.optInt("id", Integer.MIN_VALUE) != id) {
                next.put(obj);
            }
        }
        saveAlarms(ctx, next);
        removeSnooze(ctx, id);
    }

    public static Map<Integer, Long> loadFutureSnoozes(Context ctx) {
        Map<Integer, Long> map = new HashMap<>();
        long now = System.currentTimeMillis();
        String raw = prefs(ctx).getString(KEY_SNOOZES, "{}");
        try {
            JSONObject obj = new JSONObject(raw);
            Iterator<String> keys = obj.keys();
            while (keys.hasNext()) {
                String k = keys.next();
                long ts = obj.optLong(k, 0L);
                if (ts > now + 1000L) {
                    map.put(Integer.parseInt(k), ts);
                }
            }
        } catch (Exception ignored) {
        }
        return map;
    }

    public static void saveSnooze(Context ctx, int id, long fireAtMs) {
        String raw = prefs(ctx).getString(KEY_SNOOZES, "{}");
        JSONObject obj;
        try {
            obj = new JSONObject(raw);
        } catch (Exception ignored) {
            obj = new JSONObject();
        }
        try {
            obj.put(String.valueOf(id), fireAtMs);
        } catch (Exception ignored) {
        }
        prefs(ctx).edit().putString(KEY_SNOOZES, obj.toString()).apply();
    }

    public static void removeSnooze(Context ctx, int id) {
        String raw = prefs(ctx).getString(KEY_SNOOZES, "{}");
        try {
            JSONObject obj = new JSONObject(raw);
            obj.remove(String.valueOf(id));
            prefs(ctx).edit().putString(KEY_SNOOZES, obj.toString()).apply();
        } catch (Exception ignored) {
        }
    }
}
