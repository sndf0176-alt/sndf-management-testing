function calculateMonthlyPayroll({ monthlyGross, calendarDays, dutyDays, coveredDays, absentDays, leaveDays }) {
  const salary = Math.max(0, Number(monthlyGross || 0));
  const daysInMonth = Math.max(0, Number(calendarDays || 0));
  const dailyRate = daysInMonth ? salary / daysInMonth : 0;
  const workedDays = Math.min(daysInMonth, Math.max(0, Number(dutyDays || 0)));
  const eligibleForZeroLeaveBonus = workedDays > 0
    && Number(coveredDays || 0) >= daysInMonth
    && Number(absentDays || 0) === 0
    && Number(leaveDays || 0) === 0;
  const salaryDays = eligibleForZeroLeaveBonus ? daysInMonth : workedDays;
  const zeroLeaveBonusDays = eligibleForZeroLeaveBonus ? 8 : 0;
  const zeroLeaveBonus = Math.round(dailyRate * zeroLeaveBonusDays * 100) / 100;
  const grossWithOT = Math.round(dailyRate * (salaryDays + zeroLeaveBonusDays) * 100) / 100;
  return {
    zeroLeaveBonusEligible: eligibleForZeroLeaveBonus,
    salaryDays,
    dailyRate: Math.round(dailyRate * 100) / 100,
    dutyDays: workedDays,
    payableDays: salaryDays + zeroLeaveBonusDays,
    zeroLeaveBonusDays,
    zeroLeaveBonus,
    grossWithOT
  };
}

module.exports = { calculateMonthlyPayroll };
