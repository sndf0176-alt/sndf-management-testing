# SNDF — Render deployment fix

## Important: deploy as a Web Service, not a Static Site

This project needs `server.js` (Express + SQLite). A Render Static Site can serve the HTML files but does not run this Node.js API. That is why `/api/login` can return an empty or non-JSON response.

## Render settings

Create a **New Web Service** and connect the GitHub repository containing these files.

- Runtime: Node
- Root Directory: leave blank if `package.json` and `server.js` are in the repository root
- Build Command: `npm install`
- Start Command: `npm start`
- Health Check Path: `/api/health`

The included `render.yaml` describes these settings. You can also enter them manually.

## Persistent database

SQLite stores staff, attendance, and other records in `DB_DIR`. For production, attach a persistent Render Disk mounted at `/var/data`; the included `DB_DIR=/var/data` setting then stores the database on that disk. Without a persistent disk, local filesystem data can be lost when the service is replaced or redeployed.

## Verify after deployment

Open these URLs using your actual Render Web Service domain:

- `/api/health` — should return JSON with `status: "healthy"`
- `/api/deployment` — should return JSON identifying the SNDF backend
- `/login.html` — staff login page

If `/api/health` does not return JSON, check the Web Service deploy/runtime logs.

## Login account note

For a fresh production database, set `NODE_ENV=production`, `ADMIN_PASSWORD` (12+ characters), and optionally `ADMIN_NAME` before launch. The fixed Master Admin ID is `adi123`. Existing Master Admin credentials are preserved; environment changes do not reset an existing database password. Never publish credentials or database files to GitHub.
