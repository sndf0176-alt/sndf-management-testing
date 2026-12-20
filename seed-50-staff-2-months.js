// LOCAL DEMO DATA ONLY. Adds 50 demo staff and two months of attendance.
// Safe/idempotent: does not delete existing records or overwrite existing staff passwords.
if (process.env.NODE_ENV === 'production') { console.error('Refusing to seed demo data in production.'); process.exit(1); }
const fs=require('fs'), path=require('path'), sqlite3=require('sqlite3').verbose(), bcrypt=require('bcryptjs');
const dir=process.env.HOSTINGER_DATA_DIR||process.env.RAILWAY_VOLUME_MOUNT_PATH||process.env.DB_DIR||path.join(__dirname,'data');
fs.mkdirSync(dir,{recursive:true}); const db=new sqlite3.Database(path.join(dir,'sndf.db'));
const run=(sql,p=[])=>new Promise((ok,no)=>db.run(sql,p,function(e){e?no(e):ok(this)}));
const get=(sql,p=[])=>new Promise((ok,no)=>db.get(sql,p,(e,r)=>e?no(e):ok(r)));
const pad=n=>String(n).padStart(2,'0');
(async()=>{try{
 await run(`CREATE TABLE IF NOT EXISTS staff (id INTEGER PRIMARY KEY AUTOINCREMENT,role TEXT NOT NULL,name TEXT NOT NULL,staff_id TEXT UNIQUE NOT NULL,password TEXT NOT NULL,post TEXT,salary REAL DEFAULT 0,location_code TEXT,parent_id TEXT,status TEXT DEFAULT 'active',department TEXT DEFAULT '',contact_number TEXT DEFAULT '')`);
 await run(`CREATE TABLE IF NOT EXISTS locations (id INTEGER PRIMARY KEY AUTOINCREMENT,code TEXT UNIQUE NOT NULL,name TEXT NOT NULL,address TEXT DEFAULT '',latitude REAL NOT NULL DEFAULT 21.1458,longitude REAL NOT NULL DEFAULT 79.0882,radius_meters INTEGER NOT NULL DEFAULT 200,duty_shift TEXT NOT NULL DEFAULT '12_hour',duty_hours INTEGER NOT NULL DEFAULT 12,active INTEGER NOT NULL DEFAULT 1,created_at TEXT DEFAULT CURRENT_TIMESTAMP,updated_at TEXT DEFAULT CURRENT_TIMESTAMP)`);
 await run(`CREATE TABLE IF NOT EXISTS attendance (id INTEGER PRIMARY KEY AUTOINCREMENT,staff_id TEXT,name TEXT,date TEXT,photo TEXT,location TEXT,shift TEXT,duty_hours INTEGER DEFAULT 12,check_in TEXT,check_in_at TEXT,check_out TEXT,hours_worked REAL DEFAULT 0,attendance_status TEXT DEFAULT 'Present')`);
 const locs=[['LOC-01','Pune - Katraj'],['LOC-02','Pune - Kondhwa'],['LOC-03','Pune - Hadapsar'],['LOC-04','Pune - Baner'],['LOC-05','Nagpur - Central']];
 for(let i=0;i<locs.length;i++) await run(`INSERT INTO locations(code,name,address,latitude,longitude,active) VALUES(?,?,?,21.14,79.08,1) ON CONFLICT(code) DO NOTHING`,[locs[i][0],locs[i][1],'Demo testing location']);
 const hash=await bcrypt.hash('Demo@123',10); const people=[];
 for(let i=1;i<=5;i++) people.push({role:'field_officer',post:'Field Officer',name:`Demo Field Officer ${pad(i)}`,id:`DEMO-FO-${pad(i)}`,loc:locs[i-1][0],parent:'ADM001',salary:26000,phone:`900000${pad(i)}001`});
 for(let i=1;i<=5;i++) people.push({role:'supervisor',post:'Supervisor',name:`Demo Supervisor ${pad(i)}`,id:`DEMO-SUP-${pad(i)}`,loc:locs[i-1][0],parent:`DEMO-FO-${pad(i)}`,salary:22000,phone:`900000${pad(i)}002`});
 for(let i=1;i<=40;i++){let g=Math.ceil(i/8),n=((i-1)%8)+1;people.push({role:'guard',post:'Guard',name:`Demo Guard ${pad(i)}`,id:`DEMO-G-${pad(i)}`,loc:locs[g-1][0],parent:`DEMO-SUP-${pad(g)}`,salary:18000+(n%4)*500,phone:`91${String(7000000000+i).slice(-10)}`});}
 for(const p of people) await run(`INSERT INTO staff(role,name,staff_id,password,post,salary,location_code,parent_id,status,department,contact_number) VALUES(?,?,?,?,?,?,?,?, 'active','Demo Testing',?) ON CONFLICT(staff_id) DO NOTHING`,[p.role,p.name,p.id,hash,p.post,p.salary,p.loc,p.parent,p.phone]);
 const months=[[2026,10],[2026,11]]; let inserted=0;
 for(const p of people){for(const [year,month] of months){const days=new Date(year,month,0).getDate(); for(let day=1;day<=days;day++){
  const date=`${year}-${pad(month)}-${pad(day)}`; const dow=new Date(year,month-1,day).getDay();
  // Demo pattern: Sunday weekly off; a few deterministic leave/absent days; remaining days present.
  let status=dow===0?'Weekly Off':'Present';
  if(dow!==0 && ((day+p.id.length+p.id.charCodeAt(p.id.length-1))%19===0)) status='Leave';
  if(dow!==0 && ((day+p.id.length+p.id.charCodeAt(0))%37===0)) status='Absent';
  const present=status==='Present'; const checkIn=present?'08:00':''; const checkOut=present?'20:00':'';
  const exists=await get('SELECT id FROM attendance WHERE staff_id=? AND date=? LIMIT 1',[p.id,date]);
  if(!exists){await run(`INSERT INTO attendance(staff_id,name,date,photo,location,shift,duty_hours,check_in,check_in_at,check_out,hours_worked,attendance_status) VALUES(?,?,?,'',?,'Day Shift',12,?,?,?, ?,?)`,[p.id,p.name,date,p.loc,checkIn,present?`${date}T08:00:00`:null,checkOut,present?12:0,status]);inserted++;}
 }} }
 console.log(`Demo data ready: ${people.length} staff (5 Field Officers, 5 Supervisors, 40 Guards). Attendance rows added: ${inserted}. Months: October and November 2026.`);
 console.log('Demo password for all newly-created DEMO-* accounts: Demo@123');
 console.log('Staff IDs: DEMO-FO-01..05, DEMO-SUP-01..05, DEMO-G-01..40');
 db.close();
}catch(e){console.error('Demo seeding failed:',e.message);db.close(()=>process.exit(1));}})();
