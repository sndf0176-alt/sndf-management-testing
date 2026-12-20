# SNDF Management — Local Demo Login Accounts

Run these commands in the extracted project folder:

```bash
npm install
npm run reset-local-demo
npm start
```

Open `http://localhost:5000/login.html`.

| Role | Staff ID | Password |
|---|---|---|
| Master Admin | `adi123` | `sndf1234` |
| Admin | `ADM001` | `admin123` |
| Field Officer | `FO001` | `field123` |
| Officer | `OFF001` | `officer123` |
| Supervisor | `SUP001` | `super123` |
| Guard | `G001` | `guard123` |

The local demo script creates a sample location (`LOC-01`) and the required reporting hierarchy.
It updates only these demo IDs and does not delete other records. It refuses to run when
`NODE_ENV=production`. These passwords are for local testing only; do not deploy them or
use them for real staff accounts. For a production database, Master Admin is bootstrapped
with `ADMIN_PASSWORD` (12+ characters) and optional `ADMIN_NAME` set in the host environment.
The Master Admin ID is fixed as `adi123`; existing passwords are intentionally preserved.
