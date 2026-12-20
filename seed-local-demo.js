// LOCAL-ONLY demo account seeder. Never run against production data.
if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to seed demo users while NODE_ENV=production.');
  process.exit(1);
}
const fs = require('fs');
const path = require('path');
const sqlite3 = require('sqlite3').verbose();
const bcrypt = require('bcryptjs');

const dataDir = process.env.HOSTINGER_DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH ||
  process.env.DB_DIR || path.join(__dirname, 'data');
fs.mkdirSync(dataDir, { recursive: true });
const db = new sqlite3.Database(path.join(dataDir, 'sndf.db'));
const accounts = [
  ['master_admin', 'SNDF Master Admin', 'adi123', 'sndf1234', 'Master Admin', '', ''],
  ['admin', 'Local Test Admin', 'ADM001', 'admin123', 'Admin', '', 'adi123'],
  ['field_officer', 'Local Test Field Officer', 'FO001', 'field123', 'Field Officer', 'LOC-01', 'ADM001'],
  ['officer', 'Local Test Officer', 'OFF001', 'officer123', 'Officer', 'LOC-01', 'ADM001'],
  ['supervisor', 'Local Test Supervisor', 'SUP001', 'super123', 'Supervisor', 'LOC-01', 'FO001'],
  ['guard', 'Local Test Guard', 'G001', 'guard123', 'Guard', 'LOC-01', 'SUP001']
];

function run(sql, params = []) {
  return new Promise((resolve, reject) => db.run(sql, params, function (err) {
    if (err) reject(err); else resolve(this);
  }));
}
function get(sql, params = []) {
  return new Promise((resolve, reject) => db.get(sql, params, (err, row) => {
    if (err) reject(err); else resolve(row);
  }));
}
(async () => {
  try {
    await run(`CREATE TABLE IF NOT EXISTS staff (
      id INTEGER PRIMARY KEY AUTOINCREMENT, role TEXT NOT NULL, name TEXT NOT NULL,
      staff_id TEXT UNIQUE NOT NULL, password TEXT NOT NULL, post TEXT, salary REAL DEFAULT 0,
      location_code TEXT, parent_id TEXT, status TEXT DEFAULT 'active',
      department TEXT DEFAULT '', contact_number TEXT DEFAULT ''
    )`);
    await run(`CREATE TABLE IF NOT EXISTS locations (
      id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
      address TEXT DEFAULT '', latitude REAL NOT NULL DEFAULT 21.1458,
      longitude REAL NOT NULL DEFAULT 79.0882, radius_meters INTEGER NOT NULL DEFAULT 200,
      duty_shift TEXT NOT NULL DEFAULT '12_hour', duty_hours INTEGER NOT NULL DEFAULT 12,
      active INTEGER NOT NULL DEFAULT 1, created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    )`);
    await run(`CREATE TABLE IF NOT EXISTS location_assignments (
      id INTEGER PRIMARY KEY AUTOINCREMENT, location_id INTEGER, location_code TEXT NOT NULL,
      staff_id TEXT NOT NULL, assigned_by TEXT NOT NULL, assigned_at TEXT DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(location_id,staff_id)
    )`);
    await run(`INSERT INTO locations(code,name,address,latitude,longitude,radius_meters,duty_shift,duty_hours,active)
      VALUES('LOC-01','Local Demo Site','Local testing location',21.1458,79.0882,500,'12_hour',12,1)
      ON CONFLICT(code) DO UPDATE SET name=excluded.name,active=1`);
    for (const [role, name, staffId, plainPassword, post, location, parent] of accounts) {
      const hash = await bcrypt.hash(plainPassword, 12);
      await run(`INSERT INTO staff(role,name,staff_id,password,post,salary,location_code,parent_id,status,department)
        VALUES(?,?,?,?,?,0,?,?, 'active','Local Demo')
        ON CONFLICT(staff_id) DO UPDATE SET role=excluded.role,name=excluded.name,
        password=excluded.password,post=excluded.post,location_code=excluded.location_code,
        parent_id=excluded.parent_id,status='active'`,
        [role, name, staffId, hash, post, location, parent]);
    }
    const loc = await get("SELECT id FROM locations WHERE code='LOC-01'");
    await run(`INSERT OR IGNORE INTO location_assignments(location_id,location_code,staff_id,assigned_by)
      VALUES(?,?,?,?)`, [loc.id, 'LOC-01', 'FO001', 'ADM001']);
    await run(`INSERT OR IGNORE INTO location_assignments(location_id,location_code,staff_id,assigned_by)
      VALUES(?,?,?,?)`, [loc.id, 'LOC-01', 'OFF001', 'ADM001']);
    console.log('Local demo accounts created/updated. Use the credentials in DEMO_DATA_GUIDE.md.');
    db.close();
  } catch (err) {
    console.error('Local demo seeding failed:', err.message);
    db.close(() => process.exit(1));
  }
})();
