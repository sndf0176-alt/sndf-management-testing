function groupAttendanceByStaff(rows) {
  const staffById = new Map();

  for (const row of rows) {
    const staffId = String(row.staff_id || '');
    const date = String(row.date || '');
    if (!staffId || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;

    let staff = staffById.get(staffId);
    if (!staff) {
      staff = {
        name: row.name || '',
        staffId,
        location: row.location_code || row.staff_location_code || row.location || '',
        days: new Map(),
        dutyCount: 0,
        shiftCount: 0
      };
      staffById.set(staffId, staff);
    }

    staff.days.set(date, (staff.days.get(date) || 0) + 1);
    if (row.check_out) {
      staff.dutyCount += String(row.attendance_status || '').startsWith('Half Day') ? 0.5 : 1;
      staff.shiftCount += 1;
    }
  }

  return staffById;
}

function attendanceMark(count) {
  return count ? (count > 1 ? `P × ${count}` : 'P') : 'A';
}

function isValidDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''));
  if (!match) return false;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.toISOString().slice(0, 10) === value;
}

function staffRows(staffById, dateColumns) {
  return [...staffById.values()].map(staff => [
    staff.name,
    staff.staffId,
    staff.location,
    ...dateColumns.map(date => attendanceMark(staff.days.get(date) || 0)),
    staff.dutyCount,
    staff.shiftCount
  ]);
}

function buildAttendanceMatrix(rows, month) {
  const match = /^(\d{4})-(\d{2})$/.exec(String(month || ''));
  if (!match) throw new Error('A valid attendance month is required');

  const year = Number(match[1]);
  const monthNumber = Number(match[2]);
  if (monthNumber < 1 || monthNumber > 12) throw new Error('A valid attendance month is required');

  const daysInMonth = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  const dates = Array.from({ length: daysInMonth }, (_, index) =>
    `${month}-${String(index + 1).padStart(2, '0')}`);
  const headers = ['Name', 'ID', 'Location', ...dates, 'Duty Count', 'Shift Count'];

  const monthRows = rows.filter(row => String(row.date || '').startsWith(`${month}-`));
  return { headers, values: staffRows(groupAttendanceByStaff(monthRows), dates) };
}

function buildDailyAttendanceSheet(rows, date) {
  if (!isValidDate(date)) {
    throw new Error('A valid attendance date is required');
  }

  const headers = ['Name', 'ID', 'Location', date, 'Duty Count', 'Shift Count'];
  const dateRows = rows.filter(row => row.date === date);
  return { headers, values: staffRows(groupAttendanceByStaff(dateRows), [date]) };
}

module.exports = { buildAttendanceMatrix, buildDailyAttendanceSheet };
