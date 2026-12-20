package com.sndf.management;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;

public final class PointAlarmScheduler {

    private static final int ALARM_REQUEST_CODE = 2001;
    private static final String PREFS = "sndf_point_alarm";
    private static final String KEY_TRIGGER_AT = "trigger_at";
    private static final long ONE_HOUR = 60L * 60L * 1000L;

    private PointAlarmScheduler() {}

    public static void scheduleNextAlarm(Context context) {
        scheduleAt(context, System.currentTimeMillis() + ONE_HOUR);
    }

    public static void scheduleAt(Context context, long triggerAtMillis) {
        Context appContext = context.getApplicationContext();
        AlarmManager alarmManager =
                (AlarmManager) appContext.getSystemService(Context.ALARM_SERVICE);
        if (alarmManager == null) return;

        long safeTrigger = Math.max(triggerAtMillis, System.currentTimeMillis() + 1000L);
        appContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .edit().putLong(KEY_TRIGGER_AT, safeTrigger).apply();

        PendingIntent pendingIntent = alarmPendingIntent(appContext);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            if (alarmManager.canScheduleExactAlarms()) {
                alarmManager.setExactAndAllowWhileIdle(
                        AlarmManager.RTC_WAKEUP, safeTrigger, pendingIntent);
            } else {
                alarmManager.setAndAllowWhileIdle(
                        AlarmManager.RTC_WAKEUP, safeTrigger, pendingIntent);
            }
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            alarmManager.setExactAndAllowWhileIdle(
                    AlarmManager.RTC_WAKEUP, safeTrigger, pendingIntent);
        } else {
            alarmManager.setExact(AlarmManager.RTC_WAKEUP, safeTrigger, pendingIntent);
        }
    }

    public static void restoreAfterBoot(Context context) {
        SharedPreferences prefs = context.getApplicationContext()
                .getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        long triggerAt = prefs.getLong(KEY_TRIGGER_AT, 0L);
        if (triggerAt > 0L) {
            scheduleAt(context, Math.max(triggerAt, System.currentTimeMillis() + 5000L));
        }
    }

    public static void cancelAlarm(Context context) {
        Context appContext = context.getApplicationContext();
        AlarmManager alarmManager =
                (AlarmManager) appContext.getSystemService(Context.ALARM_SERVICE);
        PendingIntent pendingIntent = alarmPendingIntent(appContext);
        if (alarmManager != null) alarmManager.cancel(pendingIntent);
        pendingIntent.cancel();
        appContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .edit().remove(KEY_TRIGGER_AT).apply();
    }

    private static PendingIntent alarmPendingIntent(Context context) {
        Intent intent = new Intent(context, PointAlarmReceiver.class);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        return PendingIntent.getBroadcast(context, ALARM_REQUEST_CODE, intent, flags);
    }
}
