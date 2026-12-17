const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const net=require('node:net');
const sqlite3=require('sqlite3').verbose();
const bcrypt=require('bcryptjs');

const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'sndf-retired-monitoring-'));
const dbPath=path.join(dataDir,'sndf.db');
const dbRun=(db,sql,args=[])=>new Promise((resolve,reject)=>{
  db.run(sql,args,function(error){error?reject(error):resolve(this);});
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
    env:{...process.env,DB_DIR:dataDir,PORT:String(port),NODE_ENV:'development',ADMIN_PASSWORD:'Retired-Test-Admin-Password-123!'},
    stdio:'ignore'
  });
  for(let attempt=0;attempt<80;attempt++){
    try{
      if((await fetch(`http://127.0.0.1:${port}/api/health`)).ok)return child;
    }catch{}
    await new Promise(resolve=>setTimeout(resolve,250));
  }
  child.kill();
  throw new Error('Legacy monitoring test backend did not start');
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
    const password=await bcrypt.hash('retired-test-password',10);
    await dbRun(db,`INSERT INTO locations(code,name,address,latitude,longitude,radius_meters,duty_hours,active)
      VALUES('RETIRED-A','Retired Site','',0,0,500,12,1)`);
    await dbRun(db,`INSERT INTO staff(role,name,staff_id,password,post,salary,location_code,status)
      VALUES('guard','Retired Guard','RG-1',?,'Guard',0,'RETIRED-A','active')`,[password]);
    db.close();

    async function request(route,token,method='GET',body){
      const response=await fetch(`http://127.0.0.1:${port}${route}`,{
        method,headers:{'Content-Type':'application/json',...(token?{Authorization:`Bearer ${token}`}:{})},
        ...(body?{body:JSON.stringify(body)}:{})
      });
      return {status:response.status,data:await response.json()};
    }
    const login=await request('/api/login',null,'POST',{
      staff_id:'adi123',role:'master_admin',password:'Retired-Test-Admin-Password-123!'
    });
    assert.equal(login.status,200);
    const adminToken=login.data.token;
    const guardLogin=await request('/api/login',null,'POST',{
      staff_id:'RG-1',role:'guard',password:'retired-test-password'
    });
    assert.equal(guardLogin.status,200);
    const guardToken=guardLogin.data.token;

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
    assert.equal((await request('/api/point-updates/status',guardToken)).status,410);
    assert.equal((await request('/api/point-updates',guardToken,'POST',{})).status,410);
    console.log('Legacy hourly and demo point monitoring retirement tests passed.');
  }finally{
    if(server)await stopServer(server);
    fs.rmSync(dataDir,{recursive:true,force:true});
  }
}

main().catch(error=>{console.error(error);process.exitCode=1;});
