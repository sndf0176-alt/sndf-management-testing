const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const net=require('node:net');
const sqlite3=require('sqlite3').verbose();
const bcrypt=require('bcryptjs');
const {getLocalDate,getLocalTime}=require('./point-monitoring-time');

const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'sndf-alarm-system-'));
const dbPath=path.join(dataDir,'sndf.db');
const dbRun=(db,sql,args=[])=>new Promise((resolve,reject)=>{
  db.run(sql,args,function(error){error?reject(error):resolve(this);});
});
const dbGet=(db,sql,args=[])=>new Promise((resolve,reject)=>{
  db.get(sql,args,(error,row)=>error?reject(error):resolve(row));
});
const getAvailablePort=()=>new Promise((resolve,reject)=>{
  const listener=net.createServer();
  listener.once('error',reject);
  listener.listen(0,'127.0.0.1',()=>{
    const port=listener.address().port;
    listener.close(error=>error?reject(error):resolve(port));
  });
});

async function startServer(port){
  const child=spawn(process.execPath,['server.js'],{
    cwd:__dirname,
    env:{...process.env,DB_DIR:dataDir,PORT:String(port),NODE_ENV:'development',ADMIN_PASSWORD:'Alarm-Test-Admin-Password-123!'},
    stdio:'ignore'
  });
  for(let attempt=0;attempt<80;attempt++){
    try{
      if((await fetch(`http://127.0.0.1:${port}/api/health`)).ok)return child;
    }catch{}
    await new Promise(resolve=>setTimeout(resolve,250));
  }
  child.kill();
  throw new Error('Alarm test backend did not start');
}

async function stopServer(child){
  if(child.exitCode!==null||child.signalCode!==null)return;
  const exited=new Promise(resolve=>child.once('exit',resolve));
  child.kill();
  await exited;
}

