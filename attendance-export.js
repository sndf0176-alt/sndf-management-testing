function dailySummary(records) {
  const shifts = new Map();
  for (const row of records) {
    if (!(row.check_out || row.check_out_at)) continue;
    const status = String(row.attendance_status || '').toLowerCase();
    const hours = Number(row.hours_worked || 0);
    let shiftCredit = 0;
    if (status.startsWith('absent') || (hours > 0 && hours < 6)) continue;
    if (status.startsWith('half day') || (hours >= 6 && hours < 12)) shiftCredit = 0.5;
    else if (hours >= 12 || status.startsWith('present')) shiftCredit = 1;
    if (shiftCredit > 0) {
      const shiftName = String(row.shift || 'Shift').trim().replace(/\s+/g, ' ') || 'Shift';
      const shiftKey = shiftName.toLowerCase();
      const existing = shifts.get(shiftKey);
      if (existing === undefined || shiftCredit > existing) shifts.set(shiftKey, shiftCredit);
    }
  }
  const credit = [...shifts.values()].reduce((sum, shiftCredit) => sum + shiftCredit, 0);
  const payableDays = Math.min(1, credit);
  const code = payableDays >= 1 ? 'P' : payableDays > 0 ? 'H' : 'A';
  return { payableDays, code: shifts.size > 1 ? `${code} × ${shifts.size}` : code };
}

function groupAttendanceByStaff(rows) {
  const staffById = new Map();
  for (const row of rows) {
    const staffId = String(row.staff_id || '');
    const date = String(row.date || '');
    if (!staffId || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    let staff = staffById.get(staffId);
    if (!staff) {
      staff = { name: row.name || '', staffId, location: row.location_code || row.staff_location_code || row.location || '', days: new Map(), total: 0 };
      staffById.set(staffId, staff);
    }
    if (!staff.days.has(date)) staff.days.set(date, []);
    staff.days.get(date).push(row);
  }
  for (const staff of staffById.values()) {
    for (const [date, records] of staff.days) {
      const summary = dailySummary(records);
      staff.days.set(date, summary.code);
      staff.total += summary.payableDays;
    }
  }
  return staffById;
}
function isValidDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''));
  if (!match) return false;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.toISOString().slice(0, 10) === value;
}
function staffRows(staffById, dateColumns) {
  return [...staffById.values()].map(staff => [staff.name, staff.staffId, staff.location, ...dateColumns.map(date => staff.days.get(date) || 'A'), Number(staff.total.toFixed(1))]);
}
function buildAttendanceMatrix(rows, month) {
  const match = /^(\d{4})-(\d{2})$/.exec(String(month || ''));
  if (!match) throw new Error('A valid attendance month is required');
  const year = Number(match[1]), monthNumber = Number(match[2]);
  if (monthNumber < 1 || monthNumber > 12) throw new Error('A valid attendance month is required');
  const daysInMonth = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  const dates = Array.from({ length: daysInMonth }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
  const headers = ['Name', 'ID', 'Location', ...dates, 'Total Working Days'];
  const monthRows = rows.filter(row => String(row.date || '').startsWith(`${month}-`));
  return { headers, values: staffRows(groupAttendanceByStaff(monthRows), dates) };
}
function buildDailyAttendanceSheet(rows, date) {
  if (!isValidDate(date)) throw new Error('A valid attendance date is required');
  const headers = ['Name', 'ID', 'Location', date, 'Total Working Days'];
  const dateRows = rows.filter(row => row.date === date);
  return { headers, values: staffRows(groupAttendanceByStaff(dateRows), [date]) };
}
module.exports = { buildAttendanceMatrix, buildDailyAttendanceSheet };
