if (process.env.NODE_ENV === 'production' || process.env.HOSTINGER_DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH) {
  console.error('Refusing to seed payroll demo data in a production/hosted environment.');
  process.exit(1);
}

const fs = require('fs');
const path = require('path');
const sqlite3 = require('sqlite3').verbose();
const bcrypt = require('bcryptjs');

const dataDir = path.join(__dirname, 'data', 'payroll-demo');
fs.mkdirSync(dataDir, { recursive: true });
const db = new sqlite3.Database(path.join(dataDir, 'sndf.db'));
const run = (sql, params = []) => new Promise((resolve, reject) => {
  db.run(sql, params, function (err) {
    if (err) reject(err);
    else resolve(this);
  });
});
const get = (sql, params = []) => new Promise((resolve, reject) => {
  db.get(sql, params, (err, row) => err ? reject(err) : resolve(row));
});
const all = (sql, params = []) => new Promise((resolve, reject) => {
  db.all(sql, params, (err, rows) => err ? reject(err) : resolve(rows));
});
const roundMoney = amount => Math.round((Number(amount) + Number.EPSILON) * 100) / 100;
const pad = (value, length = 2) => String(value).padStart(length, '0');
const openMonths = () => {
  const now = new Date();
  return [2, 1].map(offset => {
    const date = new Date(now.getFullYear(), now.getMonth() - offset, 1);
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}`;
  });
};
const monthDates = (period, staffIndex) => {
  const [year, month] = period.split('-').map(Number);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const dates = [];
  for (let day = 1; day <= lastDay; day++) {
    if (new Date(Date.UTC(year, month - 1, day)).getUTCDay() !== 0) dates.push(day);
  }
  if (dates.length > 26) dates.splice((staffIndex - 1) % dates.length, 1);
  while (dates.length < 26) {
    const sunday = Array.from({ length: lastDay }, (_, index) => index + 1)
      .find(day => new Date(Date.UTC(year, month - 1, day)).getUTCDay() === 0 && !dates.includes(day));
    if (!sunday) throw new Error(`Could not create a 26-day demo roster for ${period}`);
    dates.push(sunday);
  }
  return dates.sort((a, b) => a - b).slice(0, 26);
};
const insertIfMissing = async (table, columns, values, where, params) => {
  const insertCount = (values.match(/\?/g) || []).length;
  const insertParams = params.slice(0, insertCount);
  const lookupParams = params.slice(insertCount);
  if (await get(`SELECT 1 AS found FROM ${table} WHERE ${where} LIMIT 1`, lookupParams)) return false;
  await run(`INSERT INTO ${table}(${columns}) VALUES(${values})`, insertParams);
  return true;
};

async function createSchema() {
  const statements = [
    `CREATE TABLE IF NOT EXISTS staff (
      id INTEGER PRIMARY KEY AUTOINCREMENT, role TEXT NOT NULL, name TEXT NOT NULL,
      staff_id TEXT UNIQUE NOT NULL, password TEXT NOT NULL, post TEXT, salary REAL DEFAULT 0,
      location_code TEXT, parent_id TEXT, status TEXT DEFAULT 'active', department TEXT DEFAULT '',
      contact_number TEXT DEFAULT ''
    )`,
    `CREATE TABLE IF NOT EXISTS locations (
      id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
      address TEXT DEFAULT '', latitude REAL NOT NULL DEFAULT 21.1458, longitude REAL NOT NULL DEFAULT 79.0882,
      radius_meters INTEGER NOT NULL DEFAULT 200, duty_shift TEXT NOT NULL DEFAULT '12_hour',
      duty_hours INTEGER NOT NULL DEFAULT 12, active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS location_assignments (
      id INTEGER PRIMARY KEY AUTOINCREMENT, location_id INTEGER, location_code TEXT NOT NULL,
      staff_id TEXT NOT NULL, assigned_by TEXT NOT NULL, assigned_at TEXT DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(location_id,staff_id)
    )`,
    `CREATE TABLE IF NOT EXISTS attendance (
      id INTEGER PRIMARY KEY AUTOINCREMENT, staff_id TEXT, name TEXT, date TEXT, photo TEXT,
      location TEXT, shift TEXT, duty_hours INTEGER DEFAULT 12, check_in TEXT, check_in_at TEXT,
      check_out TEXT, hours_worked REAL DEFAULT 0, attendance_status TEXT DEFAULT 'Present'
    )`,
    `CREATE TABLE IF NOT EXISTS fines (
      id INTEGER PRIMARY KEY AUTOINCREMENT, guard_id TEXT, reason TEXT, amount REAL,
      issued_by TEXT, created_at TEXT, photo TEXT DEFAULT ''
    )`,
    `CREATE TABLE IF NOT EXISTS advances (
      id INTEGER PRIMARY KEY AUTOINCREMENT, staff_id TEXT, amount REAL NOT NULL,
      note TEXT, given_by TEXT, created_at TEXT
    )`,
    `CREATE TABLE IF NOT EXISTS payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT, staff_id TEXT NOT NULL, amount REAL NOT NULL,
      paid_by TEXT NOT NULL, paid_at TEXT NOT NULL, note TEXT, payroll_period TEXT
    )`,
    `CREATE TABLE IF NOT EXISTS point_transfer_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT, staff_id TEXT NOT NULL, staff_name TEXT NOT NULL,
      staff_role TEXT NOT NULL, from_location TEXT, to_location TEXT NOT NULL, reason TEXT,
      status TEXT DEFAULT 'Pending', requested_at TEXT NOT NULL, reviewed_at TEXT, reviewed_by TEXT
    )`,
    `CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT, staff_id TEXT NOT NULL, title TEXT NOT NULL,
      message TEXT NOT NULL, type TEXT DEFAULT 'info', is_read INTEGER DEFAULT 0,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS notices (
      id INTEGER PRIMARY KEY AUTOINCREMENT, from_role TEXT, to_role TEXT, message TEXT,
      reply TEXT, created_at TEXT
    )`,
    `CREATE TABLE IF NOT EXISTS help_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT, from_role TEXT, message TEXT, response TEXT,
      created_at TEXT
    )`,
    `CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, description TEXT,
      priority TEXT DEFAULT 'Normal', created_by TEXT NOT NULL, created_by_role TEXT NOT NULL,
      assigned_to TEXT NOT NULL, assigned_role TEXT NOT NULL, due_at TEXT,
      status TEXT DEFAULT 'Pending', started_at TEXT, completed_at TEXT, last_update TEXT,
      report_summary TEXT, report_time_summary TEXT, report_result TEXT, report_issues TEXT,
      report_next_action TEXT, created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS task_updates (
      id INTEGER PRIMARY KEY AUTOINCREMENT, task_id INTEGER NOT NULL, staff_id TEXT NOT NULL,
      staff_name TEXT, update_text TEXT NOT NULL, status TEXT, created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT, actor_id TEXT, actor_role TEXT,
      action TEXT NOT NULL, target_id TEXT, details TEXT, created_at TEXT NOT NULL
    )`
  ];
  for (const statement of statements) await run(statement);
}

async function ensureLocation(code, name) {
  const existing = await get('SELECT code,name,address FROM locations WHERE code=?', [code]);
  if (existing) {
    if (existing.name !== name || existing.address !== 'Demo testing location') {
      throw new Error(`Location code collision: ${code}. No existing record was changed.`);
    }
    return get('SELECT id FROM locations WHERE code=?', [code]);
  }
  await run(`INSERT INTO locations(code,name,address,latitude,longitude,radius_meters,duty_shift,duty_hours,active)
    VALUES(?,?,?,21.1458,79.0882,500,'12_hour',12,1)`,
  [code, name, 'Demo testing location']);
  return get('SELECT id FROM locations WHERE code=?', [code]);
}

async function ensurePerson(person, passwordHash) {
  const existing = await get('SELECT role,name,salary,location_code FROM staff WHERE staff_id=?', [person.staff_id]);
  if (existing) {
    if (existing.role !== person.role || existing.name !== person.name || Number(existing.salary) !== person.salary) {
      throw new Error(`Staff ID collision: ${person.staff_id}. No existing record was changed.`);
    }
    return;
  }
  await run(`INSERT INTO staff(role,name,staff_id,password,post,salary,location_code,parent_id,status,department,contact_number)
    VALUES(?,?,?,?,?,?,?,?, 'active','Demo Testing',?)`,
  [person.role, person.name, person.staff_id, passwordHash, person.post, person.salary,
    person.location_code, person.parent_id, person.contact_number]);
}

async function addAttendance(people, periods) {
  const attendanceSummary = new Map();
  for (const person of people.filter(item => item.role !== 'admin')) {
    const staffIndex = person.demoIndex;
    for (let monthIndex = 0; monthIndex < periods.length; monthIndex++) {
      const period = periods[monthIndex];
      const dates = monthDates(period, staffIndex + monthIndex);
      const absentCount = (staffIndex + monthIndex * 2) % 6;
      const absentIndexes = new Set(Array.from({ length: absentCount }, (_, index) => (staffIndex * 7 + monthIndex * 11 + index * 5) % dates.length));
      const leaveIndex = staffIndex % 7 === 0 ? (staffIndex + monthIndex) % dates.length : -1;
      const halfDayIndex = staffIndex % 5 === 0 ? (staffIndex + monthIndex + 3) % dates.length : -1;
      let actualAbsent = 0;
      for (let dayIndex = 0; dayIndex < dates.length; dayIndex++) {
        const day = dates[dayIndex], date = `${period}-${pad(day)}`;
        let status = absentIndexes.has(dayIndex) ? 'Absent' : 'Present';
        if (status === 'Absent') actualAbsent++;
        else if (dayIndex === leaveIndex) status = 'Leave';
        else if (dayIndex === halfDayIndex) status = 'Half Day - Demo';
        const present = status === 'Present' || status.startsWith('Half Day');
        const checkIn = present ? '08:00' : '';
        const checkOut = status === 'Present' ? '20:00' : status.startsWith('Half Day') ? '14:00' : null;
        const hours = status === 'Present' ? 12 : status.startsWith('Half Day') ? 6 : 0;
        const locationCode = person.staff_id === 'DEMO-G-001' && period === periods[0]
          ? 'DEMO-LOC-01'
          : person.location_code;
        const location = await get('SELECT name FROM locations WHERE code=?', [locationCode]);
        const exists = await get('SELECT id FROM attendance WHERE staff_id=? AND date=?', [person.staff_id, date]);
        if (!exists) {
          await run(`INSERT INTO attendance(staff_id,name,date,photo,location,shift,duty_hours,check_in,check_in_at,check_out,hours_worked,attendance_status)
            VALUES(?,?,?,'',?,'Day Shift',12,?,?,?,?,?)`,
          [person.staff_id, person.name, date, location?.name || locationCode, checkIn,
            present ? `${date}T08:00:00.000Z` : null, checkOut, hours, status]);
        }
      }
      attendanceSummary.set(`${person.staff_id}:${period}`, { absent: actualAbsent, total: dates.length });
    }
  }
  return attendanceSummary;
}

async function addPayrollTransactions(people, periods, attendanceSummary) {
  const staffIndex = new Map(people.map(person => [person.staff_id, person.demoIndex]));
  for (let monthIndex = 0; monthIndex < periods.length; monthIndex++) {
    const period = periods[monthIndex];
    for (const person of people.filter(item => ['field_officer', 'supervisor', 'guard'].includes(item.role))) {
      const index = staffIndex.get(person.staff_id);
      const attendance = attendanceSummary.get(`${person.staff_id}:${period}`);
      const eligibleForFine = ['supervisor', 'guard'].includes(person.role);
      if (eligibleForFine && attendance?.absent > 0) {
        const reason = `[DEMO] Attendance adjustment: ${attendance.absent} absent of 26 rostered days`;
        const fineAmount = roundMoney((person.salary / 26) * attendance.absent);
        const createdAt = `${period}-27T10:00:00.000Z`;
        await insertIfMissing('fines', 'guard_id,reason,amount,issued_by,created_at,photo',
          '?,?,?,?,?,?', 'guard_id=? AND reason=? AND created_at=?',
          [person.staff_id, reason, fineAmount, 'DEMO-ADM-01', createdAt, '',
            person.staff_id, reason, createdAt]);
      }
      if (eligibleForFine && (index + monthIndex) % 13 === 0) {
        const reason = '[DEMO] Uniform inspection fine';
        const createdAt = `${period}-28T10:00:00.000Z`;
        await insertIfMissing('fines', 'guard_id,reason,amount,issued_by,created_at,photo',
          '?,?,?,?,?,?', 'guard_id=? AND reason=? AND created_at=?',
          [person.staff_id, reason, 500, 'DEMO-ADM-02', createdAt, '',
            person.staff_id, reason, createdAt]);
      }
      if ((index + monthIndex) % 7 === 2) {
        const note = `[DEMO] Advance for ${period}`;
        const createdAt = `${period}-10T09:00:00.000Z`;
        await insertIfMissing('advances', 'staff_id,amount,note,given_by,created_at',
          '?,?,?,?,?', 'staff_id=? AND note=? AND created_at=?',
          [person.staff_id, 1500 + (index % 4) * 500, note,
            index % 2 ? 'DEMO-ADM-01' : 'DEMO-ADM-02', createdAt,
            person.staff_id, note, createdAt]);
      }

      const fineRow = await get('SELECT COALESCE(SUM(amount),0) AS total FROM fines WHERE guard_id=? AND substr(created_at,1,7)=?',
        [person.staff_id, period]);
      const advanceRow = await get('SELECT COALESCE(SUM(amount),0) AS total FROM advances WHERE staff_id=? AND substr(created_at,1,7)=?',
        [person.staff_id, period]);
      const netPayable = Math.max(0, roundMoney(person.salary - Number(fineRow.total || 0) - Number(advanceRow.total || 0)));
      const paymentMode = (index + monthIndex) % 3;
      const amount = paymentMode === 0 ? netPayable : paymentMode === 1 ? roundMoney(netPayable * 0.4) : 0;
      if (amount > 0) {
        const paidAt = `${period}-${new Date(Number(period.slice(0, 4)), Number(period.slice(5, 7)), 0).getDate()}T15:00:00.000Z`;
        const note = `[DEMO] Payroll payment ${period}`;
        await insertIfMissing('payments', 'staff_id,amount,paid_by,paid_at,note,payroll_period',
          '?,?,?,?,?,?', 'staff_id=? AND payroll_period=? AND note=?',
          [person.staff_id, amount, index % 2 ? 'DEMO-ADM-01' : 'DEMO-ADM-02',
            paidAt, note, period, person.staff_id, period, note]);
      }
    }
  }
}

async function addLocationsAndStaff(periods) {
  const locations = Array.from({ length: 5 }, (_, index) => ({
    code: `DEMO-LOC-${pad(index + 1)}`,
    name: `Demo Site ${pad(index + 1)}`
  }));
  for (const location of locations) await ensureLocation(location.code, location.name);

  const people = [];
  for (let index = 1; index <= 2; index++) {
    people.push({
      role: 'admin', name: `Demo Admin ${pad(index)}`, staff_id: `DEMO-ADM-${pad(index)}`,
      post: 'Admin', salary: 45000, location_code: locations[0].code,
      parent_id: 'adi123', contact_number: `900000${pad(index, 4)}`,
      demoIndex: index
    });
  }
  for (let index = 1; index <= 3; index++) {
    people.push({
      role: 'field_officer', name: `Demo Field Officer ${pad(index)}`,
      staff_id: `DEMO-FO-${pad(index)}`, post: 'Field Officer', salary: 35000,
      location_code: locations[(index - 1) % locations.length].code,
      parent_id: 'DEMO-ADM-01', contact_number: `900001${pad(index, 4)}`,
      demoIndex: 10 + index
    });
  }
  for (let index = 1; index <= 5; index++) {
    const parentIndex = ((index - 1) % 3) + 1;
    people.push({
      role: 'supervisor', name: `Demo Supervisor ${pad(index)}`,
      staff_id: `DEMO-SUP-${pad(index)}`, post: 'Supervisor', salary: 29000,
      location_code: locations[index - 1].code,
      parent_id: `DEMO-FO-${pad(parentIndex)}`, contact_number: `900002${pad(index, 4)}`,
      demoIndex: 20 + index
    });
  }
  for (let index = 1; index <= 50; index++) {
    const locationIndex = Math.floor((index - 1) / 10);
    const supervisorIndex = locationIndex + 1;
    people.push({
      role: 'guard', name: `Demo Guard ${pad(index, 3)}`,
      staff_id: `DEMO-G-${pad(index, 3)}`, post: 'Guard', salary: 22000,
      location_code: locations[locationIndex].code,
      parent_id: `DEMO-SUP-${pad(supervisorIndex)}`,
      contact_number: `900003${pad(index, 4)}`,
      demoIndex: 100 + index
    });
  }
  const movedGuard = people.find(person => person.staff_id === 'DEMO-G-001');
  movedGuard.location_code = locations[1].code;

  const passwordHash = await bcrypt.hash('Demo@123', 10);
  for (const person of people) await ensurePerson(person, passwordHash);
  for (const person of people.filter(item => item.role === 'field_officer')) {
    const assignedCodes = person.staff_id === 'DEMO-FO-01'
      ? [locations[0].code, locations[1].code]
      : person.staff_id === 'DEMO-FO-02'
        ? [locations[2].code, locations[3].code]
        : [locations[4].code];
    for (const code of assignedCodes) {
      const location = await get('SELECT id FROM locations WHERE code=?', [code]);
      await run(`INSERT OR IGNORE INTO location_assignments(location_id,location_code,staff_id,assigned_by)
        VALUES(?,?,?,?)`, [location.id, code, person.staff_id, 'DEMO-ADM-01']);
    }
  }
  const transfer = await get("SELECT id FROM point_transfer_requests WHERE staff_id='DEMO-G-001' AND status='Direct'");
  if (!transfer) {
    await run(`INSERT INTO point_transfer_requests(staff_id,staff_name,staff_role,from_location,to_location,reason,status,requested_at)
      VALUES(?,?,?,?,?,?,?,?)`,
    ['DEMO-G-001', movedGuard.name, 'guard', locations[0].code, locations[1].code,
      '[DEMO] Approved location transfer for payroll history test', 'Direct', `${periods[1]}-15T10:00:00.000Z`]);
  }
  return { people, locations };
}

async function addNoticesHelpTasks(people, periods) {
  const createdAt = `${periods[1]}-20T10:00:00.000Z`;
  const notices = [
    ['admin', 'all', `[DEMO] Test notice: payroll and attendance data cover ${periods.join(' and ')}.`],
    ['admin', 'guard', '[DEMO] Reminder: check attendance, payment status and site instructions.']
  ];
  for (const [fromRole, toRole, message] of notices) {
    await insertIfMissing('notices', 'from_role,to_role,message,created_at',
      '?,?,?,?', 'message=?', [fromRole, toRole, message, createdAt, message]);
  }
  const helpRequests = [
    ['guard', '[DEMO] Help request: please confirm my November payment status.', 'Demo response: check Salary Status for the selected month.'],
    ['supervisor', '[DEMO] Help request: request guidance for attendance correction.', null]
  ];
  for (const [fromRole, message, response] of helpRequests) {
    await insertIfMissing('help_requests', 'from_role,message,response,created_at',
      '?,?,?,?', 'message=?', [fromRole, message, response, createdAt, message]);
  }
  const admin = people.find(person => person.staff_id === 'DEMO-ADM-01');
  const tasks = [
    { title: '[DEMO] Review monthly attendance exceptions', assigned: 'DEMO-FO-01', role: 'field_officer', status: 'Pending' },
    { title: '[DEMO] Verify site roster and supervisor coverage', assigned: 'DEMO-SUP-02', role: 'supervisor', status: 'Started' },
    { title: '[DEMO] Submit sample site inspection report', assigned: 'DEMO-G-001', role: 'guard', status: 'Completed' }
  ];
  for (const [index, task] of tasks.entries()) {
    let existing = await get('SELECT id FROM tasks WHERE title=?', [task.title]);
    if (!existing) {
      const startedAt = task.status === 'Pending' ? null : `${periods[1]}-18T08:00:00.000Z`;
      const completedAt = task.status === 'Completed' ? `${periods[1]}-18T16:00:00.000Z` : null;
      const result = await run(`INSERT INTO tasks(title,description,priority,created_by,created_by_role,assigned_to,assigned_role,due_at,status,started_at,completed_at,last_update,report_summary,report_time_summary,report_result,report_issues,report_next_action,created_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [task.title, '[DEMO] Sample workflow task for section testing.', index === 1 ? 'High' : 'Normal',
        index === 1 ? 'DEMO-ADM-02' : admin.staff_id, 'admin', task.assigned, task.role,
        `${periods[1]}-30T18:00:00.000Z`, task.status, startedAt, completedAt,
        task.status === 'Pending' ? '' : '[DEMO] Sample update saved.',
        task.status === 'Completed' ? 'Sample site inspection completed.' : '',
        task.status === 'Completed' ? 'Completed within scheduled shift.' : '',
        task.status === 'Completed' ? 'Successful' : '',
        task.status === 'Completed' ? 'No issues reported.' : '',
        task.status === 'Completed' ? 'Continue normal site checks.' : '',
        createdAt]);
      existing = { id: result.lastID };
    }
    if (task.status !== 'Pending') {
      const updateText = task.status === 'Completed'
        ? '[DEMO] Inspection completed; report submitted.'
        : '[DEMO] Roster verification started.';
      await insertIfMissing('task_updates', 'task_id,staff_id,staff_name,update_text,status,created_at',
        '?,?,?,?,?,?', 'task_id=? AND update_text=?',
        [existing.id, task.assigned, people.find(person => person.staff_id === task.assigned).name,
          updateText, task.status, createdAt, existing.id, updateText]);
    }
  }
  await run(`INSERT INTO notifications(staff_id,title,message,type,created_at)
    SELECT ?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM notifications WHERE staff_id=? AND title=?)`,
  ['DEMO-G-001', 'Demo payroll status', '[DEMO] Salary payment history is available for the selected month.',
    'info', createdAt, 'DEMO-G-001', 'Demo payroll status']);
}

