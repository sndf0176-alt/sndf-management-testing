const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const sqlite3 = require('sqlite3').verbose();
const bcrypt = require('bcryptjs');

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'sndf-guard-transfer-'));
const getAvailablePort = () => new Promise((resolve, reject) => {
  const listener = net.createServer();
  listener.once('error', reject);
  listener.listen(0, '127.0.0.1', () => {
    const port = listener.address().port;
    listener.close(error => error ? reject(error) : resolve(port));
  });
});
const dateOffset = offset => {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() + offset);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};
const today = dateOffset(0);
const yesterday = dateOffset(-1);
const tomorrow = dateOffset(1);
const firstOfCurrentMonth = `${today.slice(0, 8)}01`;
const dbRun = (db, sql, args = []) => new Promise((resolve, reject) => {
  db.run(sql, args, function(error) { error ? reject(error) : resolve(this); });
});

async function main() {
  const port = await getAvailablePort();
  const server = spawn(process.execPath, ['server.js'], {
    cwd: __dirname,
    env: {
      ...process.env,
      DB_DIR: base,
      PORT: String(port),
      NODE_ENV: 'development',
      ADMIN_PASSWORD: 'Test-Admin-Password-123!'
    },
    stdio: 'ignore'
  });
  try {
    let ready = false;
    for (let attempt = 0; attempt < 60; attempt++) {
      try {
        if ((await fetch(`http://127.0.0.1:${port}/api/health`)).ok) {
          ready = true;
          break;
        }
      } catch {}
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    assert.equal(ready, true, 'isolated backend starts');

    const homeResponse = await fetch(`http://127.0.0.1:${port}/`);
    const homeHtml = await homeResponse.text();
    assert.equal(homeResponse.ok, true, 'home page loads');
    assert.match(homeHtml, /window\.location\.replace\('login\.html'\)/, 'home page opens staff login directly');
    const adminPage = await fetch(`http://127.0.0.1:${port}/admin.html`);
    const adminHtml = await adminPage.text();
    assert.equal(adminPage.ok, true, 'Admin page loads');
    assert.match(adminHtml, /id="pointGuardTransferForm"/, 'Guard transfer form is available on the Point Transfer page');
    const guardPage = await fetch(`http://127.0.0.1:${port}/guard.html`);
    const guardHtml = await guardPage.text();
    assert.match(guardHtml, /id="guardNotificationRows"/, 'Guard has an in-app notification list');
    assert.match(guardHtml, /<button data-view="notifications">/, 'Guard can open a dedicated notifications section');
    assert.match(guardHtml, /<section id="notifications" class="view hidden">[\s\S]*id="guardNotificationRows"[\s\S]*?<\/section>/,
      'Guard notifications are separate from the Home section');

    const db = new sqlite3.Database(path.join(base, 'sndf.db'));
    const password = await bcrypt.hash('test-password-123', 10);
    await dbRun(db, `INSERT INTO locations(code,name,address,latitude,longitude,radius_meters,duty_hours)
      VALUES('LOC-A','Location A','',0,0,1000,12),('LOC-B','Location B','',0,0,1000,12),('LOC-C','Location C','',0,0,1000,12)`);
    for (const [role, id, location, parent] of [
      ['field_officer', 'FO-TEST', 'LOC-A', ''],
      ['supervisor', 'SUP-A', 'LOC-A', 'FO-TEST'],
      ['supervisor', 'SUP-B', 'LOC-B', 'FO-TEST'],
      ['supervisor', 'SUP-C', 'LOC-C', 'FO-TEST'],
      ['guard', 'G-TEST', 'LOC-A', 'SUP-A'],
      ['guard', 'G-RELIEVER', 'LOC-A', 'SUP-A']
    ]) {
      await dbRun(db, `INSERT INTO staff(role,name,staff_id,password,post,salary,location_code,parent_id,status)
        VALUES(?,?,?,?,?,?,?,?,?)`, [role, id, id, password, role, 0, location, parent, 'active']);
    }
    await dbRun(db, `INSERT INTO attendance(staff_id,name,date,location,duty_location_code,shift,attendance_status)
      VALUES('G-TEST','G-TEST',?,'legacy location',NULL,'Day Shift','Present')`, [yesterday]);
    await dbRun(db, "UPDATE staff SET salary=22000 WHERE staff_id='G-TEST'");
    for (let day = 1; day <= 29; day++) {
      const date = `2024-02-${String(day).padStart(2, '0')}`;
      await dbRun(db, `INSERT INTO attendance(staff_id,name,date,location,duty_location_code,shift,duty_hours,
        check_out,hours_worked,attendance_status)
        VALUES('G-TEST','G-TEST',?,'LOC-A','LOC-A','Day Shift',12,'20:00',12,'Present - Shift Completed')`, [date]);
    }
    await dbRun(db, `INSERT INTO attendance(staff_id,name,date,location,duty_location_code,shift,duty_hours,
      check_out,hours_worked,attendance_status)
      VALUES('G-TEST','G-TEST','2024-02-01','LOC-A','LOC-A','Day Shift',12,'20:00',12,'Present - Manual Admin Entry')`);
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
    async function login(id, role, secret = 'test-password-123') {
      const result = await request('/api/login', null, 'POST', { staff_id: id, role, password: secret });
      assert.equal(result.status, 200, `login for ${id}`);
      return result.data.token;
    }

    const admin = await login('adi123', 'master_admin', 'Test-Admin-Password-123!');
    const fieldOfficer = await login('FO-TEST', 'field_officer');
    const rolelessLogin = await request('/api/login', null, 'POST', {
      staff_id: 'G-TEST',
      password: 'test-password-123'
    });
    assert.equal(rolelessLogin.status, 200, 'login succeeds without selecting a role');
    assert.equal(rolelessLogin.data.redirect, 'guard.html', 'dashboard is chosen from the account role');
    const supervisorA = await login('SUP-A', 'supervisor');
    const supervisorB = await login('SUP-B', 'supervisor');
    const supervisorC = await login('SUP-C', 'supervisor');
    const guard = await login('G-TEST', 'guard');
    const relieverGuard = await login('G-RELIEVER', 'guard');
    const payroll = await request('/api/account/payslip?month=2&year=2024', guard);
    assert.equal(payroll.status, 200, 'Guard can view own monthly payslip');
    assert.equal(payroll.data[0].daily_rate, 880, 'February base rate uses 29 days minus four');
    assert.equal(payroll.data[0].duty_days, 29, 'Same-date duplicate shift records count once for payroll');
    assert.equal(payroll.data[0].base_days, 25);
    assert.equal(payroll.data[0].weekly_off_worked_days, 4, 'Four extra fully attended days are marked as OT');
    assert.equal(payroll.data[0].weekly_off_ot, 3520);
    assert.equal(payroll.data[0].full_attendance_bonus_days, 5);
    const regularNet = payroll.data[0].gross_with_ot - payroll.data[0].full_attendance_bonus
      - payroll.data[0].total_deductions;
    assert.equal(payroll.data[0].full_attendance_bonus, Math.round(regularNet / 29 * 5 * 100) / 100);
    assert.equal(payroll.data[0].gross_with_ot, 25520 + payroll.data[0].full_attendance_bonus);
    assert.equal(payroll.data[0].net_payable, regularNet + payroll.data[0].full_attendance_bonus);
    const allLocations = (await request('/api/locations', admin)).data;
    const assignedLocationIds = allLocations
      .filter(location => ['LOC-A', 'LOC-B'].includes(location.code))
      .map(location => location.id);
    const locationAssignment = await request('/api/location-assignments', admin, 'POST', {
      staff_id: 'FO-TEST',
      location_ids: assignedLocationIds
    });
    assert.equal(locationAssignment.status, 200, 'Field Officer test locations are assigned');
    const selectedReliever = await request('/api/relievers/assign', fieldOfficer, 'POST', {
      staff_id: 'G-RELIEVER',
      location_code: 'LOC-B',
      end_date: tomorrow,
      duty_hours: 8,
      shift: 'Night Shift 8H'
    });
    assert.equal(selectedReliever.status, 200, 'Field Officer can assign a reliever shift');
    const relieverShift = await request('/api/shift-assignment/me', relieverGuard);
    assert.equal(relieverShift.data.assigned_shift, 'Night Shift 8H');
    assert.equal(relieverShift.data.duty_hours, 8);
    assert.equal(relieverShift.data.location_code, 'LOC-B');
    const allAttendanceForFieldOfficer = await request('/api/attendance', fieldOfficer);
    assert.ok(allAttendanceForFieldOfficer.data.some(row => row.staff_id === 'G-TEST'),
      'Field Officer can review another staff member attendance');
    const guardAttendance = await request('/api/attendance', guard);
    assert.ok(guardAttendance.data.length > 0 && guardAttendance.data.every(row => row.staff_id === 'G-TEST'),
      'Guard attendance remains limited to personal records');
    const fieldOfficerExport = await fetch(`http://127.0.0.1:${port}/api/attendance/export?layout=matrix&month=${yesterday.slice(0, 7)}`, {
      headers: { Authorization: `Bearer ${fieldOfficer}` }
    });
    assert.equal(fieldOfficerExport.status, 200, 'Field Officer can export the all-staff attendance matrix');
    const temporary = {
      assignment_type: 'TEMPORARY',
      guard_id: 'G-TEST',
      to_supervisor_id: 'SUP-B',
      to_location_code: 'LOC-B',
      duty_hours: 12,
      duty_shift: 'Day Shift',
      transfer_date: today,
      effective_date: today,
      end_date: today
    };
    const created = await request('/api/guard-assignments', admin, 'POST', temporary);
    assert.equal(created.status, 201);
    const temporaryShift = await request('/api/shift-assignment/me', guard);
    assert.equal(temporaryShift.data.assigned_shift, 'Day Shift');
    assert.equal(temporaryShift.data.duty_hours, 12);

    const staffBefore = (await request('/api/staff', admin)).data;
    const guardBefore = staffBefore.find(person => person.staff_id === 'G-TEST');
    assert.equal(guardBefore.parent_id, 'SUP-A');
    assert.equal(guardBefore.location_code, 'LOC-A');
    const [originalGuards, temporaryGuards] = await Promise.all([
      request('/api/my-guards', supervisorA),
      request('/api/my-guards', supervisorB)
    ]);
    assert.equal((await request('/api/guard-assignments', supervisorA)).status, 403);
    assert.equal((await request('/api/guard-assignments', supervisorB, 'POST', temporary)).status, 403);
    assert.ok(originalGuards.data.some(person => person.staff_id === 'G-TEST'));
    assert.ok(temporaryGuards.data.some(person =>
      person.staff_id === 'G-TEST' && person.assignment_tag === 'RELIEVER' && person.duty_location_code === 'LOC-B'));
    assert.equal((await request('/api/guard-assignments', admin, 'POST', temporary)).status, 409);

    const manualDayShift = await request('/api/attendance/manual', admin, 'POST', {
      staff_id: 'G-TEST', date: today, shift: 'Day Shift'
    });
    assert.equal(manualDayShift.status, 201);
    const manualNightShift = await request('/api/attendance/manual', admin, 'POST', {
      staff_id: 'G-TEST', date: today, shift: 'Night Shift'
    });
    assert.equal(manualNightShift.status, 201, 'another shift on the same date creates a separate Present record');
    const repeatedNightShift = await request('/api/attendance/manual', admin, 'POST', {
      staff_id: 'G-TEST', date: today, shift: 'Night Shift'
    });
    assert.equal(repeatedNightShift.status, 200, repeatedNightShift.data.error||'the same date and shift update the existing record');
    assert.equal(repeatedNightShift.data.id, manualNightShift.data.id);
    assert.equal((await request('/api/attendance/manual', admin, 'POST', {
      staff_id: 'G-TEST', date: today, shift: 'Morning Shift'
    })).status, 400, 'an 8-hour shift cannot be manually marked at a 12-hour point');
    const sameDateManualRecords = (await request('/api/attendance', admin)).data.filter(row =>
      row.staff_id === 'G-TEST' && row.date === today);
    assert.deepEqual(sameDateManualRecords.map(row => row.shift).sort(), ['Day Shift', 'Night Shift']);
    const existingManualAttendance = await request('/api/attendance/manual', admin, 'POST', {
      staff_id: 'G-TEST',
      date: yesterday,
      shift: 'Day Shift'
    });
    assert.equal(existingManualAttendance.status, 200, 'manual attendance updates an existing date instead of failing');
    const attendanceAfterManualUpdate = await request('/api/attendance', admin);
    const updatedYesterday = attendanceAfterManualUpdate.data.find(row =>
      row.staff_id === 'G-TEST' && row.date === yesterday);
    assert.equal(updatedYesterday.check_out, 'Manual', 'manual entry is closed and does not block future check-ins');
    assert.equal(updatedYesterday.hours_worked, 12, 'manual present counts as a completed full duty');
    assert.equal(attendanceAfterManualUpdate.data.filter(row =>
      row.staff_id === 'G-TEST' && row.date === yesterday).length, 1, 'manual update does not create a duplicate row');
    const temporaryAttendance = await request('/api/team-attendance', supervisorB);
    assert.ok(temporaryAttendance.data.some(row =>
      row.staff_id === 'G-TEST' && row.date === today && row.staff_location_code === 'LOC-B'));
    const monthStartAttendance = await request('/api/attendance/manual', admin, 'POST', {
      staff_id: 'G-RELIEVER',
      date: firstOfCurrentMonth
    });
    assert.equal(monthStartAttendance.status, 201, 'manual attendance accepts the first day of the current month');
    const savedMonthStartAttendance = await request('/api/attendance', admin);
    assert.ok(savedMonthStartAttendance.data.some(row =>
      row.staff_id === 'G-RELIEVER' && row.date === firstOfCurrentMonth &&
      String(row.attendance_status).startsWith('Present')),
    'manual attendance for the selected month date is marked Present');

    const futureTransfer = await request('/api/guard-assignments', admin, 'POST', {
      assignment_type: 'PERMANENT',
      guard_id: 'G-TEST',
      to_supervisor_id: 'SUP-C',
      to_location_code: 'LOC-C',
      transfer_date: today,
      effective_date: tomorrow
    });
    assert.equal(futureTransfer.status, 201);
    assert.equal(futureTransfer.data.status, 'PENDING');
    assert.equal((await request('/api/staff', admin)).data.find(person => person.staff_id === 'G-TEST').parent_id, 'SUP-A');

    const dueDb = new sqlite3.Database(path.join(base, 'sndf.db'));
    await dbRun(dueDb, `UPDATE guard_assignment_history SET effective_date=?,transfer_date=?
      WHERE assignment_type='PERMANENT' AND guard_id='G-TEST'`, [today, today]);
    dueDb.close();
    const guardAfter = (await request('/api/staff', admin)).data.find(person => person.staff_id === 'G-TEST');
    assert.equal(guardAfter.parent_id, 'SUP-C');
    assert.equal(guardAfter.location_code, 'LOC-C');

    const [oldAttendance, newAttendance, history] = await Promise.all([
      request('/api/team-attendance', supervisorA),
      request('/api/team-attendance', supervisorC),
      request('/api/guard-assignments', admin)
    ]);
    assert.ok(oldAttendance.data.some(row => row.staff_id === 'G-TEST' && row.date === yesterday));
    assert.ok(!oldAttendance.data.some(row => row.staff_id === 'G-TEST' && row.date === today));
    assert.ok(newAttendance.data.some(row => row.staff_id === 'G-TEST' && row.date === today));
    assert.ok(!newAttendance.data.some(row => row.staff_id === 'G-TEST' && row.date === yesterday));
    assert.equal(history.data.filter(row => row.guard_id === 'G-TEST').length, 2);
    const expireDb = new sqlite3.Database(path.join(base, 'sndf.db'));
    await dbRun(expireDb, `UPDATE guard_assignment_history SET end_date=?
      WHERE assignment_type='TEMPORARY' AND guard_id='G-TEST'`, [yesterday]);
    expireDb.close();
    const expiredTemporaryList = await request('/api/my-guards', supervisorB);
    assert.ok(!expiredTemporaryList.data.some(person => person.staff_id === 'G-TEST'));

    const sourceShifts = await request('/api/duty/shifts?location_code=LOC-C', admin);
    const destinationShifts = await request('/api/duty/shifts?location_code=LOC-B', admin);
    assert.equal(sourceShifts.status, 200);
    assert.equal(destinationShifts.status, 200);
    const sourceDayShift = sourceShifts.data.find(shift => shift.name === 'Day Shift');
    const destinationNightShift = destinationShifts.data.find(shift => shift.name === 'Night Shift');
    assert.ok(sourceDayShift && destinationNightShift, 'test points have configured 12-hour shifts');
    const ongoingDuty = await request('/api/duty/guard-assignments', admin, 'POST', {
      guard_id: 'G-TEST',
      location_code: 'LOC-C',
      shift_type_id: sourceDayShift.shift_type_id,
      start_date: today
    });
    assert.equal(ongoingDuty.status, 201, 'Guard has an ongoing duty before transfer');
    const transferDb = new sqlite3.Database(path.join(base, 'sndf.db'));
    await dbRun(transferDb, `INSERT INTO attendance(staff_id,name,date,location,duty_location_code,shift,check_in,attendance_status)
      VALUES('G-TEST','G-TEST',?,'LOC-C','LOC-C','Day Shift','09:00','Present - Shift Started')`, [today]);
    await dbRun(transferDb, `UPDATE duty_schedules SET duty_status='Open',actual_duty_start=?
      WHERE guard_id='G-TEST' AND location_code='LOC-C' AND schedule_date=?`,
    [`${today}T09:00:00.000Z`, today]);
    transferDb.close();
    const beforeCheckout = await request('/api/duty/guard-transfers', admin, 'POST', {
      guard_id: 'G-TEST',
      to_supervisor_id: 'SUP-B',
      to_location_code: 'LOC-B',
      duty_shift: 'Night Shift',
      transfer_date: today,
      effective_date: today,
      reason: 'Client point changed'
    });
    assert.equal(beforeCheckout.status, 409, 'transfer waits for attendance check-out');
    const checkoutDb = new sqlite3.Database(path.join(base, 'sndf.db'));
    await dbRun(checkoutDb, `UPDATE attendance SET check_out='21:00',hours_worked=12,
      attendance_status='Present - Shift Completed' WHERE staff_id='G-TEST' AND date=? AND shift='Day Shift'`,
    [today]);
    checkoutDb.close();
    const pointTransfer = await request('/api/duty/guard-transfers', admin, 'POST', {
      guard_id: 'G-TEST',
      to_supervisor_id: 'SUP-B',
      to_location_code: 'LOC-B',
      duty_shift: 'Night Shift',
      transfer_date: today,
      effective_date: today,
      reason: 'Client point changed'
    });
    assert.equal(pointTransfer.status, 201, pointTransfer.data.error);
    assert.equal(pointTransfer.data.cancelled_schedules, 0, 'the checked-out open duty is closed rather than cancelled');
    const transferredGuard = (await request('/api/staff', admin)).data.find(person => person.staff_id === 'G-TEST');
    assert.equal(transferredGuard.location_code, 'LOC-B');
    assert.equal(transferredGuard.parent_id, 'SUP-B');
    assert.equal(transferredGuard.assigned_shift, 'Night Shift');
    const dutyAssignments = await request('/api/duty/guard-assignments?guard=G-TEST', admin);
    assert.ok(dutyAssignments.data.some(assignment =>
      assignment.location_code === 'LOC-C' && assignment.active === 0));
    assert.ok(dutyAssignments.data.some(assignment =>
      assignment.location_code === 'LOC-B' && assignment.active === 1));
    const closedOldDuty = await request('/api/duty/schedules?location=LOC-C&from=' + today + '&to=' + today, admin);
    assert.ok(closedOldDuty.data.some(schedule =>
      schedule.guard_id === 'G-TEST' && schedule.duty_status === 'Closed'),
    'the checked-out source duty is closed as part of transfer');
    const transferHistory = (await request('/api/guard-assignments', admin)).data.find(item =>
      item.guard_id === 'G-TEST' && item.reason === 'Client point changed');
    assert.ok(transferHistory, 'transfer reason is stored in Guard transfer history');
    assert.equal(transferHistory.duty_shift, 'Night Shift');
    const guardNotifications = await request('/api/notifications', guard);
    assert.ok(guardNotifications.data.some(item =>
      item.type === 'guard-point-transfer' && item.message.includes('Client point changed')),
    'the Guard receives an in-app notification with the reason');
    console.log('Guard assignment integration tests passed.');
  } finally {
    if (server.exitCode === null && server.signalCode === null) {
      const exited = new Promise(resolve => server.once('exit', resolve));
      server.kill();
      await exited;
    }
    fs.rmSync(base, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
