const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const net=require('node:net');
const http=require('node:http');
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
const indiaDate=date=>{
  const parts=new Intl.DateTimeFormat('en-CA',{
    timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'
  }).formatToParts(date);
  const values=Object.fromEntries(parts.map(part=>[part.type,part.value]));
  return `${values.year}-${values.month}-${values.day}`;
};
const getAvailablePort=()=>new Promise((resolve,reject)=>{
  const listener=net.createServer();
  listener.once('error',reject);
  listener.listen(0,'127.0.0.1',()=>{
    const port=listener.address().port;
    listener.close(error=>error?reject(error):resolve(port));
  });
});

const storageState={uploads:0,signedUrls:0,failNextUpload:false,objects:new Map()};
async function startStorageMock(){
  const server=http.createServer((request,response)=>{
    const body=[];
    request.on('data',chunk=>body.push(chunk));
    request.on('end',()=>{
      if(request.method==='POST'&&request.url.startsWith('/storage/v1/object/sign/')){
        storageState.signedUrls++;
        response.writeHead(200,{'Content-Type':'application/json'});
        response.end(JSON.stringify({signedURL:`${request.url}?token=test-signed`}));
        return;
      }
      if(request.method==='GET'&&request.url.startsWith('/storage/v1/object/sign/')){
        const path=request.url.split('?')[0].replace(/^\/storage\/v1\/object\/sign\/[^/]+\//,'');
        const image=storageState.objects.get(path);
        if(!image){response.writeHead(404);response.end();return;}
        response.writeHead(200,{'Content-Type':'image/jpeg'});
        response.end(image);
        return;
      }
      if(request.method==='POST'&&request.url.startsWith('/storage/v1/object/')){
        storageState.uploads++;
        if(storageState.failNextUpload){
          storageState.failNextUpload=false;
          response.writeHead(500,{'Content-Type':'application/json'});
          response.end(JSON.stringify({message:'Temporary mock storage failure'}));
          return;
        }
        const objectPath=request.url.split('?')[0].replace(/^\/storage\/v1\/object\/[^/]+\//,'');
        storageState.objects.set(objectPath,Buffer.concat(body));
        response.writeHead(200,{'Content-Type':'application/json'});
        response.end('{}');
        return;
      }
      if(request.method==='DELETE'){
        response.writeHead(200,{'Content-Type':'application/json'});
        response.end('{}');
        return;
      }
      response.writeHead(404);
      response.end();
    });
  });
  const port=await new Promise((resolve,reject)=>{
    server.once('error',reject);
    server.listen(0,'127.0.0.1',()=>resolve(server.address().port));
  });
  return {server,url:`http://127.0.0.1:${port}`};
}

async function startServer(port){
  const child=spawn(process.execPath,['server.js'],{
    cwd:__dirname,
    env:{...process.env,DB_DIR:dataDir,PORT:String(port),NODE_ENV:'development',ADMIN_PASSWORD:'Point-Update-Test-Admin-123!',
      SUPABASE_URL:process.env.TEST_SUPABASE_URL,SUPABASE_SERVICE_ROLE_KEY:'test-service-role-key',
      SUPABASE_BUCKET:'sndf-attendance-photos'},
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
  const storage=await startStorageMock();
  process.env.TEST_SUPABASE_URL=storage.url;
  let server;
  try{
    server=await startServer(port);
    const db=new sqlite3.Database(dbPath);
    const password=await bcrypt.hash('point-update-test-password',10);
    const checkIn=new Date(Date.now()-75*60000).toISOString();
    const checkoutAt=new Date(Date.now()+60*60000).toISOString();
    await dbRun(db,`INSERT INTO locations(code,name,address,latitude,longitude,radius_meters,duty_hours,active)
      VALUES('POINT-A','Point Site','',0,0,500,12,1),
      ('POINT-B','Second Point','',0,0,500,12,1)`);
    await dbRun(db,`INSERT INTO staff(role,name,staff_id,password,post,salary,location_code,parent_id,status,assigned_shift,assigned_duty_hours)
      VALUES('supervisor','Point Supervisor','PS-1',?,'Supervisor',0,'POINT-A','adi123','active','Night Shift',12),
      ('guard','Point Guard','PG-1',?,'Guard',0,'POINT-A','PS-1','active','Night Shift',12),
      ('guard','Check-in Guard','PG-CI-1',?,'Guard',0,'POINT-A','PS-1','active','Night Shift',12),
      ('guard','Day Shift Guard','PG-DAY-1',?,'Guard',0,'POINT-A','PS-1','active','Day Shift',12)`,
    [password,password,password,password]);
    const shiftStartDate=new Date(Date.now()+5*60000);
    const shiftEndDate=new Date(shiftStartDate.getTime()+12*60*60000);
    const hhmm=date=>new Intl.DateTimeFormat('en-GB',{
      timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit',hourCycle:'h23'
    }).format(date);
    await dbRun(db,`INSERT OR IGNORE INTO shift_types(name,start_time,end_time,active,created_by)
      VALUES('Night Shift','22:00','06:00',1,'adi123')`);
    const nightShift=await dbGet(db,`SELECT id FROM shift_types WHERE name='Night Shift'`);
    await dbRun(db,`INSERT OR IGNORE INTO shift_types(name,start_time,end_time,active,created_by)
      VALUES('Day Shift','08:00','20:00',1,'adi123')`);
    const dayShift=await dbGet(db,`SELECT id FROM shift_types WHERE name='Day Shift'`);
    await dbRun(db,`INSERT INTO location_shift_types(location_code,shift_type_id,start_time,end_time,active,created_by,updated_at)
      VALUES('POINT-A',?,?,?,1,'adi123',?) ON CONFLICT(location_code,shift_type_id) DO UPDATE SET
      start_time=excluded.start_time,end_time=excluded.end_time,active=1,updated_at=excluded.updated_at`,
    [nightShift.id,hhmm(shiftStartDate),hhmm(shiftEndDate),new Date().toISOString()]);
    await dbRun(db,`INSERT INTO location_shift_types(location_code,shift_type_id,start_time,end_time,active,created_by,updated_at)
      VALUES('POINT-A',?,'08:00','20:00',1,'adi123',?),
      ('POINT-B',?, '22:00','06:00',1,'adi123',?),
      ('POINT-B',?,'08:00','20:00',1,'adi123',?)
      ON CONFLICT(location_code,shift_type_id) DO UPDATE SET active=1,updated_at=excluded.updated_at`,
    [dayShift.id,new Date().toISOString(),nightShift.id,new Date().toISOString(),
      dayShift.id,new Date().toISOString()]);
    await dbRun(db,`INSERT INTO regular_duty_assignments
      (guard_id,location_code,shift_type_id,start_date,active,assigned_by,created_at)
      VALUES('PG-CI-1','POINT-A',?,?,1,'adi123',?)`,
    [nightShift.id,indiaDate(new Date()),new Date().toISOString()]);
    await dbRun(db,`INSERT INTO attendance
      (staff_id,name,date,photo,duty_location_code,shift,duty_hours,check_in,check_in_at,scheduled_checkout_at,attendance_status)
      VALUES('PG-1','Point Guard',?,'data:image/jpeg;base64,b2xk','POINT-A','Night Shift',12,'20:00:00',?,?,'Present - Shift Started')`,
    [indiaDate(new Date(checkIn)),checkIn,checkoutAt]);
    await dbRun(db,`INSERT INTO attendance
      (staff_id,name,date,photo,duty_location_code,shift,duty_hours,check_in,check_in_at,scheduled_checkout_at,attendance_status)
      VALUES('PG-DAY-1','Day Shift Guard',?,'data:image/jpeg;base64,b2xk','POINT-A','Day Shift',12,?,?,?,'Present - Shift Started')`,
    [indiaDate(new Date(checkIn)),hhmm(new Date(checkIn)),checkIn,checkoutAt]);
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
    const setupBefore=await request('/api/point-update-alarm/setup',adminToken);
    assert.equal(setupBefore.status,200,JSON.stringify(setupBefore.data));
    assert.ok(setupBefore.data.points.some(point=>point.point_id==='POINT-A'&&
      point.shifts.includes('Night Shift')&&point.shifts.includes('Day Shift')));
    const invalidSetup=await request('/api/point-update-alarm/setup',adminToken,'PUT',{
      points:[{location_code:'POINT-A',shifts:['Not A Shift']}]
    });
    assert.equal(invalidSetup.status,400,'invalid point/shift combinations must be rejected');
    const setupSave=await request('/api/point-update-alarm/setup',adminToken,'PUT',{
      points:[
        {location_code:'POINT-A',shifts:['Night Shift','Day Shift']},
        {location_code:'POINT-B',shifts:['Night Shift']}
      ]
    });
    assert.equal(setupSave.status,200,JSON.stringify(setupSave.data));
    const selectedSetup=await request('/api/point-update-alarm/setup',adminToken);
    assert.deepEqual(selectedSetup.data.points.find(point=>point.point_id==='POINT-A').enabled_shifts.sort(),
      ['Day Shift','Night Shift']);
    assert.deepEqual(selectedSetup.data.points.find(point=>point.point_id==='POINT-B').enabled_shifts,
      ['Night Shift']);
    const profilePhotoUpdate=await request('/api/profile/me',adminToken,'PUT',{
      dp:'data:image/webp;base64,cHJvZmlsZQ=='
    });
    assert.equal(profilePhotoUpdate.status,200,JSON.stringify(profilePhotoUpdate.data));
    const profile=await request('/api/profile/me',adminToken);
    assert.match(profile.data.user.dp,/\/storage\/v1\/object\/sign\/sndf-attendance-photos\//);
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
    const checkInLogin=await request('/api/login',null,'POST',{
      staff_id:'PG-CI-1',role:'guard',password:'point-update-test-password'
    });
    assert.equal(checkInLogin.status,200);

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
    const alarmRelogin=await request('/api/login',null,'POST',{
      staff_id:'PG-1',role:'guard',password:'point-update-test-password'
    });
    assert.equal(alarmRelogin.status,200);
    const persistedAlarm=await request('/api/point-updates/status',alarmRelogin.data.token);
    assert.equal(persistedAlarm.data.due,true,'the overdue state must survive a new login');
    assert.equal(persistedAlarm.data.due_at,beforeUpload.data.due_at);

    const dayLogin=await request('/api/login',null,'POST',{
      staff_id:'PG-DAY-1',role:'guard',password:'point-update-test-password'
    });
    assert.equal(dayLogin.status,200);
    const dayStatus=await request('/api/point-updates/status',dayLogin.data.token);
    assert.equal(dayStatus.status,200);
    assert.equal(dayStatus.data.required,true,'selected non-Night shifts must support hourly Point Updates');
    assert.equal(dayStatus.data.shift,'Day Shift');
    assert.equal(dayStatus.data.due,true);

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

    const uploadBody={
      photo:'data:image/jpeg;base64,Zm9v',location:'0.000000, 0.000000',
      upload_id:'point-update-upload-0001'
    };
    storageState.failNextUpload=true;
    const failedUpload=await request('/api/point-updates',guardToken,'POST',uploadBody);
    assert.equal(failedUpload.status,502,'a storage failure must not be reported as a successful update');
    const upload=await request('/api/point-updates',guardToken,'POST',uploadBody);
    assert.equal(upload.status,201,JSON.stringify(upload.data));
    const duplicateUpload=await request('/api/point-updates',guardToken,'POST',uploadBody);
    assert.equal(duplicateUpload.status,200,'retrying a confirmed upload must not create another object');
    assert.equal(duplicateUpload.data.id,upload.data.id);
    assert.equal(storageState.uploads,3,'profile photo plus failed upload plus one successful upload; duplicate retry must not upload again');
    assert.equal(upload.data.attendance_id,beforeUpload.data.attendance_id);
    assert.equal(Date.parse(upload.data.due_at)-Date.parse(upload.data.captured_at),60*60000);
    const afterUpload=await request('/api/point-updates/status',guardToken);
    assert.equal(afterUpload.status,200);
    assert.equal(afterUpload.data.due,false,'successful server upload should start a fresh hourly interval');
    assert.equal(afterUpload.data.last_at,upload.data.captured_at);
    const history=await request('/api/point-updates/history',guardToken);
    assert.ok(history.data.history.some(item=>item.event_type==='SUBMITTED'&&item.status==='ALL OK'));
    const submittedHistory=history.data.history.find(item=>item.event_type==='SUBMITTED');
    assert.match(submittedHistory.photo,/storage\/v1\/object\/sign\/sndf-attendance-photos\//,
      'history must return a private-bucket signed URL immediately after submission');
    const openedPhoto=await fetch(submittedHistory.photo);
    assert.equal(openedPhoto.status,200,'the signed history URL must open the uploaded photo');
    assert.deepEqual(Buffer.from(await openedPhoto.arrayBuffer()),Buffer.from('foo'));
    assert.ok(storageState.signedUrls>0);
    assert.ok(history.data.history.some(item=>item.event_type==='MISSED'&&item.alert_status==='COMPLETED'),
      'the overdue record should remain in history after the photo resolves the alert');

    const persistedDb=new sqlite3.Database(dbPath);
    const submitted=await dbGet(persistedDb,`SELECT staff_id,location_code,attendance_id,date,captured_at,status,photo,upload_id
      FROM point_updates WHERE staff_id='PG-1' ORDER BY id DESC LIMIT 1`);
    const photoAsset=await dbGet(persistedDb,`SELECT bucket,object_path,mime_type,byte_size
      FROM photo_storage_assets WHERE entity_type='point_update' AND entity_id=? AND field_name='photo'`,
    [String(upload.data.id)]);
    const alertCount=await dbGet(persistedDb,`SELECT COUNT(*) AS count FROM point_update_alerts
      WHERE staff_id='PG-1' AND attendance_id=?`,[beforeUpload.data.attendance_id]);
    const reminderCount=await dbGet(persistedDb,'SELECT COUNT(*) AS count FROM night_duty_photo_reminders');
    persistedDb.close();
    assert.equal(submitted.location_code,'POINT-A');
    assert.equal(Number(submitted.attendance_id),Number(beforeUpload.data.attendance_id));
    assert.ok(submitted.date);
    assert.equal(submitted.status,'ALL OK');
    assert.ok(submitted.photo.startsWith('supabase://sndf-attendance-photos/'));
    assert.equal(submitted.upload_id,uploadBody.upload_id);
    assert.equal(photoAsset.bucket,'sndf-attendance-photos');
    assert.match(photoAsset.object_path,/^point-update\//);
    assert.equal(photoAsset.mime_type,'image/jpeg');
    assert.equal(photoAsset.byte_size,3);
    assert.equal(alertCount.count,1,'the same overdue interval must not create duplicate alert records');
    assert.equal(reminderCount.count,0,'the new monitor must not create scheduled reminder rows');

    const dayUpload=await request('/api/point-updates',dayLogin.data.token,'POST',{
      photo:'data:image/jpeg;base64,ZGF5',location:'0.000000, 0.000000',
      upload_id:'point-update-day-shift-0001'
    });
    assert.equal(dayUpload.status,201,JSON.stringify(dayUpload.data));
    const dayAfterUpload=await request('/api/point-updates/status',dayLogin.data.token);
    assert.equal(dayAfterUpload.data.due,false);
    assert.equal(dayAfterUpload.data.last_at,dayUpload.data.captured_at);

    const checkout=await request('/api/attendance/current/checkout',guardToken,'PUT',{
      photo:'data:image/jpeg;base64,Y2hlY2tvdXQ='
    });
    assert.equal(checkout.status,200,JSON.stringify(checkout.data));
    const guardAttendance=await request('/api/attendance',guardToken);
    assert.equal(guardAttendance.status,200);
    const savedAttendance=guardAttendance.data.find(row=>Number(row.id)===Number(beforeUpload.data.attendance_id));
    assert.equal(savedAttendance.photo,'data:image/jpeg;base64,b2xk','legacy SQLite photos must remain visible');
    assert.match(savedAttendance.check_out_photo,/\/storage\/v1\/object\/sign\/sndf-attendance-photos\//);
    const supervisorAttendance=await request('/api/team-attendance',supervisorToken);
    assert.equal(supervisorAttendance.status,200);
    const supervisorRow=supervisorAttendance.data.find(row=>Number(row.id)===Number(beforeUpload.data.attendance_id));
    assert.match(supervisorRow.check_out_photo,/\/storage\/v1\/object\/sign\/sndf-attendance-photos\//);
    const adminAttendance=await request('/api/attendance',adminToken);
    assert.equal(adminAttendance.status,200);
    const adminRow=adminAttendance.data.find(row=>Number(row.id)===Number(beforeUpload.data.attendance_id));
    assert.match(adminRow.check_out_photo,/\/storage\/v1\/object\/sign\/sndf-attendance-photos\//);
    const checkoutAssetDb=new sqlite3.Database(dbPath);
    const checkoutAsset=await dbGet(checkoutAssetDb,`SELECT bucket,object_path,mime_type,byte_size
      FROM photo_storage_assets WHERE entity_type='attendance' AND entity_id=? AND field_name='check_out_photo'`,
    [String(beforeUpload.data.attendance_id)]);
    checkoutAssetDb.close();
    assert.equal(checkoutAsset.bucket,'sndf-attendance-photos');
    assert.equal(checkoutAsset.mime_type,'image/jpeg');
    assert.equal(checkoutAsset.byte_size,8);

    const newCheckIn=await request('/api/attendance',checkInLogin.data.token,'POST',{
      photo:'data:image/png;base64,Y2hlY2tpbg==',location:'0.000000, 0.000000'
    });
    assert.equal(newCheckIn.status,201,JSON.stringify(newCheckIn.data));
    const earlyStatus=await request('/api/point-updates/status',checkInLogin.data.token);
    assert.equal(earlyStatus.status,200);
    assert.equal(earlyStatus.data.required,true);
    assert.equal(earlyStatus.data.due,false,'a fresh shift should allow an early manual Point Update before the alarm');
    const earlyUpdate=await request('/api/point-updates',checkInLogin.data.token,'POST',{
      photo:'data:image/jpeg;base64,ZWFybHk=',location:'0.000000, 0.000000',
      upload_id:'point-update-early-0001',status:'ALL OK'
    });
    assert.equal(earlyUpdate.status,201,JSON.stringify(earlyUpdate.data));
    assert.equal(Date.parse(earlyUpdate.data.due_at)-Date.parse(earlyUpdate.data.captured_at),60*60000);
    const afterEarlyUpdate=await request('/api/point-updates/status',checkInLogin.data.token);
    assert.equal(afterEarlyUpdate.data.due,false,'an early update must restart the hourly interval');
    assert.equal(afterEarlyUpdate.data.last_at,earlyUpdate.data.captured_at);
    const earlyRelogin=await request('/api/login',null,'POST',{
      staff_id:'PG-CI-1',role:'guard',password:'point-update-test-password'
    });
    assert.equal(earlyRelogin.status,200);
    const earlyAfterRelogin=await request('/api/point-updates/status',earlyRelogin.data.token);
    assert.equal(earlyAfterRelogin.data.due,false,'the reset interval must survive a new login');
    assert.equal(earlyAfterRelogin.data.last_at,earlyUpdate.data.captured_at);
    const checkInCheckout=await request(`/api/attendance/${newCheckIn.data.id}/checkout`,
      checkInLogin.data.token,'PUT',{photo:'data:image/webp;base64,Y2hlY2tvdXQ='});
    assert.equal(checkInCheckout.status,200,JSON.stringify(checkInCheckout.data));
    const checkInDb=new sqlite3.Database(dbPath);
    const checkInRow=await dbGet(checkInDb,`SELECT photo,check_out_photo FROM attendance WHERE id=?`,[newCheckIn.data.id]);
    const checkInAssets=await dbGet(checkInDb,`SELECT COUNT(*) AS count FROM photo_storage_assets
      WHERE entity_type='attendance' AND entity_id=?`,[String(newCheckIn.data.id)]);
    checkInDb.close();
    assert.match(checkInRow.photo,/^supabase:\/\/sndf-attendance-photos\//);
    assert.match(checkInRow.check_out_photo,/^supabase:\/\/sndf-attendance-photos\//);
    assert.equal(checkInAssets.count,2,'check-in and check-out paths and metadata must be stored in SQLite');
    const profileDb=new sqlite3.Database(dbPath);
    const profileAsset=await dbGet(profileDb,`SELECT bucket,mime_type,byte_size FROM photo_storage_assets
      WHERE entity_type='staff' AND entity_id='adi123' AND field_name='dp'`);
    assert.equal(profileAsset.bucket,'sndf-attendance-photos');
    assert.equal(profileAsset.mime_type,'image/webp');
    assert.equal(profileAsset.byte_size,7);
    const unreadPointNotifications=await dbGet(profileDb,`SELECT COUNT(*) AS count FROM notifications
      WHERE staff_id='PG-1' AND alert_id IS NOT NULL AND is_read=0`);
    profileDb.close();
    assert.equal(unreadPointNotifications.count,0,'successful Point Update must dismiss its dashboard notification');
    console.log('Attendance-based Point Update monitoring integration tests passed.');
  }finally{
    if(server)await stopServer(server);
    await new Promise(resolve=>storage.server.close(resolve));
    fs.rmSync(dataDir,{recursive:true,force:true});
  }
}

main().catch(error=>{console.error(error);process.exitCode=1;});
