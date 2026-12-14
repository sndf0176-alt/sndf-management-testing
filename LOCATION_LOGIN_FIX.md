# SNDF Management - Location Management Authentication Fix

## Cause
The backend `auth` middleware verifies a signed token from the HTTP header:

`Authorization: Bearer <token>`

The login handler receives the token from `/api/login` and stores it as
`auth_token` inside the `sndfUser` sessionStorage object. The Location
Management page previously sent only `x-staff-id` and `x-role`, which are
not accepted as authentication. This caused `Valid login token required`.

## Fix
- Location Management now requires a valid logged-in Admin / Master Admin
  session with `auth_token`.
- Every Location Management API request sends the signed Bearer token.
- Staff ID and role headers remain supplementary only.
- If the token is absent, the page clears the invalid session and redirects
  to the Admin login page.

## Test
1. Deploy this project to the separate testing service/database.
2. Sign in through `login.html` as Master Admin or Admin.
3. Open Location Management from the dashboard.
4. Saved Locations should load without `Valid login token required`.
5. Create a test location, edit it, and delete it to verify all protected
   operations use the same Bearer token.
6. If the token has expired (12-hour lifetime), sign in again.

Do not copy a production database into the testing service. Do not commit
`.env`, database files, or authentication secrets.
