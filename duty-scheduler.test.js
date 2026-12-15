const assert = require('assert');
const sqlite3 = require('sqlite3').verbose();
const {
  ensureDutySchema, seedLocationShiftDefaults, validDate, validTime, dutyWindow,
  shiftsOverlapDaily, shiftDurationMinutes, standardShiftsForDutyHours
} = require('./duty-scheduler-api');

assert.strictEqual(validDate('2026-02-28'), true);
assert.strictEqual(validDate('2026-02-30'), false);
assert.strictEqual(validDate('2026/02/28'), false);
assert.strictEqual(validTime('23:59'), true);
assert.strictEqual(validTime('24:00'), false);
assert.strictEqual(validTime('9:00'), false);

const [nightStart, nightEnd] = dutyWindow('2026-12-15', '22:00', '06:00');
assert.strictEqual(nightEnd - nightStart, 8 * 60 * 60 * 1000);
const [dayStart, dayEnd] = dutyWindow('2026-12-15', '06:00', '14:00');
assert.strictEqual(dayEnd - dayStart, 8 * 60 * 60 * 1000);
assert.strictEqual(dayStart < nightEnd && nightStart < dayEnd, false);
assert.strictEqual(shiftsOverlapDaily('22:00', '06:00', '05:00', '13:00'), true);
assert.strictEqual(shiftsOverlapDaily('22:00', '06:00', '06:00', '14:00'), false);
assert.strictEqual(shiftsOverlapDaily('08:00', '16:00', '14:00', '22:00'), true);

assert.strictEqual(shiftDurationMinutes('20:00', '08:00'), 12 * 60);
assert.strictEqual(shiftDurationMinutes('06:00', '14:00'), 8 * 60);
assert.deepStrictEqual(standardShiftsForDutyHours(8).map(shift => shift.name),
  ['Morning Shift', 'Evening Shift', 'Night Shift 8H']);
assert.deepStrictEqual(standardShiftsForDutyHours(12).map(shift => shift.name), ['Day Shift', 'Night Shift']);

function run(db, sql, params = []) {
  return new Promise((resolve, reject) => db.run(sql, params, error => error ? reject(error) : resolve()));
}

function all(db, sql, params = []) {
  return new Promise((resolve, reject) => db.all(sql, params, (error, rows) => error ? reject(error) : resolve(rows)));
}

async function testLocationShiftDefaults() {
  const db = new sqlite3.Database(':memory:');
  try {
    await run(db, 'CREATE TABLE staff (staff_id TEXT PRIMARY KEY)');
    await run(db, `CREATE TABLE locations (
      code TEXT PRIMARY KEY,name TEXT NOT NULL,active INTEGER NOT NULL,duty_hours INTEGER NOT NULL
    )`);
    await run(db, 'INSERT INTO locations(code,name,active,duty_hours) VALUES(?,?,1,?)', ['LOC8', 'Eight Hour Site', 8]);
    await run(db, 'INSERT INTO locations(code,name,active,duty_hours) VALUES(?,?,1,?)', ['LOC12', 'Twelve Hour Site', 12]);
    await new Promise((resolve, reject) => ensureDutySchema(db, error => error ? reject(error) : resolve()));

    const shifts8 = await all(db, `SELECT st.name,lst.start_time,lst.end_time FROM location_shift_types lst
      JOIN shift_types st ON st.id=lst.shift_type_id WHERE lst.location_code=? AND lst.active=1 ORDER BY st.name`, ['LOC8']);
    const shifts12 = await all(db, `SELECT st.name,lst.start_time,lst.end_time FROM location_shift_types lst
      JOIN shift_types st ON st.id=lst.shift_type_id WHERE lst.location_code=? AND lst.active=1 ORDER BY st.name`, ['LOC12']);
    assert.deepStrictEqual(shifts8.map(shift => shift.name), ['Evening Shift', 'Morning Shift', 'Night Shift 8H']);
    assert.deepStrictEqual(shifts12.map(shift => shift.name), ['Day Shift', 'Night Shift']);
    assert.strictEqual(shifts12.find(shift => shift.name === 'Night Shift').start_time, '20:00');
    assert.strictEqual(shifts12.find(shift => shift.name === 'Night Shift').end_time, '08:00');

    await run(db, 'INSERT INTO locations(code,name,active,duty_hours) VALUES(?,?,1,?)',
      ['LATE8', 'Created Later', 8]);
    await seedLocationShiftDefaults(db, 'LATE8');
    const lateLocationShifts = await all(db, `SELECT st.name FROM location_shift_types lst
      JOIN shift_types st ON st.id=lst.shift_type_id WHERE lst.location_code=? AND lst.active=1 ORDER BY st.name`,
    ['LATE8']);
    assert.deepStrictEqual(lateLocationShifts.map(shift => shift.name),
      ['Evening Shift', 'Morning Shift', 'Night Shift 8H']);
  } finally {
    await new Promise((resolve, reject) => db.close(error => error ? reject(error) : resolve()));
  }
}

testLocationShiftDefaults().then(() => {
  console.log('Duty scheduler tests passed');
}).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
