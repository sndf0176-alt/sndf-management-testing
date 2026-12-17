# SNDF Management — Local Testing and Production Notes

## Local VS Code testing

Open this extracted project folder in VS Code, then open Terminal in the folder:

```bash
npm install
npm run reset-local-demo
npm test
npm start
```

Open `http://localhost:5000/login.html`.

Local demo accounts are listed in `DEMO_DATA_GUIDE.md`. The seeder is local-only and refuses to run with `NODE_ENV=production`.

## Login and account behavior

- A fresh local development database uses Master Admin ID `adi123` and local-only password `sndf1234`. A fresh production database requires `ADMIN_PASSWORD` (12+ characters) and optionally `ADMIN_NAME`; existing Master Admin credentials are preserved.
- The server now waits for Master Admin initialization and the location-assignment migration before it begins listening, preventing a first-start login race.
- Existing Master Admin passwords are deliberately preserved on normal server startup.
- No production Admin account is created automatically. Sign in as Master Admin and create a real Admin from Create / Manage Members.
- To reset local test users/passwords, stop the server and run `npm run reset-local-demo`.

## Point update and alarm checks

- Admin/Master Admin use the single **Point Update & Alarm Management** page to search an active Location ID/name and select one or more existing configured shifts/times.
- Saving a location configuration must leave its alarm OFF. Verify individual ON/OFF and Start All/Stop All update persistent settings.
- Verify that only Guards/Supervisors assigned to the selected location and shift receive tasks; FO/Supervisor views must remain scoped to assigned locations/teams.
- Verify Asia/Kolkata timing, including a shift crossing midnight, duplicate prevention, server restart recovery, and shift-time changes from Shift Management.
- Submit a due task from Guard/Supervisor with live photo, GPS and point-update text; verify a separate submission record and completed task.
- Verify offline task submission queues locally and syncs when connectivity returns. Legacy hourly and demo point-monitoring APIs return `410 Gone`; their scanners are not started.
- Browser sound/notification permission must be granted by each device. Web Push works subject to browser/OS delivery restrictions; this is not a guaranteed native hardware alarm.
- Use a fresh browser profile to verify that camera permission is first requested only when a camera feature is used; sign out/in and confirm camera and alarm status restore without repeated prompts. Exercise Home, Point Update and Night Duty photo capture and verify each camera track is released after capture/navigation.
- Verify per-device permission rows in the Admin device table, including two distinct devices using the same staff account. Confirm no password or token is stored in localStorage.
- Check in to Night Shift and confirm reminders persist across server restart, recur hourly, repeat five minutes after an unsubmitted photo, notify the assigned Supervisor/Admin, and stop at upload, check-out, and scheduled shift end without duplicate attendance records.
- On Android Chrome, test installed PWA push delivery with the screen locked and battery optimization enabled/disabled. A closed-browser audible alarm is not guaranteed by the website; a native AlarmManager integration is not included in this repository.
- Protected API requests require a signed bearer token issued at login. Tokens expire after 12 hours; the app stores its HMAC key in the configured data directory unless `AUTH_TOKEN_SECRET` (minimum 32 bytes) is provided.
- The scheduler lease prevents concurrent scans on a shared SQLite database. Run one Railway service replica against the persistent Volume; SQLite on a Volume is not a distributed multi-region scheduler.
- Existing notifications use Web Push/VAPID. Firebase Cloud Messaging is not implemented/configured here; do not claim FCM or Android-device push is working without Firebase credentials, device registration and end-to-end testing.

## Functional smoke-test sequence

1. Confirm `/api/health` returns JSON with `status: "healthy"`.
2. Sign in as each role from the local demo credential table.
3. Confirm each role opens its matching dashboard.
4. As Master Admin, create an Admin; confirm an Admin cannot create another Admin.
5. Create a location, assign it to Field Officer / Officer, then create Supervisor and Guard accounts using the required parent IDs.
6. Configure multiple shifts for a location in Point Update & Alarm Management, verify each remains OFF after save and unchecked shifts are removed, then test individual and bulk controls.
7. Verify alarm tasks, push delivery, photo/GPS/point-update completion, overnight timing and restart persistence.
8. Confirm all legacy hourly/demo update endpoints are retired and do not generate tasks.
9. Test attendance check-in/out, tasks, reliever requests, fines, notices, profile changes, payroll, and exports.
10. Confirm each role can only view or act on its assigned locations and permitted alerts.

`npm test` performs JavaScript syntax checks and the point-monitoring time unit tests. It does not replace the interactive API/browser smoke tests above.

## Render deployment

Deploy as a Node Web Service, not a Static Site:
- Build command: `npm install`
- Start command: `npm start`
- Health check: `/api/health`

Attach a persistent disk and set `DB_DIR` to its mount path if staff records must survive deploys. Do not deploy the local demo accounts or their passwords. Change the Master Admin password after first production login.
