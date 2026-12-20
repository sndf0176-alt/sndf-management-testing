package com.sndf.management;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.media.RingtoneManager;
import android.os.Build;

public class PointAlarmReceiver extends BroadcastReceiver {

    private static final String CHANNEL_ID = "sndf_point_alarm";
    private static final int NOTIFICATION_ID = 1001;

    @Override
    public void onReceive(Context context, Intent intent) {
        NotificationManager manager =
                (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                    CHANNEL_ID,
                    "SNDF Point Update Alarm",
                    NotificationManager.IMPORTANCE_HIGH
            );
            channel.setDescription("Hourly Point Update Reminder");
            channel.enableVibration(true);
            channel.setSound(
                    RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM), null);
            manager.createNotificationChannel(channel);
        }

        Intent openApp = context.getPackageManager()
                .getLaunchIntentForPackage(context.getPackageName());
        PendingIntent contentIntent = null;
        if (openApp != null) {
            int flags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                flags |= PendingIntent.FLAG_IMMUTABLE;
            }
            contentIntent = PendingIntent.getActivity(context, 1001, openApp, flags);
        }

        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(context, CHANNEL_ID)
                : new Notification.Builder(context)
                    .setPriority(Notification.PRIORITY_MAX)
                    .setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM));

        builder.setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
                .setContentTitle("SNDF - Point Update Required")
                .setContentText("Please submit your hourly point photo.")
                .setAutoCancel(true)
                .setCategory(Notification.CATEGORY_ALARM);

        if (contentIntent != null) builder.setContentIntent(contentIntent);
        manager.notify(NOTIFICATION_ID, builder.build());

        // Continue hourly reminders until the app/admin flow cancels the schedule.
        PointAlarmScheduler.scheduleNextAlarm(context);
    }
}
