# SNDF Management: Railway Website + Android APK

## Architecture
- Root project (`server.js`, existing HTML/CSS/JS, database and APIs) remains the Railway deployment.
- `mobile/` is a separate Capacitor Android wrapper. It opens the same live Railway website, so website and APK use the same backend/database and existing attendance P/H/A rules.
- Do not upload the `mobile/` folder as a separate Railway service. Deploy the project root as before.

## IMPORTANT: confirm the app URL before making the APK
Open `mobile/capacitor.config.json`. The `server.url` currently points to:
`https://sndf-management-testing-production.up.railway.app`
If the actual live website you want guards to use has a different Railway public domain (for example the testing service domain), replace BOTH `server.url` and the matching `allowNavigation` host with that exact public domain. Do not use a Railway dashboard URL; use the public app URL.

## Build Android project on Windows
1. Keep the repository root intact. Open PowerShell/VS Code terminal.
2. Run:
   `cd mobile`
   `npm ci`
   `npx cap sync android`
   `npx cap open android`
3. In Android Studio, allow Gradle/SDK downloads to finish.
4. Choose Build > Build Bundle(s) / APK(s) > Build APK(s).
5. Test the APK on one phone first. Do not distribute until login, camera, GPS, attendance, point update, alarm, and payslip PDF flows are tested.

## Important limitations of this first wrapper
- This is a connected wrapper: the app needs internet and the Railway website to be available. It is not offline attendance yet.
- The APK requests notification permission only after the user taps **Enable Alarm**. Its native hourly Point Update reminder runs during a checked-in shift and stops at scheduled checkout; Android notification, exact-alarm, and battery settings still control delivery. Force-stop, powered-off phones, and battery restrictions can prevent alerts.
- Manual checkout logs out immediately. When the server checks out a shift automatically, the open app detects it within 30 seconds; reopening the app also checks and logs out completed shifts.
- Payment Slips opens Android's print dialog; select **Save as PDF** to save a payslip. Attendance and Point Update camera actions share one live preview stream.
- Android notification/camera/location permissions must be tested on real devices. Android force-stop, powered-off phones, no network, and battery restrictions can prevent alerts.
- The existing website remains the source of truth. No attendance database/schema changes are made by this wrapper.
- Do not add `mobile/` as the Railway Root Directory. Railway must continue deploying from the project root using the existing root `package.json` and `server.js`.

## Data safety
Back up the Railway database/volume before deploying any backend changes. This mobile starter does not migrate or reset the database.
