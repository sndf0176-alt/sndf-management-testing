const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const sqlite3 = require('sqlite3').verbose();
const bcrypt = require('bcryptjs');
const { getLocalDate } = require('./point-monitoring-time');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sndf-night-photo-'));
const dbPath = path.join(dataDir, 'sndf.db');
const dbRun = (db, sql, args = []) => new Promise((resolve, reject) => {
  db.run(sql, args, function(error) { error ? reject(error) : resolve(this); });
});
const dbGet = (db, sql, args = []) => new Promise((resolve, reject) => {
  db.get(sql, args, (error, row) => error ? reject(error) : resolve(row));
});
const getAvailablePort = () => new Promise((resolve, reject) => {
  const listener = net.createServer();
  listener.once('error', reject);
  listener.listen(0, '127.0.0.1', () => {
    const port = listener.address().port;
    listener.close(error => error ? reject(error) : resolve(port));
  });
});

async function startServer(port) {
  const child = spawn(process.execPath, ['server.js'], {
    cwd: __dirname,
    env: {
      ...process.env,
      DB_DIR: dataDir,
      PORT: String(port),
      NODE_ENV: 'development',
      ADMIN_PASSWORD: 'Test-Admin-Password-123!'
    },
    stdio: 'ignore'
  });
  let ready = false;
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      if ((await fetch(`http://127.0.0.1:${port}/api/health`)).ok) {
        ready = true;
        break;
      }
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  if (!ready) {
    child.kill();
    throw new Error('Isolated backend did not start');
  }
  return child;
}

async function stopServer(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise(resolve => child.once('exit', resolve));
  child.kill();
  await exited;
}

