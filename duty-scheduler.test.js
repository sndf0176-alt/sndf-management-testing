const assert = require('assert');
const { validDate, validTime, dutyWindow, shiftsOverlapDaily } = require('./duty-scheduler-api');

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

console.log('Duty scheduler tests passed');
