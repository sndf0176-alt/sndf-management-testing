# Guard Dual-Supervisor Visibility and Transfers

## Data behavior

- Temporary Duty, its location, shift, and duty hours are stored in `guard_assignment_history`; it does not update the Guard's permanent `staff.parent_id` or `staff.location_code`.
- The original Supervisor continues to see the Guard in the active Guard List. The Temporary Supervisor sees the Guard with a `RELIEVER` tag only during the effective-date/end-date window.
- Permanent Transfer writes a dated history record and updates `staff.parent_id` and `staff.location_code` when its effective date is reached. A future effective date remains pending and is applied by the backend scheduler (and before relevant API reads/writes) once due.
- Each new attendance row stores `duty_location_code` as a location snapshot. The existing GPS/location field and historical attendance rows are not rewritten. Existing rows without a location snapshot are resolved against dated transfer history when displayed or exported.
- Supervisor team attendance is limited to attendance from their permanent assignment period, plus attendance during a temporary assignment. Admin and Master Admin can read the complete transfer history.
- Assignment validation rejects overlapping temporary assignments and conflicting scheduled permanent transfers. Guard profile/location and point-transfer paths cannot bypass the transfer history.

## API

- `POST /api/guard-assignments` — create a `TEMPORARY` or `PERMANENT` assignment (Admin/Master Admin only).
- `GET /api/guard-assignments` — complete transfer history (Admin/Master Admin only).
- `GET /api/my-guards` — current Supervisor Guard List, including temporary `RELIEVER` assignments.
- `GET /api/team-attendance` — date-scoped team attendance for the caller's permitted team.

Temporary Duty and Permanent Transfer require active Guard, Supervisor, and Location records. The selected Location must match the selected Supervisor's Location.
