const assert = require('assert');
const { buildAttendanceMatrix, buildDailyAttendanceSheet } = require('./attendance-export');
const records = [
 {staff_id:'G-100',name:'Guard One',location_code:'LOC-1',date:'2024-02-01',shift:'Morning Shift',check_out:'20:00',hours_worked:12,attendance_status:'Present - Shift Completed'},
 {staff_id:'G-100',name:'Guard One',location_code:'LOC-1',date:'2024-02-01',shift:'Evening Shift',check_out:'22:00',hours_worked:6,attendance_status:'Half Day - Early Leave'},
 {staff_id:'G-100',name:'Guard One',location_code:'LOC-1',date:'2024-02-01',shift:' morning  shift ',check_out:'20:00',hours_worked:12,attendance_status:'Present - Manual Admin Entry'},
 {staff_id:'G-100',name:'Guard One',location_code:'LOC-1',date:'2024-02-01',shift:'Evening Shift',check_out:'22:00',hours_worked:6,attendance_status:'Half Day - Manual Admin Entry'},
 {staff_id:'G-100',name:'Guard One',location_code:'LOC-1',date:'2024-02-02',check_out:'14:00',hours_worked:8,attendance_status:'Half Day'},
 {staff_id:'G-100',name:'Guard One',location_code:'LOC-1',date:'2024-02-04',shift:'Night Shift',check_out:'08:00',hours_worked:6,attendance_status:'Half Day'},
 {staff_id:'G-100',name:'Guard One',location_code:'LOC-1',date:'2024-02-04',shift:' Night   Shift ',check_out:'08:00',hours_worked:6,attendance_status:'Half Day - Manual Admin Entry'},
 {staff_id:'G-100',name:'Guard One',location_code:'LOC-1',date:'2024-02-03',check_out:'',hours_worked:0,attendance_status:'Present - Shift Started'}
];
const result=buildAttendanceMatrix(records,'2024-02');
assert.strictEqual(result.headers.length,33);
assert.deepStrictEqual(result.headers.slice(0,6),['Name','ID','Location','2024-02-01','2024-02-02','2024-02-03']);
assert.strictEqual(result.headers.at(-1),'Total Working Days');
assert.deepStrictEqual(result.values[0].slice(0,6),['Guard One','G-100','LOC-1','P × 2','H','A']);
assert.strictEqual(result.values[0][6],'H');
assert.strictEqual(result.values[0].at(-1),2);
const daily=buildDailyAttendanceSheet(records,'2024-02-01');
assert.deepStrictEqual(daily.headers,['Name','ID','Location','2024-02-01','Total Working Days']);
assert.deepStrictEqual(daily.values,[['Guard One','G-100','LOC-1','P × 2',1]]);
assert.throws(()=>buildAttendanceMatrix([],'2024-13'),/valid attendance month/);
assert.throws(()=>buildDailyAttendanceSheet([],'2024-02-30'),/valid attendance date/);
console.log('Attendance export tests passed.');
