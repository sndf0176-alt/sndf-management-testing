# SNDF Management — Master Admin & Hourly Point Update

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

## Hourly Point Update
- Admin/Master Admin can turn photo updates and alarms ON/OFF for a selected Location and its supported shift.
- Enabled Guard shifts require a live photo + GPS at the configured interval (60 minutes by default); the alarm remains active until the photo is submitted.
- Field Officers, Officers and Supervisors can monitor assigned Guards but cannot change photo-update settings or acknowledge alarms.
- Admin dashboard shows Location name, shift, photo history, and monitoring status.
- Browser/mobile notification is triggered when an hourly update becomes due. For phone notifications in production, use HTTPS and allow notifications on the phone/browser.
- Temporary Duty assignment is available inside the Point Transfer section.
