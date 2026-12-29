# SNDF camera and payroll update notes

## Camera changes in this update
- Attendance capture now preserves the complete camera frame (portrait or landscape) instead of forcing a cropped 16:9 image.
- Captured attendance photos include the device capture date, time, GPS latitude/longitude and GPS accuracy as a visible evidence strip.
- Check-in and check-out each request a fresh high-accuracy GPS reading; check-in continues to submit GPS coordinates for the existing geofence check.
- Captured-photo preview uses `object-fit: contain` so the complete photo remains visible.

## Address stamp limitation
The browser's GPS API supplies coordinates, not a postal/street address. This update deliberately stamps verified coordinates rather than inventing an address. A reverse-geocoding provider/API key and its privacy/usage policy need to be selected before adding a human-readable address stamp.

## Confirmed payroll rule
- For a calendar month, base duty days are the month length minus four: 31-day month = 27, 30-day month = 26, and February uses its actual 28/29 days minus four.
- The monthly salary is prorated against those base days. Same-date attendance records contribute at most one payable day; duplicate shift entries do not add a second day.
- Up to four additional days are paid as weekly-off overtime at the same gross daily rate. When every calendar day has a completed full-duty attendance record and there are no recorded absences or leaves, a separate five-day full-attendance bonus is calculated from normal take-home pay after deductions: (normal net pay / calendar days) × 5. This bonus is added after the regular deductions.
- Existing PF, ESIC, professional tax, fine and advance deductions continue to apply to the resulting gross amount.

## Deployment safety
This source bundle intentionally excludes `node_modules/` and `data/`. Keep your existing production database and secret files backed up and do not delete or overwrite your live `data/` folder when deploying these source changes. Run `npm install` in your deployment environment.
