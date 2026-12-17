const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const net=require('node:net');
const sqlite3=require('sqlite3').verbose();
const bcrypt=require('bcryptjs');

const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'sndf-point-update-monitoring-'));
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
    env:{...process.env,DB_DIR:dataDir,PORT:String(port),NODE_ENV:'development',ADMIN_PASSWORD:'Point-Update-Test-Admin-123!'},
    stdio:'ignore'
  });
  for(let attempt=0;attempt<80;attempt++){
    try{
      if((await fetch(`http://127.0.0.1:${port}/api/health`)).ok)return child;
    }catch{}
    await new Promise(resolve=>setTimeout(resolve,250));
  }
  child.kill();
  throw new Error('Point Update integration test backend did not start');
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
    const password=await bcrypt.hash('point-update-test-password',10);
    const checkIn=new Date(Date.now()-75*60000).toISOString();
    const checkoutAt=new Date(Date.now()+60*60000).toISOString();
    await dbRun(db,`INSERT INTO locations(code,name,address,latitude,longitude,radius_meters,duty_hours,active)
      VALUES('POINT-A','Point Site','',0,0,500,12,1)`);
    await dbRun(db,`INSERT INTO staff(role,name,staff_id,password,post,salary,location_code,parent_id,status,assigned_shift,assigned_duty_hours)
      VALUES('supervisor','Point Supervisor','PS-1',?,'Supervisor',0,'POINT-A','adi123','active','Night Shift',12),
      ('guard','Point Guard','PG-1',?,'Guard',0,'POINT-A','PS-1','active','Night Shift',12)`,[password,password]);
    await dbRun(db,`INSERT INTO attendance
      (staff_id,name,date,duty_location_code,shift,duty_hours,check_in,check_in_at,scheduled_checkout_at,attendance_status)
      VALUES('PG-1','Point Guard',?,'POINT-A','Night Shift',12,'20:00:00',?,?,'Present - Shift Started')`,
    [new Date(checkIn).toISOString().slice(0,10),checkIn,checkoutAt]);
    db.close();

    async function request(route,token,method='GET',body){
      const response=await fetch(`http://127.0.0.1:${port}${route}`,{
        method,headers:{'Content-Type':'application/json',...(token?{Authorization:`Bearer ${token}`}:{})},
        ...(body?{body:JSON.stringify(body)}:{})
      });
      const text=await response.text();
      return {status:response.status,data:text?JSON.parse(text):{}};
    }
    const login=await request('/api/login',null,'POST',{
      staff_id:'adi123',role:'master_admin',password:'Point-Update-Test-Admin-123!'
    });
    assert.equal(login.status,200);
    const adminToken=login.data.token;
    const guardLogin=await request('/api/login',null,'POST',{
      staff_id:'PG-1',role:'guard',password:'point-update-test-password'
    });
    assert.equal(guardLogin.status,200);
    const guardToken=guardLogin.data.token;
    const supervisorLogin=await request('/api/login',null,'POST',{
      staff_id:'PS-1',role:'supervisor',password:'point-update-test-password'
    });
    assert.equal(supervisorLogin.status,200);
    const supervisorToken=supervisorLogin.data.token;

    for(const route of [
      '/api/point-monitoring/settings',
      '/api/point-monitoring/night-hourly/settings',
      '/api/point-monitoring/shift-photo/settings',
      '/api/point-monitoring/demo/settings',
      '/api/alarm-management/settings',
      '/api/alarm-management/overview'
    ]){
      assert.equal((await request(route,adminToken)).status,410,`${route} should be retired`);
    }
    assert.equal((await request('/api/point-monitoring/demo/status',guardToken)).status,410);
    assert.equal((await request('/api/alarm-tasks/mine',guardToken)).status,410);
    const beforeUpload=await request('/api/point-updates/status',guardToken);
    assert.equal(beforeUpload.status,200);
    assert.equal(beforeUpload.data.required,true);
    assert.equal(beforeUpload.data.shift_active,true);
    assert.equal(beforeUpload.data.interval_minutes,60);
    assert.equal(beforeUpload.data.due,true,'server check-in time should make a photo overdue after 60 minutes');

    let missedHistory;
    for(let attempt=0;attempt<30;attempt++){
      missedHistory=await request('/api/point-updates/history',guardToken);
      assert.equal(missedHistory.status,200);
      if(missedHistory.data.history.some(item=>item.event_type==='MISSED'))break;
      await new Promise(resolve=>setTimeout(resolve,500));
    }
    assert.ok(missedHistory.data.history.some(item=>item.event_type==='MISSED'),
      'server scans should record an overdue interval in existing alert history');
    const adminHistory=await request('/api/point-updates/history',adminToken);
    assert.equal(adminHistory.status,200);
    assert.ok(adminHistory.data.history.some(item=>item.event_type==='MISSED'));
    const supervisorHistory=await request('/api/point-updates/history',supervisorToken);
    assert.equal(supervisorHistory.status,200,JSON.stringify(supervisorHistory.data));
    assert.ok(supervisorHistory.data.history.some(item=>item.staff_id==='PG-1'&&item.event_type==='MISSED'),
      'assigned Supervisors should see missed Point Updates');

    const upload=await request('/api/point-updates',guardToken,'POST',{
      photo:'data:image/jpeg;base64,Zm9v',location:'0.000000, 0.000000'
    });
    assert.equal(upload.status,201,JSON.stringify(upload.data));
    assert.equal(upload.data.attendance_id,beforeUpload.data.attendance_id);
    assert.equal(Date.parse(upload.data.due_at)-Date.parse(upload.data.captured_at),60*60000);
    const afterUpload=await request('/api/point-updates/status',guardToken);
    assert.equal(afterUpload.status,200);
    assert.equal(afterUpload.data.due,false,'successful server upload should start a fresh hourly interval');
    assert.equal(afterUpload.data.last_at,upload.data.captured_at);
    const history=await request('/api/point-updates/history',guardToken);
    assert.ok(history.data.history.some(item=>item.event_type==='SUBMITTED'&&item.status==='All OK'));
    assert.ok(history.data.history.some(item=>item.event_type==='MISSED'&&item.alert_status==='COMPLETED'),
      'the overdue record should remain in history after the photo resolves the alert');

    const persistedDb=new sqlite3.Database(dbPath);
    const submitted=await dbGet(persistedDb,`SELECT staff_id,location_code,attendance_id,date,captured_at,status
      FROM point_updates WHERE staff_id='PG-1' ORDER BY id DESC LIMIT 1`);
    const alertCount=await dbGet(persistedDb,`SELECT COUNT(*) AS count FROM point_update_alerts
      WHERE staff_id='PG-1' AND attendance_id=?`,[beforeUpload.data.attendance_id]);
    const reminderCount=await dbGet(persistedDb,'SELECT COUNT(*) AS count FROM night_duty_photo_reminders');
    persistedDb.close();
    assert.equal(submitted.location_code,'POINT-A');
    assert.equal(Number(submitted.attendance_id),Number(beforeUpload.data.attendance_id));
    assert.ok(submitted.date);
    assert.equal(submitted.status,'All OK');
    assert.equal(alertCount.count,1,'the same overdue interval must not create duplicate alert records');
    assert.equal(reminderCount.count,0,'the new monitor must not create scheduled reminder rows');
    console.log('Attendance-based Point Update monitoring integration tests passed.');
  }finally{
    if(server)await stopServer(server);
    fs.rmSync(dataDir,{recursive:true,force:true});
  }
}

main().catch(error=>{console.error(error);process.exitCode=1;});
