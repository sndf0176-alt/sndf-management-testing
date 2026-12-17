'use strict';

const INDIA_OFFSET = '+05:30';

function timeToMinutes(value){
  const match=/^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(value||''));
  if(!match)return null;
  return Number(match[1])*60+Number(match[2]);
}

function addDays(dateValue,days){
  const date=new Date(`${dateValue}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate()+days);
  return date.toISOString().slice(0,10);
}

function buildAlarmOccurrences(startDate,settings){
  const start=timeToMinutes(settings.alarm_start_time);
  const end=timeToMinutes(settings.alarm_end_time);
  const first=timeToMinutes(settings.first_alarm_time);
  const interval=Number(settings.repeat_minutes);
  if(start===null||end===null||first===null||!Number.isInteger(interval)||interval<1)return [];

  const endOffset=(end-start+1440)%1440;
  if(endOffset===0)return [];
  const firstOffset=(first-start+1440)%1440;
  if(firstOffset>endOffset)return [];

  const occurrences=[];
  for(let offset=firstOffset;offset<=endOffset;offset+=interval){
    const absoluteMinute=start+offset;
    const date=addDays(startDate,Math.floor(absoluteMinute/1440));
    const minuteOfDay=absoluteMinute%1440;
    const time=`${String(Math.floor(minuteOfDay/60)).padStart(2,'0')}:${String(minuteOfDay%60).padStart(2,'0')}`;
    occurrences.push({date,time,scheduled_at:new Date(`${date}T${time}:00${INDIA_OFFSET}`).toISOString()});
  }
  return occurrences;
}

module.exports={timeToMinutes,buildAlarmOccurrences};
