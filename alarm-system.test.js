const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const net=require('node:net');
const sqlite3=require('sqlite3').verbose();
const bcrypt=require('bcryptjs');

const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'sndf-point-alarm-'));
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
  throw new Error('Point alarm test backend did not start');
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
    const legacyDb=new sqlite3.Database(dbPath);
    await dbRun(legacyDb,`CREATE TABLE point_alarm_config (
      location_code TEXT PRIMARY KEY,shift_type_id INTEGER NOT NULL,shift TEXT NOT NULL,
      alarm_start_time TEXT NOT NULL,alarm_end_time TEXT NOT NULL,first_alarm_time TEXT NOT NULL,
      repeat_minutes INTEGER NOT NULL,reminder_minutes INTEGER NOT NULL DEFAULT 15,
      photo_reminder INTEGER NOT NULL DEFAULT 1,point_update_reminder INTEGER NOT NULL DEFAULT 1,
      enabled INTEGER NOT NULL DEFAULT 0,generation INTEGER NOT NULL DEFAULT 1,
      updated_by TEXT,updated_at TEXT NOT NULL
    )`);
    await dbRun(legacyDb,`INSERT INTO point_alarm_config
      (location_code,shift_type_id,shift,alarm_start_time,alarm_end_time,first_alarm_time,
       repeat_minutes,reminder_minutes,enabled,updated_at)
      VALUES('MIGRATION-A',77,'Legacy Shift','08:00','20:00','09:00',60,15,0,'2026-01-01T00:00:00.000Z')`);
    legacyDb.close();
    server=await startServer(port);
    const db=new sqlite3.Database(dbPath);
    const password=await bcrypt.hash('alarm-test-password',10);
    await dbRun(db,`INSERT INTO locations(code,name,address,latitude,longitude,radius_meters,duty_hours,active)
      VALUES('ALARM-A','Alarm Site','',0,0,500,12,1),
      ('ALARM-B','Unassigned Site','',0,0,500,12,1)`);
    await dbRun(db,`INSERT INTO staff(role,name,staff_id,password,post,salary,location_code,parent_id,status,assigned_shift)
      VALUES('guard','Alarm Guard','AG-1',?,'Guard',0,'ALARM-A','AS-1','active','Day Shift'),
      ('supervisor','Alarm Supervisor','AS-1',?,'Supervisor',0,'ALARM-A','FO-1','active','Day Shift'),
      ('field_officer','Alarm Officer','FO-1',?,'Officer',0,'','adi123','active','')`,
    [password,password,password]);
    await dbRun(db,`INSERT INTO location_assignments(location_id,location_code,staff_id,assigned_by)
      SELECT id,code,'FO-1','adi123' FROM locations WHERE code='ALARM-A'`);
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
    const officerToken=await login('FO-1','field_officer');

    assert.equal((await request('/api/point-updates/status',guardToken)).status,410);
    assert.equal((await request('/api/point-updates',guardToken,'POST',{})).status,410);
    assert.equal((await request('/api/point-alarm-management/overview',guardToken)).status,403);
    assert.equal((await request('/api/point-alarm-management/locations/UNKNOWN',adminToken)).status,404);
    assert.equal((await request('/api/point-alarm-management/locations/ALARM-B',officerToken)).status,404);
    assert.equal((await request('/api/point-alarm-management/locations/ALARM-A',officerToken)).status,200);
    assert.equal((await request('/api/point-alarm-management/settings',supervisorToken,'PUT',{})).status,403);

    const lookup=await request('/api/point-alarm-management/locations/ALARM-A',adminToken);
    assert.equal(lookup.status,200);
    assert.equal(lookup.data.location.name,'Alarm Site');
    const dayShift=lookup.data.shifts.find(shift=>shift.name==='Day Shift');
    const nightShift=lookup.data.shifts.find(shift=>shift.name==='Night Shift');
    assert.ok(dayShift,'lookup should return the actual location-configured shift');
    assert.ok(nightShift,'location lookup should expose its configured night shift');
    assert.equal(dayShift.start_time,'08:00');
    assert.equal(dayShift.end_time,'20:00');
    assert.equal(nightShift.start_time,'20:00');
    assert.equal(nightShift.end_time,'08:00');
    assert.ok((await request('/api/point-alarm-management/locations',adminToken)).data.some(item=>item.code==='ALARM-A'));
    const locationSuggestions=await request('/api/point-alarm-management/locations?q=alarm-a',adminToken);
    assert.ok(locationSuggestions.data.some(item=>item.code==='ALARM-A'),'location lookup should support suggestions by ID');
    assert.equal((await request('/api/point-alarm-management/locations/alarm-a',adminToken)).status,200);

    const config={location_code:'ALARM-A',shift_type_id:dayShift.shift_type_id,first_alarm_time:'09:00',repeat_minutes:5,reminder_minutes:1};
    assert.equal((await request('/api/point-alarm-management/settings',adminToken,'PUT',{
      ...config,shift_type_id:99999
    })).status,400);
    assert.equal((await request('/api/point-alarm-management/settings',adminToken,'PUT',{
      ...config,first_alarm_time:'21:00'
    })).status,400);
    const saved=await request('/api/point-alarm-management/settings',adminToken,'PUT',{
      location_code:'ALARM-A',
      shift_settings:[
        {shift_type_id:dayShift.shift_type_id,first_alarm_time:'09:00'},
        {shift_type_id:nightShift.shift_type_id,first_alarm_time:'20:00'}
      ],
      repeat_minutes:5,reminder_minutes:1
    });
    assert.equal(saved.status,200,JSON.stringify(saved.data));
    assert.equal(saved.data.enabled,0,'saving configuration must not start its alarm');

    let overview=await request('/api/point-alarm-management/overview',adminToken);
    assert.equal(overview.status,200);
    assert.equal(overview.data.configs.length,2,'one location should retain settings for multiple shifts');
    let dayConfig=overview.data.configs.find(row=>Number(row.shift_type_id)===dayShift.shift_type_id);
    assert.equal(Number(dayConfig.enabled),0);
    assert.equal(dayConfig.alarm_start_time,dayShift.start_time);
    assert.equal(dayConfig.alarm_end_time,dayShift.end_time);
    const nightGeneration=overview.data.configs.find(row=>Number(row.shift_type_id)===nightShift.shift_type_id).generation;
    const shiftDb=new sqlite3.Database(dbPath);
    await dbRun(shiftDb,`UPDATE location_shift_types SET start_time='08:05',end_time='20:05'
      WHERE location_code='ALARM-A' AND shift_type_id=?`,[dayShift.shift_type_id]);
    shiftDb.close();
    for(let attempt=0;attempt<25;attempt++){
      overview=await request('/api/point-alarm-management/overview',adminToken);
      dayConfig=overview.data.configs.find(row=>Number(row.shift_type_id)===dayShift.shift_type_id);
      if(dayConfig.alarm_start_time==='08:05')break;
      await new Promise(resolve=>setTimeout(resolve,1000));
    }
    assert.equal(dayConfig.alarm_start_time,'08:05','updated shift times should refresh the saved alarm schedule');
    assert.equal(dayConfig.alarm_end_time,'20:05');
    const changedShift=await request('/api/point-alarm-management/settings',adminToken,'PUT',{
      location_code:'ALARM-A',
      shift_settings:[{shift_type_id:nightShift.shift_type_id,first_alarm_time:'20:00'}],
      repeat_minutes:30,reminder_minutes:2
    });
    assert.equal(changedShift.status,200);
    overview=await request('/api/point-alarm-management/overview',adminToken);
    assert.equal(overview.data.configs.length,1,'unchecked shifts should be removed from this location alarm setup');
    const nightConfig=overview.data.configs.find(row=>Number(row.shift_type_id)===nightShift.shift_type_id);
    assert.equal(nightConfig.shift_name,'Night Shift');
    assert.equal(nightConfig.alarm_start_time,'20:00');
    assert.equal(nightConfig.alarm_end_time,'08:00');
    assert.ok(nightConfig.generation>nightGeneration);
    const restoredShifts=await request('/api/point-alarm-management/settings',adminToken,'PUT',{
      location_code:'ALARM-A',
      shift_settings:[
        {shift_type_id:dayShift.shift_type_id,first_alarm_time:'09:00'},
        {shift_type_id:nightShift.shift_type_id,first_alarm_time:'20:00'}
      ],
      repeat_minutes:5,reminder_minutes:1
    });
    assert.equal(restoredShifts.status,200);
    overview=await request('/api/point-alarm-management/overview',adminToken);
    assert.equal(overview.data.configs.length,2);
    const adminToggleOn=await request('/api/point-alarm-management/control',adminToken,'POST',{
      action:'toggle',location_code:'ALARM-A',shift_type_id:dayShift.shift_type_id,enabled:true
    });
    assert.equal(adminToggleOn.status,200);
    overview=await request('/api/point-alarm-management/overview',adminToken);
    assert.equal(Number(overview.data.configs.find(row=>Number(row.shift_type_id)===dayShift.shift_type_id).enabled),1);
    assert.equal(Number(overview.data.configs.find(row=>Number(row.shift_type_id)===nightShift.shift_type_id).enabled),0,
      'individual alarm controls must apply only to the selected shift');
    assert.equal((await request('/api/point-alarm-management/control',adminToken,'POST',{
      action:'toggle',location_code:'ALARM-A',shift_type_id:dayShift.shift_type_id,enabled:false
    })).status,200);
    assert.equal((await request('/api/point-alarm-management/control',supervisorToken,'POST',{
      action:'toggle',location_code:'ALARM-A',shift_type_id:dayShift.shift_type_id,enabled:true
    })).status,200);

    const started=await request('/api/point-alarm-management/control',adminToken,'POST',{action:'start_all'});
    assert.equal(started.status,200);
    let guardTask,supervisorTask;
    for(let attempt=0;attempt<30;attempt++){
      overview=await request('/api/point-alarm-management/overview',adminToken);
      guardTask=overview.data.tasks.find(task=>task.staff_id==='AG-1'&&task.status!=='STOPPED');
      supervisorTask=overview.data.tasks.find(task=>task.staff_id==='AS-1'&&task.status!=='STOPPED');
      if(guardTask&&supervisorTask)break;
      await new Promise(resolve=>setTimeout(resolve,1000));
    }
    assert.ok(guardTask,'scheduler should persist a task for the assigned guard');
    assert.ok(supervisorTask,'scheduler should persist a task for the assigned supervisor');
    assert.equal((await request('/api/point-alarm-management/tasks/mine',guardToken)).status,200);
    assert.equal((await request(`/api/point-alarm-management/tasks/${guardTask.id}/complete`,supervisorToken,'POST',{
      photo:'data:image/jpeg;base64,Zm9v',gps_coordinates:'0, 0',point_update_text:'Site secure'
    })).status,403);

    await stopServer(server);
    server=await startServer(port);
    overview=await request('/api/point-alarm-management/overview',adminToken);
    assert.ok(overview.data.tasks.some(task=>task.id===guardTask.id),'point update task should survive a server restart');
    assert.ok(overview.data.configs.some(row=>row.location_code==='ALARM-A'),'saved shift configuration should survive a restart');

    const markTriggered=new sqlite3.Database(dbPath);
    await dbRun(markTriggered,`UPDATE point_alarm_tasks SET status='TRIGGERED',triggered_at=? WHERE id=?`,
      [new Date().toISOString(),guardTask.id]);
    markTriggered.close();
    const completed=await request(`/api/point-alarm-management/tasks/${guardTask.id}/complete`,guardToken,'POST',{
      photo:'data:image/jpeg;base64,Zm9v',gps_coordinates:'0, 0',point_update_text:'Site secure'
    });
    assert.equal(completed.status,200,JSON.stringify(completed.data));
    const stopped=await request('/api/point-alarm-management/control',adminToken,'POST',{action:'stop_all'});
    assert.equal(stopped.status,200);
    overview=await request('/api/point-alarm-management/overview',adminToken);
    assert.ok(overview.data.configs.every(row=>Number(row.enabled)===0),'Stop All should disable every saved shift');
    const mine=await request('/api/point-alarm-management/tasks/mine',guardToken);
    assert.equal(mine.status,200);
    assert.ok(!mine.data.some(task=>task.id===guardTask.id));

    const subscriptionOne={endpoint:'https://push.example.test/device-one',keys:{p256dh:'public-key-one',auth:'private-auth-one'}};
    const subscriptionTwo={endpoint:'https://push.example.test/device-two',keys:{p256dh:'public-key-two',auth:'private-auth-two'}};
    assert.equal((await request('/api/push/subscribe',guardToken,'POST',{subscription:subscriptionOne})).status,200);
    assert.equal((await request('/api/push/subscribe',guardToken,'POST',{subscription:subscriptionTwo})).status,200);
    assert.equal((await request('/api/push/subscribe',guardToken,'DELETE',{endpoint:subscriptionOne.endpoint})).status,200);
    const inspectDb=new sqlite3.Database(dbPath);
    const completedTask=await dbGet(inspectDb,'SELECT status FROM point_alarm_tasks WHERE id=?',[guardTask.id]);
    const submission=await dbGet(inspectDb,'SELECT photo,gps_coordinates,point_update_text FROM point_update_submissions WHERE task_id=?',[guardTask.id]);
    const configRow=await dbGet(inspectDb,'SELECT enabled,generation FROM point_alarm_config WHERE location_code=? AND shift_type_id=?',
      ['ALARM-A',dayShift.shift_type_id]);
    const migratedConfig=await dbGet(inspectDb,'SELECT shift_type_id FROM point_alarm_config WHERE location_code=?',['MIGRATION-A']);
    const configTable=await dbGet(inspectDb,"SELECT sql FROM sqlite_master WHERE type='table' AND name='point_alarm_config'");
    const retainedSubscription=await dbGet(inspectDb,'SELECT p256dh,auth FROM push_subscriptions WHERE staff_id=?',['AG-1']);
    const subscriptionCount=await dbGet(inspectDb,'SELECT COUNT(*) AS count FROM push_subscriptions WHERE staff_id=?',['AG-1']);
    assert.equal(completedTask.status,'COMPLETED');
    assert.ok(submission.photo&&submission.gps_coordinates&&submission.point_update_text);
    assert.equal(configRow.enabled,0);
    assert.ok(configRow.generation>=1);
    assert.equal(migratedConfig.shift_type_id,77,'migration should preserve the existing saved configuration');
    assert.match(configTable.sql,/PRIMARY KEY\(location_code,shift_type_id\)/);
    assert.match(retainedSubscription.p256dh,/^enc:v1:/);
    assert.match(retainedSubscription.auth,/^enc:v1:/);
    assert.equal(subscriptionCount.count,1);
    inspectDb.close();
    console.log('Unified point update and alarm management integration tests passed.');
  }finally{
    if(server)await stopServer(server);
    fs.rmSync(dataDir,{recursive:true,force:true});
  }
}

main().catch(error=>{console.error(error);process.exitCode=1;});