async function main() {
  await createSchema();
  await run('BEGIN IMMEDIATE');
  const periods = openMonths();
  const { people } = await addLocationsAndStaff(periods);
  const attendanceSummary = await addAttendance(people, periods);
  await addPayrollTransactions(people, periods, attendanceSummary);
  await addNoticesHelpTasks(people, periods);
  for (const period of periods) {
    await run(`INSERT INTO audit_logs(actor_id,actor_role,action,target_id,details,created_at)
      SELECT 'DEMO-ADM-01','admin','DEMO_SEED','DEMO-ADM-01',?,?
      WHERE NOT EXISTS (SELECT 1 FROM audit_logs WHERE action='DEMO_SEED' AND details=?)`,
    [`Payroll demo data initialized for ${period}`, `${period}-28T18:00:00.000Z`,
      `Payroll demo data initialized for ${period}`]);
  }
  await run('COMMIT');
  const totals = await all(`SELECT role,COUNT(*) AS total FROM staff
    WHERE staff_id LIKE 'DEMO-%' GROUP BY role ORDER BY role`);
  const attendanceRows = await all(`SELECT substr(date,1,7) AS period,COUNT(*) AS total,
      SUM(CASE WHEN attendance_status='Absent' THEN 1 ELSE 0 END) AS absent
    FROM attendance WHERE staff_id LIKE 'DEMO-%' GROUP BY substr(date,1,7) ORDER BY period`);
  console.log(`Payroll demo database: ${path.join(dataDir, 'sndf.db')}`);
  console.log(`Months: ${periods.join(', ')}; roster: 26 days per employee per month.`);
  console.log(`Staff: ${totals.map(row => `${row.role}=${row.total}`).join(', ')}`);
  console.log(`Attendance: ${attendanceRows.map(row => `${row.period} ${row.total} rows, ${row.absent} absent`).join('; ')}`);
  console.log('Payroll: fines/attendance adjustments, advances, full/partial/pending payments, and location transfer history included.');
  console.log('Other modules: locations, notices, help requests, notifications, tasks, task updates and audit entries included.');
  console.log('Demo password: Demo@123 (all DEMO-* accounts). Admin salary is stored as ₹45,000; Admins are excluded from payroll by existing role rules.');
}

main()
  .catch(async err => {
    try { await run('ROLLBACK'); } catch (_) {}
    console.error('Payroll demo seeding failed:', err.message);
    process.exitCode = 1;
  })
  .finally(() => db.close());
