# SNDF Management — Railway + Volume

This build is prepared to keep the SQLite database on a Railway persistent Volume.

## Railway settings
1. Deploy this repository as a Node.js service.
2. Root directory: use the repository root (`.`); `package.json` and `server.js` are in the root.
3. Build command: `npm install`
4. Start command: `npm start`
5. Attach one Railway Volume to the service.
6. Set the Volume Mount Path to: `/app/data`
7. Railway will provide `RAILWAY_VOLUME_MOUNT_PATH`; the app stores `sndf.db` at `/app/data/sndf.db`.
8. Set `NODE_ENV=production`, `ADMIN_NAME=SNDF Master Admin`, and a strong `ADMIN_PASSWORD` of at least 12 characters in Railway Variables before the first deployment. The Master Admin ID is fixed as `adi123`. A fresh production database refuses to start without this password. Existing Master Admin credentials are preserved; changing Railway Variables does not reset an existing database password.
9. Optionally set `AUTH_TOKEN_SECRET` to a random secret of at least 32 characters. If omitted, the app generates and stores one in the persistent data directory.
10. Configure optional WhatsApp Cloud API variables only if automatic Reliever messages are needed. Do not commit `.env` or secrets.
11. The server listens on Railway's `PORT` automatically.
12. Keep one Railway service replica on the SQLite Volume. The scheduler uses a persistent database lease to avoid concurrent scans against the same DB; SQLite on a Railway Volume is not a distributed multi-region worker.
13. Monitoring starts after schema migrations and HTTP startup; missed-update scans run every 30 seconds using server time. The production update interval defaults to 60 minutes and grace/reminder intervals are configured by Admin.
14. Demo Mode is disabled by default and stores test cycles/updates outside production attendance, point-update and payroll tables. Keep it disabled for normal production operation.
15. Configure `WEB_PUSH_PUBLIC_KEY`, `WEB_PUSH_PRIVATE_KEY` and `WEB_PUSH_SUBJECT` only if managing VAPID keys externally. Otherwise the app creates/persists VAPID keys in the mounted data directory.
16. Startup uses additive SQLite migrations for device permission preferences and Night Duty photo reminders; existing attendance, alarm, and push-subscription records are retained. Back up the volume before deployment as with any schema change.
17. Night Duty reminders run on the Node service and require one continuously running Railway replica. The server persists each scheduled reminder and scans it after restarts; push delivery still depends on browser permission and OS settings.

## Important
- Do NOT store `sndf.db` in GitHub for a fresh production database.
- The entire local `data/` directory is ignored by Git; Railway should create/use its own attached Volume.
- Do NOT commit `.env`.
- The database is persistent only while the Railway Volume is retained and attached.
- The free plan/usage limits and Volume limits are controlled by Railway and can change.
- Take regular backups of `sndf.db`.
- Browser push requires HTTPS, a service worker, device permission and a saved browser subscription. Firebase Cloud Messaging/Android device registration is not configured by these steps and must be separately implemented and tested before claiming FCM delivery.
- A PWA can receive Web Push under supported browser/OS conditions, but the website cannot play audio when completely closed. Reliable closed-app Android alarms still require a separately built native application using Android AlarmManager/notification channels and appropriate battery-optimization handling; this repository contains no native Android source.
- Monitor Railway logs and `/api/health`; test restart recovery and alert delivery with real assigned roles before production sign-off.

## Quick test
After deployment, open `/api/health` and `/api/deployment`. The latter should report `storage: "railway-volume"`.
For a safe live test, use a separate Railway service/Volume and test accounts only. Do not point the deployment at the live/main database.
