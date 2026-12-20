# 50 Demo Staff + 2 Months Attendance

Run locally only, after starting the app once so its database schema is initialized:

```powershell
$env:NODE_ENV="development"
npm run seed:50-demo
```

Creates 50 demo staff (5 Field Officers, 5 Supervisors, 40 Guards) across five demo locations, with October and November 2026 attendance. Safe to run repeatedly; it does not delete existing records or overwrite existing staff accounts.

New demo account password: `Demo@123`

IDs: `DEMO-FO-01` to `DEMO-FO-05`, `DEMO-SUP-01` to `DEMO-SUP-05`, `DEMO-G-01` to `DEMO-G-40`.

Do not run in production. Backup `data/sndf.db` before testing. Attendance is synthetic demo data, not real attendance.