async function main() {
  const port = await getAvailablePort();
  let server;
  try {
    server = await startServer(port);
    const db = new sqlite3.Database(dbPath);
    const password = await bcrypt.hash('test-password-123', 10);
    await dbRun(db, `INSERT INTO locations(code,name,address,latitude,longitude,radius_meters,duty_hours)
      VALUES('NIGHT-A','Night Site A','',0,0,500,12),('NIGHT-B','Night Site B','',0,0,500,12)`);
    await dbRun(db, `INSERT INTO staff(role,name,staff_id,password,post,salary,location_code,parent_id,status)
      VALUES('guard','Night Guard','NG-1',?,'Guard',0,'NIGHT-B','SUP-1','active'),
      ('guard','Eight Hour Night Guard','N8-1',?,'Guard',0,'NIGHT-A','SUP-1','active'),
      ('guard','Day Guard','DG-1',?,'Guard',0,'NIGHT-A','SUP-1','active'),
      ('supervisor','Supervisor','SUP-1',?,'Supervisor',0,'NIGHT-A','FO-1','active')`,
    [password, password, password, password]);
    const now = new Date();
    const localDate = getLocalDate(now);
    const checkInAt = new Date(now.getTime() - 20 * 60000).toISOString();
    const nightAttendance = await dbRun(db, `INSERT INTO attendance
      (staff_id,name,date,location,duty_location_code,shift,duty_hours,check_in,check_in_at,attendance_status)
      VALUES('NG-1','Night Guard',?,'0, 0','NIGHT-B','Night Shift',12,'22:00',?,'Present - Shift Started')`,
    [localDate, checkInAt]);
    const dayAttendance = await dbRun(db, `INSERT INTO attendance
      (staff_id,name,date,location,duty_location_code,shift,duty_hours,check_in,check_in_at,attendance_status)
      VALUES('DG-1','Day Guard',?,'0, 0','NIGHT-A','Day Shift',12,'08:00',?,'Present - Shift Started')`,
    [localDate, checkInAt]);
    await dbRun(db, `INSERT INTO attendance
      (staff_id,name,date,location,duty_location_code,shift,duty_hours,check_in,check_in_at,attendance_status)
      VALUES('N8-1','Eight Hour Night Guard',?,'0, 0','NIGHT-A','Night Shift 8H',8,'22:00',?,'Present - Shift Started')`,
    [localDate, checkInAt]);
    await dbRun(db, `INSERT INTO point_updates
      (staff_id,name,role,location_code,location,photo,shift,captured_at,status,attendance_id,due_at)
      VALUES('NG-1','Night Guard','guard','NIGHT-B','0, 0','retained-old-photo','Night Shift',?,'On Time',?,?)`,
    [checkInAt, nightAttendance.lastID, checkInAt]);
    await dbRun(db, `INSERT INTO point_update_alerts
      (staff_id,attendance_id,due_at,missed_at,shift_end_at,location_code,status,created_at,updated_at)
      VALUES('NG-1',?,?,?,?,'NIGHT-B','ACTIVE',?,?)`,
    [nightAttendance.lastID, checkInAt, checkInAt, new Date(now.getTime() + 10 * 3600000).toISOString(),
      now.toISOString(), now.toISOString()]);
    db.close();

    async function request(route, token, method = 'GET', body) {
      const response = await fetch(`http://127.0.0.1:${port}${route}`, {
        method,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {})
      });
      const data = await response.json();
      return { status: response.status, data };
    }
    async function login(staffId, role, secret = 'test-password-123') {
      const result = await request('/api/login', null, 'POST', { staff_id: staffId, role, password: secret });
      assert.equal(result.status, 200);
      return result.data.token;
    }

    const adminToken = await login('adi123', 'master_admin', 'Test-Admin-Password-123!');
    const guardToken = await login('NG-1', 'guard');
    const supervisorToken = await login('SUP-1', 'supervisor');
    const initial = await request('/api/point-monitoring/night-hourly/settings', adminToken);
    assert.equal(initial.status, 200);
    assert.deepEqual(initial.data.map(item => item.enabled), [1, 1]);
    assert.equal((await request('/api/point-monitoring/night-hourly/settings', guardToken)).status, 403);
    const shiftSettings = await request('/api/point-monitoring/shift-photo/settings', adminToken);
    assert.equal(shiftSettings.status, 200);
    assert.equal(shiftSettings.data.find(item => item.location_code === 'NIGHT-A' && item.shift === 'Day Shift').enabled, 1);
    assert.equal(shiftSettings.data.find(item => item.location_code === 'NIGHT-A' && item.shift === 'Night Shift').enabled, 1);
    assert.equal((await request('/api/point-monitoring/shift-photo/settings', supervisorToken)).status, 403);
    assert.equal((await request('/api/point-monitoring/shift-photo/settings/NIGHT-A/Day%20Shift', guardToken, 'PUT', {
      enabled: false
    })).status, 403);
    assert.equal((await request('/api/point-monitoring/alerts/1/acknowledge', supervisorToken, 'POST', {})).status, 403);
    assert.equal((await request('/api/point-monitoring/shift-photo/settings/NIGHT-A/Morning%20Shift', adminToken, 'PUT', {
      enabled: false
    })).status, 400);

    const globalSettings = await request('/api/point-monitoring/settings', adminToken);
    assert.equal(globalSettings.status, 200);
    const changedGlobal = await request('/api/point-monitoring/settings', adminToken, 'PUT', {
      interval_minutes: 45,
      grace_minutes: globalSettings.data.grace_minutes,
      reminder_minutes: globalSettings.data.reminder_minutes,
      escalation_minutes: globalSettings.data.escalation_minutes
    });
    assert.equal(changedGlobal.status, 200);
    const nightOn = await request('/api/point-updates/status', guardToken);
    assert.equal(nightOn.data.required, true);
    assert.equal(nightOn.data.interval_minutes, 60);
    const dayGuardToken = await login('DG-1', 'guard');
    const dayStatus = await request('/api/point-updates/status', dayGuardToken);
    assert.equal(dayStatus.data.required, true);
    assert.equal(dayStatus.data.interval_minutes, 45);
    const dayOff = await request('/api/point-monitoring/shift-photo/settings/NIGHT-A/Day%20Shift', adminToken, 'PUT', {
      enabled: false
    });
    assert.equal(dayOff.status, 200);
    assert.equal(dayOff.data.shift, 'Day Shift');
    assert.equal((await request('/api/point-updates/status', dayGuardToken)).data.photo_update_enabled, false);
    assert.equal((await request('/api/point-updates/status', guardToken)).data.photo_update_enabled, true);
    const dayOn = await request('/api/point-monitoring/shift-photo/settings/NIGHT-A/Day%20Shift', adminToken, 'PUT', {
      enabled: true
    });
    assert.equal(dayOn.status, 200);
    assert.equal((await request('/api/point-updates/status', dayGuardToken)).data.photo_update_enabled, true);
    const shiftHistory = await request('/api/point-monitoring/shift-photo/history', adminToken);
    assert.equal(shiftHistory.status, 200);
    assert.equal(shiftHistory.data.filter(item => item.shift === 'Day Shift').length, 2);
    const eightHourNightToken = await login('N8-1', 'guard');
    const eightHourNightStatus = await request('/api/point-updates/status', eightHourNightToken);
    assert.equal(eightHourNightStatus.data.required, true);
    assert.equal(eightHourNightStatus.data.interval_minutes, 60);
    assert.equal((await request('/api/point-monitoring/night-hourly/settings/NIGHT-A', adminToken, 'PUT', { enabled: 'false' })).status, 400);

    const disabled = await request('/api/point-monitoring/night-hourly/settings/NIGHT-B', adminToken, 'PUT', { enabled: false });
    assert.equal(disabled.status, 200);
    assert.equal(disabled.data.enabled, 0);
    const nightOff = await request('/api/point-updates/status', guardToken);
    assert.equal(nightOff.data.required, false);
    assert.equal(nightOff.data.night_requirement_enabled, false);
    assert.equal((await request('/api/point-updates', guardToken, 'POST', { photo: 'new-photo', location: '0, 0' })).status, 403);
    const perLocation = await request('/api/point-monitoring/night-hourly/settings', adminToken);
    assert.equal(perLocation.data.find(item => item.location_code === 'NIGHT-A').enabled, 1);
    assert.equal(perLocation.data.find(item => item.location_code === 'NIGHT-B').enabled, 0);
    const historyAfterOff = await request('/api/point-monitoring/night-hourly/history', adminToken);
    assert.equal(historyAfterOff.data.length, 1);
    assert.equal(historyAfterOff.data[0].previous_enabled, 1);
    assert.equal(historyAfterOff.data[0].enabled, 0);
    assert.equal((await request('/api/point-monitoring/night-hourly/settings/NIGHT-B', adminToken, 'PUT', { enabled: 'false' })).status, 400);

    const inspectDb = new sqlite3.Database(dbPath);
    const alertOff = await dbGet(inspectDb, `SELECT status FROM point_update_alerts WHERE staff_id='NG-1'`);
    const retainedPhoto = await dbGet(inspectDb, `SELECT photo FROM point_updates WHERE staff_id='NG-1'`);
    assert.equal(alertOff.status, 'DISABLED');
    assert.equal(retainedPhoto.photo, 'retained-old-photo');
    inspectDb.close();

    await stopServer(server);
    server = await startServer(port);
    const settingAfterRestart = await request('/api/point-monitoring/night-hourly/settings', adminToken);
    assert.equal(settingAfterRestart.data.find(item => item.location_code === 'NIGHT-B').enabled, 0);
    assert.equal((await request('/api/point-updates/status', guardToken)).data.night_requirement_enabled, false);

    const enabledAgain = await request('/api/point-monitoring/night-hourly/settings/NIGHT-B', adminToken, 'PUT', { enabled: true });
    assert.equal(enabledAgain.status, 200);
    const reenabledNight = await request('/api/point-updates/status', guardToken);
    assert.equal(reenabledNight.data.required, true);
    assert.equal(reenabledNight.data.interval_minutes, 60);
    const inspectAfterEnable = new sqlite3.Database(dbPath);
    const alertOn = await dbGet(inspectAfterEnable, `SELECT status FROM point_update_alerts WHERE staff_id='NG-1'`);
    const historyCount = await dbGet(inspectAfterEnable, `SELECT COUNT(*) AS count FROM night_hourly_photo_setting_history`);
    assert.equal(alertOn.status, 'ACTIVE');
    assert.equal(historyCount.count, 2);
    inspectAfterEnable.close();
    console.log('Point update shift controls integration tests passed.');
  } finally {
    if (server) await stopServer(server);
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
