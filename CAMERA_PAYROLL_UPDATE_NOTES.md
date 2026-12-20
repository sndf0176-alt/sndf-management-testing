# SNDF camera and payroll update notes

## Camera changes in this update
- Attendance capture now preserves the complete camera frame (portrait or landscape) instead of forcing a cropped 16:9 image.
- Captured attendance photos include the device capture date, time, GPS latitude/longitude and GPS accuracy as a visible evidence strip.
- Check-in and check-out each request a fresh high-accuracy GPS reading; check-in continues to submit GPS coordinates for the existing geofence check.
- Captured-photo preview uses `object-fit: contain` so the complete photo remains visible.

## Address stamp limitation
The browser's GPS API supplies coordinates, not a postal/street address. This update deliberately stamps verified coordinates rather than inventing an address. A reverse-geocoding provider/API key and its privacy/usage policy need to be selected before adding a human-readable address stamp.

## Payroll not changed pending confirmation
The sample November 2026 slip shows gross salary ₹22,000, Employee PF ₹1,699 (12% of Basic + DA), Professional Tax ₹200 and net payable ₹20,101. Professional Tax is shown as a fixed amount, not a 12% deduction. Confirm the requested pro-rata and weekly-off rule before applying it to every employee.

## Deployment safety
This source bundle intentionally excludes `node_modules/` and `data/`. Keep your existing production database and secret files backed up and do not delete or overwrite your live `data/` folder when deploying these source changes. Run `npm install` in your deployment environment.
