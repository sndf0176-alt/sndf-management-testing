# SNDF Management — Master Admin & Point Update Alarms

## Master Admin
- Login Role: Master Admin
- Staff ID: `adi123`
- Local development only: `sndf1234` is the default password.
- Fresh production databases require `ADMIN_PASSWORD` (12+ characters); existing credentials are preserved.
- Master Admin uses the same Admin dashboard.
- Master Admin can create Admin, Field Officer, Supervisor and Guard.
- Normal Admin cannot create an Admin. Backend also blocks it.

## All Profile Records
- Includes Admin, Field Officer, Supervisor and Guard.
- Action is `View`, not Edit.
- View opens `profile-view.html` with complete details and 4 full-body photos.
- Download Profile exports the record as CSV.

## Reliever
- Total Selectable, Selected and Unselected counters.
- Admin/Master Admin assign an active Guard/Supervisor to a location and shift with an assignment end date.
- The reliever assignment stays active through the selected date, then automatically ends and restores the staff member's original location.
- Existing relievers without a saved original location require the return location to be selected when assigning an end date.
- Relievers use normal live GPS attendance check-in at their assigned location.

## Fine
- Admin Fine Section has 10 reason options.
- Amount is automatically selected from the chosen reason.

## Point Update & Alarm Management
- The Admin dashboard has one combined page for Location ID/name suggestions, multiple configured-shift selection, point-update interval, and alarm controls.
- Shift start/end times are read from the existing location shift configuration; shift/staff assignments are not modified.
- Saving a location configuration leaves it OFF. Individual ON/OFF and Start All/Stop All only operate saved locations.
- Scheduled tasks require a live photo, GPS and point-update text, and remain pending until the server confirms completion.
- Guard/Supervisor dashboards show only their own assigned tasks. FO/Supervisor monitoring is location/team scoped.
- Legacy hourly point updates and demo alarm flows are retired; legacy endpoints return `410 Gone`, and their scheduler is no longer started.
- Browser notifications require HTTPS and permission; delivery/sound depends on browser and device settings.
- Temporary Duty assignment is available inside the Point Transfer section.
