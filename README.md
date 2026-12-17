# SNDF Management System

SNDF Security & Staff Management System — frontend pages + Node.js/Express backend + SQLite.

## Project structure

- `index.html` — landing page
- `login.html` — login
- `admin.html` — admin dashboard
- `field-officer.html` — field officer dashboard
- `supervisor.html` — supervisor dashboard
- `guard.html` — guard dashboard
- `location-management.html` — location management
- `app.js` / `server.js` — application logic and backend
- `camera-manager.js` — shared browser camera stream lifecycle for dashboard photo flows
- `duty-scheduler.html`, `duty-scheduler-ui.js`, `duty-scheduler.css` — role-aware duty scheduling interface
- `shift-assignment.html`, `shift-assignment-ui.js`, `shift-assignment.css` — focused location, Guard ID, and shift assignment page
- `duty-scheduler-api.js` — duty schedule APIs and additive SQLite migrations
- `style.css` — shared styling
- `package.json` — Node.js dependencies
- image/SVG assets — project graphics

## Run locally

```bash
npm install
npm start
```

Then open:

`http://localhost:5000`

A fresh local development database uses Master Admin ID `adi123` and the local-only password `sndf1234`. Never use these local defaults for a public deployment.

## Deploy on Railway

- Build command: `npm install`
- Start command: `npm start`
- Attach a Railway Volume if persistent SQLite data is required.
- Recommended mount path: `/app/data`
- The server automatically uses `RAILWAY_VOLUME_MOUNT_PATH` when available.
- For a fresh production database, set `NODE_ENV=production`, `ADMIN_PASSWORD` (12+ characters), and optionally `ADMIN_NAME` in Railway Variables before deployment. The fixed Master Admin ID is `adi123`.

## GitHub note

The `data/` and `node_modules/` folders, SQLite databases, and generated keys are ignored by Git. Check `git status` before pushing and never force-add database or secret files.

## Important

Do not commit `.env`, database files, passwords, tokens, or other secrets.


## Hostinger
See `HOSTINGER_DEPLOYMENT.md` for the Node.js Web App deployment steps. The app is configured to use `HOSTINGER_DATA_DIR` when provided, otherwise it stores SQLite data in the local `data/` folder.

## Duty scheduling

The authenticated Duty Scheduler is linked from the Admin, Field Officer, Supervisor, and Guard dashboards. Admins and Field Officers can create and manage schedules only in their permitted locations; Supervisors can view their assigned locations and update permitted duty statuses; Guards see only schedules assigned to them. Master Admin retains approval and delete controls.

On startup, the server safely creates the `duty_schedules`, `regular_duty_assignments`, `reliever_assignments`, `shift_types`, `duty_status_history`, and `reliever_availability` tables and indexes. Existing staff, locations, and attendance data are not rewritten. Existing attendance records marked `Leave` are checked before assignment. Opening/closing a duty records duty timestamps only and does not create attendance.

Shift times are configured per location in `location_shift_types`; the same shift name can have different times at different locations. Each location receives only its compatible standard shifts (8-hour: Morning, Evening, Night 8H; 12-hour: Day, Night), including when a location is added after startup. Admins and Field Officers can use the focused Shift Assignment page to select a location, enter a Guard ID, and choose a shift. New Guards have no assigned shift by default; attendance is blocked until an Admin or Field Officer assigns one. A regular Guard assignment starts today and repeats daily until stopped; the selected ongoing assignment is used by the existing attendance shift lookup. Daily schedule records are generated as those dates are viewed or reported; stopping an assignment cancels its future scheduled duties. Reliever assignments remain limited by their selected start and end dates.

Reliever assignments support up to 31 consecutive days per submission; each date is independently validated and stored. Duty Reports export as native Excel `.xlsx` workbooks, CSV, or PDF. Railway uses the same configured persistent SQLite data directory as the rest of the application.

## Guard transfers

Temporary Duty and Permanent Transfer use dated assignment history, supervisor-scoped attendance, and an attendance duty-location snapshot. Admin and Master Admin can manage assignments and view the full history from **Create / Manage Members**. See [GUARD_DUAL_SUPERVISOR_TRANSFERS.md](./GUARD_DUAL_SUPERVISOR_TRANSFERS.md) for the data and API behavior.

## Point update and alarm management
Admin and Master Admin use one **Point Update & Alarm Management** page to search Location ID/name, load its existing configured shifts/times, select multiple shifts for that location, and set the task/reminder interval. Saving leaves selected alarms OFF and removes unchecked shifts from that location's alarm setup. Individual shift ON/OFF and Start All/Stop All controls operate only saved configurations; schedules and tasks persist in SQLite. Shift times stay linked to Shift Management, including overnight shifts. Only these configured schedules generate point-update tasks; legacy hourly and demo point-monitoring schedulers/APIs are retired. Guards and Supervisors see and complete only their own assigned tasks; Field Officers and Supervisors monitor only their assigned scopes.

Night Shift/Night Shift 8H check-in also starts persistent hourly photo reminders when the existing location/shift Photo Update setting is ON. A reminder repeats five minutes after the due time until a live photo is uploaded; missed photos are recorded and sent to the assigned Supervisor/Admin. Reminders stop after upload, check-out, or the scheduled shift end. Camera and alarm preferences are stored per staff account and browser-generated device ID. Admins can inspect device camera/notification/push status from **Point Update & Alarm Management**. Users grant camera permission on first camera use and notification permission once from the alarm setup action.

Android Chrome/PWA Web Push depends on browser and OS permissions and battery settings. Website audio is available only while the site is active and browser audio playback is allowed. Reliable alarms while the app is completely closed require a separate native Android AlarmManager/notification integration; this repository does not include native Android source code.
