const assert = require('node:assert/strict');
const { calculateMonthlyPayroll, calculateFullAttendanceBonus } = require('./payroll-calculation');

const fullMonth = (calendarDays, extra = {}) => calculateMonthlyPayroll({
  monthlyGross: 22000,
  calendarDays,
  dutyDays: calendarDays,
  fullWorkedDays: calendarDays,
  absentDays: 0,
  leaveDays: 0,
  ...extra
});

const month31 = fullMonth(31);
assert.equal(month31.baseDays, 27);
assert.equal(month31.dailyRate, 814.81);
assert.equal(month31.overtimeDays, 4);
assert.equal(month31.overtimeAmount, 3259.26);
assert.equal(month31.fullAttendanceBonusDays, 5);
assert.equal(month31.grossWithOT, 25259.26);

const month30 = fullMonth(30);
assert.equal(month30.baseDays, 26);
assert.equal(month30.dailyRate, 846.15);
assert.equal(month30.overtimeDays, 4);
assert.equal(month30.overtimeAmount, 3384.62);
assert.equal(month30.fullAttendanceBonusDays, 5);
assert.equal(month30.grossWithOT, 25384.62);
assert.equal(calculateFullAttendanceBonus(24700, 30, month30.fullAttendanceBonusDays), 4116.67);

assert.equal(fullMonth(28).baseDays, 24);
assert.equal(fullMonth(28).overtimeDays, 4);
assert.equal(fullMonth(29).baseDays, 25);
assert.equal(fullMonth(29).overtimeDays, 4);

const hasLeave = calculateMonthlyPayroll({
  monthlyGross: 22000,
  calendarDays: 30,
  dutyDays: 30,
  fullWorkedDays: 30,
  absentDays: 0,
  leaveDays: 1
});
assert.equal(hasLeave.overtimeDays, 0);
assert.equal(hasLeave.fullAttendanceBonusDays, 0);
assert.equal(hasLeave.grossWithOT, 22000);

const noExtraWork = calculateMonthlyPayroll({
  monthlyGross: 22000,
  calendarDays: 30,
  dutyDays: 26,
  fullWorkedDays: 26,
  absentDays: 0,
  leaveDays: 0
});
assert.equal(noExtraWork.overtimeDays, 0);
assert.equal(noExtraWork.fullAttendanceBonusDays, 0);
assert.equal(noExtraWork.grossWithOT, 22000);
assert.equal(calculateFullAttendanceBonus(22000, 30, noExtraWork.fullAttendanceBonusDays), 0);

console.log('Payroll calculation tests passed.');
