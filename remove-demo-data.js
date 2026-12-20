// LOCAL DEMO CLEANUP ONLY. Removes records created for DEMO-* sample accounts.
// Usage: NODE_ENV=development node remove-demo-data.js --confirm
if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to remove demo data in production.');
  process.exit(1);
}
if (!process.argv.includes('--confirm')) {
  console.error('No changes made. Re-run with --confirm to remove only DEMO-* sample accounts and their linked demo records.');
  process.exit(1);
}
const payrollDemo = process.argv.includes('--payroll-demo');
if (payrollDemo && (process.env.HOSTINGER_DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH)) {
  console.error('Refusing to remove payroll demo data in a hosted environment.');
  process.exit(1);
}
const path=require('path');
const fs=require('fs');
const sqlite3=require('sqlite3').verbose();
const dir=payrollDemo?path.join(__dirname,'data','payroll-demo'):
  process.env.HOSTINGER_DATA_DIR||process.env.RAILWAY_VOLUME_MOUNT_PATH||process.env.DB_DIR||path.join(__dirname,'data');
const dbFile=path.join(dir,'sndf.db');
if(!fs.existsSync(dbFile)){console.error(`Database not found: ${dbFile}`);process.exit(1);}
const db=new sqlite3.Database(dbFile);
const run=(sql,p=[])=>new Promise((resolve,reject)=>db.run(sql,p,function(err){err?reject(err):resolve(this.changes||0)}));
const get=(sql,p=[])=>new Promise((resolve,reject)=>db.get(sql,p,(err,row)=>err?reject(err):resolve(row)));
const tableExists=async name=>!!(await get("SELECT name FROM sqlite_master WHERE type='table' AND name=?",[name]));
(async()=>{
 try{
  const count=await get("SELECT COUNT(*) AS n FROM staff WHERE staff_id LIKE 'DEMO-%'");
  if(!count?.n){console.log('No DEMO-* staff found. Nothing to remove.');return;}
  await run('BEGIN IMMEDIATE');
  const staffTables=[
   ['attendance','staff_id'],['advances','staff_id'],['payments','staff_id'],
   ['notifications','staff_id'],['point_updates','staff_id'],['push_subscriptions','staff_id'],
    ['point_push_state','staff_id'],['location_assignments','staff_id'],
    ['point_transfer_requests','staff_id']
  ];
  for(const [table,column] of staffTables){if(await tableExists(table)) await run(`DELETE FROM ${table} WHERE ${column} LIKE 'DEMO-%'`);}
   if(await tableExists('payments')) await run("DELETE FROM payments WHERE paid_by LIKE 'DEMO-%'");
  if(await tableExists('fines')) await run("DELETE FROM fines WHERE guard_id LIKE 'DEMO-%' OR issued_by LIKE 'DEMO-%'");
   if(await tableExists('task_updates')&&await tableExists('tasks')) await run(`DELETE FROM task_updates
     WHERE task_id IN (SELECT id FROM tasks WHERE assigned_to LIKE 'DEMO-%' OR created_by LIKE 'DEMO-%')`);
  if(await tableExists('tasks')) await run("DELETE FROM tasks WHERE assigned_to LIKE 'DEMO-%' OR created_by LIKE 'DEMO-%'");
  if(await tableExists('audit_logs')) await run("DELETE FROM audit_logs WHERE actor_id LIKE 'DEMO-%' OR target_id LIKE 'DEMO-%'");
   if(await tableExists('notices')) await run("DELETE FROM notices WHERE message LIKE '[DEMO]%'");
   if(await tableExists('help_requests')) await run("DELETE FROM help_requests WHERE message LIKE '[DEMO]%'");
  await run("DELETE FROM staff WHERE staff_id LIKE 'DEMO-%'");
  // Delete only locations explicitly created by this demo seeder, and only when unused.
   if(await tableExists('locations')) await run("DELETE FROM locations WHERE address='Demo testing location' AND code LIKE 'DEMO-LOC-%' AND NOT EXISTS (SELECT 1 FROM staff WHERE staff.location_code=locations.code)");
  await run('COMMIT');
  console.log(`Removed ${count.n} DEMO-* staff accounts and their linked demo records. Non-demo staff and records were retained.`);
 }catch(e){try{await run('ROLLBACK')}catch{} console.error('Demo cleanup failed:',e.message);process.exitCode=1;}
 finally{db.close();}
})();
