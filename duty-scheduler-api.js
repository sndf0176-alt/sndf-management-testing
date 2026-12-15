const sqlite3 = require('sqlite3').verbose();

const VALID_STATUSES = ['Scheduled', 'Open', 'Closed', 'Absent', 'Replaced', 'Cancelled'];
const MANAGERS = ['master_admin', 'admin', 'field_officer'];
const DUTY_ROLES = [...MANAGERS, 'supervisor', 'guard', 'officer'];

function buildDutyWorkbook(title, headers, rows, { makeZip, excelColumnName, excelXml }) {
  const cell = (value, column, row, style) =>
    `<c r="${excelColumnName(column)}${row}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${excelXml(value)}</t></is></c>`;
  const rowXml = (index, values, style) =>
    `<row r="${index}">${values.map((value, column) => cell(value, column + 1, index, style)).join('')}</row>`;
  const lastColumn = excelColumnName(headers.length);
  const lastRow = rows.length + 3;
  const widths = headers.map((_, index) =>
    `<col min="${index + 1}" max="${index + 1}" width="20" customWidth="1"/>`).join('');
  const data = rows.map((row, index) => rowXml(index + 4, row, index % 2 ? 3 : 2)).join('');
  const worksheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
      <dimension ref="A1:${lastColumn}${Math.max(3, lastRow)}"/>
      <sheetViews><sheetView workbookViewId="0"><pane ySplit="3" topLeftCell="A4" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
      <cols>${widths}</cols><sheetData>
        <row r="1" ht="28" customHeight="1">${rowXml(1, [title], 1)}</row>
        ${rowXml(2, [`Generated: ${new Date().toISOString()}`], 2)}
        ${rowXml(3, headers, 4)}${data}
      </sheetData><autoFilter ref="A3:${lastColumn}${Math.max(3, lastRow)}"/>
      <mergeCells count="1"><mergeCell ref="A1:${lastColumn}1"/></mergeCells>
    </worksheet>`;
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
      <fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="16"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts>
      <fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF08284F"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF4F8FC"/><bgColor indexed="64"/></patternFill></fill></fills>
      <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
      <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
      <cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="0" fillId="3" borderId="0" xfId="0" applyFill="1"/><xf numFmtId="0" fontId="2" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs>
      <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
    </styleSheet>`;
  const files = [
    { name: '[Content_Types].xml', contents: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>' },
    { name: '_rels/.rels', contents: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
    { name: 'xl/workbook.xml', contents: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Duty Report" sheetId="1" r:id="rId1"/></sheets></workbook>' },
    { name: 'xl/_rels/workbook.xml.rels', contents: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>' },
    { name: 'xl/worksheets/sheet1.xml', contents: worksheet },
    { name: 'xl/styles.xml', contents: styles }
  ];
  return makeZip(files);
}

function dbGet(db, sql, params = []) {
  return new Promise((resolve, reject) => db.get(sql, params, (error, row) => error ? reject(error) : resolve(row)));
}

function dbAll(db, sql, params = []) {
  return new Promise((resolve, reject) => db.all(sql, params, (error, rows) => error ? reject(error) : resolve(rows)));
}

function dbRun(db, sql, params = []) {
  return new Promise((resolve, reject) => db.run(sql, params, function(error) {
    if (error) reject(error);
    else resolve({ lastID: this.lastID, changes: this.changes });
  }));
}

function sendError(res, error) {
  console.error('Duty scheduler request failed:', error.message);
  res.status(500).json({ error: 'Duty scheduler request failed' });
}

function validDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) &&
    !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) &&
    new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
}

function validTime(value) {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(String(value || ''));
}

function dutyWindow(date, start, end) {
  const startAt = new Date(`${date}T${start}:00`);
  const endAt = new Date(`${date}T${end}:00`);
  if (endAt <= startAt) endAt.setDate(endAt.getDate() + 1);
  return [startAt.getTime(), endAt.getTime()];
}

async function ensureDutySchema(db, done) {
  const statements = [
    `CREATE TABLE IF NOT EXISTS shift_types (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
      created_by TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS location_shift_types (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      location_code TEXT NOT NULL REFERENCES locations(code) ON UPDATE CASCADE ON DELETE RESTRICT,
      shift_type_id INTEGER NOT NULL REFERENCES shift_types(id) ON DELETE RESTRICT,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
      created_by TEXT REFERENCES staff(staff_id) ON UPDATE CASCADE ON DELETE RESTRICT,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(location_code,shift_type_id)
    )`,
    `CREATE TABLE IF NOT EXISTS duty_schedules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      schedule_date TEXT NOT NULL,
      location_code TEXT NOT NULL REFERENCES locations(code) ON UPDATE CASCADE ON DELETE RESTRICT,
      guard_id TEXT REFERENCES staff(staff_id) ON UPDATE CASCADE ON DELETE RESTRICT,
      reliever_id TEXT REFERENCES staff(staff_id) ON UPDATE CASCADE ON DELETE RESTRICT,
      shift_type_id INTEGER NOT NULL REFERENCES shift_types(id) ON DELETE RESTRICT,
      shift_name TEXT NOT NULL,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      duty_status TEXT NOT NULL DEFAULT 'Scheduled'
        CHECK(duty_status IN ('Scheduled','Open','Closed','Absent','Replaced','Cancelled')),
      assigned_by TEXT NOT NULL REFERENCES staff(staff_id) ON UPDATE CASCADE ON DELETE RESTRICT,
      remarks TEXT DEFAULT '',
      actual_duty_start TEXT,
      actual_duty_end TEXT,
      opened_by TEXT REFERENCES staff(staff_id) ON UPDATE CASCADE ON DELETE RESTRICT,
      closed_by TEXT REFERENCES staff(staff_id) ON UPDATE CASCADE ON DELETE RESTRICT,
      open_timestamp TEXT,
      close_timestamp TEXT,
      approved_by TEXT REFERENCES staff(staff_id) ON UPDATE CASCADE ON DELETE RESTRICT,
      approved_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(schedule_date, location_code, guard_id, shift_type_id)
    )`,
    `CREATE TABLE IF NOT EXISTS reliever_assignments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      schedule_id INTEGER NOT NULL UNIQUE REFERENCES duty_schedules(id) ON DELETE CASCADE,
      reliever_id TEXT NOT NULL REFERENCES staff(staff_id) ON UPDATE CASCADE ON DELETE RESTRICT,
      assigned_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      shift_type_id INTEGER NOT NULL REFERENCES shift_types(id) ON DELETE RESTRICT,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      replacement_guard_id TEXT REFERENCES staff(staff_id) ON UPDATE CASCADE ON DELETE RESTRICT,
      replacement_reason TEXT NOT NULL,
      assigned_by TEXT NOT NULL REFERENCES staff(staff_id) ON UPDATE CASCADE ON DELETE RESTRICT,
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS duty_status_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      schedule_id INTEGER NOT NULL REFERENCES duty_schedules(id) ON DELETE CASCADE,
      previous_status TEXT,
      new_status TEXT NOT NULL,
      changed_by TEXT NOT NULL REFERENCES staff(staff_id) ON UPDATE CASCADE ON DELETE RESTRICT,
      changed_at TEXT NOT NULL,
      note TEXT DEFAULT ''
    )`,
    `CREATE TABLE IF NOT EXISTS reliever_availability (
      staff_id TEXT PRIMARY KEY REFERENCES staff(staff_id) ON UPDATE CASCADE ON DELETE CASCADE,
      availability TEXT NOT NULL DEFAULT 'Available' CHECK(availability IN ('Available','Unavailable')),
      updated_by TEXT REFERENCES staff(staff_id) ON UPDATE CASCADE ON DELETE RESTRICT,
      updated_at TEXT NOT NULL
    )`,
    'CREATE INDEX IF NOT EXISTS idx_duty_schedule_date_location ON duty_schedules(schedule_date, location_code)',
    'CREATE INDEX IF NOT EXISTS idx_duty_schedule_guard_date ON duty_schedules(guard_id, schedule_date)',
    'CREATE INDEX IF NOT EXISTS idx_duty_schedule_reliever_date ON duty_schedules(reliever_id, schedule_date)',
    'CREATE INDEX IF NOT EXISTS idx_duty_schedule_status ON duty_schedules(duty_status, schedule_date)',
    'CREATE INDEX IF NOT EXISTS idx_location_shifts_location ON location_shift_types(location_code, active)',
    'CREATE INDEX IF NOT EXISTS idx_reliever_assignments_staff_dates ON reliever_assignments(reliever_id, assigned_date, end_date)',
    'CREATE INDEX IF NOT EXISTS idx_duty_status_history_schedule ON duty_status_history(schedule_id, changed_at)'
  ];
  try {
    for (const statement of statements) await dbRun(db, statement);
    for (const [name, start, end] of [
      ['Morning Shift', '06:00', '14:00'],
      ['Evening Shift', '14:00', '22:00'],
      ['Night Shift', '22:00', '06:00']
    ]) await dbRun(db, 'INSERT OR IGNORE INTO shift_types(name,start_time,end_time) VALUES(?,?,?)', [name, start, end]);
    await dbRun(db, `INSERT OR IGNORE INTO location_shift_types
      (location_code,shift_type_id,start_time,end_time,updated_at)
      SELECT l.code,s.id,s.start_time,s.end_time,CURRENT_TIMESTAMP
      FROM locations l CROSS JOIN shift_types s
      WHERE l.active=1 AND s.active=1`);
    done(null);
  } catch (error) {
    done(error);
  }
}

function installDutyRoutes(app, { db, dbPath, auth, roles, audit, makeZip, excelColumnName, excelXml }) {
  const manager = roles(...MANAGERS);
  const shiftManager = roles('master_admin', 'admin');
  const managerAndSupervisor = roles(...MANAGERS, 'supervisor');

  async function inTransaction(work) {
    const connection = new sqlite3.Database(dbPath);
    connection.configure('busyTimeout', 5000);
    try {
      await dbRun(connection, 'PRAGMA foreign_keys = ON');
      await dbRun(connection, 'BEGIN IMMEDIATE');
      const result = await work(connection);
      await dbRun(connection, 'COMMIT');
      return result;
    } catch (error) {
      try { await dbRun(connection, 'ROLLBACK'); } catch (rollbackError) {
        console.error('Duty transaction rollback failed:', rollbackError.message);
      }
      throw error;
    } finally {
      connection.close(error => {
        if (error) console.error('Duty transaction database close failed:', error.message);
      });
    }
  }

  async function allowedLocations(user) {
    if (user.role === 'master_admin' || user.role === 'admin') {
      return dbAll(db, 'SELECT code,name FROM locations WHERE active=1 ORDER BY name');
    }
    if (user.role === 'field_officer' || user.role === 'officer') {
      return dbAll(db, `SELECT l.code,l.name FROM locations l
        JOIN location_assignments a ON a.location_code=l.code
        WHERE a.staff_id=? AND l.active=1 ORDER BY l.name`, [user.staff_id]);
    }
    if (user.role === 'supervisor') {
      return dbAll(db, `SELECT code,name FROM locations WHERE active=1 AND
        (code=? OR code IN (SELECT location_code FROM staff WHERE parent_id=? OR reliever_parent_id=?))
        ORDER BY name`, [user.location_code || '', user.staff_id, user.staff_id]);
    }
    return [];
  }

  async function canAccessLocation(user, code) {
    const locations = await allowedLocations(user);
    return locations.some(location => location.code === code);
  }

  async function canAccessSchedule(user, schedule) {
    if (['master_admin', 'admin'].includes(user.role)) return true;
    if (user.role === 'guard') return schedule.guard_id === user.staff_id || schedule.reliever_id === user.staff_id;
    return canAccessLocation(user, schedule.location_code);
  }

  async function getSchedule(id, database = db) {
    return dbGet(database, `SELECT d.*,l.name AS location_name,g.name AS guard_name,
      r.name AS reliever_name,s.name AS assigned_by_name,rs.name AS replacement_guard_name,
      sh.start_time AS configured_start,sh.end_time AS configured_end
      FROM duty_schedules d JOIN locations l ON l.code=d.location_code
      LEFT JOIN staff g ON g.staff_id=d.guard_id LEFT JOIN staff r ON r.staff_id=d.reliever_id
      LEFT JOIN staff s ON s.staff_id=d.assigned_by LEFT JOIN staff rs ON rs.staff_id=(
        SELECT replacement_guard_id FROM reliever_assignments WHERE schedule_id=d.id)
      JOIN shift_types sh ON sh.id=d.shift_type_id WHERE d.id=?`, [id]);
  }

  async function listSchedules(user, query = {}) {
    const params = [];
    const where = [];
    if (user.role === 'guard') {
      where.push(`(d.guard_id=? OR d.reliever_id=? OR
        (d.guard_id IS NULL AND d.location_code=(SELECT location_code FROM staff WHERE staff_id=?)))`);
      params.push(user.staff_id, user.staff_id, user.staff_id);
    } else if (user.role === 'field_officer' || user.role === 'officer') {
      where.push('d.location_code IN (SELECT location_code FROM location_assignments WHERE staff_id=?)');
      params.push(user.staff_id);
    } else if (user.role === 'supervisor') {
      where.push(`(d.location_code=? OR d.location_code IN
        (SELECT location_code FROM staff WHERE parent_id=? OR reliever_parent_id=?))`);
      params.push(user.location_code || '', user.staff_id, user.staff_id);
    }
    if (query.from) { where.push('d.schedule_date>=?'); params.push(query.from); }
    if (query.to) { where.push('d.schedule_date<=?'); params.push(query.to); }
    if (query.location) { where.push('d.location_code=?'); params.push(query.location); }
    if (query.guard) {
      where.push(`(d.guard_id=? OR d.reliever_id=? OR
        (d.guard_id IS NULL AND d.location_code=(SELECT location_code FROM staff WHERE staff_id=?)))`);
      params.push(query.guard, query.guard, query.guard);
    }
    if (query.status) { where.push('d.duty_status=?'); params.push(query.status); }
    if (query.shift) { where.push('d.shift_type_id=?'); params.push(Number(query.shift)); }
    return dbAll(db, `SELECT d.*,l.name AS location_name,
      CASE WHEN d.guard_id IS NULL THEN (SELECT group_concat(gs.name, ', ') FROM staff gs
        WHERE gs.role='guard' AND gs.status='active' AND gs.location_code=d.location_code)
        ELSE g.name END AS guard_name,
      CASE WHEN d.guard_id IS NULL THEN (SELECT group_concat(gs.staff_id, ', ') FROM staff gs
        WHERE gs.role='guard' AND gs.status='active' AND gs.location_code=d.location_code)
        ELSE d.guard_id END AS assigned_guard_ids,
      g.contact_number AS guard_mobile,r.name AS reliever_name,r.contact_number AS reliever_mobile,
      a.name AS assigned_by_name,ra.assigned_date AS reliever_assigned_date,
      ra.end_date AS reliever_end_date,ra.replacement_guard_id,ra.replacement_reason
      FROM duty_schedules d JOIN locations l ON l.code=d.location_code
      LEFT JOIN staff g ON g.staff_id=d.guard_id LEFT JOIN staff r ON r.staff_id=d.reliever_id
      LEFT JOIN staff a ON a.staff_id=d.assigned_by
      LEFT JOIN reliever_assignments ra ON ra.schedule_id=d.id
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY d.schedule_date,d.start_time,d.location_code LIMIT 1500`, params);
  }

  async function validateAssignment(user, data, scheduleId = null, database = db) {
    if (!validDate(data.schedule_date)) {
      throw Object.assign(new Error('Enter a valid schedule date'), { status: 400 });
    }
    if (!await canAccessLocation(user, data.location_code)) {
      throw Object.assign(new Error('You are not authorized to assign this location'), { status: 403 });
    }
    const location = await dbGet(database, 'SELECT code FROM locations WHERE code=? AND active=1', [data.location_code]);
    if (!location) throw Object.assign(new Error('Select an active, valid Location Code'), { status: 400 });
    const shift = await dbGet(database, `SELECT st.id,st.name,lst.start_time,lst.end_time,lst.id AS location_shift_id
      FROM location_shift_types lst JOIN shift_types st ON st.id=lst.shift_type_id
      WHERE lst.location_code=? AND lst.shift_type_id=? AND lst.active=1 AND st.active=1`,
    [data.location_code, Number(data.shift_type_id)]);
    if (!shift || !validTime(shift.start_time) || !validTime(shift.end_time)) {
      throw Object.assign(new Error('Select a valid shift configured for this location'), { status: 400 });
    }
    data.start_time = shift.start_time;
    data.end_time = shift.end_time;
    const warnings = [];
    let ids = [...new Set([data.guard_id, data.reliever_id].filter(Boolean))];
    const locationWide = !data.guard_id && !data.reliever_id;
    if (locationWide) {
      const locationStaff = await dbAll(database, `SELECT staff_id,name,role,status,is_reliever,location_code
        FROM staff WHERE role='guard' AND status='active' AND location_code=? ORDER BY name`,
      [data.location_code]);
      ids = locationStaff.map(person => person.staff_id);
      if (!locationStaff.length) warnings.push('This location has no active Guards assigned.');
      const onLeave = [];
      for (const person of locationStaff) {
        const leave = await dbGet(database, `SELECT id FROM attendance
          WHERE staff_id=? AND date=? AND lower(COALESCE(attendance_status,''))='leave' LIMIT 1`,
        [person.staff_id, data.schedule_date]);
        if (leave) onLeave.push(person.name);
      }
      if (onLeave.length) warnings.push(`Approved leave recorded for: ${onLeave.join(', ')}.`);
      const locationSchedules = await dbAll(database, `SELECT id,schedule_date,start_time,end_time
        FROM duty_schedules WHERE location_code=? AND guard_id IS NULL AND duty_status!='Cancelled'
        AND id!=COALESCE(?,0)`, [data.location_code, scheduleId]);
      const [locationStart, locationEnd] = dutyWindow(data.schedule_date, data.start_time, data.end_time);
      if (locationSchedules.some(row => {
        const [start, end] = dutyWindow(row.schedule_date, row.start_time, row.end_time);
        return locationStart < end && start < locationEnd;
      })) throw Object.assign(new Error('This location already has an overlapping duty schedule'), { status: 409 });
    }
    for (const staffId of ids) {
      const person = await dbGet(database, `SELECT staff_id,name,role,status,is_reliever,location_code FROM staff WHERE staff_id=?`, [staffId]);
      if (!person || person.status !== 'active') throw Object.assign(new Error(`Staff member ${staffId} is missing or inactive`), { status: 400 });
      if (staffId === data.reliever_id && Number(person.is_reliever) !== 1) {
        throw Object.assign(new Error(`${staffId} is not registered as a reliever`), { status: 400 });
      }
      if (staffId === data.guard_id && person.role !== 'guard') {
        throw Object.assign(new Error(`${staffId} is not a Guard`), { status: 400 });
      }
      if (staffId === data.reliever_id) {
        const availability = await dbGet(database, 'SELECT availability FROM reliever_availability WHERE staff_id=?', [staffId]);
        if (availability && availability.availability !== 'Available') {
          throw Object.assign(new Error(`Reliever ${staffId} is unavailable`), { status: 409 });
        }
      }
      const leave = await dbGet(database, `SELECT id FROM attendance
        WHERE staff_id=? AND date=? AND lower(COALESCE(attendance_status,''))='leave' LIMIT 1`, [staffId, data.schedule_date]);
      if (leave && !locationWide) throw Object.assign(new Error(`${person.name} has approved leave on ${data.schedule_date}`), { status: 409 });
      const existing = await dbAll(database, `SELECT id,schedule_date,start_time,end_time FROM duty_schedules
        WHERE (guard_id=? OR reliever_id=? OR (guard_id IS NULL AND location_code=?))
        AND duty_status!='Cancelled' AND id!=COALESCE(?,0)`,
      [staffId, staffId, data.location_code, scheduleId]);
      const [newStart, newEnd] = dutyWindow(data.schedule_date, data.start_time, data.end_time);
      if (existing.some(row => {
        const [start, end] = dutyWindow(row.schedule_date, row.start_time, row.end_time);
        return newStart < end && start < newEnd;
      })) throw Object.assign(new Error(`${person.name} already has an overlapping duty assignment`), { status: 409 });
    }
    return { shift, warnings };
  }

  async function notifyStaff(staffId, title, message, type) {
    if (!staffId) return;
    await dbRun(db, `INSERT INTO notifications(staff_id,title,message,type,is_read,created_at)
      VALUES(?,?,?,?,0,?)`, [staffId, title, message, type, new Date().toISOString()]);
  }

  async function scheduleRecipients(schedule) {
    const recipients = schedule.guard_id
      ? [{ staff_id: schedule.guard_id }]
      : await dbAll(db, `SELECT staff_id FROM staff WHERE role='guard' AND status='active' AND location_code=?`,
        [schedule.location_code]);
    if (schedule.reliever_id) recipients.push({ staff_id: schedule.reliever_id });
    return [...new Set(recipients.map(recipient => recipient.staff_id))];
  }

  async function notifySchedule(schedule, title, message, type) {
    for (const staffId of await scheduleRecipients(schedule)) await notifyStaff(staffId, title, message, type);
  }

  app.get('/api/duty/meta', auth, roles(...DUTY_ROLES), async (req, res) => {
    try {
      const locations = await allowedLocations(req.user);
      let staff = [];
      if (MANAGERS.includes(req.user.role)) {
        const locationCodes = locations.map(row => row.code);
        if (locationCodes.length) {
          const marks = locationCodes.map(() => '?').join(',');
          staff = await dbAll(db, `SELECT s.staff_id,s.name,s.role,s.location_code,s.is_reliever,s.status,s.contact_number,
            COALESCE(a.availability,'Available') AS availability
            FROM staff s LEFT JOIN reliever_availability a ON a.staff_id=s.staff_id
            WHERE s.status='active' AND (s.role='guard' OR s.is_reliever=1)
            AND s.location_code IN (${marks}) ORDER BY s.name`, locationCodes);
        }
      } else if (req.user.role === 'supervisor') {
        staff = await dbAll(db, `SELECT s.staff_id,s.name,s.role,s.location_code,s.is_reliever,s.status,s.contact_number,
          COALESCE(a.availability,'Available') AS availability
          FROM staff s LEFT JOIN reliever_availability a ON a.staff_id=s.staff_id
          WHERE s.status='active' AND (s.parent_id=? OR s.reliever_parent_id=? OR s.location_code=?)
          AND (s.role='guard' OR s.is_reliever=1) ORDER BY s.name`,
        [req.user.staff_id, req.user.staff_id, req.user.location_code || '']);
      } else {
        staff = [{ staff_id: req.user.staff_id, name: req.user.name, role: req.user.role,
          location_code: req.user.location_code, is_reliever: req.user.is_reliever }];
      }
      res.json({ locations, staff, shifts: [] });
    } catch (error) { sendError(res, error); }
  });

  app.get('/api/duty/schedules', auth, roles(...DUTY_ROLES), async (req, res) => {
    try {
      if (req.query.location && !await canAccessLocation(req.user, String(req.query.location))) {
        return res.status(403).json({ error: 'You are not authorized to view this location' });
      }
      res.json(await listSchedules(req.user, req.query));
    } catch (error) { sendError(res, error); }
  });

  app.post('/api/duty/schedules', auth, managerAndSupervisor, async (req, res) => {
    if (!MANAGERS.includes(req.user.role)) return res.status(403).json({ error: 'Supervisors cannot create schedules' });
    const data = req.body || {};
    if (data.guard_id) return res.status(400).json({ error: 'Duty schedules are assigned by location; do not select an individual Guard ID' });
    try {
      const saved = await inTransaction(async transactionDb => {
        const { shift, warnings } = await validateAssignment(req.user, data, null, transactionDb);
        const now = new Date().toISOString();
        const result = await dbRun(transactionDb, `INSERT INTO duty_schedules
          (schedule_date,location_code,guard_id,shift_type_id,shift_name,start_time,end_time,duty_status,
           assigned_by,remarks,created_at,updated_at)
          VALUES(?,?,?,?,?,?,?,'Scheduled',?,?,?,?)`,
        [data.schedule_date, data.location_code, data.guard_id || null, shift.id, shift.name,
          data.start_time, data.end_time, req.user.staff_id, String(data.remarks || '').slice(0, 2000), now, now]);
        await dbRun(transactionDb, `INSERT INTO duty_status_history(schedule_id,previous_status,new_status,changed_by,changed_at,note)
          VALUES(?,NULL,'Scheduled',?,?,?)`, [result.lastID, req.user.staff_id, now, 'Schedule created']);
        return { id: result.lastID, warnings, shift };
      });
      await notifySchedule({ location_code: data.location_code }, 'New duty assigned',
        `${saved.shift.name} duty at ${data.location_code} on ${data.schedule_date}.`, 'duty-assigned');
      audit(req.user, 'DUTY_SCHEDULE_CREATED', saved.id, `${data.schedule_date} • ${data.location_code}`);
      res.status(201).json({ id: saved.id, warnings: saved.warnings });
    } catch (error) {
      if (error.status) return res.status(error.status).json({ error: error.message });
      if (String(error.message).includes('UNIQUE constraint failed')) return res.status(409).json({ error: 'This Guard already has this shift scheduled at the selected location and date' });
      sendError(res, error);
    }
  });

  app.post('/api/duty/reliever-assignments', auth, manager, async (req, res) => {
    const data = req.body || {};
    const dates = [];
    if (!validDate(data.start_date) || !validDate(data.end_date) || data.end_date < data.start_date) {
      return res.status(400).json({ error: 'Enter a valid assignment date range' });
    }
    const startDate = new Date(`${data.start_date}T00:00:00Z`);
    const endDate = new Date(`${data.end_date}T00:00:00Z`);
    if ((endDate - startDate) / 86400000 > 30) return res.status(400).json({ error: 'Reliever assignments are limited to 31 days at a time' });
    for (const date = new Date(startDate); date <= endDate; date.setUTCDate(date.getUTCDate() + 1)) dates.push(date.toISOString().slice(0, 10));
    if (!String(data.replacement_reason || '').trim()) return res.status(400).json({ error: 'Replacement reason is required' });
    try {
      const saved = await inTransaction(async transactionDb => {
        const ids = [];
        const warnings = [];
        for (const date of dates) {
          const assignment = { ...data, schedule_date: date, guard_id: data.replacement_guard_id || null, reliever_id: data.reliever_id };
          const { shift, warnings: assignmentWarnings } = await validateAssignment(req.user, assignment, null, transactionDb);
          warnings.push(...assignmentWarnings);
          const now = new Date().toISOString();
          const schedule = await dbRun(transactionDb, `INSERT INTO duty_schedules
            (schedule_date,location_code,guard_id,reliever_id,shift_type_id,shift_name,start_time,end_time,
             duty_status,assigned_by,remarks,created_at,updated_at)
            VALUES(?,?,?,?,?,?,?,?,'Replaced',?,?,?,?)`,
          [date, data.location_code, data.replacement_guard_id || null, data.reliever_id, shift.id, shift.name,
            shift.start_time, shift.end_time, req.user.staff_id, String(data.replacement_reason).slice(0, 1000), now, now]);
          await dbRun(transactionDb, `INSERT INTO reliever_assignments
            (schedule_id,reliever_id,assigned_date,end_date,shift_type_id,start_time,end_time,
             replacement_guard_id,replacement_reason,assigned_by,created_at)
            VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
          [schedule.lastID, data.reliever_id, date, data.end_date, shift.id, shift.start_time, shift.end_time,
            data.replacement_guard_id || null, String(data.replacement_reason).slice(0, 1000), req.user.staff_id, now]);
          await dbRun(transactionDb, `INSERT INTO duty_status_history(schedule_id,previous_status,new_status,changed_by,changed_at,note)
            VALUES(?,NULL,'Replaced',?,?,?)`, [schedule.lastID, req.user.staff_id, now, 'Reliever assigned']);
          ids.push(schedule.lastID);
        }
        return { ids, warnings };
      });
      await notifyStaff(data.reliever_id, 'Reliever duty assigned', `${data.location_code} • ${data.start_date} to ${data.end_date}.`, 'reliever-assigned');
      if (data.replacement_guard_id) await notifyStaff(data.replacement_guard_id, 'Reliever assigned', `A Reliever is assigned at ${data.location_code} for ${data.start_date} to ${data.end_date}.`, 'duty-replaced');
      audit(req.user, 'RELIEVER_ASSIGNED', data.reliever_id, `${data.location_code} • ${data.start_date} to ${data.end_date}`);
      res.status(201).json({ schedule_ids: saved.ids, warnings: [...new Set(saved.warnings)] });
    } catch (error) {
      if (error.status) return res.status(error.status).json({ error: error.message });
      sendError(res, error);
    }
  });

  app.put('/api/duty/schedules/:id', auth, managerAndSupervisor, async (req, res) => {
    if (!MANAGERS.includes(req.user.role)) return res.status(403).json({ error: 'Supervisors cannot edit schedules' });
    try {
      const saved = await inTransaction(async transactionDb => {
        const existing = await getSchedule(Number(req.params.id), transactionDb);
        if (!existing) throw Object.assign(new Error('Schedule not found'), { status: 404 });
        if (!await canAccessLocation(req.user, existing.location_code)) {
          throw Object.assign(new Error('You are not authorized to edit this location'), { status: 403 });
        }
        if (existing.reliever_id || existing.duty_status !== 'Scheduled') {
          throw Object.assign(new Error('Only Scheduled duties without a Reliever can be edited'), { status: 409 });
        }
        const data = { ...existing, ...req.body };
        const { shift, warnings } = await validateAssignment(req.user, data, existing.id, transactionDb);
        const now = new Date().toISOString();
        await dbRun(transactionDb, `UPDATE duty_schedules SET schedule_date=?,location_code=?,guard_id=?,shift_type_id=?,
          shift_name=?,start_time=?,end_time=?,remarks=?,updated_at=? WHERE id=?`,
        [data.schedule_date, data.location_code, data.guard_id || null, shift.id, shift.name,
          data.start_time, data.end_time, String(data.remarks || '').slice(0, 2000), now, existing.id]);
        return { existing, data, shift, warnings };
      });
      const { existing, data, shift, warnings } = saved;
      if (existing.guard_id !== (data.guard_id || null)) {
        await notifyStaff(existing.guard_id, 'Duty assignment changed', `Your duty assignment on ${existing.schedule_date} changed.`, 'duty-changed');
        await notifyStaff(data.guard_id, 'Duty assignment changed', `${shift.name} duty at ${data.location_code} on ${data.schedule_date}.`, 'duty-changed');
      }
      if (existing.location_code !== data.location_code) {
        await notifySchedule(existing, 'Duty location changed', `Your duty location changed from ${existing.location_code} to ${data.location_code}.`, 'duty-changed');
        await notifySchedule({ ...existing, location_code: data.location_code, guard_id: data.guard_id || null },
          'Duty location changed', `Your duty location changed to ${data.location_code}.`, 'duty-changed');
      }
      if (existing.start_time !== data.start_time || existing.end_time !== data.end_time) {
        await notifySchedule({ ...existing, ...data }, 'Duty timing changed',
          `Your duty timings changed to ${data.start_time}-${data.end_time}.`, 'duty-changed');
      }
      audit(req.user, 'DUTY_SCHEDULE_UPDATED', existing.id, `${data.schedule_date} • ${data.location_code}`);
      res.json({ message: 'Schedule updated', warnings });
    } catch (error) {
      if (error.status) return res.status(error.status).json({ error: error.message });
      sendError(res, error);
    }
  });

  app.patch('/api/duty/schedules/:id/status', auth, roles(...DUTY_ROLES), async (req, res) => {
    const status = String(req.body?.status || '');
    if (!VALID_STATUSES.includes(status)) return res.status(400).json({ error: 'Invalid duty status' });
    if (status === 'Scheduled') return res.status(400).json({ error: 'Create a new schedule to set its status to Scheduled' });
    if (req.user.role === 'guard' || req.user.role === 'officer') return res.status(403).json({ error: 'You cannot update duty status' });
    if (req.user.role === 'supervisor' && !['Absent', 'Replaced'].includes(status)) {
      return res.status(403).json({ error: 'Supervisors may only mark a duty Absent or Replaced' });
    }
    try {
      const changed = await inTransaction(async transactionDb => {
        const schedule = await getSchedule(Number(req.params.id), transactionDb);
        if (!schedule) throw Object.assign(new Error('Schedule not found'), { status: 404 });
        if (!await canAccessSchedule(req.user, schedule)) {
          throw Object.assign(new Error('You are not authorized to update this schedule'), { status: 403 });
        }
        if (req.user.role === 'supervisor' && schedule.duty_status === 'Cancelled') {
          throw Object.assign(new Error('Cancelled schedules cannot be updated'), { status: 409 });
        }
        if (status === 'Open' && !['Scheduled', 'Replaced'].includes(schedule.duty_status)) {
          throw Object.assign(new Error('Only a Scheduled or Replaced duty can be opened'), { status: 409 });
        }
        if (status === 'Closed' && schedule.duty_status !== 'Open') {
          throw Object.assign(new Error('Only an Open duty can be closed'), { status: 409 });
        }
        if (['Absent', 'Replaced'].includes(status) && schedule.duty_status !== 'Scheduled') {
          throw Object.assign(new Error('Only a Scheduled duty can be marked Absent or Replaced'), { status: 409 });
        }
        if (['Closed', 'Cancelled'].includes(schedule.duty_status) && status !== schedule.duty_status) {
          throw Object.assign(new Error('Closed or Cancelled duties cannot be changed'), { status: 409 });
        }
        const now = new Date().toISOString();
        const update = { opened_by: null, open_timestamp: null, actual_duty_start: null,
          closed_by: null, close_timestamp: null, actual_duty_end: null };
        if (status === 'Open') {
          update.opened_by = req.user.staff_id; update.open_timestamp = now;
          update.actual_duty_start = String(req.body?.actual_duty_start || now);
        }
        if (status === 'Closed') {
          update.closed_by = req.user.staff_id; update.close_timestamp = now;
          update.actual_duty_end = String(req.body?.actual_duty_end || now);
        }
        await dbRun(transactionDb, `UPDATE duty_schedules SET duty_status=?,updated_at=?,
          opened_by=COALESCE(?,opened_by),open_timestamp=COALESCE(?,open_timestamp),
          actual_duty_start=COALESCE(?,actual_duty_start),closed_by=COALESCE(?,closed_by),
          close_timestamp=COALESCE(?,close_timestamp),actual_duty_end=COALESCE(?,actual_duty_end)
          WHERE id=?`, [status, now, update.opened_by, update.open_timestamp,
          update.actual_duty_start, update.closed_by, update.close_timestamp,
          update.actual_duty_end, schedule.id]);
        await dbRun(transactionDb, `INSERT INTO duty_status_history(schedule_id,previous_status,new_status,changed_by,changed_at,note)
          VALUES(?,?,?,?,?,?)`, [schedule.id, schedule.duty_status, status, req.user.staff_id, now, String(req.body?.note || '').slice(0, 1000)]);
        return { schedule, now };
      });
      if (status === 'Cancelled') {
        await notifySchedule(changed.schedule, 'Duty cancelled',
          `Your ${changed.schedule.shift_name} duty on ${changed.schedule.schedule_date} was cancelled.`, 'duty-cancelled');
      }
      audit(req.user, 'DUTY_STATUS_CHANGED', changed.schedule.id, `${changed.schedule.duty_status} -> ${status}`);
      res.json({ message: 'Duty status updated' });
    } catch (error) {
      if (error.status) return res.status(error.status).json({ error: error.message });
      sendError(res, error);
    }
  });

  app.put('/api/duty/schedules/:id/approve', auth, roles('master_admin'), async (req, res) => {
    try {
      const schedule = await getSchedule(Number(req.params.id));
      if (!schedule) return res.status(404).json({ error: 'Schedule not found' });
      const now = new Date().toISOString();
      await dbRun(db, 'UPDATE duty_schedules SET approved_by=?,approved_at=?,updated_at=? WHERE id=?',
        [req.user.staff_id, now, now, schedule.id]);
      audit(req.user, 'DUTY_SCHEDULE_APPROVED', schedule.id, schedule.schedule_date);
      res.json({ message: 'Schedule approved' });
    } catch (error) { sendError(res, error); }
  });

  app.delete('/api/duty/schedules/:id', auth, roles('master_admin'), async (req, res) => {
    try {
      const schedule = await getSchedule(Number(req.params.id));
      if (!schedule) return res.status(404).json({ error: 'Schedule not found' });
      await dbRun(db, 'DELETE FROM duty_schedules WHERE id=?', [schedule.id]);
      audit(req.user, 'DUTY_SCHEDULE_DELETED', schedule.id, schedule.schedule_date);
      res.json({ message: 'Schedule deleted' });
    } catch (error) { sendError(res, error); }
  });

  app.get('/api/duty/shifts', auth, roles(...DUTY_ROLES), async (req, res) => {
    try {
      const locationCode = String(req.query.location_code || '');
      const permitted = await allowedLocations(req.user);
      if (locationCode && !permitted.some(location => location.code === locationCode)) {
        return res.status(403).json({ error: 'You are not authorized to view shifts for this location' });
      }
      const locations = locationCode ? permitted.filter(location => location.code === locationCode) : permitted;
      const codes = locations.map(location => location.code);
      if (!codes.length) return res.json([]);
      const marks = codes.map(() => '?').join(',');
      res.json(await dbAll(db, `SELECT lst.id,st.id AS shift_type_id,lst.location_code,l.name AS location_name,
        st.name,lst.start_time,lst.end_time,lst.active
        FROM location_shift_types lst JOIN shift_types st ON st.id=lst.shift_type_id
        JOIN locations l ON l.code=lst.location_code
        WHERE lst.location_code IN (${marks}) ORDER BY l.name,st.name`, codes));
    } catch (error) { sendError(res, error); }
  });

  app.post('/api/duty/shifts', auth, shiftManager, async (req, res) => {
    const { location_code: locationCode, name, start_time: start, end_time: end } = req.body || {};
    if (!String(locationCode || '').trim() || !String(name || '').trim() ||
      String(name).length > 80 || !validTime(start) || !validTime(end)) {
      return res.status(400).json({ error: 'Select a location and enter a shift name with valid start/end times' });
    }
    try {
      if (!await canAccessLocation(req.user, String(locationCode))) {
        return res.status(403).json({ error: 'You are not authorized to configure this location' });
      }
      const result = await inTransaction(async transactionDb => {
        let shift = await dbGet(transactionDb, 'SELECT id FROM shift_types WHERE lower(trim(name))=lower(trim(?))', [String(name).trim()]);
        if (!shift) {
          const created = await dbRun(transactionDb, `INSERT INTO shift_types(name,start_time,end_time,created_by)
            VALUES(?,?,?,?)`, [String(name).trim(), start, end, req.user.staff_id]);
          shift = { id: created.lastID };
        } else {
          await dbRun(transactionDb, 'UPDATE shift_types SET active=1 WHERE id=?', [shift.id]);
        }
        const existing = await dbGet(transactionDb, `SELECT id FROM location_shift_types
          WHERE location_code=? AND shift_type_id=?`, [locationCode, shift.id]);
        if (existing) throw Object.assign(new Error('This shift already exists for the selected location; edit its time instead'), { status: 409 });
        const saved = await dbRun(transactionDb, `INSERT INTO location_shift_types
          (location_code,shift_type_id,start_time,end_time,active,created_by,updated_at)
          VALUES(?,?,?,?,1,?,?)`, [locationCode, shift.id, start, end, req.user.staff_id, new Date().toISOString()]);
        return { id: saved.lastID, shiftTypeId: shift.id };
      });
      audit(req.user, 'DUTY_SHIFT_CREATED', result.id, `${locationCode} • ${String(name).trim()}`);
      res.status(201).json(result);
    } catch (error) {
      if (error.status) return res.status(error.status).json({ error: error.message });
      if (String(error.message).includes('UNIQUE constraint failed')) return res.status(409).json({ error: 'A shift with that name already exists' });
      sendError(res, error);
    }
  });

  app.put('/api/duty/shifts/:id', auth, shiftManager, async (req, res) => {
    const { location_code: locationCode, name, start_time: start, end_time: end, active } = req.body || {};
    if (!String(locationCode || '').trim() || !String(name || '').trim() || !validTime(start) || !validTime(end)) {
      return res.status(400).json({ error: 'Select a location and enter a shift name with valid start/end times' });
    }
    try {
      const result = await inTransaction(async transactionDb => {
        const current = await dbGet(transactionDb, `SELECT lst.*,st.name FROM location_shift_types lst
          JOIN shift_types st ON st.id=lst.shift_type_id WHERE lst.id=?`, [req.params.id]);
        if (!current) throw Object.assign(new Error('Location shift not found'), { status: 404 });
        if (!await canAccessLocation(req.user, current.location_code) ||
          !await canAccessLocation(req.user, String(locationCode))) {
          throw Object.assign(new Error('You are not authorized to configure this location'), { status: 403 });
        }
        let shiftTypeId = current.shift_type_id;
        if (String(name).trim().toLowerCase() !== current.name.toLowerCase()) {
          let otherType = await dbGet(transactionDb,
            'SELECT id FROM shift_types WHERE lower(trim(name))=lower(trim(?))', [String(name).trim()]);
          if (!otherType) {
            const created = await dbRun(transactionDb,
              'INSERT INTO shift_types(name,start_time,end_time,created_by) VALUES(?,?,?,?)',
              [String(name).trim(), start, end, req.user.staff_id]);
            otherType = { id: created.lastID };
          }
          const duplicate = await dbGet(transactionDb, `SELECT id FROM location_shift_types
            WHERE location_code=? AND shift_type_id=? AND id!=?`,
          [locationCode, otherType.id, req.params.id]);
          if (duplicate) throw Object.assign(new Error('This shift name already exists for the selected location'), { status: 409 });
          shiftTypeId = otherType.id;
        }
        await dbRun(transactionDb, `UPDATE location_shift_types SET location_code=?,shift_type_id=?,
          start_time=?,end_time=?,active=?,updated_at=? WHERE id=?`,
        [locationCode, shiftTypeId, start, end, active === false ? 0 : 1, new Date().toISOString(), req.params.id]);
        return { name: String(name).trim() };
      });
      audit(req.user, 'DUTY_SHIFT_UPDATED', req.params.id, `${locationCode} • ${result.name}`);
      res.json({ message: 'Shift updated' });
    } catch (error) {
      if (error.status) return res.status(error.status).json({ error: error.message });
      if (String(error.message).includes('UNIQUE constraint failed')) return res.status(409).json({ error: 'A shift with that name already exists' });
      sendError(res, error);
    }
  });

  app.put('/api/duty/relievers/:staffId/availability', auth, manager, async (req, res) => {
    const availability = req.body?.availability;
    if (!['Available', 'Unavailable'].includes(availability)) return res.status(400).json({ error: 'Choose Available or Unavailable' });
    try {
      const reliever = await dbGet(db, 'SELECT staff_id FROM staff WHERE staff_id=? AND is_reliever=1', [req.params.staffId]);
      if (!reliever) return res.status(404).json({ error: 'Reliever not found' });
      if (req.user.role === 'field_officer') {
        const member = await dbGet(db, 'SELECT location_code FROM staff WHERE staff_id=?', [reliever.staff_id]);
        if (!member || !await canAccessLocation(req.user, member.location_code)) {
          return res.status(403).json({ error: 'Reliever is outside your assigned locations' });
        }
      }
      const now = new Date().toISOString();
      await dbRun(db, `INSERT INTO reliever_availability(staff_id,availability,updated_by,updated_at) VALUES(?,?,?,?)
        ON CONFLICT(staff_id) DO UPDATE SET availability=excluded.availability,updated_by=excluded.updated_by,updated_at=excluded.updated_at`,
      [reliever.staff_id, availability, req.user.staff_id, now]);
      res.json({ message: 'Reliever availability updated' });
    } catch (error) { sendError(res, error); }
  });

  app.get('/api/duty/reports', auth, roles(...DUTY_ROLES), async (req, res) => {
    try {
      const rows = await listSchedules(req.user, req.query);
      const report = String(req.query.report || 'daily');
      if (report === 'reliever-utilization') return res.json(rows.filter(row => row.reliever_id));
      if (report === 'absent') return res.json(rows.filter(row => row.duty_status === 'Absent'));
      if (report === 'replacement-history') {
        const filters = req.query || {};
        const assignments = await dbAll(db, `SELECT a.*,d.schedule_date,d.location_code,d.shift_name,
          r.name AS reliever_name,g.name AS replacement_guard_name
          FROM reliever_assignments a JOIN duty_schedules d ON d.id=a.schedule_id
          JOIN staff r ON r.staff_id=a.reliever_id LEFT JOIN staff g ON g.staff_id=a.replacement_guard_id
            WHERE (?='' OR d.schedule_date>=?) AND (?='' OR d.schedule_date<=?)
            AND (?='' OR d.location_code=?) AND (?='' OR d.shift_type_id=?)
            ORDER BY a.assigned_date DESC`,
          [filters.from || '', filters.from || '', filters.to || '', filters.to || '',
            filters.location || '', filters.location || '', filters.shift || '', filters.shift || '']);
        const allowed = await allowedLocations(req.user);
        const codes = new Set(allowed.map(row => row.code));
        return res.json(req.user.role === 'guard'
          ? assignments.filter(row => row.reliever_id === req.user.staff_id || row.replacement_guard_id === req.user.staff_id)
          : assignments.filter(row => codes.has(row.location_code)));
      }
      res.json(rows);
    } catch (error) { sendError(res, error); }
  });

  app.get('/api/duty/reports/export', auth, roles('master_admin', 'admin', 'field_officer', 'supervisor'), async (req, res) => {
    try {
      const format = String(req.query.format || 'xlsx');
      if (!['xlsx', 'csv', 'pdf'].includes(format)) return res.status(400).json({ error: 'Choose Excel, CSV or PDF format' });
      let rows = await listSchedules(req.user, req.query);
      if (req.query.report === 'reliever-utilization') rows = rows.filter(row => row.reliever_id);
      if (req.query.report === 'absent') rows = rows.filter(row => row.duty_status === 'Absent');
      if (req.query.report === 'replacement-history') {
        const history = await dbAll(db, `SELECT a.assigned_date AS schedule_date,d.location_code,
          a.replacement_guard_id AS guard_id,g.name AS guard_name,a.reliever_id,r.name AS reliever_name,
          d.shift_name,a.start_time,a.end_time,'Replaced' AS duty_status,a.replacement_reason AS remarks,
          a.assigned_by,s.name AS assigned_by_name
          FROM reliever_assignments a JOIN duty_schedules d ON d.id=a.schedule_id
          LEFT JOIN staff g ON g.staff_id=a.replacement_guard_id JOIN staff r ON r.staff_id=a.reliever_id
          JOIN staff s ON s.staff_id=a.assigned_by
          WHERE (?='' OR a.assigned_date>=?) AND (?='' OR a.assigned_date<=?)
          AND (?='' OR d.location_code=?) AND (?='' OR d.shift_type_id=?)
          ORDER BY a.assigned_date DESC`,
        [req.query.from || '', req.query.from || '', req.query.to || '', req.query.to || '',
          req.query.location || '', req.query.location || '', req.query.shift || '', req.query.shift || '']);
        if (req.user.role === 'supervisor') {
          const codes = new Set((await allowedLocations(req.user)).map(row => row.code));
          rows = history.filter(row => codes.has(row.location_code));
        } else if (req.user.role === 'field_officer') {
          rows = history.filter(row => rows.some(schedule => schedule.location_code === row.location_code));
        } else rows = history;
      }
      const columns = ['schedule_date','location_code','location_name','guard_id','guard_name','reliever_id','reliever_name','shift_name','start_time','end_time','duty_status','assigned_by_name','remarks'];
      const values = rows.map(row => columns.map(key => row[key] ?? ''));
      if (format === 'xlsx') {
        const headers = ['Date','Location Code','Location Name','Guard ID','Guard Name','Reliever ID','Reliever Name','Shift','Start Time','End Time','Duty Status','Assigned By','Remarks'];
        let workbook;
        try {
          workbook = buildDutyWorkbook(`SNDF Duty Report • ${String(req.query.report || 'daily')}`, headers, values, { makeZip, excelColumnName, excelXml });
        } catch (error) {
          console.error('Duty Excel generation failed:', error.message);
          return res.status(500).json({ error: 'Unable to generate duty Excel report' });
        }
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', 'attachment; filename="duty-report.xlsx"');
        return res.send(workbook);
      }
      const csv = [columns.join(','), ...rows.map(row => columns.map(key => `"${String(row[key] ?? '').replace(/"/g, '""')}"`).join(','))].join('\r\n');
      if (req.query.format === 'pdf') {
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', 'attachment; filename="duty-report.pdf"');
        const PDFDocument = require('pdfkit');
        const pdf = new PDFDocument({ margin: 30, size: 'A4', layout: 'landscape' });
        pdf.pipe(res);
        pdf.fontSize(16).text('SNDF Duty Report', { align: 'center' }).moveDown();
        pdf.fontSize(8);
        for (const row of rows) {
          pdf.text(`${row.schedule_date} | ${row.location_code} | ${row.guard_id || row.reliever_id || 'Unassigned'} | ${row.shift_name} ${row.start_time}-${row.end_time} | ${row.duty_status}`);
        }
        pdf.end();
        return;
      }
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="duty-report.csv"');
      res.send(`\uFEFF${csv}`);
    } catch (error) { sendError(res, error); }
  });
}

module.exports = { ensureDutySchema, installDutyRoutes, validDate, validTime, dutyWindow };
