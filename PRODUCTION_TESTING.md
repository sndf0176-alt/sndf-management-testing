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

## Point monitoring and alarm checks

- Production monitoring follows active attendance check-in and the configured update interval (default 60 minutes), across active shifts. Grace and reminder intervals are adjustable under Admin → Point Update.
- Demo Alarm Test Mode is off by default. Choose an active Guard and that Guard's assigned active location, then enable it. The first cycle starts after the configured interval (default 2 minutes); reminders default to every 1 minute.
- Demo submissions, cycles and alerts are stored in dedicated demo tables. They never create or change attendance, production point updates, payroll, fines or salary.
- Submit from Guard → Point Update using live GPS; if Admin requires a photo, capture one first. A successful submission completes the cycle, or resolves an already-missed alarm.
- Admin → Alarm History filters production and demo alarm records and exports Excel (`.xls`) or PDF.
- Browser sound/notification permission must be granted by each device while its dashboard is open. Server-side monitoring and database notifications continue when dashboards are closed.
- Protected API requests require a signed bearer token issued at login. Tokens expire after 12 hours; the app stores its HMAC key in the configured data directory unless `AUTH_TOKEN_SECRET` (minimum 32 bytes) is provided.
- The scheduler lease prevents concurrent scans on a shared SQLite database. Run one Railway service replica against the persistent Volume; SQLite on a Volume is not a distributed multi-region scheduler.
- Existing notifications use Web Push/VAPID. Firebase Cloud Messaging is not implemented/configured here; do not claim FCM or Android-device push is working without Firebase credentials, device registration and end-to-end testing.

## Functional smoke-test sequence

1. Confirm `/api/health` returns JSON with `status: "healthy"`.
2. Sign in as each role from the local demo credential table.
3. Confirm each role opens its matching dashboard.
4. As Master Admin, create an Admin; confirm an Admin cannot create another Admin.
5. Create a location, assign it to Field Officer / Officer, then create Supervisor and Guard accounts using the required parent IDs.
6. Submit Guard point updates during an active attendance shift; verify a late update resolves its alarm and a repeated request cannot duplicate the update.
7. Enable the Demo Mode for the demo Guard and assigned location; verify the 2-minute missed alarm, 1-minute reminders, dashboard notifications, history, completion and separate demo records.
8. Test attendance check-in/out, tasks, reliever requests, fines, notices, profile changes, payroll, and exports.
9. Confirm each role can only view or act on its assigned locations and permitted alerts.

`npm test` performs JavaScript syntax checks and the point-monitoring time unit tests. It does not replace the interactive API/browser smoke tests above.

## Render deployment

Deploy as a Node Web Service, not a Static Site:
- Build command: `npm install`
- Start command: `npm start`
- Health check: `/api/health`

Attach a persistent disk and set `DB_DIR` to its mount path if staff records must survive deploys. Do not deploy the local demo accounts or their passwords. Change the Master Admin password after first production login.
