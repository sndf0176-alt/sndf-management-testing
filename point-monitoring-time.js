function parseTimeMinutes(value) {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(value || ''));
  if (!match) throw new Error('Shift times must use HH:MM format');
  return Number(match[1]) * 60 + Number(match[2]);
}

function getZonedParts(date, timeZone) {
  const values = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(date);
  const parts = Object.fromEntries(values.map(part => [part.type, part.value]));
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    second: Number(parts.second)
  };
}

function toUtcDate(year, month, day, hour, minute, timeZone) {
  const target = Date.UTC(year, month - 1, day, hour, minute);
  let timestamp = target;
  for (let attempt = 0; attempt < 4; attempt++) {
    const parts = getZonedParts(new Date(timestamp), timeZone);
    const represented = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
    const difference = target - represented;
    timestamp += difference;
    if (difference === 0) break;
  }
  return new Date(timestamp);
}

function addCalendarDays(date, amount) {
  const next = new Date(Date.UTC(date.year, date.month - 1, date.day + amount));
  return { year: next.getUTCFullYear(), month: next.getUTCMonth() + 1, day: next.getUTCDate() };
}

function getShiftWindow(nowValue, settings) {
  const startMinutes = parseTimeMinutes(settings.shift_start);
  const endMinutes = parseTimeMinutes(settings.shift_end);
  if (startMinutes === endMinutes) throw new Error('Night shift start and end times must be different');
  const timeZone = settings.time_zone || 'Asia/Kolkata';
  const now = new Date(nowValue);
  const localNow = getZonedParts(now, timeZone);
  const crossesMidnight = endMinutes <= startMinutes;
  const localMinutes = localNow.hour * 60 + localNow.minute;
  let startDate = { year: localNow.year, month: localNow.month, day: localNow.day };
  if (crossesMidnight && localMinutes < endMinutes) {
    startDate = addCalendarDays(startDate, -1);
  }
  const endDate = crossesMidnight ? addCalendarDays(startDate, 1) : startDate;
  const startAt = toUtcDate(startDate.year, startDate.month, startDate.day,
    Math.floor(startMinutes / 60), startMinutes % 60, timeZone);
  const endAt = toUtcDate(endDate.year, endDate.month, endDate.day,
    Math.floor(endMinutes / 60), endMinutes % 60, timeZone);
  return {
    active: now >= startAt && now < endAt &&
      (!crossesMidnight || localMinutes >= startMinutes || localMinutes < endMinutes),
    start_at: startAt.toISOString(),
    end_at: endAt.toISOString(),
    time_zone: timeZone
  };
}

function getAttendancePolicyWindow(nowValue, shiftStart, shiftEnd, timeZone = 'Asia/Kolkata') {
  const shift = getShiftWindow(nowValue, {
    shift_start: shiftStart,
    shift_end: shiftEnd,
    time_zone: timeZone
  });
  const start = Date.parse(shift.start_at);
  const end = Date.parse(shift.end_at);
  return {
    ...shift,
    check_in_opens_at: new Date(start - 15 * 60 * 1000).toISOString(),
    check_in_closes_at: new Date(start + 30 * 60 * 1000).toISOString(),
    auto_checkout_at: new Date(end + 15 * 60 * 1000).toISOString()
  };
}

function isCheckInAllowed(nowValue, attendanceWindow) {
  const now = new Date(nowValue).getTime();
  return now >= Date.parse(attendanceWindow.check_in_opens_at) &&
    now <= Date.parse(attendanceWindow.check_in_closes_at);
}

function getLocalDate(nowValue, timeZone = 'Asia/Kolkata') {
  const parts = getZonedParts(new Date(nowValue), timeZone);
  return `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
}

function getLocalTime(nowValue, timeZone = 'Asia/Kolkata') {
  const parts = getZonedParts(new Date(nowValue), timeZone);
  return `${String(parts.hour).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')}:${String(parts.second).padStart(2, '0')}`;
}

function isIsoDateOnOrAfter(value, minimumDate) {
  const isCalendarDate = input => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(input || ''))) return false;
    const date = new Date(`${input}T00:00:00.000Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === input;
  };
  return isCalendarDate(value) && isCalendarDate(minimumDate) && value >= minimumDate;
}

module.exports = {
  getShiftWindow,
  getAttendancePolicyWindow,
  isCheckInAllowed,
  getLocalDate,
  getLocalTime,
  isIsoDateOnOrAfter,
  parseTimeMinutes
};
