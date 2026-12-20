# SNDF Management — Point Update & Alarm Management

## What it does
- Guard/Supervisor can enable browser push notifications from **My Point Update Tasks**.
- Admin/Master Admin search for a location and select one or more existing shifts on the single **Point Update & Alarm Management** page.
- Shift start/end times are read from that location's Shift Management configuration; intervals, tasks, and alarms are tied to the selected shift.
- Schedules use Asia/Kolkata, support overnight shifts, and create one uniquely keyed task per assigned Guard/Supervisor and scheduled time.
- Alarm tasks remain pending until a live photo, GPS location, and point-update text are saved. Missed tasks remain visible and retry notifications until completed or stopped by an Admin.
- Guard/Supervisor submissions can be queued in browser IndexedDB while offline and retried when the dashboard detects connectivity.
- Individual alarm controls and Start All/Stop All are persisted in the database; stopping sends a best-effort push that closes the matching visible notification.
- Only schedules saved and enabled on the unified page create tasks or notifications. Legacy hourly and demo point-monitoring schedulers/APIs are retired.
- A Night Shift/Night Shift 8H attendance check-in creates persistent photo reminders at 60-minute intervals when that location/shift's existing Photo Update setting is ON. Each due reminder repeats after five minutes until a live photo upload, and missed uploads are recorded and sent to the assigned Supervisor/Admin. Reminders stop at check-out or scheduled shift end.
- Browser camera and alarm preferences are stored per signed-in staff account and browser-generated device ID. Logging out retains the browser push subscription so it can be restored at the next login; the same staff account can continue using multiple devices.
- The push notification has **Update Now** and opens the Point Update screen.
- Reminders repeat at the configured interval until the staff member submits the task.
- Expired browser subscriptions (404/410) are automatically removed.

## One-time user action
On the device's first alarm setup, press **Enable Alarm Notifications** once and allow the browser notification permission. The preference and push subscription are restored on later logins; if permission is blocked or revoked, change it in the browser's site settings and enable it again. The camera permission prompt is only initiated when a camera feature is first used.

These are browser Web Push notifications linked to the signed-in account; no phone-number field or SMS provider is used. Browser/OS settings still control sound and delivery.

Only Admin/Master Admin can change saved shift configuration. Field Officers and Supervisors can monitor and operate controls only within their assigned location/team scope; Guards and Supervisors can complete only their own tasks.

The Notifications menu is Admin-only. Staff retain the Point Update task notification permission control required to receive their alerts.

## HTTPS
Production must use HTTPS. Web Push requires a secure origin (localhost is also allowed for development).

## VAPID keys
The server uses `web-push`.
- If `WEB_PUSH_PUBLIC_KEY` and `WEB_PUSH_PRIVATE_KEY` are set, those are used.
- Otherwise, the server generates VAPID keys once and stores them in `web-push-vapid.json` inside the configured persistent data directory.
- On Railway, keep the database/data directory on a persistent Volume so the database, scheduler cursor, pending tasks, and VAPID key file survive redeploys/restarts. Keep the SQLite-backed service to one running instance unless all instances share the same database volume.

## Install
Run:
`npm install`

Then start:
`npm start`

## Test
1. Login as Guard or Supervisor.
2. Open Point Update.
3. Press **Enable Alarm Notifications** and allow notifications.
4. Keep the phone/browser available for the first permission/subscription step.
5. Admin/Master Admin: open **Point Update & Alarm Management**, enter a Location ID, confirm its existing shift and times, select an interval, then save.
6. Turn on that location's alarm or use **START ALL ALARMS**. Saving alone leaves the schedule off.
7. A due task appears only for staff currently assigned to the selected location and enabled shift. Submit photo/GPS/point update and confirm completion in the same Admin page.
8. Test individual OFF and **STOP ALL ALARMS**; confirm pending tasks stop and notifications are dismissed where supported.
9. Test offline submission with the dashboard open: the task should queue locally, then sync when connectivity returns.

## Important mobile/browser limitation
Web Push can notify a supported Android browser/PWA while it is backgrounded or closed, but it is not a guaranteed hardware alarm or emergency call. The OS/browser controls delivery, lock-screen visibility, notification sound/vibration, battery optimization, Focus/Do Not Disturb, and permission settings. The repository does not include a native Android application or an Android foreground service; those are required if guaranteed alarm-tone behavior is needed when the browser is closed or the device restricts background push. No mobile number is required.

The website can play an audible reminder only while it is active and browser audio playback is allowed. It cannot guarantee sound while completely closed. Reliable closed-app Android alarms require a separate native Android app with AlarmManager, notification channels, runtime notification permission, and battery-optimization handling; no native Android project is present in this repository.
