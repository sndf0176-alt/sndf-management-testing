const assert = require('node:assert/strict');
const { calculateMonthlyPayroll } = require('./payroll-calculation');

const fullMonth = calendarDays => calculateMonthlyPayroll({
  monthlyGross: 22000,
  calendarDays,
  dutyDays: calendarDays,
  coveredDays: calendarDays,
  absentDays: 0,
  leaveDays: 0
});

for (const [days, expectedTotal] of [
  [31, 22000 / 31 * 39],
  [30, 22000 / 30 * 38],
  [29, 22000 / 29 * 37],
  [28, 22000 / 28 * 36]
]) {
  const payroll = fullMonth(days);
  assert.equal(payroll.dailyRate, Math.round(22000 / days * 100) / 100);
  assert.equal(payroll.zeroLeaveBonusEligible, true);
  assert.equal(payroll.salaryDays, days);
  assert.equal(payroll.zeroLeaveBonusDays, 8);
  assert.equal(payroll.payableDays, days + 8);
  assert.equal(payroll.grossWithOT, Math.round(expectedTotal * 100) / 100);
}

const hasAbsentDay = calculateMonthlyPayroll({
  monthlyGross: 22000,
  calendarDays: 30,
  dutyDays: 25,
  coveredDays: 30,
  absentDays: 1,
  leaveDays: 0
});
assert.equal(hasAbsentDay.zeroLeaveBonusDays, 0);
assert.equal(hasAbsentDay.payableDays, 25);
assert.equal(hasAbsentDay.grossWithOT, 18333.33);
assert.equal(hasAbsentDay.zeroLeaveBonusEligible, false);

for (const [calendarDays, dutyDays, expectedGross] of [
  [31, 30, 21290.32],
  [30, 29, 21266.67]
]) {
  const oneAbsentDay = calculateMonthlyPayroll({
    monthlyGross: 22000,
    calendarDays,
    dutyDays,
    coveredDays: calendarDays,
    absentDays: 1,
    leaveDays: 0
  });
  assert.equal(oneAbsentDay.zeroLeaveBonusDays, 0);
  assert.equal(oneAbsentDay.payableDays, dutyDays);
  assert.equal(oneAbsentDay.grossWithOT, expectedGross);
}

const hasLeave = calculateMonthlyPayroll({
  monthlyGross: 22000,
  calendarDays: 30,
  dutyDays: 29,
  coveredDays: 30,
  absentDays: 0,
  leaveDays: 1
});
assert.equal(hasLeave.zeroLeaveBonusDays, 0);
assert.equal(hasLeave.payableDays, 29);
assert.equal(hasLeave.grossWithOT, 21266.67);

const noAttendance = calculateMonthlyPayroll({
  monthlyGross: 22000,
  calendarDays: 30,
  dutyDays: 0,
  coveredDays: 0,
  absentDays: 0,
  leaveDays: 0
});
assert.equal(noAttendance.zeroLeaveBonusDays, 0);
assert.equal(noAttendance.zeroLeaveBonusEligible, false);
assert.equal(noAttendance.grossWithOT, 0);

const missingAttendanceDates = calculateMonthlyPayroll({
  monthlyGross: 22000,
  calendarDays: 30,
  dutyDays: 26,
  coveredDays: 26,
  absentDays: 0,
  leaveDays: 0
});
assert.equal(missingAttendanceDates.zeroLeaveBonusDays, 0);
assert.equal(missingAttendanceDates.grossWithOT, 19066.67);

console.log('Payroll calculation tests passed.');
