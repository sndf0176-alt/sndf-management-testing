const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const fieldOfficerHtml = fs.readFileSync(path.join(__dirname, 'field-officer.html'), 'utf8');
const officerHtml = fs.readFileSync(path.join(__dirname, 'officer.html'), 'utf8');
const appJs = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');

assert.match(fieldOfficerHtml, /<button type="button" data-view="reliever" aria-controls="reliever">[\s\S]*?Reliever Management\s*<\/button>/,
  'Field Officer Reliever Management navigation button is missing');
for (const id of ['dailyDate', 'dailyIdSearch', 'dailyLocation', 'dailyLocationList', 'dailyDutyHours', 'dailyShift', 'dailyLocationSummary']) {
  assert.ok(fieldOfficerHtml.includes(`id="${id}"`), `Field Officer daily attendance filter ${id} is missing`);
}
assert.ok(!fieldOfficerHtml.includes('id="manualAttendanceForm"'),
  'Field Officer daily attendance must not include manual attendance controls');

for (const [html, prefix] of [
  [fieldOfficerHtml, 'fieldOfficerAttendance'],
  [officerHtml, 'officerAttendance']
]) {
  assert.ok(html.includes(`id="${prefix}PrevMonth"`), `${prefix} previous-month control is missing`);
  assert.ok(html.includes(`id="${prefix}NextMonth"`), `${prefix} next-month control is missing`);
  assert.ok(html.includes(`id="${prefix}MonthTitle"`), `${prefix} month title is missing`);
  assert.ok(html.includes(`id="${prefix}Summary"`), `${prefix} summary is missing`);
  assert.ok(html.includes(`id="${prefix}Calendar"`), `${prefix} calendar is missing`);
}

assert.ok(appJs.includes("field_officer:'fieldOfficer'"), 'Field Officer calendar prefix is not configured');
assert.ok(appJs.includes("officer:'officer'"), 'Officer calendar prefix is not configured');
assert.ok(appJs.includes("$('#fieldOfficerAttendancePrevMonth')"), 'Field Officer previous-month listener is missing');
assert.ok(appJs.includes("$('#officerAttendanceNextMonth')"), 'Officer next-month listener is missing');

console.log('Officer and Field Officer monthly attendance UI tests passed.');
