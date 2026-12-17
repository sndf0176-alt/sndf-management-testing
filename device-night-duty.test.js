const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const net=require('node:net');
const sqlite3=require('sqlite3').verbose();
const bcrypt=require('bcryptjs');

const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'sndf-device-night-duty-'));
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
    env:{...process.env,DB_DIR:dataDir,PORT:String(port),NODE_ENV:'development',ADMIN_PASSWORD:'Device-Night-Test-Admin-123!'},
    stdio:'ignore'
  });
  for(let attempt=0;attempt<80;attempt++){
    try{
      if((await fetch(`http://127.0.0.1:${port}/api/health`)).ok)return child;
    }catch{}
    await new Promise(resolve=>setTimeout(resolve,250));
  }
  child.kill();
  throw new Error('Device/Night Duty test backend did not start');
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
    const password=await bcrypt.hash('night-duty-test-password',10);
    const now=Date.now();
    const checkIn=new Date(now-61*60000).toISOString();
    const checkoutAt=new Date(now+60*60000).toISOString();
    const earlyCheckIn=new Date(now-13*60*60000).toISOString();
    const pastCheckout=new Date(now-60000).toISOString();
    await dbRun(db,`INSERT INTO locations(code,name,address,latitude,longitude,radius_meters,duty_hours,active)
      VALUES('NIGHT-A','Night Site','',0,0,500,12,1)`);
    await dbRun(db,`INSERT INTO staff(role,name,staff_id,password,post,salary,location_code,parent_id,status,assigned_shift,assigned_duty_hours)
      VALUES('supervisor','Night Supervisor','NS-1',?,'Supervisor',0,'NIGHT-A','adi123','active','Night Shift',12),
      ('guard','Night Guard','NG-1',?,'Guard',0,'NIGHT-A','NS-1','active','Night Shift',12),
      ('guard','Checkout Guard','CG-1',?,'Guard',0,'NIGHT-A','NS-1','active','Night Shift',12)`,
    [password,password,password]);
    await dbRun(db,`INSERT INTO attendance
      (staff_id,name,date,duty_location_code,shift,duty_hours,check_in,check_in_at,scheduled_checkout_at,attendance_status)
      VALUES('NG-1','Night Guard',?,'NIGHT-A','Night Shift',12,'20:00:00',?,?,'Present - Shift Started')`,
    [new Date(checkIn).toISOString().slice(0,10),checkIn,checkoutAt]);
    await dbRun(db,`INSERT INTO attendance
      (staff_id,name,date,duty_location_code,shift,duty_hours,check_in,check_in_at,scheduled_checkout_at,attendance_status)
      VALUES('CG-1','Checkout Guard',?,'NIGHT-A','Night Shift',12,'20:00:00',?,?,'Present - Shift Started')`,
    [new Date(earlyCheckIn).toISOString().slice(0,10),earlyCheckIn,pastCheckout]);
    db.close();

    async function request(route,token,method='GET',body,deviceId){
      const response=await fetch(`http://127.0.0.1:${port}${route}`,{
        method,
        headers:{
          'Content-Type':'application/json',
          ...(token?{Authorization:`Bearer ${token}`}:{ }),
          ...(deviceId?{'X-Device-Id':deviceId}:{})
        },
        ...(body?{body:JSON.stringify(body)}:{})
      });
      return {status:response.status,data:await response.json()};
    }
    async function login(staffId,role,secret='night-duty-test-password'){
      const result=await request('/api/login',null,'POST',{staff_id:staffId,role,password:secret});
      assert.equal(result.status,200);
      return result.data.token;
    }
    const guardToken=await login('NG-1','guard');
    const supervisorToken=await login('NS-1','supervisor');
    const adminToken=await login('adi123','master_admin','Device-Night-Test-Admin-123!');

    const firstDevice=await request('/api/device-preferences/me',guardToken,'PUT',{
      camera_permission:'granted',camera_setup_complete:1,notification_permission:'granted',
      alarm_enabled:1,push_supported:1
    },'night-device-one');
    assert.equal(firstDevice.status,200);
    const preserved=await request('/api/device-preferences/me',guardToken,'PUT',{
      camera_permission:'granted',notification_permission:'granted'
    },'night-device-one');
    assert.equal(preserved.status,200);
    assert.equal(Number(preserved.data.alarm_enabled),1,'subsequent logins should retain saved alarm preference');
    const secondDevice=await request('/api/device-preferences/me',guardToken,'PUT',{
      camera_permission:'prompt',notification_permission:'default'
    },'night-device-two');
    assert.equal(secondDevice.status,400,'invalid permission names should be rejected');
    const secondValidDevice=await request('/api/device-preferences/me',guardToken,'PUT',{
      camera_permission:'prompt',notification_permission:'prompt'
    },'night-device-two');
    assert.equal(secondValidDevice.status,200);
    const devices=await request('/api/device-preferences',adminToken);
    assert.equal(devices.status,200);
    assert.equal(devices.data.filter(device=>device.staff_id==='NG-1').length,2,
      'one account may retain separate preferences for multiple devices');
    assert.equal(devices.data.some(device=>Object.prototype.hasOwnProperty.call(device,'password')),false);

    let activeReminder;
    for(let attempt=0;attempt<30;attempt++){
      const result=await request('/api/night-duty/photo-reminders/mine',guardToken);
      assert.equal(result.status,200);
      activeReminder=(result.data.reminders||[]).find(item=>Number(item.attendance_id)>0);
      if(activeReminder&&['TRIGGERED','MISSED'].includes(activeReminder.status))break;
      await new Promise(resolve=>setTimeout(resolve,1000));
    }
    assert.ok(activeReminder,'an hourly reminder should be generated after Night Duty check-in');
    assert.equal(activeReminder.status,'TRIGGERED','the due photo reminder should trigger on schedule');

    await stopServer(server);
    server=await startServer(port);
    const restored=await request('/api/night-duty/photo-reminders/mine',guardToken);
    assert.equal(restored.status,200);
    assert.ok(restored.data.reminders.some(item=>item.id===activeReminder.id),
      'pending Night Duty reminders should restore after server restart');

    const forceMiss=new sqlite3.Database(dbPath);
    await dbRun(forceMiss,`UPDATE night_duty_photo_reminders SET last_reminded_at=?
      WHERE id=? AND status='TRIGGERED'`,
    [new Date(Date.now()-6*60000).toISOString(),activeReminder.id]);
    forceMiss.close();
    let missed=[];
    for(let attempt=0;attempt<25;attempt++){
      const result=await request('/api/night-duty/photo-reminders/missed',adminToken);
      assert.equal(result.status,200);
      missed=result.data.filter(item=>item.id===activeReminder.id);
      if(missed.length)break;
      await new Promise(resolve=>setTimeout(resolve,1000));
    }
    assert.equal(missed.length,1,'an unsubmitted photo should be recorded as missed after five minutes');
    const supervisorMissed=await request('/api/night-duty/photo-reminders/missed',supervisorToken);
    assert.ok(supervisorMissed.data.some(item=>item.id===activeReminder.id),
      'the assigned Supervisor should see missed photo reminders');
    const notifyDb=new sqlite3.Database(dbPath);
    const supervisorNotice=await dbGet(notifyDb,`SELECT id FROM notifications
      WHERE staff_id='NS-1' AND type='night-duty-photo' LIMIT 1`);
    const adminNotice=await dbGet(notifyDb,`SELECT id FROM notifications
      WHERE staff_id='adi123' AND type='night-duty-photo' LIMIT 1`);
    notifyDb.close();
    assert.ok(supervisorNotice,'the assigned Supervisor should receive an in-app missed-photo alert');
    assert.ok(adminNotice,'Admin should receive an in-app missed-photo alert');

    const uploaded=await request(`/api/night-duty/photo-reminders/${activeReminder.id}/complete`,guardToken,'POST',{
      photo:'data:image/jpeg;base64,Zm9v',client_captured_at:new Date().toISOString()
    });
    assert.equal(uploaded.status,200,JSON.stringify(uploaded.data));
    assert.equal((await request(`/api/night-duty/photo-reminders/${activeReminder.id}/complete`,guardToken,'POST',{
      photo:'data:image/jpeg;base64,Zm9v'
    })).status,409,'duplicate photo uploads should not create duplicate completion records');

    const checkoutDb=new sqlite3.Database(dbPath);
    let checkedOut=await dbGet(checkoutDb,`SELECT check_out FROM attendance WHERE staff_id='CG-1'`);
    for(let attempt=0;attempt<20&&!checkedOut?.check_out;attempt++){
      await new Promise(resolve=>setTimeout(resolve,500));
      checkedOut=await dbGet(checkoutDb,`SELECT check_out FROM attendance WHERE staff_id='CG-1'`);
    }
    assert.ok(checkedOut?.check_out,'scheduled shift end should automatically check out attendance');
    const checkoutCount=await dbGet(checkoutDb,`SELECT COUNT(*) AS count FROM attendance WHERE staff_id='CG-1'`);
    assert.equal(checkoutCount.count,1,'automatic check-out must not create duplicate attendance rows');
    checkoutDb.close();
    console.log('Device preferences and Night Duty reminder integration tests passed.');
  }finally{
    if(server)await stopServer(server);
    fs.rmSync(dataDir,{recursive:true,force:true});
  }
}

main().catch(error=>{console.error(error);process.exitCode=1;});
