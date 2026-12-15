const assert = require('node:assert/strict');
const {
  getShiftWindow,
  getAttendancePolicyWindow,
  isCheckInAllowed,
  getLocalDate,
  getLocalTime,
  isIsoDateOnOrAfter,
  parseTimeMinutes
} = require('./point-monitoring-time');

const settings = { shift_start: '22:00', shift_end: '06:00', time_zone: 'Asia/Kolkata' };
const evening = getShiftWindow('2026-12-13T16:30:00.000Z', settings);
assert.equal(evening.active, true);
assert.equal(evening.start_at, '2026-12-13T16:30:00.000Z');
assert.equal(evening.end_at, '2026-12-14T00:30:00.000Z');
assert.equal(getShiftWindow('2026-12-13T16:30:00.000Z', settings).active, true);

const beforeDawn = getShiftWindow('2026-12-13T23:59:00.000Z', settings);
assert.equal(beforeDawn.active, true);
assert.equal(beforeDawn.start_at, evening.start_at);
assert.equal(beforeDawn.end_at, evening.end_at);
assert.equal(getShiftWindow('2026-12-14T00:31:00.000Z', settings).active, false);
assert.equal(getShiftWindow('2026-12-14T00:30:00.000Z', settings).active, false);

const dayShift = getShiftWindow('2026-12-14T02:00:00.000Z', {
  shift_start: '09:00', shift_end: '17:00', time_zone: 'Asia/Kolkata'
});
assert.equal(dayShift.active, false);
assert.equal(getShiftWindow('2026-12-14T06:00:00.000Z', {
  shift_start: '09:00', shift_end: '17:00', time_zone: 'Asia/Kolkata'
}).active, true);

const attendanceDay = getAttendancePolicyWindow('2026-12-14T02:15:00.000Z', '08:00', '20:00');
assert.equal(attendanceDay.start_at, '2026-12-14T02:30:00.000Z');
assert.equal(attendanceDay.check_in_opens_at, '2026-12-14T02:15:00.000Z');
assert.equal(attendanceDay.check_in_closes_at, '2026-12-14T03:00:00.000Z');
assert.equal(attendanceDay.auto_checkout_at, '2026-12-14T14:45:00.000Z');
assert.equal(isCheckInAllowed(attendanceDay.check_in_opens_at, attendanceDay), true);
assert.equal(isCheckInAllowed('2026-12-14T02:14:59.999Z', attendanceDay), false);
assert.equal(isCheckInAllowed(attendanceDay.check_in_closes_at, attendanceDay), true);
assert.equal(isCheckInAllowed('2026-12-14T03:00:00.001Z', attendanceDay), false);

const attendanceNight = getAttendancePolicyWindow('2026-12-14T14:15:00.000Z', '20:00', '08:00');
assert.equal(attendanceNight.start_at, '2026-12-14T14:30:00.000Z');
assert.equal(attendanceNight.end_at, '2026-12-15T02:30:00.000Z');
assert.equal(attendanceNight.auto_checkout_at, '2026-12-15T02:45:00.000Z');

assert.equal(getLocalDate('2026-12-13T19:00:00.000Z'), '2026-12-14');
assert.equal(getLocalTime('2026-12-14T02:30:00.000Z'), '08:00:00');
assert.equal(isIsoDateOnOrAfter('2026-12-14', '2026-12-14'), true);
assert.equal(isIsoDateOnOrAfter('2026-12-15', '2026-12-14'), true);
assert.equal(isIsoDateOnOrAfter('2026-12-13', '2026-12-14'), false);
assert.equal(isIsoDateOnOrAfter('2026-02-30', '2026-02-01'), false);
assert.equal(isIsoDateOnOrAfter('2026-12-14x', '2026-12-14'), false);
assert.equal(parseTimeMinutes('06:30'), 390);
assert.throws(() => parseTimeMinutes('24:00'));
assert.throws(() => getShiftWindow('2026-12-14T00:00:00.000Z', {
  shift_start: '22:00', shift_end: '22:00', time_zone: 'Asia/Kolkata'
}));

console.log('Point monitoring time tests passed.');
