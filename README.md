# SNDF Management System

SNDF Security & Staff Management System — frontend pages + Node.js/Express backend + SQLite.

## Project structure

- `index.html` — landing page
- `login.html` — login
- `admin.html` — admin dashboard
- `field-officer.html` — field officer dashboard
- `supervisor.html` — supervisor dashboard
- `guard.html` — guard dashboard
- `location-management.html` — location management
- `app.js` / `server.js` — application logic and backend
- `style.css` — shared styling
- `package.json` — Node.js dependencies
- image/SVG assets — project graphics

## Run locally

```bash
npm install
npm start
```

Then open:

`http://localhost:5000`

A fresh local development database uses Master Admin ID `adi123` and the local-only password `sndf1234`. Never use these local defaults for a public deployment.

## Deploy on Railway

- Build command: `npm install`
- Start command: `npm start`
- Attach a Railway Volume if persistent SQLite data is required.
- Recommended mount path: `/app/data`
- The server automatically uses `RAILWAY_VOLUME_MOUNT_PATH` when available.
- For a fresh production database, set `NODE_ENV=production`, `ADMIN_PASSWORD` (12+ characters), and optionally `ADMIN_NAME` in Railway Variables before deployment. The fixed Master Admin ID is `adi123`.

## GitHub note

The `data/` and `node_modules/` folders, SQLite databases, and generated keys are ignored by Git. Check `git status` before pushing and never force-add database or secret files.

## Important

Do not commit `.env`, database files, passwords, tokens, or other secrets.


## Hostinger
See `HOSTINGER_DEPLOYMENT.md` for the Node.js Web App deployment steps. The app is configured to use `HOSTINGER_DATA_DIR` when provided, otherwise it stores SQLite data in the local `data/` folder.
