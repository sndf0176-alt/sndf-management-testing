function buildAttendanceMatrix(rows, month) {
  const match = /^(\d{4})-(\d{2})$/.exec(String(month || ''));
  if (!match) throw new Error('A valid attendance month is required');

  const year = Number(match[1]);
  const monthNumber = Number(match[2]);
  if (monthNumber < 1 || monthNumber > 12) throw new Error('A valid attendance month is required');

  const daysInMonth = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  const staffById = new Map();

  for (const row of rows) {
    const staffId = String(row.staff_id || '');
    const date = String(row.date || '');
    const day = Number(date.slice(8, 10));
    if (!staffId || date.slice(0, 7) !== month || day < 1 || day > daysInMonth) continue;

    let staff = staffById.get(staffId);
    if (!staff) {
      staff = { name: row.name || '', staffId, days: new Map(), dutyCount: 0, shiftCount: 0 };
      staffById.set(staffId, staff);
    }

    staff.days.set(day, (staff.days.get(day) || 0) + 1);
    if (row.check_out) {
      staff.dutyCount += String(row.attendance_status || '').startsWith('Half Day') ? 0.5 : 1;
      staff.shiftCount += 1;
    }
  }

  const headers = [
    'Name',
    'ID',
    ...Array.from({ length: daysInMonth }, (_, index) => String(index + 1)),
    'Duty Count',
    'Shift Count'
  ];
  const values = [...staffById.values()].map(staff => [
    staff.name,
    staff.staffId,
    ...Array.from({ length: daysInMonth }, (_, index) => {
      const count = staff.days.get(index + 1) || 0;
      return count ? (count > 1 ? `P × ${count}` : 'P') : 'A';
    }),
    staff.dutyCount,
    staff.shiftCount
  ]);

  return { headers, values };
}

module.exports = { buildAttendanceMatrix };
