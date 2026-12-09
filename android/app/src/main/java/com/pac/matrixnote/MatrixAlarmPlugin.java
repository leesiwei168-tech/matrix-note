package com.pac.matrixnote;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.HashSet;
import java.util.Set;
import org.json.JSONObject;

@CapacitorPlugin(name = "MatrixAlarm")
public class MatrixAlarmPlugin extends Plugin {
    private static final String PREFS_NAME = "matrix_exact_alarms";
    private static final String KEY_IDS = "scheduled_ids";

    @PluginMethod
    public void scheduleBatch(PluginCall call) {
        JSArray items = call.getArray("notifications");
        if (items == null) {
            call.reject("Missing notifications array");
            return;
        }

        Context ctx = getContext();
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) {
            call.reject("AlarmManager unavailable");
            return;
        }

        SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        Set<String> trackedIds = new HashSet<>(prefs.getStringSet(KEY_IDS, new HashSet<>()));
        boolean canExact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || am.canScheduleExactAlarms();
        String modeUsed = "none";
        int scheduledCount = 0;

        try {
            for (int i = 0; i < items.length(); i++) {
                JSONObject obj = items.getJSONObject(i);
                int id = obj.getInt("id");
                long triggerAtMs = obj.getLong("triggerAtMs");
                String title = obj.optString("title", "Matrix Note 日程提醒");
                String body = obj.optString("body", "现在到点啦");

                Intent broadcast = new Intent(ctx, MatrixAlarmReceiver.class);
                broadcast.setAction("com.pac.matrixnote.ALARM_" + id);
                broadcast.putExtra(MatrixAlarmReceiver.EXTRA_ID, id);
                broadcast.putExtra(MatrixAlarmReceiver.EXTRA_TITLE, title);
                broadcast.putExtra(MatrixAlarmReceiver.EXTRA_BODY, body);

                int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    piFlags |= PendingIntent.FLAG_IMMUTABLE;
                }
                PendingIntent alarmPi = PendingIntent.getBroadcast(ctx, id, broadcast, piFlags);

                if (canExact) {
                    // setAlarmClock is exempt from Huawei HarmonyOS / OEM alignment throttling & Doze deferral
                    Intent showIntent = new Intent(ctx, MainActivity.class);
                    PendingIntent showPi = PendingIntent.getActivity(ctx, id, showIntent, piFlags);
                    AlarmManager.AlarmClockInfo clockInfo = new AlarmManager.AlarmClockInfo(triggerAtMs, showPi);
                    am.setAlarmClock(clockInfo, alarmPi);
                    modeUsed = "setAlarmClock";
                } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, alarmPi);
                    modeUsed = "setAndAllowWhileIdle";
                } else {
                    am.set(AlarmManager.RTC_WAKEUP, triggerAtMs, alarmPi);
                    modeUsed = "set";
                }

                trackedIds.add(String.valueOf(id));
                scheduledCount++;
            }

            prefs.edit().putStringSet(KEY_IDS, trackedIds).apply();
            JSObject ret = new JSObject();
            ret.put("scheduledCount", scheduledCount);
            ret.put("canExact", canExact);
            ret.put("modeUsed", modeUsed);
            call.resolve(ret);
        } catch (Exception ex) {
            call.reject("MatrixAlarm scheduleBatch failed: " + ex.getMessage(), ex);
        }
    }

    @PluginMethod
    public void cancelAll(PluginCall call) {
        Context ctx = getContext();
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        Set<String> trackedIds = prefs.getStringSet(KEY_IDS, new HashSet<>());

        if (am != null && trackedIds != null) {
            int piFlags = PendingIntent.FLAG_NO_CREATE;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                piFlags |= PendingIntent.FLAG_IMMUTABLE;
            }
            for (String idStr : trackedIds) {
                try {
                    int id = Integer.parseInt(idStr);
                    Intent broadcast = new Intent(ctx, MatrixAlarmReceiver.class);
                    broadcast.setAction("com.pac.matrixnote.ALARM_" + id);
                    PendingIntent pi = PendingIntent.getBroadcast(ctx, id, broadcast, piFlags);
                    if (pi != null) {
                        am.cancel(pi);
                        pi.cancel();
                    }
                } catch (Exception ignored) {
                }
            }
        }

        prefs.edit().remove(KEY_IDS).apply();
        call.resolve();
    }
}
