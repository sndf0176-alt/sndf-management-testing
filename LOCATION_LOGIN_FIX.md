# SNDF Management - Location Management Authentication Fix

## Root cause
`location-management.html` must authenticate every protected API request. Some
deployment/proxy paths may omit custom authorization headers, causing the backend to
respond with `Valid login token required`.

## Frontend fix
- Require `currentUser.auth_token` before rendering the protected admin page.
- Send `Authorization: Bearer ${currentUser.auth_token}` on location and staff API calls.
- Send same-origin cookies with API calls as a fallback transport.
- Clear a stale session when the backend returns HTTP 401.

## Backend fix
- Keep cryptographic HMAC signature and expiry validation.
- Set the signed login token in an HttpOnly, SameSite=Lax cookie as well as returning it
  for the existing header-based clients.
- Accept and validate the cookie token when deployment infrastructure omits auth headers.
- Parse the standard Bearer scheme case-insensitively and tolerate extra whitespace.
- Return a diagnostic 401 code for missing vs invalid/expired bearer tokens.
- Do not trust `x-staff-id` or `x-role` as authentication.

## Deploy and verify
1. Upload the source files to the TESTING GitHub repository.
2. Let Railway deploy the latest commit.
3. Open the testing site and log out, then log in again (do not reuse an old tab/session).
4. Open Location Management and save a test location.
5. In DevTools > Network > Fetch/XHR, `/api/locations` should return 200, not 401.

Never upload `data/sndf.db`, `data/auth-token-secret`, VAPID private keys, `.env`, or real
production database files to GitHub. Keep persistent database/secret files on the Railway
volume or in protected Railway Variables.
