const assert = require('assert');
const { buildAttendanceMatrix, buildDailyAttendanceSheet } = require('./attendance-export');

const { headers, values } = buildAttendanceMatrix([
  {
    staff_id: 'G-100',
    name: 'Guard One',
    location_code: 'LOC-1',
    date: '2024-02-01',
    check_out: '14:00',
    attendance_status: 'Present - Shift Completed'
  },
  {
    staff_id: 'G-100',
    name: 'Guard One',
    location_code: 'LOC-1',
    date: '2024-02-01',
    check_out: '22:00',
    attendance_status: 'Half Day - Early Leave'
  },
  {
    staff_id: 'G-100',
    name: 'Guard One',
    location_code: 'LOC-1',
    date: '2024-02-03',
    check_out: '',
    attendance_status: 'Present - Shift Started'
  },
  {
    staff_id: 'G-200',
    name: 'Guard Two',
    date: '2024-03-01',
    check_out: '14:00',
    attendance_status: 'Present - Shift Completed'
  }
], '2024-02');

assert.strictEqual(headers.length, 34);
assert.deepStrictEqual(headers.slice(0, 6), ['Name', 'ID', 'Location', '2024-02-01', '2024-02-02', '2024-02-03']);
assert.deepStrictEqual(values, [[
  'Guard One',
  'G-100',
  'LOC-1',
  'P × 2',
  'A',
  'P',
  ...Array(26).fill('A'),
  1.5,
  2
]]);

const daily = buildDailyAttendanceSheet([
  {
    staff_id: 'G-100',
    name: 'Guard One',
    location_code: 'LOC-1',
    date: '2024-02-01',
    check_out: '14:00',
    attendance_status: 'Present - Shift Completed'
  },
  {
    staff_id: 'G-100',
    name: 'Guard One',
    location_code: 'LOC-1',
    date: '2024-02-01',
    check_out: '22:00',
    attendance_status: 'Half Day - Early Leave'
  }
], '2024-02-01');
assert.deepStrictEqual(daily.headers, ['Name', 'ID', 'Location', '2024-02-01', 'Duty Count', 'Shift Count']);
assert.deepStrictEqual(daily.values, [['Guard One', 'G-100', 'LOC-1', 'P × 2', 1.5, 2]]);

assert.throws(() => buildAttendanceMatrix([], '2024-13'), /valid attendance month/);
assert.throws(() => buildDailyAttendanceSheet([], '2024-02-30'), /valid attendance date/);
console.log('Attendance export tests passed.');
