function calculateMonthlyPayroll({ monthlyGross, calendarDays, dutyDays, fullWorkedDays, absentDays, leaveDays }) {
  const salary = Math.max(0, Number(monthlyGross || 0));
  const daysInMonth = Math.max(0, Number(calendarDays || 0));
  const baseDays = Math.max(0, daysInMonth - 4);
  const dailyRate = baseDays ? salary / baseDays : 0;
  const workedDays = Math.min(daysInMonth, Math.max(0, Number(dutyDays || 0)));
  const payableBaseDays = Math.min(baseDays, workedDays);
  const hasNoLeaveOrAbsence = Number(absentDays || 0) === 0 && Number(leaveDays || 0) === 0;
  const workedEveryCalendarDay = Number(fullWorkedDays || 0) >= daysInMonth;
  const overtimeDays = hasNoLeaveOrAbsence && workedEveryCalendarDay
    ? Math.min(4, Math.max(0, workedDays - baseDays))
    : 0;
  const fullAttendanceBonusDays = hasNoLeaveOrAbsence && workedEveryCalendarDay ? 5 : 0;
  const basePay = Math.round(dailyRate * payableBaseDays * 100) / 100;
  const overtimeAmount = Math.round(dailyRate * overtimeDays * 100) / 100;
  const fullAttendanceBonus = Math.round(dailyRate * fullAttendanceBonusDays * 100) / 100;
  const grossWithOT = Math.round((basePay + overtimeAmount + fullAttendanceBonus) * 100) / 100;
  return {
    baseDays,
    dailyRate: Math.round(dailyRate * 100) / 100,
    dutyDays: workedDays,
    payableBaseDays,
    basePay,
    overtimeDays,
    overtimeAmount,
    fullAttendanceBonusDays,
    fullAttendanceBonus,
    grossWithOT
  };
}

module.exports = { calculateMonthlyPayroll };
