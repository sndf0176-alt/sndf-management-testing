ATTENDANCE SHEET UPDATE

Monthly attendance matrix now displays only one mark per calendar date:
- P: full day (1.0)
- H: half day (0.5)
- A: absent (0)

When multiple completed shifts contribute attendance on a date, its cell also shows the shift count (for example, `P × 2`). In the web matrix, hover over that cell to see the shift names. The downloaded matrix uses the same count marker.

The final column is Total Working Days (for example, 24.5).
Name, Staff ID and Location remain as employee-identification columns.
Shift labels are not separate columns in the monthly matrix; completed shift names are available by hovering over a multi-shift cell. OT labels, per-day hour details, Duty Count and Shift Count are not shown.

For multiple completed shifts on one calendar date, the date is capped at one payable day in the matrix. A 6-to-under-12-hour completed shift contributes 0.5; a completed 12-hour-or-longer shift contributes 1; under 6 hours contributes 0. Incomplete shifts do not count.

Updated files: app.js, admin.html, attendance-export.js, attendance-export.test.js.
