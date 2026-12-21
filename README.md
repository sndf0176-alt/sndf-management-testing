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

Field Officers can review all staff attendance from the monthly attendance view, including live attendance details and photos, and export the filtered monthly matrix. Other non-admin roles continue to see their own attendance and their separately authorized team records.

## Attendance-based Point Updates
Use **Point Update Alarm Setup** in the Admin dashboard to search by Point Name or Point ID, select multiple points, and choose one or more configured shifts for each. Only saved point/shift combinations are monitored; existing SQLite settings and history tables are reused without deleting records. Monitoring supports active Guard and Supervisor attendance in any selected shift.

The first photo is due 60 minutes after check-in or 60 minutes after the latest successful photo, based on server timestamps. Staff may submit an update early; a successful upload starts a new 60-minute interval. When overdue, the Guard or Supervisor dashboard shows a full-screen red `POINT UPDATE REQUIRED` alert, starts browser audio when permitted, and opens the centralized camera from `UPDATE POINT NOW`. Check-out or shift end stops monitoring.

Point Update photos are stored in the private Supabase Storage bucket; the successful response is confirmed before the Guard's preview is cleared, and the dashboard history below the form reloads the newly submitted photo. Repeated upload requests reuse an idempotency ID, and successful updates mark related dashboard alerts read and close matching push notifications. The SQLite database continues to hold all staff, attendance, Point Update, and photo-object metadata records. Existing Base64 and URL photo values remain readable.

For Railway, set these **backend service variables** (never expose them in frontend code):

- `SUPABASE_URL` — Supabase project URL.
- `SUPABASE_SERVICE_ROLE_KEY` — service-role key, stored only in Railway's backend environment.
- `SUPABASE_BUCKET=sndf-attendance-photos` — create this bucket as private.

The backend uses server-side Supabase Storage REST requests, unique object paths, an 8 MB JPG/JPEG/PNG/WEBP limit, and 60-minute signed URLs for display. Startup logs whether photo storage is configured; `/api/deployment` reports only its configured state and bucket name. If the variables are incomplete, the SNDF service still starts, but photo writes fail explicitly in production rather than claiming success. Local development without Supabase retains the legacy SQLite photo behavior. No production Railway variables were checked or changed as part of this code update.

Point Update submissions and missed alerts retain staff ID, location code, attendance ID, photo, GPS, status, and server timestamps in SQLite. Point Update History shows photo, point name/ID, shift, message, staff, and submission time newest first. Admin and assigned Supervisor roles can view the available history.

Legacy scheduled Alarm Task configuration, task lists, task completion APIs, and demo alarm schedulers are retired and return HTTP 410. The old Admin Alarm Management interface is removed. The Android APK schedules a local hourly Point Update notification only during an active shift and stops at scheduled checkout; Android notification, exact-alarm, and battery settings still control delivery. Browser audio and Web Push depend on browser, HTTPS, notification, and battery settings. Neither flow guarantees alerts after the app is force-stopped.

The **Payment Slips** page's **Print / Save PDF** button opens Android's print dialog in the APK; choose **Save as PDF** to store a copy. Browser users continue to use the browser print dialog. Attendance and Point Update camera actions share one camera stream, so only one preview is active at a time. Self-attendance sessions log out after manual checkout or after the app detects the server's automatic shift checkout.
