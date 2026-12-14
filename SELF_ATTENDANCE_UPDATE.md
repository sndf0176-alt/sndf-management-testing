# SNDF Self Attendance Update

## Who can use it
- Field Officer: own self check-in and check-out.
- Officer: own self check-in and check-out.
- Supervisor: own self check-in and check-out.
- Guard: own self check-in and check-out.
- Admin and Master Admin: self attendance is disabled. They continue to use the management attendance and reliever workflows.

## Server-side protections
- The API derives the target employee ID from the logged-in account; client-supplied staff IDs are ignored.
- Non-admin attendance history returns only the logged-in employee's own rows. Team attendance remains a separate team view.
- Admin and Master Admin requests to self check-in/check-out endpoints are rejected.
- Check-in requires a captured photo and GPS coordinate text. Configured location geofences are still enforced.
- Duplicate open shifts and duplicate same-day shift records remain blocked.
- Check-out can only close the logged-in employee's own attendance record.

## Demo data cleanup
After testing locally, run `npm run remove:demo` from the project folder. It requires `NODE_ENV=development` (or another non-production value) and deletes only `DEMO-*` staff and linked demo records. It preserves non-demo staff and only removes demo locations explicitly tagged `Demo testing location` when no remaining staff uses them. Never run demo seed or cleanup commands against production.
