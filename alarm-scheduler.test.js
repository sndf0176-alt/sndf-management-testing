'use strict';

const assert=require('assert');
const {buildAlarmOccurrences,timeToMinutes}=require('./alarm-scheduler');

assert.strictEqual(timeToMinutes('22:30'),1350);
assert.strictEqual(timeToMinutes('25:00'),null);
assert.deepStrictEqual(buildAlarmOccurrences('2026-12-17',{
  alarm_start_time:'20:00',alarm_end_time:'08:00',first_alarm_time:'22:00',repeat_minutes:120
}).map(item=>`${item.date} ${item.time}`),[
  '2026-12-17 22:00',
  '2026-12-18 00:00',
  '2026-12-18 02:00',
  '2026-12-18 04:00',
  '2026-12-18 06:00',
  '2026-12-18 08:00'
]);
assert.strictEqual(buildAlarmOccurrences('2026-12-17',{
  alarm_start_time:'06:00',alarm_end_time:'14:00',first_alarm_time:'05:00',repeat_minutes:60
}).length,0);
assert.deepStrictEqual(buildAlarmOccurrences('2026-12-17',{
  alarm_start_time:'06:00',alarm_end_time:'14:00',first_alarm_time:'06:00',repeat_minutes:30
}).map(item=>item.time),[
  '06:00','06:30','07:00','07:30','08:00','08:30','09:00','09:30',
  '10:00','10:30','11:00','11:30','12:00','12:30','13:00','13:30','14:00'
]);
console.log('Alarm scheduler tests passed.');