async function main(){
  const port=await getAvailablePort();
  let server;
  try{
    server=await startServer(port);
    const db=new sqlite3.Database(dbPath);
    const password=await bcrypt.hash('alarm-test-password',10);
    await dbRun(db,`INSERT INTO locations(code,name,address,latitude,longitude,radius_meters,duty_hours,active)
      VALUES('ALARM-A','Alarm Site','',0,0,500,12,1)`);
    await dbRun(db,`INSERT INTO staff(role,name,staff_id,password,post,salary,location_code,parent_id,status,assigned_shift)
      VALUES('guard','Alarm Guard','AG-1',?,'Guard',0,'ALARM-A','AS-1','active','Day Shift'),
      ('supervisor','Alarm Supervisor','AS-1',?,'Supervisor',0,'ALARM-A','FO-1','active','Day Shift')`,
    [password,password]);
    db.close();

    async function request(route,token,method='GET',body){
      const response=await fetch(`http://127.0.0.1:${port}${route}`,{
        method,headers:{'Content-Type':'application/json',...(token?{Authorization:`Bearer ${token}`}:{})},
        ...(body?{body:JSON.stringify(body)}:{})
      });
      return {status:response.status,data:await response.json()};
    }
    async function login(staffId,role,secret='alarm-test-password'){
      const result=await request('/api/login',null,'POST',{staff_id:staffId,role,password:secret});
      assert.equal(result.status,200);
      return result.data.token;
    }
    const adminToken=await login('adi123','master_admin','Alarm-Test-Admin-Password-123!');
    const guardToken=await login('AG-1','guard');
    const supervisorToken=await login('AS-1','supervisor');
    assert.equal((await request('/api/alarm-management/settings',guardToken)).status,403);

    const firstAlarmDate=new Date(Date.now()+20*60000);
    const firstAlarm=getLocalTime(firstAlarmDate).slice(0,5);
    const alarmEnd=getLocalTime(new Date(firstAlarmDate.getTime()+10*60000)).slice(0,5);
    const config={
      location_code:'ALARM-A',shift:'Day Shift',alarm_start_time:firstAlarm,alarm_end_time:alarmEnd,
      first_alarm_time:firstAlarm,repeat_minutes:5,reminder_minutes:1,
      photo_reminder:true,point_update_reminder:true,enabled:true
    };
    assert.equal((await request('/api/alarm-management/settings',adminToken,'PUT',{
      ...config,alarm_start_time:'08:00',alarm_end_time:'20:00',first_alarm_time:'21:00'
    })).status,400);
    assert.equal((await request('/api/alarm-management/settings',adminToken,'PUT',config)).status,200);

    let overview;
    for(let attempt=0;attempt<30;attempt++){
      overview=await request('/api/alarm-management/overview',adminToken);
      if(overview.data.tasks?.some(task=>task.staff_id==='AG-1'))break;
      await new Promise(resolve=>setTimeout(resolve,1000));
    }
    assert.equal(overview.status,200);
    const guardTask=overview.data.tasks.find(task=>task.staff_id==='AG-1'&&task.status!=='STOPPED');
    const supervisorTask=overview.data.tasks.find(task=>task.staff_id==='AS-1'&&task.status!=='STOPPED');
    assert.ok(guardTask,'scheduler should persist a task for the assigned guard');
    assert.ok(supervisorTask,'scheduler should persist a task for the assigned supervisor');
    const supervisorStop=await request(`/api/alarm-management/tasks/${guardTask.id}/stop`,supervisorToken,'POST',{});
    assert.equal(supervisorStop.status,403,JSON.stringify(supervisorStop.data));
    const supervisorComplete=await request(`/api/alarm-tasks/${guardTask.id}/complete`,supervisorToken,'POST',{
      photo:'data:image/jpeg;base64,Zm9v',gps_coordinates:'0, 0',point_update_text:'Site secure'
    });
    assert.equal(supervisorComplete.status,403,JSON.stringify(supervisorComplete.data));

    await stopServer(server);
    server=await startServer(port);
    overview=await request('/api/alarm-management/overview',adminToken);
    assert.ok(overview.data.tasks.some(task=>task.id===guardTask.id),'alarm task should survive a server restart');
    assert.ok(overview.data.tasks.some(task=>task.id===supervisorTask.id),'supervisor alarm task should survive a server restart');

    const markTriggered=new sqlite3.Database(dbPath);
    await dbRun(markTriggered,`UPDATE alarm_tasks SET status='TRIGGERED',triggered_at=? WHERE id=?`,
      [new Date().toISOString(),guardTask.id]);
    markTriggered.close();
    const completed=await request(`/api/alarm-tasks/${guardTask.id}/complete`,guardToken,'POST',{
      photo:'data:image/jpeg;base64,Zm9v',gps_coordinates:'0, 0',point_update_text:'Site secure'
    });
    assert.equal(completed.status,200);
    const stopped=await request(`/api/alarm-management/tasks/${supervisorTask.id}/stop`,adminToken,'POST',{});
    assert.equal(stopped.status,200);
    const mine=await request('/api/alarm-tasks/mine',guardToken);
    assert.equal(mine.status,200);
    assert.ok(!mine.data.some(task=>task.id===guardTask.id));

    const disabled=await request('/api/alarm-management/settings',adminToken,'PUT',{...config,enabled:false});
    assert.equal(disabled.status,200);
    const subscriptionOne={endpoint:'https://push.example.test/device-one',keys:{p256dh:'public-key-one',auth:'private-auth-one'}};
    const subscriptionTwo={endpoint:'https://push.example.test/device-two',keys:{p256dh:'public-key-two',auth:'private-auth-two'}};
    assert.equal((await request('/api/push/subscribe',guardToken,'POST',{subscription:subscriptionOne})).status,200);
    assert.equal((await request('/api/push/subscribe',guardToken,'POST',{subscription:subscriptionTwo})).status,200);
    assert.equal((await request('/api/push/subscribe',guardToken,'DELETE',{endpoint:subscriptionOne.endpoint})).status,200);
    const inspectDb=new sqlite3.Database(dbPath);
    const completedRow=await dbGet(inspectDb,'SELECT status,photo,gps_coordinates,point_update_text FROM alarm_tasks WHERE id=?',[guardTask.id]);
    const stoppedRow=await dbGet(inspectDb,'SELECT status FROM alarm_tasks WHERE id=?',[supervisorTask.id]);
    const schedule=await dbGet(inspectDb,'SELECT enabled,generation FROM alarm_schedule_settings WHERE location_code=? AND shift=?',['ALARM-A','Day Shift']);
    const retainedSubscription=await dbGet(inspectDb,'SELECT p256dh,auth FROM push_subscriptions WHERE staff_id=?',['AG-1']);
    const subscriptionCount=await dbGet(inspectDb,'SELECT COUNT(*) AS count FROM push_subscriptions WHERE staff_id=?',['AG-1']);
    assert.equal(completedRow.status,'COMPLETED');
    assert.ok(completedRow.photo&&completedRow.gps_coordinates&&completedRow.point_update_text);
    assert.equal(stoppedRow.status,'STOPPED');
    assert.equal(schedule.enabled,0);
    assert.ok(schedule.generation>=2);
    assert.match(retainedSubscription.p256dh,/^enc:v1:/);
    assert.match(retainedSubscription.auth,/^enc:v1:/);
    assert.equal(subscriptionCount.count,1);
    inspectDb.close();

    const shiftTime=getLocalTime(new Date());
    assert.match(getLocalDate(new Date()),/^\d{4}-\d{2}-\d{2}$/);
    assert.match(shiftTime,/^\d{2}:\d{2}:\d{2}$/);
    console.log('Scheduled alarm system integration tests passed.');
  }finally{
    if(server)await stopServer(server);
    fs.rmSync(dataDir,{recursive:true,force:true});
  }
}

main().catch(error=>{console.error(error);process.exitCode=1;});
