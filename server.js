// =====================================================
// SNDF MANAGEMENT | JAVASCRIPT SECTIONS
// File-level guide: keep each feature inside its marked section.
// =====================================================
// SNDF Security Services - role based Node.js + SQLite backend
const express = require('express');
const cors = require('cors');
const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const fs = require('fs');
const {deflateRawSync} = require('zlib');
const bcrypt = require('bcryptjs');
const PDFDocument = require('pdfkit');
const webpush = require('web-push');
const crypto = require('crypto');
const {
  getAttendancePolicyWindow,
  getLocalDate,
  getLocalTime,
  isCheckInAllowed,
  isIsoDateOnOrAfter,
  parseTimeMinutes
} = require('./point-monitoring-time');
const {ensureDutySchema, installDutyRoutes, seedLocationShiftDefaults} = require('./duty-scheduler-api');
const {buildAttendanceMatrix,buildDailyAttendanceSheet} = require('./attendance-export');
const {calculateMonthlyPayroll} = require('./payroll-calculation');
const {buildAlarmOccurrences,timeToMinutes} = require('./alarm-scheduler');
const {
  configuration: getPhotoStorageConfiguration,
  parseStorageValue,
  uploadPhoto,
  signedPhotoUrl,
  removePhoto
} = require('./supabase-photo-storage');

const app = express();
const PORT = process.env.PORT || 5000;
const frontendPath = __dirname;
// Railway persistent storage: when a Volume is attached, Railway exposes its mount
// path through RAILWAY_VOLUME_MOUNT_PATH. Locally, the database stays beside server.js.
const dataDir = process.env.HOSTINGER_DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || process.env.DB_DIR || path.join(__dirname, 'data');
fs.mkdirSync(dataDir, { recursive: true });
const dbPath = path.join(dataDir, 'sndf.db');
console.log(`SNDF SQLite database: ${dbPath}`);
const db = new sqlite3.Database(dbPath);

db.configure('busyTimeout', 5000);
db.run('PRAGMA foreign_keys = ON');
try {
  const photoStorage = getPhotoStorageConfiguration();
  console.info(`Photo storage: ${photoStorage.enabled ? `Supabase bucket ${photoStorage.bucket}` : 'legacy SQLite mode (Supabase not configured)'}`);
} catch (error) {
  console.error('Photo storage configuration error:', error.message);
}

function loadAuthTokenSecret(){
  const configured=String(process.env.AUTH_TOKEN_SECRET||'');
  if(configured){
    if(Buffer.byteLength(configured,'utf8')<32)throw new Error('AUTH_TOKEN_SECRET must be at least 32 bytes');
    return configured;
  }
  const secretPath=path.join(dataDir,'auth-token-secret');
  try{
    if(fs.existsSync(secretPath)){
      const saved=fs.readFileSync(secretPath,'utf8').trim();
      if(Buffer.byteLength(saved,'utf8')>=32)return saved;
      throw new Error('Persisted auth token secret is too short');
    }
    const secret=crypto.randomBytes(48).toString('hex');
    fs.writeFileSync(secretPath,secret,{flag:'wx',mode:0o600});
    return secret;
  }catch(error){
    if(error.code==='EEXIST')return fs.readFileSync(secretPath,'utf8').trim();
    throw new Error(`Authentication token secret could not be loaded: ${error.message}`);
  }
}
const AUTH_TOKEN_SECRET=loadAuthTokenSecret();
const AUTH_TOKEN_TTL_SECONDS=12*60*60;
function signAuthToken(user){
  const now=Math.floor(Date.now()/1000);
  const payload=Buffer.from(JSON.stringify({
    staff_id:user.staff_id,role:user.role,iat:now,exp:now+AUTH_TOKEN_TTL_SECONDS
  })).toString('base64url');
  const signature=crypto.createHmac('sha256',AUTH_TOKEN_SECRET).update(payload).digest('base64url');
  return `${payload}.${signature}`;
}
function verifyAuthToken(req){
  // Accept Authorization: Bearer <token> and the explicit x-auth-token
  // compatibility header. Both paths still verify the HMAC signature below.
  const authorization=String(req.get('authorization')||'').trim();
  const alternate=String(req.get('x-auth-token')||'').trim();
  const sndfHeader=String(req.get('x-sndf-auth')||'').trim();
  // Some hosting/proxy layers may omit the standard Authorization header.
  // Accept the dedicated application header as an additional transport.
  const header=authorization || alternate || sndfHeader;
  const match=/^(?:Bearer\s+)?([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(header);
  if(!match)return null;
  const [payload,signature]=match[1].split('.');
  const expected=crypto.createHmac('sha256',AUTH_TOKEN_SECRET).update(payload).digest();
  let actual;
  try{actual=Buffer.from(signature,'base64url');}catch(error){return null;}
  if(actual.length!==expected.length||!crypto.timingSafeEqual(actual,expected))return null;
  try{
    const claims=JSON.parse(Buffer.from(payload,'base64url').toString('utf8'));
    if(typeof claims.staff_id!=='string'||!claims.staff_id.trim()||
      typeof claims.role!=='string'||!claims.role.trim()||
      !Number.isInteger(claims.exp)||claims.exp<=Math.floor(Date.now()/1000))return null;
    return claims;
  }catch(error){return null;}
}

app.use(cors({
  origin: true,
  credentials: true,
  allowedHeaders: ['Content-Type','Accept','Authorization','X-Auth-Token','X-SNDF-Auth','X-Staff-Id','X-Role','X-Device-Id'],
  methods: ['GET','POST','PUT','PATCH','DELETE','OPTIONS']
}));
app.use(express.json({limit:'12mb'}));
app.use(express.urlencoded({extended:true}));
app.use(express.static(frontendPath, {
  setHeaders(res, filePath) {
    const file = path.basename(filePath).toLowerCase();
    if (['location-management.html', 'index.html', 'login.html', 'login.js'].includes(file)) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    }
  }
}));

// Simple deployment diagnostics (does not expose database credentials).
app.get('/api/deployment', (req,res)=>res.json({
  service:'SNDF backend',
  staffCreateFix:'sql-values-29-v1',
  storage: process.env.RAILWAY_VOLUME_MOUNT_PATH ? 'railway-volume' : 'local',
  photoStorage:(()=>{
    try{
      const config=getPhotoStorageConfiguration();
      return {configured:config.enabled,bucket:config.bucket};
    }catch{
      return {configured:false,bucket:null,configurationError:true};
    }
  })(),
  database: path.basename(dbPath)
}));

// =====================================================

// SECTION: FUNCTION all

// =====================================================

function all(sql, params, res){ db.all(sql, params || [], (err, rows)=> err ? res.status(500).json({error:err.message}) : res.json(rows)); }

// END SECTION: FUNCTION all

// =====================================================
// SECTION: FUNCTION run
// =====================================================
function run(sql, params, res, success){ db.run(sql, params || [], function(err){ if(err) return res.status(500).json({error:err.message}); success(this); }); }
// END SECTION: FUNCTION run

// =====================================================
// SECTION: FUNCTION get
// =====================================================
function get(sql, params, cb){ db.get(sql, params || [], cb); }
function attendanceShiftClaimKey(staffId,date,shift){
  return JSON.stringify([String(staffId||'').trim().toLowerCase(),String(date||''),String(shift||'').trim().toLowerCase()]);
}

function runDatabase(sql, params=[]){
  return new Promise((resolve,reject)=>db.run(sql,params,function(error){
    if(error)reject(error);else resolve(this);
  }));
}

function recordStoredPhoto(entityType, entityId, fieldName, asset){
  if(!asset?.uploaded)return Promise.resolve();
  const photo=parseStorageValue(asset.value);
  if(!photo)return Promise.reject(new Error('Uploaded photo did not produce a valid storage object path'));
  const now=new Date().toISOString();
  return runDatabase(`INSERT INTO photo_storage_assets
    (entity_type,entity_id,field_name,bucket,object_path,mime_type,byte_size,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?)
    ON CONFLICT(entity_type,entity_id,field_name) DO UPDATE SET
      bucket=excluded.bucket,object_path=excluded.object_path,mime_type=excluded.mime_type,
      byte_size=excluded.byte_size,updated_at=excluded.updated_at`,
  [entityType,String(entityId),fieldName,photo.bucket,photo.objectPath,asset.contentType,asset.byteSize,now,now]);
}

async function storePhotoFields(source, fields, context){
  const values={...source};
  const assets=[];
  try{
    for(const field of fields){
      if(!values[field])continue;
      const asset=await uploadPhoto(values[field],{...context,category:context.category||field});
      values[field]=asset.value;
      if(asset.uploaded)assets.push({field,asset});
    }
    return {values,assets};
  }catch(error){
    await Promise.all(assets.map(({asset})=>removePhoto(asset.value).catch(cleanupError=>
      console.error('Supabase photo cleanup failed after upload error:',cleanupError.message))));
    throw error;
  }
}

async function signPhotoFields(rows, fields){
  return Promise.all((rows||[]).map(async row=>{
    const result={...row};
    for(const field of fields){
      if(!result[field]||!parseStorageValue(result[field]))continue;
      try{
        result[field]=await signedPhotoUrl(result[field]);
      }catch(error){
        console.error(`Photo display failed for ${fields.join(',')} record ${row.id||row.staff_id||'unknown'}:`,error.message);
        result[`${field}_unavailable`]=true;
        result[field]='';
      }
    }
    return result;
  }));
}

async function persistStaffPhotoFields(staff, incoming, fields, buildUpdate){
  const photoInputs={};
  for(const field of fields){
    const value=typeof incoming[field]==='string'?incoming[field]:'';
    if(value.startsWith('data:image/')&&value!==String(staff[field]||''))photoInputs[field]=value;
  }
  const stored=await storePhotoFields(photoInputs,fields,{
    staffId:staff.staff_id,category:'staff-profile',recordId:staff.staff_id
  });
  const photos={};
  for(const field of fields){
    const value=typeof incoming[field]==='string'?incoming[field]:'';
    if(stored.assets.some(entry=>entry.field===field))photos[field]=stored.values[field];
    else if(parseStorageValue(staff[field])&&/^https?:\/\//i.test(value))photos[field]=staff[field];
    else photos[field]=value||staff[field]||'';
  }
  const changed=fields.filter(field=>photos[field]!==String(staff[field]||''));
  const cleanupNew=()=>Promise.all(stored.assets.map(({asset})=>removePhoto(asset.value).catch(cleanupError=>
    console.error('Staff photo cleanup failed:',cleanupError.message))));
  const {sql,params}=buildUpdate(photos);
  try{
    await runDatabase('BEGIN IMMEDIATE');
    await runDatabase(sql,params);
    for(const field of changed){
      const asset=stored.assets.find(entry=>entry.field===field)?.asset;
      if(asset)await recordStoredPhoto('staff',staff.staff_id,field,asset);
      else await runDatabase('DELETE FROM photo_storage_assets WHERE entity_type=? AND entity_id=? AND field_name=?',
        ['staff',staff.staff_id,field]);
    }
    await runDatabase('COMMIT');
  }catch(error){
    await runDatabase('ROLLBACK').catch(rollbackError=>
      console.error('Staff profile database rollback failed:',rollbackError.message));
    await cleanupNew();
    throw error;
  }
  for(const field of changed){
    if(parseStorageValue(staff[field]))removePhoto(staff[field]).catch(cleanupError=>
      console.error('Replaced staff photo cleanup failed:',cleanupError.message));
  }
  return photos;
}
// END SECTION: FUNCTION get


const columns = {
  staff: [
    ['post','TEXT'],['salary','REAL DEFAULT 0'],['location_code','TEXT'],['parent_id','TEXT'],
    ['status',"TEXT DEFAULT 'active'"],['suspended_until','TEXT'],['suspension_reason','TEXT'],
    ['dob','TEXT'],['department','TEXT'],['contact_number','TEXT'],['dp','TEXT'],
    ['age','INTEGER'],['height','REAL'],['weight','REAL'],['blood_group','TEXT'],['qualification','TEXT'],
    ['physical_level','TEXT'],['medical_level','TEXT'],['skills','TEXT'],['police_verification','TEXT'],
    ['driving_license','TEXT'],['training_details','TEXT'],['work_experience','TEXT'],
    ['photo_front','TEXT'],['photo_back','TEXT'],['photo_left','TEXT'],['photo_right','TEXT'],['is_reliever','INTEGER DEFAULT 0'],['reliever_parent_id','TEXT'],
    ['reliever_until','TEXT'],['reliever_original_location_code','TEXT'],
    ['assigned_shift','TEXT'],['assigned_duty_hours','INTEGER'],['assigned_by','TEXT'],['assigned_at','TEXT']
  ],
  attendance: [['photo','TEXT'],['check_out_photo','TEXT'],['location','TEXT'],['duty_location_code','TEXT'],['shift','TEXT'],['duty_hours','INTEGER DEFAULT 12'],['check_in','TEXT'],['check_in_at','TEXT'],['check_out','TEXT'],['scheduled_checkout_at','TEXT'],['hours_worked','REAL DEFAULT 0'],['attendance_status','TEXT DEFAULT \'Present\'']],
  fines: [], notices: [], help_requests: [], point_transfer_requests: []
};

// Ensure the permanent Master Admin exists before accepting login requests.
// Existing Master Admin passwords are preserved; use `npm run reset-local-demo`
// to reset local test credentials without changing production accounts.
function ensureMasterAdmin(done) {
  db.get("SELECT id,role FROM staff WHERE staff_id='adi123' LIMIT 1", (err, row) => {
    if (err) return done(err);
    if (row && row.role === 'master_admin') return done(null);
    const isProduction=process.env.NODE_ENV==='production'||Boolean(process.env.RAILWAY_SERVICE_ID);
    const configuredPassword=String(process.env.ADMIN_PASSWORD||'');
    if(isProduction&&configuredPassword.length<12)return done(new Error('Set ADMIN_PASSWORD to at least 12 characters before starting a fresh production database'));
    const password=configuredPassword||'sndf1234';
    const name=String(process.env.ADMIN_NAME||'SNDF Master Admin').trim()||'SNDF Master Admin';
    bcrypt.hash(password, 12, (hashErr, hashedPassword) => {
      if (hashErr) return done(hashErr);
      db.run(
        `INSERT INTO staff(role,name,staff_id,password,post,salary,location_code,parent_id,department,status)
         VALUES('master_admin',?,'adi123',?,'Master Admin',0,'','','Management','active')
         ON CONFLICT(staff_id) DO UPDATE SET role='master_admin',post='Master Admin',
           name=excluded.name,password=excluded.password,status='active'`,
        [name,hashedPassword],
        (writeErr) => {
          if (writeErr) return done(writeErr);
          console.log('Master Admin account initialized: adi123');
          done(null);
        }
      );
    });
  });
}

db.serialize(()=>{
  db.run(`CREATE TABLE IF NOT EXISTS staff (
    id INTEGER PRIMARY KEY AUTOINCREMENT, role TEXT NOT NULL, name TEXT NOT NULL,
    staff_id TEXT UNIQUE NOT NULL, password TEXT NOT NULL, post TEXT, salary REAL DEFAULT 0,
    location_code TEXT, parent_id TEXT, status TEXT DEFAULT 'active', suspended_until TEXT,
    suspension_reason TEXT, dob TEXT, department TEXT, contact_number TEXT, dp TEXT,
    age INTEGER, height REAL, weight REAL, blood_group TEXT, qualification TEXT,
    physical_level TEXT, medical_level TEXT, skills TEXT, police_verification TEXT,
    driving_license TEXT, training_details TEXT, work_experience TEXT,
    photo_front TEXT, photo_back TEXT, photo_left TEXT, photo_right TEXT,
    is_reliever INTEGER DEFAULT 0, reliever_parent_id TEXT,
    reliever_until TEXT, reliever_original_location_code TEXT,
    assigned_shift TEXT, assigned_duty_hours INTEGER, assigned_by TEXT, assigned_at TEXT
  )`);
  columns.staff.forEach(([c,t])=>db.run(`ALTER TABLE staff ADD COLUMN ${c} ${t}`,()=>{}));
  db.run(`CREATE TABLE IF NOT EXISTS shift_assignment_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT, staff_id TEXT NOT NULL, staff_name TEXT NOT NULL,
    location_code TEXT NOT NULL, duty_hours INTEGER NOT NULL, shift TEXT NOT NULL,
    assigned_by TEXT NOT NULL, assigned_by_name TEXT NOT NULL, assigned_by_role TEXT NOT NULL,
    assigned_at TEXT NOT NULL
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS attendance (
    id INTEGER PRIMARY KEY AUTOINCREMENT, staff_id TEXT, name TEXT, date TEXT, photo TEXT, check_out_photo TEXT,
    location TEXT, duty_location_code TEXT, shift TEXT, duty_hours INTEGER DEFAULT 12, check_in TEXT, check_in_at TEXT, check_out TEXT, scheduled_checkout_at TEXT, hours_worked REAL DEFAULT 0,
    attendance_status TEXT DEFAULT 'Present', attendance_shift_key TEXT
  )`);
  columns.attendance.forEach(([c,t])=>db.run(`ALTER TABLE attendance ADD COLUMN ${c} ${t}`,()=>{}));
  db.run(`CREATE TABLE IF NOT EXISTS photo_storage_assets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    field_name TEXT NOT NULL,
    bucket TEXT NOT NULL,
    object_path TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    byte_size INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(entity_type,entity_id,field_name)
  )`);
  db.run('CREATE INDEX IF NOT EXISTS idx_photo_assets_path ON photo_storage_assets(bucket,object_path)');
  db.run(`CREATE TABLE IF NOT EXISTS guard_assignment_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guard_id TEXT NOT NULL REFERENCES staff(staff_id) ON UPDATE CASCADE ON DELETE RESTRICT,
    assignment_type TEXT NOT NULL CHECK(assignment_type IN ('TEMPORARY','PERMANENT')),
    from_supervisor_id TEXT NOT NULL REFERENCES staff(staff_id) ON UPDATE CASCADE ON DELETE RESTRICT,
    to_supervisor_id TEXT NOT NULL REFERENCES staff(staff_id) ON UPDATE CASCADE ON DELETE RESTRICT,
    from_location_code TEXT NOT NULL,
    to_location_code TEXT NOT NULL,
    transfer_date TEXT NOT NULL,
    effective_date TEXT NOT NULL,
    end_date TEXT,
    duty_shift TEXT,
    duty_hours INTEGER,
    reason TEXT,
    status TEXT NOT NULL CHECK(status IN ('PENDING','ACTIVE','COMPLETED')),
    created_by TEXT NOT NULL REFERENCES staff(staff_id) ON UPDATE CASCADE ON DELETE RESTRICT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  db.run('ALTER TABLE guard_assignment_history ADD COLUMN duty_shift TEXT',()=>{});
  db.run('ALTER TABLE guard_assignment_history ADD COLUMN duty_hours INTEGER',()=>{});
  db.run('ALTER TABLE guard_assignment_history ADD COLUMN reason TEXT',()=>{});
  db.run('CREATE INDEX IF NOT EXISTS idx_guard_assignments_guard_dates ON guard_assignment_history(guard_id,assignment_type,effective_date,end_date)');
  db.run('CREATE INDEX IF NOT EXISTS idx_guard_assignments_supervisor_dates ON guard_assignment_history(to_supervisor_id,effective_date,end_date,status)');

  db.run(`CREATE TABLE IF NOT EXISTS fines (
    id INTEGER PRIMARY KEY AUTOINCREMENT, guard_id TEXT, reason TEXT, amount REAL,
    issued_by TEXT, created_at TEXT
  )`);
  db.run("ALTER TABLE fines ADD COLUMN photo TEXT DEFAULT ''",()=>{});
  db.run(`CREATE TABLE IF NOT EXISTS advances (
    id INTEGER PRIMARY KEY AUTOINCREMENT, staff_id TEXT, amount REAL NOT NULL,
    note TEXT, given_by TEXT, created_at TEXT
  )`);
  db.run(`CREATE TABLE IF NOT EXISTS payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT, staff_id TEXT NOT NULL, amount REAL NOT NULL,
    paid_by TEXT NOT NULL, paid_at TEXT NOT NULL, note TEXT, payroll_period TEXT
  )`);
  db.run("ALTER TABLE payments ADD COLUMN payroll_period TEXT",()=>{});
  db.run("UPDATE payments SET payroll_period=substr(paid_at,1,7) WHERE payroll_period IS NULL OR payroll_period=''",()=>{});
  db.run('CREATE INDEX IF NOT EXISTS idx_payments_staff_period ON payments(staff_id,payroll_period)');
  db.run(`CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT, staff_id TEXT NOT NULL, title TEXT NOT NULL,
    message TEXT NOT NULL, type TEXT DEFAULT 'info', is_read INTEGER DEFAULT 0,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP, alert_id INTEGER
  )`);
  db.run('ALTER TABLE notifications ADD COLUMN alert_id INTEGER',()=>{});
  db.run(`CREATE INDEX IF NOT EXISTS idx_notifications_staff ON notifications(staff_id,is_read)`);

  db.run(`CREATE TABLE IF NOT EXISTS notices (
    id INTEGER PRIMARY KEY AUTOINCREMENT, from_role TEXT, to_role TEXT, message TEXT,
    reply TEXT, created_at TEXT
  )`);
  db.run(`CREATE TABLE IF NOT EXISTS help_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT, from_role TEXT, from_id TEXT, message TEXT, response TEXT,
    created_at TEXT
  )`);
  db.run('ALTER TABLE help_requests ADD COLUMN from_id TEXT',()=>{});
  db.run(`CREATE TABLE IF NOT EXISTS suspension_notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT, staff_id TEXT, staff_name TEXT, staff_role TEXT,
    reason TEXT, suspended_until TEXT, created_at TEXT
  )`);
  db.run(`CREATE TABLE IF NOT EXISTS point_transfer_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT, staff_id TEXT NOT NULL, staff_name TEXT NOT NULL, staff_role TEXT NOT NULL,
    from_location TEXT, to_location TEXT NOT NULL, reason TEXT, status TEXT DEFAULT 'Pending',
    requested_at TEXT NOT NULL, reviewed_at TEXT, reviewed_by TEXT
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT, actor_id TEXT, actor_role TEXT,
    action TEXT NOT NULL, target_id TEXT, details TEXT, created_at TEXT NOT NULL
  )`);
  // Hourly Point Updates are enabled per selected location and shift.
  db.run(`CREATE TABLE IF NOT EXISTS point_updates (
    id INTEGER PRIMARY KEY AUTOINCREMENT, staff_id TEXT NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL,
    location_code TEXT, location TEXT NOT NULL, photo TEXT NOT NULL, shift TEXT NOT NULL,
    captured_at TEXT NOT NULL, status TEXT DEFAULT 'On Time', attendance_id INTEGER, upload_id TEXT
  )`);
  
// WEB PUSH - one or more browser subscriptions per staff member.
  db.run(`CREATE TABLE IF NOT EXISTS push_subscriptions (
    id INTEGER PRIMARY KEY AUTOINCREMENT, staff_id TEXT NOT NULL, endpoint TEXT NOT NULL UNIQUE,
    p256dh TEXT NOT NULL, auth TEXT NOT NULL, user_agent TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`);
  db.run(`CREATE TABLE IF NOT EXISTS point_push_state (
    staff_id TEXT NOT NULL, attendance_id INTEGER NOT NULL, due_at TEXT NOT NULL, last_sent_at TEXT,
    PRIMARY KEY(staff_id, attendance_id, due_at)
  )`);
  // TASK MANAGEMENT - hierarchical task assignment and progress/report history.
  db.run(`CREATE TABLE IF NOT EXISTS tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL, description TEXT, priority TEXT DEFAULT 'Normal',
    created_by TEXT NOT NULL, created_by_role TEXT NOT NULL,
    assigned_to TEXT NOT NULL, assigned_role TEXT NOT NULL,
    due_at TEXT, status TEXT DEFAULT 'Pending',
    started_at TEXT, completed_at TEXT,
    last_update TEXT, report_summary TEXT, report_time_summary TEXT,
    report_result TEXT, report_issues TEXT, report_next_action TEXT,
    created_at TEXT NOT NULL
  )`);
  db.run(`CREATE TABLE IF NOT EXISTS task_updates (
    id INTEGER PRIMARY KEY AUTOINCREMENT, task_id INTEGER NOT NULL,
    staff_id TEXT NOT NULL, staff_name TEXT, update_text TEXT NOT NULL,
    status TEXT, created_at TEXT NOT NULL
  )`);


  // Production database intentionally starts with Master Admin only.
  // Master Admin creation completes before the HTTP server starts (see startup below).
  // Real Admin accounts must be created explicitly from Master Admin -> Create / Manage Members.
});

// =====================================================
// WEB PUSH NOTIFICATIONS
// Push keys are generated once and persisted in the configured data directory so
// subscriptions survive server restarts. For stricter production secret management,
// WEB_PUSH_PUBLIC_KEY / WEB_PUSH_PRIVATE_KEY may be supplied as environment variables.
// =====================================================
// =====================================================
// SECTION: FUNCTION loadWebPushKeys
// =====================================================
function loadWebPushKeys(){
  let publicKey=process.env.WEB_PUSH_PUBLIC_KEY, privateKey=process.env.WEB_PUSH_PRIVATE_KEY;
  const keyFile=path.join(dataDir,'web-push-vapid.json');
  try{
    if(!publicKey || !privateKey){
      if(fs.existsSync(keyFile)){
        const saved=JSON.parse(fs.readFileSync(keyFile,'utf8'));
        publicKey=saved.publicKey; privateKey=saved.privateKey;
      }
    }
  }catch(e){ console.error('Web Push key file read failed:',e.message); }
  if(!publicKey || !privateKey){
    const generated=webpush.generateVAPIDKeys(); publicKey=generated.publicKey; privateKey=generated.privateKey;
    try{fs.writeFileSync(keyFile,JSON.stringify({publicKey,privateKey},null,2),{mode:0o600});}
    catch(e){console.warn('Could not persist Web Push VAPID keys:',e.message);}
  }
  const subject=process.env.WEB_PUSH_SUBJECT || 'mailto:admin@sndfmanagementsystem.in';
  webpush.setVapidDetails(subject,publicKey,privateKey);
  return publicKey;
}
// END SECTION: FUNCTION loadWebPushKeys

let WEB_PUSH_PUBLIC_KEY='';
try{WEB_PUSH_PUBLIC_KEY=loadWebPushKeys(); console.log('Web Push notifications ready.');}
catch(e){console.error('Web Push setup failed:',e.message);}

const PUSH_SUBSCRIPTION_KEY=crypto.createHash('sha256').update(AUTH_TOKEN_SECRET).digest();
function encryptPushSecret(value){
  const iv=crypto.randomBytes(12);
  const cipher=crypto.createCipheriv('aes-256-gcm',PUSH_SUBSCRIPTION_KEY,iv);
  const encrypted=Buffer.concat([cipher.update(String(value),'utf8'),cipher.final()]);
  return `enc:v1:${iv.toString('base64url')}:${cipher.getAuthTag().toString('base64url')}:${encrypted.toString('base64url')}`;
}

function decryptPushSecret(value){
  const parts=String(value||'').split(':');
  if(parts.length!==5||parts[0]!=='enc'||parts[1]!=='v1')return String(value||'');
  const decipher=crypto.createDecipheriv('aes-256-gcm',PUSH_SUBSCRIPTION_KEY,Buffer.from(parts[2],'base64url'));
  decipher.setAuthTag(Buffer.from(parts[3],'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(parts[4],'base64url')),decipher.final()]).toString('utf8');
}

app.get('/api/push/public-key',(req,res)=>{
  if(!WEB_PUSH_PUBLIC_KEY) return res.status(503).json({error:'Web Push is not configured'});
  res.json({publicKey:WEB_PUSH_PUBLIC_KEY});
});

function getRequestDeviceId(req){
  const identifier=String(req.get('x-device-id')||req.body?.device_id||'').trim();
  return /^[A-Za-z0-9._:-]{8,128}$/.test(identifier)?identifier:null;
}

app.get('/api/device-preferences/me',auth,(req,res)=>{
  const deviceId=getRequestDeviceId(req);
  if(!deviceId)return res.status(400).json({error:'A valid device identifier is required'});
  get(`SELECT camera_permission,camera_setup_complete,notification_permission,alarm_enabled,
      push_supported,updated_at FROM device_preferences WHERE staff_id=? AND device_id=?`,
  [req.user.staff_id,deviceId],(error,preferences)=>{
    if(error)return res.status(500).json({error:error.message});
    res.json({...preferences,device_id:deviceId});
  });
});

app.put('/api/device-preferences/me',auth,(req,res)=>{
  const deviceId=getRequestDeviceId(req);
  if(!deviceId)return res.status(400).json({error:'A valid device identifier is required'});
  const input=req.body||{};
  const permissions=['unknown','unsupported','prompt','granted','denied'];
  const cameraPermission=input.camera_permission===undefined?null:String(input.camera_permission);
  const notificationPermission=input.notification_permission===undefined?null:String(input.notification_permission);
  const flag=(value,name)=>{
    if(value===undefined)return null;
    if(value===true||value===1||value==='1')return 1;
    if(value===false||value===0||value==='0')return 0;
    throw new Error(`${name} must be a boolean`);
  };
  let cameraSetupComplete,alarmEnabled,pushSupported;
  try{
    cameraSetupComplete=flag(input.camera_setup_complete,'camera_setup_complete');
    alarmEnabled=flag(input.alarm_enabled,'alarm_enabled');
    pushSupported=flag(input.push_supported,'push_supported');
  }catch(error){return res.status(400).json({error:error.message});}
  if((cameraPermission&&!permissions.includes(cameraPermission))||
    (notificationPermission&&!permissions.includes(notificationPermission))){
    return res.status(400).json({error:'Invalid browser permission status'});
  }
  get(`SELECT camera_permission,camera_setup_complete,notification_permission,alarm_enabled,push_supported
    FROM device_preferences WHERE staff_id=? AND device_id=?`,
  [req.user.staff_id,deviceId],(lookupError,existing)=>{
    if(lookupError)return res.status(500).json({error:lookupError.message});
    const values=[
      req.user.staff_id,deviceId,
      cameraPermission||existing?.camera_permission||'unknown',
      cameraSetupComplete===null?Number(existing?.camera_setup_complete||0):cameraSetupComplete,
      notificationPermission||existing?.notification_permission||'unknown',
      alarmEnabled===null?Number(existing?.alarm_enabled||0):alarmEnabled,
      pushSupported===null?Number(existing?.push_supported||0):pushSupported,
      String(req.get('user-agent')||'').slice(0,512),new Date().toISOString()
    ];
    db.run(`INSERT INTO device_preferences
      (staff_id,device_id,camera_permission,camera_setup_complete,notification_permission,
       alarm_enabled,push_supported,user_agent,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?)
      ON CONFLICT(staff_id,device_id) DO UPDATE SET
       camera_permission=excluded.camera_permission,
       camera_setup_complete=excluded.camera_setup_complete,
       notification_permission=excluded.notification_permission,
       alarm_enabled=excluded.alarm_enabled,
       push_supported=excluded.push_supported,
       user_agent=excluded.user_agent,updated_at=excluded.updated_at`,
    values,error=>{
      if(error)return res.status(500).json({error:error.message});
      res.json({
        device_id:deviceId,camera_permission:values[2],camera_setup_complete:values[3],
        notification_permission:values[4],alarm_enabled:values[5],push_supported:values[6],
        updated_at:values[8]
      });
    });
  });
});

app.get('/api/device-preferences',auth,roles('admin','master_admin'),(req,res)=>{
  all(`SELECT d.staff_id,s.name AS staff_name,s.role AS staff_role,d.device_id,
      d.camera_permission,d.camera_setup_complete,d.notification_permission,d.alarm_enabled,
      d.push_supported,d.user_agent,d.updated_at
    FROM device_preferences d LEFT JOIN staff s ON s.staff_id=d.staff_id
    ORDER BY d.updated_at DESC,d.staff_id,d.device_id`,[],res);
});

app.post('/api/push/subscribe',auth,(req,res)=>{
  const sub=req.body?.subscription||req.body;
  if(!sub?.endpoint || !sub?.keys?.p256dh || !sub?.keys?.auth) return res.status(400).json({error:'Valid push subscription is required'});
  const deviceId=getRequestDeviceId(req)||'';
  const now=new Date().toISOString();
  db.run(`INSERT INTO push_subscriptions(staff_id,device_id,endpoint,p256dh,auth,user_agent,created_at,updated_at)
          VALUES(?,?,?,?,?,?,?,?)
          ON CONFLICT(endpoint) DO UPDATE SET staff_id=excluded.staff_id,
            device_id=COALESCE(NULLIF(excluded.device_id,''),push_subscriptions.device_id),
            p256dh=excluded.p256dh,auth=excluded.auth,user_agent=excluded.user_agent,updated_at=excluded.updated_at`,
    [req.user.staff_id,deviceId,String(sub.endpoint),encryptPushSecret(sub.keys.p256dh),encryptPushSecret(sub.keys.auth),String(req.get('user-agent')||''),now,now],function(err){
      if(err)return res.status(500).json({error:err.message});
      audit(req.user,'PUSH_SUBSCRIBED',req.user.staff_id,'Web Push enabled');
      res.json({ok:true,id:this.lastID});
    });
});

app.delete('/api/push/subscribe',auth,(req,res)=>{
  const endpoint=String(req.body?.endpoint||'').trim();
  const sql=endpoint?'DELETE FROM push_subscriptions WHERE staff_id=? AND endpoint=?':'DELETE FROM push_subscriptions WHERE staff_id=?';
  const params=endpoint?[req.user.staff_id,endpoint]:[req.user.staff_id];
  db.run(sql,params,error=>error?res.status(500).json({error:error.message}):res.json({ok:true}));
});

// =====================================================

// SECTION: FUNCTION sendPushToStaff

// =====================================================

function sendPushToStaff(staffId,payload,done=()=>{}

// END SECTION: FUNCTION sendPushToStaff
){
  db.all('SELECT * FROM push_subscriptions WHERE staff_id=?',[staffId],(e,subs)=>{
    if(e)return done(e); if(!subs.length)return done(null,0);
    let remaining=subs.length, sent=0, failed=0;
    subs.forEach(sub=>{
      const subscription={endpoint:sub.endpoint,keys:{p256dh:decryptPushSecret(sub.p256dh),auth:decryptPushSecret(sub.auth)}};
      webpush.sendNotification(subscription,JSON.stringify(payload),{TTL:Number(payload.ttl||300)}).then(()=>{
        sent++; if(--remaining===0)done(null,sent);
      }).catch(err=>{
        failed++;
        if(err.statusCode===404 || err.statusCode===410) db.run('DELETE FROM push_subscriptions WHERE id=?',[sub.id],()=>{});
        if(--remaining===0)done(null,sent,failed);
      });
    });
  });
}

function sendScheduledAlarmCancellation(staffId,taskId){
  sendPushToStaff(staffId,{
    title:'SNDF Alarm Stopped',
    body:'An administrator stopped this scheduled alarm.',
    tag:`sndf-alarm-task-${taskId}`,
    type:'scheduled-alarm-stop',
    ttl:300
  },error=>{
    if(error)console.error(`Alarm task ${taskId} cancellation push failed:`,error.message);
  });
}

function insertNightDutyReminderTasks(attendance,callback=()=>{}){
  if(!isNightDutyShift(attendance.shift))return callback(null,false);
  const checkInAt=new Date(attendance.check_in_at||'');
  const shiftEndAt=new Date(attendance.scheduled_checkout_at||'');
  if(!Number.isFinite(checkInAt.getTime())||!Number.isFinite(shiftEndAt.getTime())){
    return callback(new Error(`Attendance ${attendance.id} has no valid night shift times`));
  }
  const locationCode=attendance.duty_location_code||attendance.location_code||'';
  getPointShiftPhotoEnabled(locationCode,attendance.shift,(settingsError,enabled)=>{
    if(settingsError)return callback(settingsError);
    const now=new Date().toISOString();
    if(!enabled){
      return db.run(`UPDATE night_duty_photo_reminders SET enabled=0,updated_at=?
        WHERE attendance_id=? AND status IN ('PENDING','TRIGGERED','MISSED') AND enabled<>0`,
      [now,attendance.id],updateError=>callback(updateError,false));
    }
    const reminders=[];
    for(let dueAt=new Date(checkInAt.getTime()+60*60000);dueAt<shiftEndAt;dueAt=new Date(dueAt.getTime()+60*60000)){
      reminders.push(dueAt.toISOString());
    }
    let index=0;
    const insertNext=()=>{
      if(index>=reminders.length)return callback(null,true);
      db.run(`INSERT INTO night_duty_photo_reminders
        (attendance_id,staff_id,location_code,shift,scheduled_at,shift_end_at,enabled,created_at,updated_at)
        VALUES(?,?,?,?,?,?,1,?,?)
        ON CONFLICT(attendance_id,scheduled_at) DO UPDATE SET
          enabled=1,updated_at=excluded.updated_at
        WHERE night_duty_photo_reminders.enabled=0
          AND night_duty_photo_reminders.status IN ('PENDING','TRIGGERED','MISSED')`,
      [attendance.id,attendance.staff_id,locationCode,attendance.shift,
        reminders[index++],shiftEndAt.toISOString(),now,now],error=>
        error?callback(error):insertNext());
    };
    insertNext();
  });
}

function notifyNightDutyPhotoReminder(reminder,eventKey,missed,done=()=>{}){
  const details={
    id:reminder.id,staff_id:reminder.staff_id,staff_name:reminder.staff_name,
    location_code:reminder.location_code,shift:reminder.shift
  };
  pointAlertRecipients(details,(recipientError,recipients)=>{
    if(recipientError){
      console.error(`Night Duty reminder ${reminder.id} recipient lookup failed:`,recipientError.message);
      return done(recipientError);
    }
    const targets=missed
      ?recipients.filter(item=>item.recipient_type==='guard'||item.recipient_type==='supervisor'||
        item.recipient_type==='admin'||item.recipient_type==='master_admin')
      :recipients.filter(item=>item.recipient_type==='guard');
    let remaining=targets.length;
    if(!remaining)return done(null);
    targets.forEach(target=>{
      db.run(`INSERT OR IGNORE INTO night_duty_photo_deliveries
        (reminder_id,recipient_id,event_key,delivered_at) VALUES(?,?,?,?)`,
      [reminder.id,target.recipient_id,eventKey,new Date().toISOString()],function(deliveryError){
        if(deliveryError){
          console.error(`Night Duty reminder ${reminder.id} delivery record failed:`,deliveryError.message);
        }else if(this.changes){
          const title=missed?'SNDF Night Photo Missed':'SNDF Night Duty Photo Due';
          const message=missed
            ?`${details.staff_name||details.staff_id} missed the Night Duty photo reminder at ${details.location_code||'assigned location'} (${details.shift}).`
            :`Upload the required Night Duty photo for ${details.location_code||'your assigned location'} (${details.shift}).`;
          const url=target.recipient_type==='admin'||target.recipient_type==='master_admin'
            ?'/admin.html#alarm-management'
            :target.recipient_type==='supervisor'?'/supervisor.html#point-update':'/guard.html#point-update';
          db.run(`INSERT INTO notifications(staff_id,title,message,type,is_read,created_at)
            VALUES(?,?,?,?,0,?)`,[target.recipient_id,title,message,'night-duty-photo',new Date().toISOString()],notificationError=>{
            if(notificationError)console.error(`Night Duty reminder ${reminder.id} in-app notification failed:`,notificationError.message);
          });
          sendPushToStaff(target.recipient_id,{
            title,body:message,tag:`sndf-night-photo-${reminder.id}-${eventKey}`,
            type:'night-duty-photo-reminder',url,reminder_id:reminder.id,
            actions:[{action:'upload-photo',title:'Upload Photo'}],vibrate:[500,250,500],ttl:86400
          },pushError=>{if(pushError)console.error(`Night Duty reminder ${reminder.id} push failed:`,pushError.message);});
        }
        if(--remaining===0)done(null);
      });
    });
  });
}

// =====================================================

// SECTION: FUNCTION scanPointPushDue

// =====================================================

function getPointMonitoringSettings(cb){
  get('SELECT * FROM point_monitoring_settings WHERE id=1',[],cb);
}

function getNightHourlyPhotoEnabled(locationCode,callback){
  get(`SELECT COALESCE((SELECT enabled FROM night_hourly_photo_settings WHERE location_code=?),1) AS enabled`,
    [locationCode||''],(error,row)=>callback(error,row?Number(row.enabled)===1:true));
}

function getPointShiftPhotoEnabled(locationCode,shift,callback){
  get('SELECT enabled FROM point_update_shift_settings WHERE location_code=? AND shift=?',
    [locationCode||'',shift||''],(error,setting)=>{
      if(error)return callback(error);
      callback(null,!!setting&&Number(setting.enabled)===1);
    });
}

function isNightDutyShift(shift){
  return ['Night Shift','Night Shift 8H'].includes(String(shift||''));
}

function pointAlertRecipients(alert, cb){
  const sql=`WITH guard AS (SELECT staff_id,parent_id,reliever_parent_id,location_code FROM staff WHERE staff_id=?)
    SELECT 'guard' AS recipient_type,guard.staff_id AS recipient_id FROM guard
    UNION
    SELECT 'supervisor',s.staff_id FROM staff s,guard
      WHERE s.role='supervisor' AND s.status='active'
        AND s.staff_id IN (guard.parent_id,guard.reliever_parent_id)
    UNION
    SELECT 'field_officer',f.staff_id FROM staff f,guard
      WHERE f.role IN ('field_officer','officer') AND f.status='active' AND (
        f.staff_id IN (SELECT parent_id FROM staff WHERE role='supervisor'
          AND (staff_id IN (guard.parent_id,guard.reliever_parent_id) OR location_code=guard.location_code))
        OR f.staff_id IN (SELECT reliever_parent_id FROM staff WHERE role='supervisor'
          AND (staff_id IN (guard.parent_id,guard.reliever_parent_id) OR location_code=guard.location_code))
        OR f.staff_id IN (SELECT la.staff_id FROM location_assignments la WHERE la.location_code=guard.location_code)
      )
    UNION
    SELECT 'admin',staff_id FROM staff WHERE role IN ('admin','master_admin') AND status='active'`;
  db.all(sql,[alert.staff_id],(err,rows)=>cb(err,rows||[]));
}

function notifyPointAlert(alert,eventKey,eventType,done=()=>{}){
  pointAlertRecipients(alert,(recipientError,recipients)=>{
    if(recipientError){console.error('Point alert recipient lookup failed:',recipientError.message);return done(recipientError);}
    const allowed=eventType==='escalated'?['admin','master_admin','field_officer','officer']:
      eventType==='reminder'?['guard','supervisor','field_officer','officer']:
      ['guard','supervisor','field_officer','officer','admin','master_admin'];
    const targets=recipients.filter(row=>allowed.includes(row.recipient_type));
    if(!targets.length)return done(null);
    let remaining=targets.length;
    targets.forEach(target=>{
      db.run(`INSERT OR IGNORE INTO point_alert_deliveries(alert_id,recipient_id,event_key,delivered_at)
        VALUES(?,?,?,?)`,[alert.id,target.recipient_id,eventKey,new Date().toISOString()],function(deliveryError){
        if(deliveryError){console.error('Point alert delivery record failed:',deliveryError.message);}
        if(!deliveryError && this.changes){
          const title=eventType==='escalated'?'SNDF Point Update: High Priority':
            eventType==='reminder'?'SNDF Point Update Reminder':'SNDF Point Update Missed';
          const lastUpdate=alert.last_update_at?new Date(alert.last_update_at).toLocaleString():'No successful update recorded';
          const location=alert.location_name||alert.location_code||'Assigned location';
          const message=`${alert.staff_name||alert.staff_id} (${alert.staff_id}) at ${location}. Last update: ${lastUpdate}.`;
          const url=['admin','master_admin'].includes(target.recipient_type)?'/admin.html#point-updates':
            target.recipient_type==='supervisor'?'/supervisor.html#point-update':
            target.recipient_type==='guard'?'/guard.html#point-update':'/field-officer.html';
          db.run(`INSERT INTO notifications(staff_id,title,message,type,is_read,created_at)
            VALUES(?,?,?,?,0,?,?)`,[target.recipient_id,title,message,`point-${eventType}`,new Date().toISOString(),alert.id],notificationError=>{
            if(notificationError)console.error('Point alert notification insert failed:',notificationError.message);
          });
          sendPushToStaff(target.recipient_id,{
            type:`point-update-${eventType}`,
            title,
            body:message,
            tag:`sndf-point-alert-${alert.id}-${eventKey}`,
            url,
            alert_id:alert.id,
            staff_id:alert.staff_id,
            location_code:alert.location_code||'',
            due_at:alert.due_at
          },pushError=>{if(pushError)console.error('Point alert push failed:',pushError.message);});
        }
        if(--remaining===0)done(null);
      });
    });
  });
}

function dismissPointUpdateAlertsForAttendance(staffId,attendanceId){
  db.all(`SELECT DISTINCT d.alert_id,d.recipient_id FROM point_alert_deliveries d
    JOIN point_update_alerts a ON a.id=d.alert_id
    WHERE a.staff_id=? AND a.attendance_id=?`,
  [staffId,attendanceId],(error,deliveries)=>{
    if(error){console.error('Point Update notification dismissal lookup failed:',error.message);return;}
    const alertIds=[...new Set((deliveries||[]).map(row=>Number(row.alert_id)).filter(Number.isFinite))];
    if(!alertIds.length)return;
    const placeholders=alertIds.map(()=>'?').join(',');
    db.run(`UPDATE notifications SET is_read=1 WHERE alert_id IN (${placeholders})`,alertIds,updateError=>{
      if(updateError)console.error('Point Update notifications could not be marked read:',updateError.message);
    });
    const sent=new Set();
    for(const row of deliveries||[]){
      const key=`${row.recipient_id}:${row.alert_id}`;
      if(sent.has(key))continue;
      sent.add(key);
      sendPushToStaff(row.recipient_id,{
        type:'point-update-stop',
        alert_id:Number(row.alert_id),
        tag:`sndf-point-alert-${row.alert_id}`,
        title:'SNDF Point Update Completed',
        body:'A successful Point Update was submitted.'
      },pushError=>{
        if(pushError)console.error(`Point Update notification dismissal failed for alert ${row.alert_id}:`,pushError.message);
      });
    }
  });
}

function notifyPointDemoCycle(cycle,eventKey,eventType,done=()=>{}){
  pointAlertRecipients(cycle,(recipientError,recipients)=>{
    if(recipientError){console.error('Demo alarm recipient lookup failed:',recipientError.message);return done(recipientError);}
    const targets=recipients.filter(row=>['guard','supervisor','field_officer','officer','admin','master_admin'].includes(row.recipient_type));
    if(!targets.length)return done(null);
    let remaining=targets.length;
    targets.forEach(target=>{
      db.run(`INSERT OR IGNORE INTO point_monitoring_demo_deliveries(cycle_id,recipient_id,event_key,delivered_at)
        VALUES(?,?,?,?)`,[cycle.id,target.recipient_id,eventKey,new Date().toISOString()],function(deliveryError){
        if(deliveryError)console.error('Demo alarm delivery record failed:',deliveryError.message);
        if(!deliveryError&&this.changes){
          const title=eventType==='reminder'?'SNDF Demo Point Update Reminder':'SNDF Demo Point Update Missed';
          const message=`DEMO TEST — ${cycle.staff_name||cycle.staff_id} (${cycle.staff_id}) at ${cycle.location_name||cycle.location_code}. Update required.`;
          const url=['admin','master_admin'].includes(target.recipient_type)?'/admin.html#point-updates':
            target.recipient_type==='supervisor'?'/supervisor.html#point-monitoring':
            target.recipient_type==='guard'?'/guard.html#point-update':'/field-officer.html#point-monitoring';
          db.run(`INSERT INTO notifications(staff_id,title,message,type,is_read,created_at)
            VALUES(?,?,?,'point-demo',0,?)`,[target.recipient_id,title,message,new Date().toISOString()],notificationError=>{
            if(notificationError)console.error('Demo alarm notification insert failed:',notificationError.message);
          });
          sendPushToStaff(target.recipient_id,{
            type:`point-demo-${eventType}`,title,body:message,
            tag:`sndf-point-demo-${cycle.id}-${eventKey}`,url,alert_id:cycle.id,
            staff_id:cycle.staff_id,location_code:cycle.location_code||'',due_at:cycle.scheduled_at
          },pushError=>{if(pushError)console.error('Demo alarm push failed:',pushError.message);});
        }
        if(--remaining===0)done(null);
      });
    });
  });
}

function scanPointDemoCycles(now,done){
  get('SELECT * FROM point_monitoring_demo_settings WHERE id=1',[],(settingsError,settings)=>{
    if(settingsError){console.error('Demo monitoring settings lookup failed:',settingsError.message);return done();}
    if(!settings?.enabled||!settings.staff_id||!settings.location_code)return done();
    const scanCycles=()=>{
      db.all(`SELECT c.*,s.name AS staff_name FROM point_monitoring_demo_cycles c
        LEFT JOIN staff s ON s.staff_id=c.staff_id
        WHERE c.status IN ('PENDING','MISSED') ORDER BY c.scheduled_at`,[],(cycleError,cycles)=>{
        if(cycleError){console.error('Demo cycles scan failed:',cycleError.message);return done();}
        let index=0;
        const processCycle=()=>{
          if(index>=cycles.length)return done();
          const cycle=cycles[index++];
          const current=now.toISOString();
          if(cycle.status==='PENDING'&&new Date(cycle.scheduled_at)<=now){
            db.run(`UPDATE point_monitoring_demo_cycles SET status='MISSED',triggered_at=?,last_reminded_at=?,
              reminder_count=1,updated_at=? WHERE id=? AND status='PENDING'`,
            [current,current,current,cycle.id],function(missError){
              if(missError)console.error('Demo missed alarm update failed:',missError.message);
              if(!missError&&this.changes){
                audit({staff_id:'system',role:'system'},'POINT_DEMO_UPDATE_MISSED',cycle.staff_id,`Cycle ${cycle.id}; ${cycle.location_code}; due ${cycle.scheduled_at}`);
                notifyPointDemoCycle(cycle,'missed','missed');
              }
              processCycle();
            });
            return;
          }
          if(cycle.status==='MISSED'){
            const last=cycle.last_reminded_at?new Date(cycle.last_reminded_at).getTime():0;
            if(last&&now.getTime()-last<Number(settings.reminder_interval_minutes)*60000)return processCycle();
            db.run(`UPDATE point_monitoring_demo_cycles SET last_reminded_at=?,reminder_count=reminder_count+1,updated_at=?
              WHERE id=? AND status='MISSED' AND last_reminded_at=?`,
            [current,current,cycle.id,cycle.last_reminded_at],function(reminderError){
              if(reminderError)console.error('Demo reminder update failed:',reminderError.message);
              if(!reminderError&&this.changes){
                notifyPointDemoCycle(cycle,`reminder:${Number(cycle.reminder_count||0)+1}`,'reminder');
              }
              processCycle();
            });
            return;
          }
          processCycle();
        };
        processCycle();
      });
    };
    if(settings.next_cycle_at&&new Date(settings.next_cycle_at)>now)return scanCycles();
    const dueAt=new Date(now.getTime()+Number(settings.test_interval_minutes)*60000).toISOString();
    const nextAt=dueAt;
    db.run(`UPDATE point_monitoring_demo_settings SET next_cycle_at=?,updated_at=?
      WHERE id=1 AND enabled=1 AND (next_cycle_at IS NULL OR next_cycle_at<=?)`,
    [nextAt,now.toISOString(),now.toISOString()],function(scheduleError){
      if(scheduleError){console.error('Demo cycle schedule update failed:',scheduleError.message);return done();}
      if(!this.changes)return scanCycles();
      db.get(`SELECT name FROM staff WHERE staff_id=?`,[settings.staff_id],(staffError,guard)=>{
        if(staffError){console.error('Demo test staff lookup failed:',staffError.message);return done();}
        if(!guard)return done();
        db.get('SELECT name FROM locations WHERE code=?',[settings.location_code],(locationError,location)=>{
          if(locationError){console.error('Demo test location lookup failed:',locationError.message);return done();}
          db.get(`SELECT id FROM point_monitoring_demo_cycles WHERE staff_id=? AND status IN ('PENDING','MISSED') LIMIT 1`,
            [settings.staff_id],(activeError,activeCycle)=>{
            if(activeError){console.error('Active demo cycle lookup failed:',activeError.message);return done();}
            if(activeCycle)return scanCycles();
            db.run(`INSERT OR IGNORE INTO point_monitoring_demo_cycles
            (staff_id,staff_name,location_code,location_name,scheduled_at,status,created_at,updated_at)
            VALUES(?,?,?,?,?,'PENDING',?,?)`,
          [settings.staff_id,guard.name,settings.location_code,location?.name||settings.location_code,dueAt,now.toISOString(),now.toISOString()],
          insertError=>{
            if(insertError){console.error('Demo test cycle creation failed:',insertError.message);return done();}
            scanCycles();
          });
          });
        });
      });
    });
  });
}

function createPointMissedAlert(staff,status,settings,now,done){
  const dueAt=new Date(status.due_at);
  const missedAt=new Date(dueAt.getTime()+Number(settings.grace_minutes)*60000);
  if(now<missedAt || now>=new Date(status.shift_end_at))return done(null);
  const escalationAt=new Date(dueAt.getTime()+Number(settings.escalation_minutes)*60000);
  const isHigh=now>=escalationAt;
  const nowIso=now.toISOString();
  const alert={
    staff_id:staff.staff_id,
    staff_name:staff.name,
    attendance_id:status.attendance_id,
    due_at:status.due_at,
    missed_at:missedAt.toISOString(),
    shift_end_at:status.shift_end_at,
    location_code:status.location_code,
    location_name:status.location_name,
    last_update_at:status.last_at,
    priority:isHigh?'HIGH':'NORMAL',
    escalated_at:isHigh?nowIso:null,
    last_reminded_at:nowIso,
    reminder_count:1,
    created_at:nowIso,
    updated_at:nowIso
  };
  const notifyCreated=()=>{
    audit({staff_id:'system',role:'system'},'POINT_UPDATE_MISSED',alert.staff_id,`${alert.location_code||''}; due ${alert.due_at}`);
    notifyPointAlert(alert,'missed','missed');
    if(isHigh){
      audit({staff_id:'system',role:'system'},'POINT_UPDATE_ESCALATED',alert.staff_id,`Alert ${alert.id}; HIGH priority`);
      notifyPointAlert(alert,'escalated','escalated');
    }
    done(null);
  };
  db.run(`INSERT OR IGNORE INTO point_update_alerts
    (staff_id,attendance_id,due_at,missed_at,shift_end_at,location_code,location_name,last_update_at,
     status,priority,escalated_at,last_reminded_at,reminder_count,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,'ACTIVE',?,?,?,?,?,?)`,
    [alert.staff_id,alert.attendance_id,alert.due_at,alert.missed_at,alert.shift_end_at,alert.location_code,
      alert.location_name,alert.last_update_at,alert.priority,alert.escalated_at,alert.last_reminded_at,
      alert.reminder_count,alert.created_at,alert.updated_at],function(err){
      if(err){console.error('Point missed alert insert failed:',err.message);return done(err);}
      if(this.changes){
        alert.id=this.lastID;
        return notifyCreated();
      }
      get(`SELECT id FROM point_update_alerts
        WHERE staff_id=? AND attendance_id=? AND due_at=? AND status='DISABLED'`,
      [alert.staff_id,alert.attendance_id,alert.due_at],(lookupError,existing)=>{
        if(lookupError)return done(lookupError);
        if(!existing)return done(null);
        db.run(`UPDATE point_update_alerts SET missed_at=?,shift_end_at=?,location_code=?,location_name=?,
          last_update_at=?,status='ACTIVE',priority=?,acknowledged_by=NULL,acknowledged_at=NULL,
          escalated_at=?,last_reminded_at=?,reminder_count=1,completed_at=NULL,updated_at=?
          WHERE id=? AND status='DISABLED'`,
        [alert.missed_at,alert.shift_end_at,alert.location_code,alert.location_name,alert.last_update_at,
          alert.priority,alert.escalated_at,alert.last_reminded_at,alert.updated_at,existing.id],
        function(reopenError){
          if(reopenError)return done(reopenError);
          if(!this.changes)return done(null);
          alert.id=existing.id;
          notifyCreated();
        });
      });
    });
}

function processOpenPointAlerts(settings,now,done){
  db.all(`SELECT a.*,s.name AS staff_name FROM point_update_alerts a
    LEFT JOIN staff s ON s.staff_id=a.staff_id
    WHERE a.status IN ('ACTIVE','ACKNOWLEDGED') ORDER BY a.missed_at`,[],(error,alerts)=>{
    if(error){console.error('Open point alert scan failed:',error.message);return done();}
    let index=0;
    const next=()=>{
      if(index>=alerts.length)return done();
      const alert=alerts[index++];
      if(now>=new Date(alert.shift_end_at)){
        db.run(`UPDATE point_update_alerts SET status='EXPIRED',updated_at=?
          WHERE id=? AND status IN ('ACTIVE','ACKNOWLEDGED')`,
          [now.toISOString(),alert.id],expireError=>{
            if(expireError)console.error('Expired point alert update failed:',expireError.message);
            next();
          });
        return;
      }
      pointStatusForStaff(alert.staff_id,(statusError,status)=>{
        if(statusError){console.error('Point alert status check failed:',statusError.message);return next();}
        if(status?.photo_update_enabled===false||status?.night_requirement_enabled===false){
          db.run(`UPDATE point_update_alerts SET status='DISABLED',completed_at=?,updated_at=?
            WHERE id=? AND status IN ('ACTIVE','ACKNOWLEDGED')`,
          [now.toISOString(),now.toISOString(),alert.id],disableError=>{
            if(disableError)console.error('Disabled night point alert update failed:',disableError.message);
            next();
          });
          return;
        }
        if(!status?.required || !status.shift_active || Number(status.attendance_id)!==Number(alert.attendance_id))return next();
        const escalationAt=new Date(new Date(alert.due_at).getTime()+Number(settings.escalation_minutes)*60000);
        const escalate=now>=escalationAt&&!alert.escalated_at;
        const updateEscalation=callback=>{
          if(!escalate)return callback(false);
          const escalatedAt=now.toISOString();
          db.run(`UPDATE point_update_alerts SET priority='HIGH',escalated_at=?,updated_at=?
            WHERE id=? AND escalated_at IS NULL AND status IN ('ACTIVE','ACKNOWLEDGED')`,
            [escalatedAt,escalatedAt,alert.id],function(updateError){
              if(updateError)console.error('Point alert escalation update failed:',updateError.message);
              if(!updateError&&this.changes){
                alert.priority='HIGH';alert.escalated_at=escalatedAt;
                audit({staff_id:'system',role:'system'},'POINT_UPDATE_ESCALATED',alert.staff_id,`Alert ${alert.id}; HIGH priority`);
                notifyPointAlert(alert,'escalated','escalated');
              }
              callback(!updateError&&this.changes>0);
            });
        };
        updateEscalation(()=>{
          if(alert.status!=='ACTIVE')return next();
          const last=alert.last_reminded_at?new Date(alert.last_reminded_at).getTime():0;
          if(last&&now.getTime()-last<Number(settings.reminder_minutes)*60000)return next();
          const remindedAt=now.toISOString();
          db.run(`UPDATE point_update_alerts SET last_reminded_at=?,reminder_count=reminder_count+1,updated_at=?
            WHERE id=? AND status='ACTIVE' AND (last_reminded_at IS NULL OR last_reminded_at<=?)`,
            [remindedAt,remindedAt,alert.id,new Date(now.getTime()-Number(settings.reminder_minutes)*60000).toISOString()],
            function(reminderError){
              if(reminderError)console.error('Point alert reminder update failed:',reminderError.message);
              if(!reminderError&&this.changes){
                const count=Number(alert.reminder_count||0)+1;
                notifyPointAlert(alert,`reminder:${count}`,'reminder');
              }
              next();
            });
        });
      },settings);
    };
    next();
  });
}

let pointMonitoringScanRunning=false;
function scanPointPushDue(){
  if(pointMonitoringScanRunning)return;
  pointMonitoringScanRunning=true;
  const token=`${process.pid}:${Date.now()}:${crypto.randomBytes(8).toString('hex')}`;
  const leaseMs=90000;
  const leaseUntil=()=>new Date(Date.now()+leaseMs).toISOString();
  db.run(`UPDATE point_monitoring_scheduler_lock SET owner=?,lease_until=?
    WHERE id=1 AND (owner IS NULL OR lease_until<=?)`,
  [token,leaseUntil(),new Date().toISOString()],function(lockError){
    if(lockError||!this.changes){
      pointMonitoringScanRunning=false;
      if(lockError)console.error('Point monitoring scheduler lock failed:',lockError.message);
      return;
    }
    let finished=false;
    const renewTimer=setInterval(()=>{
      db.run(`UPDATE point_monitoring_scheduler_lock SET lease_until=? WHERE id=1 AND owner=?`,
        [leaseUntil(),token],renewError=>{
          if(renewError)console.error('Point monitoring scheduler lease renewal failed:',renewError.message);
        });
    },30000);
    const finish=()=>{
      if(finished)return;
      finished=true;
      clearInterval(renewTimer);
      db.run(`UPDATE point_monitoring_scheduler_lock SET owner=NULL,lease_until=NULL WHERE id=1 AND owner=?`,
        [token],releaseError=>{
          if(releaseError)console.error('Point monitoring scheduler lock release failed:',releaseError.message);
          pointMonitoringScanRunning=false;
        });
    };
  getPointMonitoringSettings((settingsError,settings)=>{
    if(settingsError||!settings){
      if(settingsError)console.error('Point monitoring settings unavailable:',settingsError.message);
      finish();
      return;
    }
    const now=new Date();
    const alarmSettings={...settings,interval_minutes:60,grace_minutes:5,
      reminder_minutes:1440,escalation_minutes:1440};
    db.all(`SELECT DISTINCT s.staff_id,s.name,COALESCE(a.duty_location_code,s.location_code) AS location_code
      FROM staff s JOIN attendance a ON a.staff_id=s.staff_id AND a.check_out IS NULL
      JOIN point_update_shift_settings ps
        ON ps.location_code=COALESCE(a.duty_location_code,s.location_code)
        AND ps.shift=a.shift AND ps.enabled=1
      WHERE s.role IN ('guard','supervisor') AND s.status='active'
      ORDER BY s.staff_id`,[],(error,guards)=>{
      if(error){console.error('Active guard scan failed:',error.message);finish();return;}
      let index=0;
      const nextGuard=()=>{
        if(index>=guards.length)return processOpenPointAlerts(alarmSettings,now,finish);
        const guard=guards[index++];
        pointStatusForStaff(guard.staff_id,(statusError,status)=>{
          if(statusError){console.error('Point monitoring status failed:',statusError.message);return nextGuard();}
          if(!status?.required||!status.shift_active||!status.due||!status.missed_at||now<new Date(status.missed_at))return nextGuard();
          createPointMissedAlert(guard,status,alarmSettings,now,nextGuard);
        },alarmSettings,false);
      };
      nextGuard();
    });
  });
  });
}

// END SECTION: FUNCTION scanPointPushDue


function addLocalCalendarDays(dateValue,days){
  const date=new Date(`${dateValue}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate()+days);
  return date.toISOString().slice(0,10);
}

function findAlarmRecipients(schedule,date,callback){
  const dutyLocation=`COALESCE(
    (SELECT h.to_location_code FROM guard_assignment_history h WHERE h.guard_id=s.staff_id
      AND h.assignment_type='TEMPORARY' AND h.status IN ('ACTIVE','PENDING')
      AND h.effective_date<=? AND h.end_date>=? ORDER BY h.effective_date DESC,h.id DESC LIMIT 1),
    (SELECT a.location_code FROM regular_duty_assignments a WHERE a.guard_id=s.staff_id
      AND a.active=1 AND a.start_date<=? ORDER BY a.start_date DESC,a.id DESC LIMIT 1),
    s.location_code)`;
  const dutyShift=`COALESCE(
    (SELECT h.duty_shift FROM guard_assignment_history h WHERE h.guard_id=s.staff_id
      AND h.assignment_type='TEMPORARY' AND h.status IN ('ACTIVE','PENDING')
      AND h.effective_date<=? AND h.end_date>=? ORDER BY h.effective_date DESC,h.id DESC LIMIT 1),
    (SELECT st.name FROM regular_duty_assignments a JOIN shift_types st ON st.id=a.shift_type_id
      WHERE a.guard_id=s.staff_id AND a.active=1 AND a.start_date<=?
      ORDER BY a.start_date DESC,a.id DESC LIMIT 1),
    CASE WHEN s.is_reliever=1 AND (s.reliever_until IS NULL OR s.reliever_until>=?)
      THEN s.reliever_shift END,s.assigned_shift)`;
  const params=[date,date,date,schedule.location_code,date,date,date,date,schedule.shift];
  db.all(`SELECT s.staff_id,s.role FROM staff s
    WHERE s.status='active' AND s.role IN ('guard','supervisor')
      AND ${dutyLocation}=? AND ${dutyShift}=?`,params,(error,rows)=>callback(error,rows||[]));
}

function createScheduledAlarmTasks(settings,fromDate,toDate,now,lastScanAt,callback){
  const start=new Date(`${fromDate}T00:00:00Z`);
  const end=new Date(`${toDate}T00:00:00Z`);
  const work=[];
  for(let day=new Date(start);day<=end;day.setUTCDate(day.getUTCDate()+1)){
    const date=day.toISOString().slice(0,10);
    for(const setting of settings){
      for(const occurrence of buildAlarmOccurrences(date,setting)){
        if(lastScanAt&&new Date(occurrence.scheduled_at)<=new Date(lastScanAt))continue;
        if(new Date(occurrence.scheduled_at)>new Date(now.getTime()+24*60*60*1000))continue;
        work.push({setting,occurrence});
      }
    }
  }
  let index=0;
  const next=()=>{
    if(index>=work.length)return callback(null);
    const {setting,occurrence}=work[index++];
    findAlarmRecipients(setting,occurrence.date,(recipientError,recipients)=>{
      if(recipientError)return callback(recipientError);
      let recipientIndex=0;
      const addRecipient=()=>{
        if(recipientIndex>=recipients.length)return next();
        const recipient=recipients[recipientIndex++];
        const nowIso=now.toISOString();
        db.run(`INSERT OR IGNORE INTO point_alarm_tasks
          (location_code,shift_type_id,shift,generation,staff_id,scheduled_at,status,created_at,updated_at)
          VALUES(?,?,?,?,?,?,'PENDING',?,?)`,
        [setting.location_code,setting.shift_type_id,setting.shift,setting.generation,recipient.staff_id,
          occurrence.scheduled_at,nowIso,nowIso],
        insertError=>insertError?callback(insertError):addRecipient());
      };
      addRecipient();
    });
  };
  next();
}

function refreshPointAlarmShiftConfigs(callback){
  db.all(`SELECT c.location_code,c.shift_type_id,c.shift,c.alarm_start_time,c.alarm_end_time,
      c.first_alarm_time,c.repeat_minutes,c.generation,c.enabled,lst.start_time,lst.end_time,st.name AS current_shift_name,
      st.active AS shift_type_active
    FROM point_alarm_config c
    LEFT JOIN location_shift_types lst ON lst.location_code=c.location_code
      AND lst.shift_type_id=c.shift_type_id AND lst.active=1
    LEFT JOIN shift_types st ON st.id=c.shift_type_id`,[],(queryError,configs)=>{
    if(queryError)return callback(queryError);
    let index=0;
    const next=()=>{
      if(index>=configs.length)return callback(null);
      const config=configs[index++];
      const valid=!!config.start_time&&!!config.end_time&&Number(config.shift_type_active)===1;
      const changed=valid
        ? config.shift!==config.current_shift_name||config.alarm_start_time!==config.start_time||
          config.alarm_end_time!==config.end_time
        : Number(config.enabled)!==0;
      if(!changed)return next();
      const updatedAt=new Date().toISOString();
      const enabled=valid?Number(config.enabled):0;
      const firstAlarm=valid&&buildAlarmOccurrences(getLocalDate(new Date(),'Asia/Kolkata'),{
        alarm_start_time:config.start_time,alarm_end_time:config.end_time,
        first_alarm_time:config.first_alarm_time,repeat_minutes:config.repeat_minutes
      }).length?config.first_alarm_time:config.start_time;
      db.run(`UPDATE point_alarm_config SET shift=?,alarm_start_time=?,alarm_end_time=?,
        first_alarm_time=?,enabled=?,generation=generation+1,updated_at=? WHERE location_code=?`,
      [valid?config.current_shift_name:config.shift,valid?config.start_time:config.alarm_start_time,
        valid?config.end_time:config.alarm_end_time,firstAlarm,
        enabled,updatedAt,config.location_code],updateError=>{
        if(updateError)return callback(updateError);
        db.run(`UPDATE point_alarm_tasks SET status='STOPPED',updated_at=?
          WHERE location_code=? AND generation=? AND status IN ('PENDING','TRIGGERED','MISSED')`,
        [updatedAt,config.location_code,config.generation],stopError=>{
          if(stopError)return callback(stopError);
          db.all(`SELECT id,staff_id FROM point_alarm_tasks WHERE location_code=? AND generation=?
            AND status='STOPPED' AND updated_at=?`,[config.location_code,config.generation,updatedAt],
          (taskError,tasks)=>{
            if(taskError)return callback(taskError);
            (tasks||[]).forEach(task=>sendScheduledAlarmCancellation(task.staff_id,task.id));
            next();
          });
        });
      });
    };
    next();
  });
}

function dispatchDueAlarmTasks(now,callback){
  db.all(`SELECT t.*,s.name AS staff_name,s.role AS staff_role,c.reminder_minutes,
      c.photo_reminder,c.point_update_reminder,p.captured_at
    FROM point_alarm_tasks t JOIN staff s ON s.staff_id=t.staff_id
    JOIN point_alarm_config c ON c.location_code=t.location_code
      AND c.shift_type_id=t.shift_type_id AND c.generation=t.generation
    LEFT JOIN point_update_submissions p ON p.task_id=t.id
    WHERE t.status IN ('PENDING','TRIGGERED','MISSED')
      AND c.enabled=1 AND t.scheduled_at<=?
    ORDER BY t.scheduled_at,t.id`,[now.toISOString()],(queryError,tasks)=>{
    if(queryError)return callback(queryError);
    let index=0;
    const next=()=>{
      if(index>=tasks.length)return callback(null);
      const task=tasks[index++];
      const lastSent=task.last_notified_at?new Date(task.last_notified_at).getTime():0;
      const reminderMs=Math.max(1,Number(task.reminder_minutes)||15)*60000;
      const missed=now.getTime()-new Date(task.scheduled_at).getTime()>=30*60000;
      const nextStatus=missed?'MISSED':'TRIGGERED';
      if(lastSent&&now.getTime()-lastSent<reminderMs){
        if(task.status!==nextStatus){
          db.run(`UPDATE point_alarm_tasks SET status=?,updated_at=? WHERE id=? AND status IN ('PENDING','TRIGGERED','MISSED')`,
            [nextStatus,now.toISOString(),task.id],updateError=>{
              if(updateError)console.error(`Alarm task ${task.id} status update failed:`,updateError.message);
              next();
            });
        }else next();
        return;
      }
      const notifiedAt=now.toISOString();
      db.run(`UPDATE point_alarm_tasks SET status=?,triggered_at=COALESCE(triggered_at,?),last_notified_at=?,
        notification_attempts=notification_attempts+1,updated_at=?
        WHERE id=? AND status IN ('PENDING','TRIGGERED','MISSED')
          AND last_notified_at IS ?`,
      [nextStatus,notifiedAt,notifiedAt,notifiedAt,task.id,task.last_notified_at],function(updateError){
        if(updateError){console.error(`Alarm task ${task.id} notification scheduling failed:`,updateError.message);return next();}
        if(!this.changes)return next();
        const localTime=getLocalTime(new Date(task.scheduled_at),'Asia/Kolkata');
        const reminderItems=[];
        if(Number(task.photo_reminder)===1)reminderItems.push('live photo');
        if(Number(task.point_update_reminder)===1)reminderItems.push('point update');
        if(!reminderItems.length)reminderItems.push('live photo and point update');
        const page=task.staff_role==='supervisor'?'/supervisor.html#point-update':'/guard.html#point-update';
        sendPushToStaff(task.staff_id,{
          title:missed?'SNDF Alarm Missed — Update Required':'SNDF Scheduled Alarm',
          body:`${task.location_code} • ${task.shift} • ${localTime}. Submit ${reminderItems.join(' and ')} with live location.`,
          tag:`sndf-alarm-task-${task.id}`,
          type:'scheduled-alarm',
          url:page,
          task_id:task.id,
          vibrate:[500,250,500,250,1000],
          ttl:86400
        },(pushError,sent,failed)=>{
          if(pushError)console.error(`Alarm task ${task.id} push failed:`,pushError.message);
          else if(failed)console.error(`Alarm task ${task.id} push delivery failed for ${failed} device(s)`);
          else if(!sent)console.warn(`Alarm task ${task.id} has no active push subscription for ${task.staff_id}`);
          next();
        });
      });
    };
    next();
  });
}

let nightDutyReminderScanRunning=false;
function scanNightDutyPhotoReminders(){
  if(nightDutyReminderScanRunning)return;
  nightDutyReminderScanRunning=true;
  const now=new Date();
  const finish=()=>{nightDutyReminderScanRunning=false;};
  db.all(`SELECT a.*,s.name AS staff_name,
      COALESCE(a.duty_location_code,s.location_code) AS reminder_location_code
    FROM attendance a JOIN staff s ON s.staff_id=a.staff_id
    WHERE a.check_out IS NULL AND a.shift IN ('Night Shift','Night Shift 8H')
    ORDER BY a.id`,[],(attendanceError,attendances)=>{
    if(attendanceError){
      console.error('Night Duty photo reminder attendance scan failed:',attendanceError.message);
      return finish();
    }
    let attendanceIndex=0;
    const ensureAttendanceReminders=()=>{
      if(attendanceIndex>=attendances.length)return processPendingReminders();
      const attendance=attendances[attendanceIndex++];
      const deadline=attendance.scheduled_checkout_at
        ?new Date(attendance.scheduled_checkout_at):getAttendanceCheckoutDeadline(attendance);
      if(!deadline||!Number.isFinite(deadline.getTime())){
        console.error(`Night Duty photo reminders skipped for attendance ${attendance.id}: invalid shift end`);
        return ensureAttendanceReminders();
      }
      insertNightDutyReminderTasks({
        ...attendance,duty_location_code:attendance.reminder_location_code,
        scheduled_checkout_at:deadline.toISOString()
      },error=>{
        if(error)console.error(`Night Duty photo reminder creation failed for attendance ${attendance.id}:`,error.message);
        ensureAttendanceReminders();
      });
    };
    const processPendingReminders=()=>{
      const nowIso=now.toISOString();
      db.run(`UPDATE night_duty_photo_reminders SET status='STOPPED',updated_at=?
        WHERE status IN ('PENDING','TRIGGERED')
          AND (shift_end_at<=? OR attendance_id IN
            (SELECT id FROM attendance WHERE check_out IS NOT NULL))`,
      [nowIso,nowIso],stopError=>{
        if(stopError){
          console.error('Night Duty shift-end reminder cleanup failed:',stopError.message);
          return finish();
        }
        db.all(`SELECT r.*,s.name AS staff_name,s.role AS staff_role
          FROM night_duty_photo_reminders r JOIN staff s ON s.staff_id=r.staff_id
          JOIN attendance a ON a.id=r.attendance_id
          WHERE r.enabled=1 AND r.status IN ('PENDING','TRIGGERED','MISSED')
            AND r.scheduled_at<=? AND r.shift_end_at>?
            AND a.check_out IS NULL
          ORDER BY r.scheduled_at,r.id`,[nowIso,nowIso],(queryError,reminders)=>{
          if(queryError){
            console.error('Night Duty due reminder lookup failed:',queryError.message);
            return finish();
          }
          let reminderIndex=0;
          const processNext=()=>{
            if(reminderIndex>=reminders.length)return finish();
            const reminder=reminders[reminderIndex++];
            const lastRemindedAt=reminder.last_reminded_at?Date.parse(reminder.last_reminded_at):0;
            const reminderDue=reminder.status==='PENDING'||
              (lastRemindedAt&&now.getTime()-lastRemindedAt>=5*60000);
            if(!reminderDue)return processNext();
            const missedNow=reminder.status==='PENDING'
              ?now.getTime()-Date.parse(reminder.scheduled_at)>=5*60000
              :true;
            const firstMissed=missedNow&&!reminder.missed_notified_at;
            const nextStatus=reminder.status==='PENDING'&&!missedNow?'TRIGGERED':'MISSED';
            const notifiedAt=nowIso;
            db.run(`UPDATE night_duty_photo_reminders SET status=?,
                triggered_at=COALESCE(triggered_at,?),last_reminded_at=?,
                missed_notified_at=CASE WHEN ?=1 THEN COALESCE(missed_notified_at,?) ELSE missed_notified_at END,
                notification_attempts=notification_attempts+1,updated_at=?
              WHERE id=? AND status=? AND last_reminded_at IS ?`,
            [nextStatus,notifiedAt,notifiedAt,firstMissed?1:0,notifiedAt,notifiedAt,
              reminder.id,reminder.status,reminder.last_reminded_at],function(updateError){
              if(updateError){
                console.error(`Night Duty reminder ${reminder.id} status update failed:`,updateError.message);
                return processNext();
              }
              if(this.changes){
                const missed=nextStatus==='MISSED'&&firstMissed;
                const eventKey=nextStatus==='TRIGGERED'?'due':
                  missed?'missed':`reminder:${Number(reminder.notification_attempts||0)+1}`;
                notifyNightDutyPhotoReminder(reminder,eventKey,missed);
              }
              processNext();
            });
          };
          processNext();
        });
      });
    };
    ensureAttendanceReminders();
  });
}

let alarmSchedulerRunning=false;
function scanScheduledAlarms(){
  if(alarmSchedulerRunning)return;
  alarmSchedulerRunning=true;
  const now=new Date();
  const nowIso=now.toISOString();
  const token=`alarm:${process.pid}:${Date.now()}:${crypto.randomBytes(6).toString('hex')}`;
  const leaseUntil=new Date(now.getTime()+60000).toISOString();
  db.run(`UPDATE alarm_scheduler_lock SET owner=?,lease_until=?
    WHERE id=1 AND (owner IS NULL OR lease_until<=?)`,
  [token,leaseUntil,nowIso],function(lockError){
    if(lockError||!this.changes){
      alarmSchedulerRunning=false;
      if(lockError)console.error('Alarm scheduler lock failed:',lockError.message);
      return;
    }
    let finished=false;
    const renewTimer=setInterval(()=>{
      db.run(`UPDATE alarm_scheduler_lock SET lease_until=? WHERE id=1 AND owner=?`,
        [new Date(Date.now()+60000).toISOString(),token],renewError=>{
          if(renewError)console.error('Alarm scheduler lease renewal failed:',renewError.message);
        });
    },20000);
    const finish=error=>{
      if(finished)return;
      finished=true;
      if(error)console.error('Scheduled alarm scan failed:',error.message);
      clearInterval(renewTimer);
      db.run(`UPDATE alarm_scheduler_lock SET owner=NULL,lease_until=NULL WHERE id=1 AND owner=?`,
        [token],releaseError=>{
          if(releaseError)console.error('Alarm scheduler lock release failed:',releaseError.message);
          alarmSchedulerRunning=false;
        });
    };
    db.get('SELECT last_scan_at FROM alarm_scheduler_state WHERE id=1',[],(stateError,state)=>{
      if(stateError)return finish(stateError);
      const today=getLocalDate(now,'Asia/Kolkata');
      const fromDate=state?.last_scan_at
        ? getLocalDate(new Date(state.last_scan_at),'Asia/Kolkata')
        : today;
      const throughDate=addLocalCalendarDays(today,1);
      refreshPointAlarmShiftConfigs(refreshError=>{
        if(refreshError)return finish(refreshError);
        db.all(`SELECT * FROM point_alarm_config WHERE enabled=1 ORDER BY location_code,shift`,[],(settingsError,settings)=>{
      if(settingsError)return finish(settingsError);
      createScheduledAlarmTasks(settings,fromDate,throughDate,now,state?.last_scan_at||'',insertError=>{
        if(insertError)return finish(insertError);
        db.run(`UPDATE alarm_scheduler_state SET last_scan_at=? WHERE id=1`,[nowIso],cursorError=>{
          if(cursorError)return finish(cursorError);
          dispatchDueAlarmTasks(now,finish);
        });
      });
        });
      });
    });
  });
}

// Authentication for protected APIs. Frontend sends x-staff-id + x-role after login.
// =====================================================
// SECTION: FUNCTION audit
// =====================================================
function audit(actor, action, targetId, details=''){
  db.run(`INSERT INTO audit_logs(actor_id,actor_role,action,target_id,details,created_at) VALUES(?,?,?,?,?,?)`,
    [actor?.staff_id||'',actor?.role||'',action,String(targetId||''),String(details||''),new Date().toISOString()],
    ()=>{});
}
// END SECTION: FUNCTION audit

// =====================================================
// SECTION: FUNCTION distanceMeters
// =====================================================
function distanceMeters(lat1,lng1,lat2,lng2){
  const R=6371000, rad=Math.PI/180, dLat=(lat2-lat1)*rad, dLng=(lng2-lng1)*rad;
  const a=Math.sin(dLat/2)**2+Math.cos(lat1*rad)*Math.cos(lat2*rad)*Math.sin(dLng/2)**2;
  return 2*R*Math.asin(Math.sqrt(a));
}
// END SECTION: FUNCTION distanceMeters

// =====================================================
// SECTION: FUNCTION checkGeofence
// =====================================================
function checkGeofence(locationCode, locationText, cb){
  const code=String(locationCode||'').trim();
  if(!code)return cb(null,{configured:false,allowed:true});
  get('SELECT latitude,longitude,radius_meters,active FROM locations WHERE code=? LIMIT 1',[code],(e,cfg)=>{
    if(e)return cb(e);
    if(!cfg || !cfg.active)return cb(null,{configured:false,allowed:true,missing:true});
    const m=String(locationText||'').match(/(-?\d+(?:\.\d+)?)[,\s]+(-?\d+(?:\.\d+)?)/);
    if(!m)return cb(null,{configured:true,allowed:false,error:'Valid GPS coordinates are required for attendance.'});
    const lat=Number(m[1]),lng=Number(m[2]);
    const distance=Math.round(distanceMeters(lat,lng,Number(cfg.latitude),Number(cfg.longitude)));
    const radius=Math.max(1,Number(cfg.radius_meters)||200);
    cb(null,{configured:true,allowed:distance<=radius,distance,radius});
  });
}
// END SECTION: FUNCTION checkGeofence


// =====================================================

// SECTION: FUNCTION auth

// =====================================================

function auth(req,res,next){
  const authorization=String(req.get('authorization')||'').trim();
  const alternate=String(req.get('x-auth-token')||'').trim();
  const sndfHeader=String(req.get('x-sndf-auth')||'').trim();
  const claims=verifyAuthToken(req);
  if(!claims){
    res.set('WWW-Authenticate','Bearer');
    const hasTokenHeader=Boolean(authorization||alternate||sndfHeader);
    return res.status(401).json({
      error: hasTokenHeader ? 'Invalid or expired login token. Please login again.' : 'Valid login token required',
      code: hasTokenHeader ? 'INVALID_LOGIN_TOKEN' : 'MISSING_BEARER_TOKEN'
    });
  }
  get('SELECT * FROM staff WHERE staff_id=? AND role=?',[claims.staff_id,claims.role],(err,user)=>{
    if(err) return res.status(500).json({error:err.message});
    if(!user) return res.status(401).json({error:'Invalid session'});
    if(user.status==='suspended' && user.suspended_until && new Date(user.suspended_until)>new Date()) return res.status(403).json({error:`Account suspended until ${new Date(user.suspended_until).toLocaleString()}`});
    req.user=user; next();
  });
}

// END SECTION: FUNCTION auth

// =====================================================
// SECTION: FUNCTION roles
// =====================================================
function roles(...allowed){ return (req,res,next)=>allowed.includes(req.user.role) ? next() : res.status(403).json({error:`Only ${allowed.join(' or ')} can perform this action`}); }
// END SECTION: FUNCTION roles

installDutyRoutes(app, {db, dbPath, auth, roles, audit, makeZip, excelColumnName, excelXml, sendPushToStaff, getLocalDate});

app.get('/api/health',(req,res)=>res.json({status:'healthy',service:'SNDF backend',time:new Date().toISOString()}));

// STAFF - only Admin creates/deletes/suspends. Everyone can read directory needed by their dashboard.
app.get('/api/staff',auth,(req,res)=>{
  const cols=`id,role,name,staff_id,post,salary,location_code,parent_id,status,suspended_until,suspension_reason,dob,department,contact_number,dp,
      age,height,weight,blood_group,qualification,physical_level,medical_level,skills,police_verification,driving_license,
      assigned_shift,assigned_duty_hours,assigned_by,assigned_at,
      training_details,work_experience,photo_front,photo_back,photo_left,photo_right,is_reliever`;
  const respond=(sql,params)=>{
    db.all(sql,params,(queryError,rows)=>{
      if(queryError)return res.status(500).json({error:queryError.message});
      signPhotoFields(rows||[],['dp','photo_front','photo_back','photo_left','photo_right'])
        .then(signedRows=>res.json(signedRows))
        .catch(photoError=>res.status(500).json({error:photoError.message}));
    });
  };
  applyDueGuardAssignments(error=>{
    if(error)return res.status(500).json({error:error.message});
    if(['admin','master_admin'].includes(req.user.role))return respond(`SELECT ${cols} FROM staff ORDER BY id DESC`,[]);
    if(req.user.role==='field_officer'||req.user.role==='officer'){
      return respond(`SELECT ${cols} FROM staff WHERE location_code IN (SELECT location_code FROM location_assignments WHERE staff_id=?) ORDER BY id DESC`,[req.user.staff_id]);
    }
    if(req.user.role==='supervisor'){
      return respond(`SELECT ${cols} FROM staff s WHERE s.staff_id=? OR
        (s.role='guard' AND s.status='active' AND (s.parent_id=? OR EXISTS(
          SELECT 1 FROM guard_assignment_history h WHERE h.guard_id=s.staff_id AND h.assignment_type='TEMPORARY'
          AND h.to_supervisor_id=? AND h.status IN ('ACTIVE','PENDING')
          AND h.effective_date<=? AND h.end_date>=?))) ORDER BY s.id DESC`,
      [req.user.staff_id,req.user.staff_id,req.user.staff_id,getLocalDate(new Date()),getLocalDate(new Date())]);
    }
    respond(`SELECT ${cols} FROM staff WHERE staff_id=?`,[req.user.staff_id]);
  });
});

function isAssignmentDate(value){
  return typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&
    Number.isFinite(Date.parse(`${value}T00:00:00Z`))&&new Date(`${value}T00:00:00Z`).toISOString().slice(0,10)===value;
}

let guardAssignmentSyncRunning=false;
const guardAssignmentSyncWaiters=[];
function applyDueGuardAssignments(callback){
  guardAssignmentSyncWaiters.push(callback);
  if(guardAssignmentSyncRunning)return;
  guardAssignmentSyncRunning=true;
  const finish=error=>{
    guardAssignmentSyncRunning=false;
    const waiters=guardAssignmentSyncWaiters.splice(0);
    waiters.forEach(waiter=>waiter(error||null));
  };
  const today=getLocalDate(new Date());
  db.run('BEGIN IMMEDIATE',beginError=>{
    if(beginError)return finish(beginError);
    db.run(`UPDATE guard_assignment_history SET status='COMPLETED'
      WHERE assignment_type='TEMPORARY' AND status IN ('ACTIVE','PENDING') AND end_date<?`,[today],expireError=>{
      if(expireError)return db.run('ROLLBACK',()=>finish(expireError));
      db.run(`UPDATE guard_assignment_history SET status='ACTIVE'
        WHERE assignment_type='TEMPORARY' AND status='PENDING' AND effective_date<=? AND end_date>=?`,
      [today,today],activateError=>{
        if(activateError)return db.run('ROLLBACK',()=>finish(activateError));
        db.all(`SELECT * FROM guard_assignment_history WHERE assignment_type='PERMANENT'
          AND status='PENDING' AND effective_date<=? ORDER BY effective_date,id`,[today],(queryError,transfers)=>{
          if(queryError)return db.run('ROLLBACK',()=>finish(queryError));
          let index=0;
          const next=()=>{
            if(index>=transfers.length)return db.run('COMMIT',commitError=>finish(commitError||null));
            const transfer=transfers[index++];
            db.run(`UPDATE staff SET parent_id=?,location_code=?,assigned_shift=NULL,
              assigned_duty_hours=NULL,assigned_by=NULL,assigned_at=NULL
              WHERE staff_id=? AND role='guard'`,
            [transfer.to_supervisor_id,transfer.to_location_code,transfer.guard_id],function(updateError){
              if(updateError)return db.run('ROLLBACK',()=>finish(updateError));
              if(this.changes!==1)return db.run('ROLLBACK',()=>finish(new Error(`Guard ${transfer.guard_id} disappeared before its scheduled transfer`)));
              db.run(`UPDATE guard_assignment_history SET status='COMPLETED' WHERE id=? AND status='PENDING'`,
                [transfer.id],historyError=>{
                  if(historyError)return db.run('ROLLBACK',()=>finish(historyError));
                  next();
                });
            });
          };
          next();
        });
      });
    });
  });
}

app.get('/api/my-guards',auth,roles('supervisor'),(req,res)=>{
  applyDueGuardAssignments(error=>{
    if(error)return res.status(500).json({error:error.message});
    const today=getLocalDate(new Date());
    all(`SELECT g.staff_id,g.name,g.location_code,g.parent_id,g.status,
      CASE WHEN EXISTS(SELECT 1 FROM guard_assignment_history h WHERE h.guard_id=g.staff_id
        AND h.assignment_type='TEMPORARY' AND h.to_supervisor_id=? AND h.status='ACTIVE'
        AND h.effective_date<=? AND h.end_date>=?) THEN 'RELIEVER' ELSE 'GUARD' END AS assignment_tag,
      (SELECT h.to_location_code FROM guard_assignment_history h WHERE h.guard_id=g.staff_id
        AND h.assignment_type='TEMPORARY' AND h.to_supervisor_id=? AND h.status='ACTIVE'
        AND h.effective_date<=? AND h.end_date>=? ORDER BY h.effective_date DESC,h.id DESC LIMIT 1) AS duty_location_code
      FROM staff g WHERE g.role='guard' AND g.status='active' AND
      (g.parent_id=? OR EXISTS(SELECT 1 FROM guard_assignment_history h WHERE h.guard_id=g.staff_id
        AND h.assignment_type='TEMPORARY' AND h.to_supervisor_id=? AND h.status='ACTIVE'
        AND h.effective_date<=? AND h.end_date>=?))
      ORDER BY g.name`,[req.user.staff_id,today,today,req.user.staff_id,today,today,
      req.user.staff_id,req.user.staff_id,today,today],res);
  });
});

app.get('/api/guard-assignments',auth,roles('admin','master_admin'),(req,res)=>{
  applyDueGuardAssignments(error=>{
    if(error)return res.status(500).json({error:error.message});
    all(`SELECT h.*,g.name AS guard_name,fs.name AS from_supervisor_name,
      ts.name AS to_supervisor_name,c.name AS created_by_name
      FROM guard_assignment_history h JOIN staff g ON g.staff_id=h.guard_id
      JOIN staff fs ON fs.staff_id=h.from_supervisor_id JOIN staff ts ON ts.staff_id=h.to_supervisor_id
      LEFT JOIN staff c ON c.staff_id=h.created_by
      ORDER BY h.effective_date DESC,h.id DESC`,[],res);
  });
});

app.post('/api/guard-assignments',auth,roles('admin','master_admin'),(req,res)=>{
  const x=req.body||{};
  const type=String(x.assignment_type||'').toUpperCase();
  const guardId=String(x.guard_id||'').trim();
  const supervisorId=String(x.to_supervisor_id||'').trim();
  const locationCode=String(x.to_location_code||'').trim();
  const today=getLocalDate(new Date());
  const transferDate=String(x.transfer_date||today);
  const effectiveDate=String(x.effective_date||'');
  const endDate=String(x.end_date||'');
  const dutyHours=Number(x.duty_hours);
  const dutyShift=String(x.duty_shift||'').trim();
  const reason=String(x.reason||'').trim();
  if(reason.length>500)return res.status(400).json({error:'Transfer reason cannot exceed 500 characters'});
  if(!['TEMPORARY','PERMANENT'].includes(type)||!guardId||!supervisorId||!locationCode||
    !isAssignmentDate(transferDate)||!isAssignmentDate(effectiveDate)||
    (type==='TEMPORARY'&&!isAssignmentDate(endDate))||transferDate>effectiveDate||
    (type==='TEMPORARY'&&(effectiveDate>endDate||![8,12].includes(dutyHours)||!dutyShift))){
    return res.status(400).json({error:'Assignment type, guard, supervisor, location, valid dates and temporary duty hours/shift are required; temporary end date must include the effective date.'});
  }
  applyDueGuardAssignments(error=>{
    if(error)return res.status(500).json({error:error.message});
    get(`SELECT g.id,g.staff_id,g.name,g.role,g.status,g.parent_id,g.location_code,g.is_reliever,
      g.reliever_until,p.role AS parent_role FROM staff g
      LEFT JOIN staff p ON p.staff_id=g.parent_id WHERE g.staff_id=?`,[guardId],(guardError,guard)=>{
      if(guardError)return res.status(500).json({error:guardError.message});
      if(!guard||guard.role!=='guard'||guard.status!=='active')return res.status(404).json({error:'Select an active Guard'});
      if(!guard.parent_id||guard.parent_role!=='supervisor'||!guard.location_code)return res.status(409).json({error:'Guard must have an existing permanent supervisor and location before transfer'});
      if(Number(guard.is_reliever)===1&&(!guard.reliever_until||guard.reliever_until>=today))return res.status(409).json({error:'Guard already has an active legacy Reliever assignment; let it end before creating another transfer'});
      get(`SELECT staff_id,location_code,role,status FROM staff WHERE staff_id=?`,[supervisorId],(supervisorError,supervisor)=>{
        if(supervisorError)return res.status(500).json({error:supervisorError.message});
        if(!supervisor||supervisor.role!=='supervisor'||supervisor.status!=='active')return res.status(400).json({error:'Select an active Supervisor'});
        if(supervisor.location_code!==locationCode)return res.status(400).json({error:'Selected location must match the Supervisor location'});
        get('SELECT code,duty_hours FROM locations WHERE code=? AND active=1',[locationCode],(locationError,location)=>{
          if(locationError)return res.status(500).json({error:locationError.message});
          if(!location)return res.status(400).json({error:'Select an active location'});
          if(type==='TEMPORARY'&&!isShiftAllowedForDuty(dutyShift,dutyHours))return res.status(400).json({error:`Invalid shift for ${dutyHours}-hour temporary duty`});
          const conflictSql=type==='TEMPORARY'
            ? `SELECT id FROM guard_assignment_history WHERE guard_id=? AND (
                 (assignment_type='TEMPORARY' AND status IN ('ACTIVE','PENDING') AND effective_date<=? AND end_date>=?) OR
                 (assignment_type='PERMANENT' AND effective_date BETWEEN ? AND ?)) LIMIT 1`
            : `SELECT id FROM guard_assignment_history WHERE guard_id=? AND (
                 (assignment_type='PERMANENT' AND status='PENDING') OR
                 (assignment_type='PERMANENT' AND effective_date=?) OR
                 (assignment_type='TEMPORARY' AND status IN ('ACTIVE','PENDING') AND effective_date<=? AND end_date>=?)) LIMIT 1`;
          const conflictParams=type==='TEMPORARY'
            ? [guardId,endDate,effectiveDate,effectiveDate,endDate]
            : [guardId,effectiveDate,effectiveDate,effectiveDate];
          get(conflictSql,conflictParams,(conflictError,conflict)=>{
            if(conflictError)return res.status(500).json({error:conflictError.message});
            if(conflict)return res.status(409).json({error:'This Guard already has a conflicting temporary or scheduled assignment'});
            const status=type==='TEMPORARY'
              ? (effectiveDate>today?'PENDING':'ACTIVE')
              : (effectiveDate>today?'PENDING':'COMPLETED');
            db.run('BEGIN IMMEDIATE',beginError=>{
              if(beginError)return res.status(500).json({error:beginError.message});
              get(`SELECT role,status,parent_id,location_code FROM staff WHERE staff_id=?`,[guardId],(lockedGuardError,lockedGuard)=>{
              if(lockedGuardError)return db.run('ROLLBACK',()=>res.status(500).json({error:lockedGuardError.message}));
              if(!lockedGuard||lockedGuard.role!=='guard'||lockedGuard.status!=='active'||
                lockedGuard.parent_id!==guard.parent_id||lockedGuard.location_code!==guard.location_code){
                return db.run('ROLLBACK',()=>res.status(409).json({error:'Guard permanent assignment changed; reload and submit the transfer again'}));
              }
              get(conflictSql,conflictParams,(lockedConflictError,lockedConflict)=>{
              if(lockedConflictError)return db.run('ROLLBACK',()=>res.status(500).json({error:lockedConflictError.message}));
              if(lockedConflict)return db.run('ROLLBACK',()=>res.status(409).json({error:'This Guard already has a conflicting temporary or scheduled assignment'}));
              db.run(`INSERT INTO guard_assignment_history
                (guard_id,assignment_type,from_supervisor_id,to_supervisor_id,from_location_code,to_location_code,
                 transfer_date,effective_date,end_date,duty_shift,duty_hours,reason,status,created_by)
                VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
              [guardId,type,guard.parent_id,supervisorId,guard.location_code,locationCode,
                transferDate,effectiveDate,type==='TEMPORARY'?endDate:null,
                type==='TEMPORARY'?dutyShift:null,type==='TEMPORARY'?dutyHours:null,reason||null,status,req.user.staff_id],
              function(insertError){
                if(insertError)return db.run('ROLLBACK',()=>res.status(500).json({error:insertError.message}));
                const assignmentId=this.lastID;
                const finish=()=>{
                  const commit=()=>db.run('COMMIT',commitError=>{
                    if(commitError)return res.status(500).json({error:commitError.message});
                    audit(req.user,type==='TEMPORARY'?'GUARD_TEMPORARY_DUTY_ASSIGNED':'GUARD_PERMANENT_TRANSFER',guardId,
                      `${guard.parent_id}/${guard.location_code} -> ${supervisorId}/${locationCode}; transfer=${transferDate}; effective=${effectiveDate}${type==='TEMPORARY'?`; end=${endDate}`:''}`);
                    if(type==='PERMANENT'){
                      const body=`Your permanent point transfer from ${guard.location_code} to ${locationCode} is effective ${effectiveDate}. Reason: ${reason||'Not specified'}`;
                      sendPushToStaff(guardId,{
                        title:'Permanent Guard Transfer Scheduled',body,
                        type:'guard-point-transfer',tag:`sndf-guard-transfer-${assignmentId}`,
                        url:'/guard.html',ttl:86400
                      },pushError=>{
                        if(pushError)console.error(`Guard transfer push failed for ${guardId}:`,pushError.message);
                      });
                    }
                    res.status(201).json({id:assignmentId,status,message:type==='TEMPORARY'?'Temporary duty assignment saved':'Permanent transfer saved'});
                  });
                  if(type!=='PERMANENT')return commit();
                  const body=`Your permanent point transfer from ${guard.location_code} to ${locationCode} is effective ${effectiveDate}. Reason: ${reason||'Not specified'}`;
                  db.run(`INSERT INTO notifications(staff_id,title,message,type,is_read,created_at)
                    VALUES(?,?,?,'guard-point-transfer',0,?)`,
                  [guardId,'Permanent Guard Transfer Scheduled',body,new Date().toISOString()],notificationError=>{
                    if(notificationError)return db.run('ROLLBACK',()=>res.status(500).json({error:notificationError.message}));
                    commit();
                  });
                };
                if(type!=='PERMANENT'||effectiveDate>today)return finish();
                db.run(`UPDATE staff SET parent_id=?,location_code=?,assigned_shift=NULL,
                  assigned_duty_hours=NULL,assigned_by=NULL,assigned_at=NULL WHERE staff_id=? AND role='guard'`,
                [supervisorId,locationCode,guardId],function(updateError){
                  if(updateError)return db.run('ROLLBACK',()=>res.status(500).json({error:updateError.message}));
                  if(this.changes!==1)return db.run('ROLLBACK',()=>res.status(409).json({error:'Guard assignment changed while the transfer was being saved'}));
                  finish();
                });
              });
                });
              });
            });
          });
        });
      });
    });
  });
});
app.get('/api/shift-assignment/me',auth,(req,res)=>{
  const today=getLocalDate(new Date());
  applyDueGuardAssignments(syncError=>{
    if(syncError)return res.status(500).json({error:syncError.message});
    get(`SELECT duty_shift,duty_hours,effective_date,to_location_code FROM guard_assignment_history
      WHERE guard_id=? AND assignment_type='TEMPORARY' AND status='ACTIVE'
      AND effective_date<=? AND end_date>=? ORDER BY effective_date DESC,id DESC LIMIT 1`,
    [req.user.staff_id,today,today],(temporaryError,temporaryAssignment)=>{
      if(temporaryError)return res.status(500).json({error:temporaryError.message});
      if(temporaryAssignment?.duty_shift){
        return res.json({
          assigned_shift:temporaryAssignment.duty_shift,
          duty_hours:Number(temporaryAssignment.duty_hours)||null,
          location_code:temporaryAssignment.to_location_code,
          assigned_at:temporaryAssignment.effective_date
        });
      }
      const activeReliever=Number(req.user.is_reliever)===1&&
        (!req.user.reliever_until||req.user.reliever_until>=today);
      if(activeReliever){
        return res.json({
          assigned_shift:req.user.reliever_shift||null,
          duty_hours:Number(req.user.reliever_duty_hours)||null,
          location_code:req.user.location_code||null,
          assigned_at:req.user.assigned_at||null
        });
      }
      get(`SELECT st.name AS assigned_shift,a.location_code,l.duty_hours,lst.start_time,lst.end_time,a.created_at
        FROM regular_duty_assignments a
        JOIN shift_types st ON st.id=a.shift_type_id
        JOIN locations l ON l.code=a.location_code
        JOIN location_shift_types lst ON lst.location_code=a.location_code AND lst.shift_type_id=a.shift_type_id
        WHERE a.guard_id=? AND a.location_code=? AND a.active=1 AND a.start_date<=? AND l.active=1
        ORDER BY a.start_date DESC,a.id DESC LIMIT 1`,
      [req.user.staff_id,req.user.location_code||'',today],(error,assignment)=>{
        if(error)return res.status(500).json({error:error.message});
        res.json({
          assigned_shift:(assignment&&assignment.assigned_shift)||req.user.assigned_shift||null,
          duty_hours:assignment?Number(assignment.duty_hours):Number(req.user.assigned_duty_hours)||null,
          location_code:assignment?.location_code||req.user.location_code||null,
          shift_start:assignment&&assignment.start_time||null,
          shift_end:assignment&&assignment.end_time||null,
          assigned_at:(assignment&&assignment.created_at)||req.user.assigned_at||null
        });
      });
    });
  });
});

function getStaffInManagerScope(staffRowId,actor,allowedRoles,cb){
  get(`SELECT s.id,s.role,s.name,s.staff_id,s.location_code,s.status,
      COALESCE(l.duty_hours,12) AS location_duty_hours
    FROM staff s LEFT JOIN locations l ON l.code=s.location_code
    WHERE s.id=?`,[staffRowId],(error,staffRow)=>{
    if(error)return cb(error);
    if(!staffRow)return cb(null,null,'Staff member not found');
    if(!allowedRoles.includes(staffRow.role))return cb(null,null,'This role cannot be managed here');
    if(actor.role!=='field_officer')return cb(null,staffRow);
    if(!['supervisor','guard'].includes(staffRow.role))return cb(null,null,'Field Officers can manage only Supervisors and Guards');
    get('SELECT 1 AS allowed FROM location_assignments WHERE staff_id=? AND location_code=? LIMIT 1',
      [actor.staff_id,staffRow.location_code],(assignmentError,assignment)=>{
      if(assignmentError)return cb(assignmentError);
      if(!assignment)return cb(null,null,'This member is outside your assigned locations');
      cb(null,staffRow);
    });
  });
}

function fieldOfficerHasAssignedLocation(actor,locationCode,callback){
  if(actor.role!=='field_officer')return callback(null,true);
  if(!locationCode)return callback(null,false);
  get('SELECT 1 AS allowed FROM location_assignments WHERE staff_id=? AND location_code=? LIMIT 1',
    [actor.staff_id,locationCode],(error,row)=>callback(error,Boolean(row)));
}

function requireFieldOfficerLocation(actor,locationCode,res,next){
  fieldOfficerHasAssignedLocation(actor,locationCode,(error,allowed)=>{
    if(error)return res.status(500).json({error:error.message});
    if(!allowed)return res.status(403).json({error:'This location is outside your assigned locations'});
    next();
  });
}

app.get('/api/shift-assignments',auth,roles('admin','master_admin','field_officer'),(req,res)=>{
  const fieldOfficer=req.user.role==='field_officer';
  const targetRoles=fieldOfficer?['supervisor','guard']:['field_officer','officer','supervisor','guard'];
  const roleParams=targetRoles.map(()=>'?').join(',');
  const scope=fieldOfficer?' AND s.location_code IN (SELECT location_code FROM location_assignments WHERE staff_id=?)':'';
  const today=getLocalDate(new Date());
  const memberParams=fieldOfficer?[today,today,today,...targetRoles,req.user.staff_id]:[today,today,today,...targetRoles];
  db.all(`SELECT s.id,s.role,s.name,s.staff_id,s.location_code,s.status,
    CASE WHEN s.is_reliever=1 AND (s.reliever_until IS NULL OR s.reliever_until>=?)
      THEN s.reliever_shift ELSE COALESCE((
        SELECT st.name FROM regular_duty_assignments ra
        JOIN shift_types st ON st.id=ra.shift_type_id
        WHERE ra.guard_id=s.staff_id AND ra.location_code=s.location_code AND ra.active=1 AND ra.start_date<=?
        ORDER BY ra.start_date DESC,ra.id DESC LIMIT 1
      ),s.assigned_shift) END AS assigned_shift,
    s.assigned_duty_hours,s.assigned_by,assigner.name AS assigned_by_name,s.assigned_at,
    CASE WHEN s.is_reliever=1 AND (s.reliever_until IS NULL OR s.reliever_until>=?)
      THEN COALESCE(s.reliever_duty_hours,12) ELSE COALESCE(l.duty_hours,12) END AS duty_hours
  FROM staff s LEFT JOIN locations l ON l.code=s.location_code
  LEFT JOIN staff assigner ON assigner.staff_id=s.assigned_by
    WHERE s.status='active' AND s.role IN (${roleParams})${scope}
    ORDER BY s.role,s.name`,memberParams,(memberError,members)=>{
    if(memberError)return res.status(500).json({error:memberError.message});
    const historyScope=fieldOfficer?' WHERE location_code IN (SELECT location_code FROM location_assignments WHERE staff_id=?)':'';
    db.all(`SELECT id,staff_id,staff_name,location_code,duty_hours,shift,
        assigned_by,assigned_by_name,assigned_by_role,assigned_at
      FROM shift_assignment_history${historyScope} ORDER BY id DESC LIMIT 200`,
    fieldOfficer?[req.user.staff_id]:[],(historyError,history)=>{
      if(historyError)return res.status(500).json({error:historyError.message});
      res.json({members,history});
    });
  });
});

app.post('/api/shift-assignments',auth,roles('admin','master_admin','field_officer'),(req,res)=>{
  const staffRowId=Number(req.body?.staff_id);
  const shift=String(req.body?.shift||'').trim();
  if(!Number.isInteger(staffRowId)||staffRowId<=0||!shift)return res.status(400).json({error:'Select a member ID and shift'});
  const allowedRoles=req.user.role==='field_officer'
    ? ['supervisor','guard']
    : ['field_officer','officer','supervisor','guard'];
  getStaffInManagerScope(staffRowId,req.user,allowedRoles,(staffError,member,scopeError)=>{
    if(staffError)return res.status(500).json({error:staffError.message});
    if(!member)return res.status(scopeError==='Staff member not found'?404:403).json({error:scopeError});
    if(member.status!=='active')return res.status(400).json({error:'Only active members can be assigned a shift'});
    if(!member.location_code)return res.status(400).json({error:'Assign an active location to this member before assigning a shift'});
    get('SELECT duty_hours FROM locations WHERE code=? AND active=1',[member.location_code],(locationError,location)=>{
      if(locationError)return res.status(500).json({error:locationError.message});
      if(!location)return res.status(400).json({error:'Member location is missing or inactive'});
      const dutyHours=Number(location.duty_hours)===8?8:12;
      if(!isShiftAllowedForDuty(shift,dutyHours)){
        return res.status(400).json({error:`Choose a valid ${dutyHours}-hour shift: ${shiftForDutyHours(dutyHours).join(', ')}`});
      }
      get(`SELECT id FROM regular_duty_assignments
        WHERE guard_id=? AND active=1 AND start_date<=? LIMIT 1`,
      [member.staff_id,getLocalDate(new Date())],(assignmentError,assignment)=>{
        if(assignmentError)return res.status(500).json({error:assignmentError.message});
        if(assignment)return res.status(409).json({error:'This Guard has an ongoing Duty Scheduler assignment. Stop it or change the shift in Duty Scheduler.'});
      const assignedAt=new Date().toISOString();
      db.serialize(()=>{
        db.run('BEGIN IMMEDIATE',(beginError)=>{
          if(beginError)return res.status(500).json({error:beginError.message});
          db.run(`UPDATE staff SET assigned_shift=?,assigned_duty_hours=?,assigned_by=?,assigned_at=? WHERE id=?`,
            [shift,dutyHours,req.user.staff_id,assignedAt,member.id],(updateError)=>{
            if(updateError)return db.run('ROLLBACK',()=>res.status(500).json({error:updateError.message}));
            db.run(`INSERT INTO shift_assignment_history
              (staff_id,staff_name,location_code,duty_hours,shift,assigned_by,assigned_by_name,assigned_by_role,assigned_at)
              VALUES(?,?,?,?,?,?,?,?,?)`,
            [member.staff_id,member.name,member.location_code,dutyHours,shift,req.user.staff_id,req.user.name,req.user.role,assignedAt],
            (historyError)=>{
              if(historyError)return db.run('ROLLBACK',()=>res.status(500).json({error:historyError.message}));
              db.run('COMMIT',(commitError)=>{
                if(commitError)return db.run('ROLLBACK',()=>res.status(500).json({error:commitError.message}));
                audit(req.user,'SHIFT_ASSIGNED',member.staff_id,`${shift} (${dutyHours} hours) at ${member.location_code}`);
                res.json({message:'Shift assigned successfully',staff_id:member.staff_id,shift,duty_hours:dutyHours,assigned_at:assignedAt});
              });
            });
          });
          });
        });
      });
    });
  });
});
// PROFILE UPDATE SHEET - Admin only. Exports current profile records as CSV.
app.get('/api/profile-update-sheet',auth,roles('admin','master_admin'),(req,res)=>{
  const allowed=['admin','master_admin','field_officer','officer','supervisor','guard'];
  const role=String(req.query.role||'all');
  const location=String(req.query.location||'all');
  const params=[];
  let sql=`SELECT role,name,staff_id,post,salary,dob,department,location_code,parent_id,contact_number,status,suspended_until,suspension_reason,dp,
      age,height,weight,blood_group,qualification,physical_level,medical_level,skills,police_verification,driving_license,training_details,work_experience,
      photo_front,photo_back,photo_left,photo_right,is_reliever FROM staff WHERE role IN (?,?,?,?)`;
  params.push(...allowed);
  if(role!=='all' && allowed.includes(role)){sql+=' AND role=?';params.push(role);}
  if(location!=='all' && location){sql+=' AND location_code=?';params.push(location);}
  sql+=' ORDER BY CASE role WHEN \'master_admin\' THEN 0 WHEN \'admin\' THEN 1 WHEN \'field_officer\' THEN 2 WHEN \'supervisor\' THEN 3 WHEN \'guard\' THEN 4 ELSE 5 END, staff_id';
  db.all(sql,params,(err,rows)=>{
    if(err)return res.status(500).json({error:err.message});
    const headers=['Role','Name','Staff ID','Post','Salary','DOB','Department','Location Code','Parent ID','Contact Number','Status','Suspended Until','Suspension Reason','Photo','Age','Height','Weight','Blood Group','Qualification','Physical Level','Medical Level','Skills','Police Verification','Driving License','Training Details','Work Experience','Front Photo','Back Photo','Left Photo','Right Photo','Reliever'];
    const csvVal=v=>{let x=String(v??''); if(/[",\n\r]/.test(x)) x='"'+x.replace(/"/g,'""')+'"'; return x;};
    const csv=[headers.join(','),...rows.map(r=>[r.role,r.name,r.staff_id,r.post,r.salary,r.dob,r.department,r.location_code,r.parent_id,r.contact_number,r.status,r.suspended_until,r.suspension_reason,r.dp,
      r.age,r.height,r.weight,r.blood_group,r.qualification,r.physical_level,r.medical_level,r.skills,r.police_verification,r.driving_license,r.training_details,r.work_experience,
      r.photo_front,r.photo_back,r.photo_left,r.photo_right,r.is_reliever].map(csvVal).join(','))].join('\n');
    res.setHeader('Content-Type','text/csv; charset=utf-8');
    res.setHeader('Content-Disposition',`attachment; filename="profile-update-sheet-${new Date().toISOString().slice(0,10)}.csv"`);
    res.send('\ufeff'+csv);
  });
});

app.post('/api/staff',auth,roles('admin','master_admin','field_officer','officer','supervisor'),(req,res)=>{
  const x=req.body||{};
  const role=['admin','field_officer','officer','supervisor','guard'].includes(x.role)?x.role:null;
  const name=String(x.name||'').trim();
  const staffId=String(x.staff_id||'').trim();
  const password=String(x.password||'');
  if(!role || !name || !staffId || !password) return res.status(400).json({error:'Role, name, Staff ID and password are required'});
  if(role==='admin' && req.user.role!=='master_admin') return res.status(403).json({error:'Only Master Admin can create a new Admin'});
  const createTargets={master_admin:['admin','field_officer','officer','supervisor','guard'],admin:['field_officer','officer','supervisor','guard'],field_officer:['supervisor'],officer:[],supervisor:['guard'],guard:[]};
  if(!createTargets[req.user.role]?.includes(role)) return res.status(403).json({error:`${req.user.role} cannot create ${role}`});
  if(role==='master_admin') return res.status(403).json({error:'Master Admin account is controlled by the system'});
  // Admin is the required parent for both Field Officer and Officer. Officer is a separate operational role; it does not create Supervisor.
  const location=String(x.location_code||'').trim(), parent=['admin','field_officer','officer'].includes(role) ? (role==='admin' ? 'adi123' : String(x.parent_id||'').trim()) : String(x.parent_id||'').trim();
  const finish=()=>{
    get('SELECT id FROM staff WHERE staff_id=?',[staffId],(duplicateError,existing)=>{
      if(duplicateError)return res.status(500).json({error:duplicateError.message});
      if(existing)return res.status(409).json({error:'This Staff ID already exists'});
      bcrypt.hash(password,12,(he,hashed)=>{
      if(he)return res.status(500).json({error:'Password setup failed'});
      storePhotoFields(x,['dp','photo_front','photo_back','photo_left','photo_right'],{
        staffId,category:'staff-profile'
      }).then(stored=>{
        const photos=stored.values;
        db.run(`INSERT INTO staff(role,name,staff_id,password,post,salary,location_code,parent_id,dob,department,contact_number,dp,age,height,weight,blood_group,qualification,physical_level,medical_level,skills,police_verification,driving_license,training_details,work_experience,photo_front,photo_back,photo_left,photo_right,is_reliever) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [role,name,staffId,hashed,x.post||role,Number.isFinite(Number(x.salary))?Number(x.salary):0,location,parent,x.dob||'',x.department||'',x.contact_number||'',photos.dp||'',
           x.age||null,x.height||null,x.weight||null,x.blood_group||'',x.qualification||'',x.physical_level||'',x.medical_level||'',x.skills||'',x.police_verification||'',x.driving_license||'',x.training_details||'',x.work_experience||'',photos.photo_front||'',photos.photo_back||'',photos.photo_left||'',photos.photo_right||'',0],function(insertError){
            if(insertError)return Promise.all(stored.assets.map(({asset})=>removePhoto(asset.value).catch(cleanupError=>
              console.error('Staff photo cleanup failed:',cleanupError.message))))
              .finally(()=>res.status(500).json({error:insertError.message}));
            const staffRowId=this.lastID;
            Promise.all(stored.assets.map(({field,asset})=>
              recordStoredPhoto('staff',staffId,field,asset))).then(()=>{
                audit(req.user,'STAFF_CREATED',staffId,`${role} ${name} created`);
                res.status(201).json({id:staffRowId,message:'Staff created'});
              }).catch(metadataError=>db.run('DELETE FROM staff WHERE id=?',[staffRowId],deleteError=>{
                if(deleteError)console.error(`New staff record ${staffRowId} rollback failed:`,deleteError.message);
                Promise.all(stored.assets.map(({asset})=>removePhoto(asset.value).catch(cleanupError=>
                  console.error('Staff photo cleanup failed:',cleanupError.message))))
                  .finally(()=>res.status(500).json({error:metadataError.message}));
              }));
          });
      }).catch(uploadError=>{
        console.error(`Staff profile photo upload failed for ${staffId}:`,uploadError.message);
        res.status(uploadError.status||502).json({error:uploadError.message||'Staff photos could not be uploaded'});
      });
      });
    });
  };
  const validateLocation=(next)=>{
    if(role==='admin' || (role==='field_officer' && !location)) return next();
    if(!location)return res.status(400).json({error:'Please create/select a Location Code first'});
    get('SELECT code FROM locations WHERE code=? AND active=1',[location],(le,lr)=>{
      if(le)return res.status(500).json({error:le.message});
      if(!lr)return res.status(400).json({error:'Invalid or inactive Location Code. Create the location first.'});
      next();
    });
  };
  validateLocation(()=>{
    if(role==='field_officer' || role==='officer')return get('SELECT role FROM staff WHERE staff_id=?',[parent],(e,p)=>{if(e)return res.status(500).json({error:e.message});if(!p||!['admin','master_admin'].includes(p.role))return res.status(400).json({error:`${role==='field_officer'?'Field Officer':'Officer'} Parent ID must be an Admin or Master Admin ID`});finish();});
    if(role==='supervisor')return get('SELECT role FROM staff WHERE staff_id=?',[parent],(e,p)=>{if(e)return res.status(500).json({error:e.message});if(!p||p.role!=='field_officer')return res.status(400).json({error:'Supervisor Parent ID must be a Field Officer ID'});finish();});
    if(role==='guard')return get('SELECT role,location_code FROM staff WHERE staff_id=?',[parent],(e,p)=>{if(e)return res.status(500).json({error:e.message});if(!p||p.role!=='supervisor')return res.status(400).json({error:'Guard Parent ID must be a Supervisor ID'});if(p.location_code!==location)return res.status(400).json({error:'Guard location must match the Supervisor location'});finish();});
    finish();
  });
});
app.delete('/api/staff/:id',auth,roles('admin','master_admin'),(req,res)=>run('DELETE FROM staff WHERE id=?',[req.params.id],res,()=>res.json({message:'Deleted'})));

// ADMIN PROFILE RECORD EDIT - Admin only. Password is updated only when a new one is supplied.
app.put('/api/staff/:id/profile',auth,roles('admin','master_admin'),(req,res)=>{
  const x=req.body||{};
  get('SELECT * FROM staff WHERE id=?',[req.params.id],(err,s)=>{
    if(err)return res.status(500).json({error:err.message});
    if(!s)return res.status(404).json({error:'Staff not found'});
    if(s.role==='master_admin')return res.status(403).json({error:'Master Admin profile is protected'});
    const newRole=['admin','field_officer','officer','supervisor','guard'].includes(x.role)?x.role:s.role;
    if(s.role==='guard'&&newRole!=='guard')return res.status(409).json({error:'A Guard with assignment history cannot change role; preserve the Guard record and Staff ID.'});
    const location=String(x.location_code||'').trim();
    const parent=String(x.parent_id||'').trim();
    if(s.role==='guard'&&newRole==='guard'&&
      (location!==String(s.location_code||'')||parent!==String(s.parent_id||''))){
      return res.status(409).json({error:'Change a Guard parent or permanent location through the Guard Transfer manager so transfer history is retained.'});
    }
    const validateEditLocation=(next)=>{
      if(newRole==='admin' || (newRole==='field_officer' && !location)) return next();
      if(!location)return res.status(400).json({error:'Please select an active Location Code'});
      get('SELECT code FROM locations WHERE code=? AND active=1',[location],(le,lr)=>{
        if(le)return res.status(500).json({error:le.message});
        if(!lr)return res.status(400).json({error:'Invalid or inactive Location Code'});
        next();
      });
    };
    const continueEdit=()=>{
    if(newRole==='officer' && parent){
      return get('SELECT role FROM staff WHERE staff_id=?',[parent],(pe,p)=>{ if(pe)return res.status(500).json({error:pe.message}); if(!p || p.role!=='admin')return res.status(400).json({error:'Officer Parent ID must be an Admin ID'}); save(); });
    }
    if(newRole==='supervisor' && parent){
      return get('SELECT role FROM staff WHERE staff_id=?',[parent],(pe,p)=>{ if(pe)return res.status(500).json({error:pe.message}); if(!p || p.role!=='field_officer')return res.status(400).json({error:'Supervisor Parent ID must be a Field Officer ID'}); save(); });
    }
    if(newRole==='guard' && parent){
      return get('SELECT role,location_code FROM staff WHERE staff_id=?',[parent],(pe,p)=>{
        if(pe)return res.status(500).json({error:pe.message});
        if(!p || p.role!=='supervisor')return res.status(400).json({error:'Guard Parent ID must be a Supervisor ID'});
        if(p.location_code!==location)return res.status(400).json({error:'Guard location must match the Supervisor location'});
        save();
      });
    }
    save();
    };
    validateEditLocation(continueEdit);
    // =====================================================
    // SECTION: FUNCTION save
    // =====================================================
    function save(){
      let sql='UPDATE staff SET name=?,role=?,post=?,salary=?,dob=?,department=?,location_code=?,parent_id=?,contact_number=?,dp=?,age=?,height=?,weight=?,blood_group=?,qualification=?,physical_level=?,medical_level=?,skills=?,police_verification=?,driving_license=?,training_details=?,work_experience=?,photo_front=?,photo_back=?,photo_left=?,photo_right=?';
      const pwd=String(x.password||'').trim();
      const finishUpdate=(hashedPwd)=>{
        const photoFields=['dp','photo_front','photo_back','photo_left','photo_right'];
        persistStaffPhotoFields(s,Object.fromEntries(photoFields.map(field=>[field,x[field]])),photoFields,photos=>{
          const params=[x.name||s.name,newRole,x.post||s.post,x.salary??s.salary,x.dob||'',x.department||'',
            location,parent,x.contact_number||'',photos.dp,x.age||null,x.height||null,x.weight||null,
            x.blood_group||'',x.qualification||'',x.physical_level||'',x.medical_level||'',x.skills||'',
            x.police_verification||'',x.driving_license||'',x.training_details||'',x.work_experience||'',
            photos.photo_front,photos.photo_back,photos.photo_left,photos.photo_right];
          let finalSql=sql;
          if(hashedPwd){finalSql+=',password=?';params.push(hashedPwd);}
          if(location!==String(s.location_code||'')||newRole!==s.role)finalSql+=',assigned_shift=NULL,assigned_duty_hours=NULL,assigned_by=NULL,assigned_at=NULL';
          finalSql+=' WHERE id=?';params.push(req.params.id);
          return {sql:finalSql,params};
        }).then(()=>{
          audit(req.user,'PROFILE_UPDATED',s.staff_id,`Profile updated for ${s.staff_id}; password ${hashedPwd?'changed':'unchanged'}`);
          res.json({message:'Profile updated successfully'});
        }).catch(error=>{
          console.error(`Staff profile photo update failed for ${s.staff_id}:`,error.message);
          res.status(error.status||500).json({error:error.message||'Profile could not be updated'});
        });
      };
      if(pwd){
        if(pwd.length<6)return res.status(400).json({error:'Password must be at least 6 characters'});
        bcrypt.hash(pwd,12,(he,h)=>{if(he)return res.status(500).json({error:'Password setup failed'});finishUpdate(h);});
      } else finishUpdate('');

    }
    // END SECTION: FUNCTION save

  });
});

// PASSWORD MANAGEMENT - Admin only. Existing passwords are never returned to the frontend.
app.put('/api/staff/:id/password',auth,roles('admin','master_admin'),(req,res)=>{
  const newPassword=String(req.body?.new_password||'').trim();
  if(newPassword.length<6) return res.status(400).json({error:'Password must be at least 6 characters'});
  get('SELECT id,role,name,staff_id FROM staff WHERE id=?',[req.params.id],(err,s)=>{
    if(err)return res.status(500).json({error:err.message});
    if(!s)return res.status(404).json({error:'Staff not found'});
    bcrypt.hash(newPassword,12,(he,hashed)=>{
      if(he)return res.status(500).json({error:'Password setup failed'});
      run('UPDATE staff SET password=? WHERE id=?',[hashed,s.id],res,()=>{
        audit(req.user,'PASSWORD_CHANGED',s.staff_id,`Password changed for ${s.staff_id}`);
        res.json({message:`Password changed for ${s.name} (${s.staff_id})`});
      });
    });
  });
});

// SELF PASSWORD CHANGE - Admin and Master Admin can securely change their own password from Profile.
app.put('/api/profile/me/password',auth,roles('admin','master_admin'),async(req,res)=>{
  const currentPassword=String(req.body?.current_password||'');
  const newPassword=String(req.body?.new_password||'').trim();
  if(!currentPassword || !newPassword) return res.status(400).json({error:'Current password and new password are required'});
  if(newPassword.length<6) return res.status(400).json({error:'New password must be at least 6 characters'});
  if(currentPassword===newPassword) return res.status(400).json({error:'New password must be different from current password'});
  get('SELECT id,staff_id,password FROM staff WHERE id=?',[req.user.id],async(err,s)=>{
    if(err)return res.status(500).json({error:err.message});
    if(!s)return res.status(404).json({error:'Profile not found'});
    let ok=false;
    try{ ok=await bcrypt.compare(currentPassword,String(s.password)); }catch(e){ ok=false; }
    if(!ok && String(s.password)===currentPassword) ok=true;
    if(!ok)return res.status(401).json({error:'Current password is incorrect'});
    try{
      const hashed=await bcrypt.hash(newPassword,12);
      run('UPDATE staff SET password=? WHERE id=?',[hashed,s.id],res,()=>{
        audit(req.user,'SELF_PASSWORD_CHANGED',s.staff_id,`Password changed by ${s.staff_id}`);
        res.json({message:'Password changed successfully'});
      });
    }catch(e){return res.status(500).json({error:'Password setup failed'});}
  });
});

// Admin profile editing; all roles can update their own DP/contact only.
app.get('/api/profile/me',auth,(req,res)=>{
  const {password,...safeUser}=req.user;
  signPhotoFields([safeUser],['dp','photo_front','photo_back','photo_left','photo_right'])
    .then(([user])=>res.json({user}))
    .catch(photoError=>res.status(500).json({error:photoError.message}));
});
app.put('/api/profile/me',auth,(req,res)=>{
  const x=req.body||{};
  const role=req.user.role;
  if(role==='admin'){
    return persistStaffPhotoFields(req.user,{dp:x.dp},['dp'],photos=>({
      sql:"UPDATE staff SET name=?,post=?,salary=?,dob=?,department=?,location_code=?,contact_number=?,dp=?,assigned_shift=CASE WHEN COALESCE(location_code,'')<>? THEN NULL ELSE assigned_shift END,assigned_duty_hours=CASE WHEN COALESCE(location_code,'')<>? THEN NULL ELSE assigned_duty_hours END,assigned_by=CASE WHEN COALESCE(location_code,'')<>? THEN NULL ELSE assigned_by END,assigned_at=CASE WHEN COALESCE(location_code,'')<>? THEN NULL ELSE assigned_at END WHERE id=?",
      params:[x.name||req.user.name,x.post||req.user.post,x.salary||0,x.dob||'',x.department||'',
        x.location_code||'',x.contact_number||'',photos.dp,x.location_code||'',x.location_code||'',
        x.location_code||'',x.location_code||'',req.user.id]
    })).then(()=>res.json({message:'Admin profile updated'})).catch(error=>{
      console.error(`Admin profile photo update failed for ${req.user.staff_id}:`,error.message);
      res.status(error.status||500).json({error:error.message||'Profile could not be updated'});
    });
  }
  const photoFields=['dp','photo_front','photo_back','photo_left','photo_right'];
  persistStaffPhotoFields(req.user,Object.fromEntries(photoFields.map(field=>[field,x[field]])),photoFields,photos=>({
    sql:`UPDATE staff SET name=?,dob=?,contact_number=?,dp=?,age=?,height=?,weight=?,blood_group=?,qualification=?,
       physical_level=?,medical_level=?,skills=?,police_verification=?,driving_license=?,training_details=?,work_experience=?,
       photo_front=?,photo_back=?,photo_left=?,photo_right=? WHERE id=?`,
    params:[
      x.name||req.user.name,x.dob||'',x.contact_number||'',photos.dp,x.age||null,x.height||null,
      x.weight||null,x.blood_group||'',x.qualification||'',x.physical_level||'',x.medical_level||'',
      x.skills||'',x.police_verification||'No',x.driving_license||'No',x.training_details||'',
      x.work_experience||'',photos.photo_front,photos.photo_back,photos.photo_left,photos.photo_right,req.user.id
    ]
  })).then(()=>{
        audit(req.user,'PROFILE_SELF_UPDATED',req.user.staff_id,'Complete profile submitted');
        res.json({message:'Complete profile submitted to Admin'});
      }).catch(error=>{
        console.error(`Profile photo update failed for ${req.user.staff_id}:`,error.message);
        res.status(error.status||500).json({error:error.message||'Profile could not be updated'});
      });
});



// WhatsApp notification helper. For automatic sending, configure Meta WhatsApp Cloud API
// with WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_ACCESS_TOKEN. The business number shown to
// users is WHATSAPP_SENDER_NUMBER (default: 8959872715).
// =====================================================
// SECTION: FUNCTION sendWhatsAppMessage
// =====================================================
async function sendWhatsAppMessage(to,text){
  const sender=process.env.WHATSAPP_SENDER_NUMBER || '8959872715';
  const phoneNumberId=process.env.WHATSAPP_PHONE_NUMBER_ID;
  const token=process.env.WHATSAPP_ACCESS_TOKEN;
  const cleanTo=String(to||'').replace(/\D/g,'');
  const normalized=cleanTo.length===10 ? '91'+cleanTo : cleanTo;
  const waText=encodeURIComponent(text);
  const whatsapp_url=normalized ? `https://wa.me/${normalized}?text=${waText}` : '';
  if(!phoneNumberId || !token || !normalized) return {sent:false,whatsapp_url,sender};
  try{
    const r=await fetch(`https://graph.facebook.com/v23.0/${phoneNumberId}/messages`,{
      method:'POST',headers:{'Authorization':`Bearer ${token}`,'Content-Type':'application/json'},
      body:JSON.stringify({messaging_product:'whatsapp',to:normalized,type:'text',text:{preview_url:false,body:text}})
    });
    const data=await r.json().catch(()=>({}));
    if(!r.ok) return {sent:false,whatsapp_url,sender,error:data?.error?.message||`WhatsApp API ${r.status}`};
    return {sent:true,whatsapp_url,sender};
  }catch(e){ return {sent:false,whatsapp_url,sender,error:e.message}; }
}
// END SECTION: FUNCTION sendWhatsAppMessage


function expireRelieverAssignments(done){
  const today=getLocalDate(new Date());
  db.all(`SELECT id,staff_id,location_code,reliever_original_location_code FROM staff
    WHERE is_reliever=1 AND reliever_until IS NOT NULL AND reliever_until<?`,[today],(error,rows)=>{
    if(error)return done(error);
    let index=0,expiredCount=0;
    const expireNext=()=>{
      if(index>=rows.length)return done(null,expiredCount);
      const row=rows[index++];
      db.run(`UPDATE staff SET is_reliever=0,
        location_code=COALESCE(reliever_original_location_code,''),
        reliever_until=NULL,reliever_original_location_code=NULL,
        reliever_duty_hours=NULL,reliever_shift=NULL
        WHERE id=? AND is_reliever=1 AND reliever_until<?`,[row.id,today],function(updateError){
        if(updateError)return done(updateError);
        if(this.changes){
          expiredCount++;
          audit({staff_id:'SYSTEM',role:'system'},'RELIEVER_AUTO_EXPIRED',row.staff_id,
            `Restored location ${row.reliever_original_location_code||'—'} from ${row.location_code||'—'}`);
        }
        expireNext();
      });
    };
    expireNext();
  });
}

app.post('/api/relievers/assign',auth,roles('admin','master_admin','field_officer'),(req,res)=>{
  const staffId=String(req.body?.staff_id||'').trim(), location=String(req.body?.location_code||'').trim();
  const endDate=String(req.body?.end_date||'').trim();
  const dutyHours=Number(req.body?.duty_hours)===8?8:12;
  const allowedShifts=shiftForDutyHours(dutyHours);
  const shift=allowedShifts.includes(String(req.body?.shift||''))?String(req.body.shift):allowedShifts[0];
  if(!staffId||!location)return res.status(400).json({error:'Select Reliever and Location'});
  if(!isIsoDateOnOrAfter(endDate,getLocalDate(new Date())))return res.status(400).json({error:'Assignment end date must be today or a valid future date'});
  expireRelieverAssignments(expirationError=>{
   if(expirationError)return res.status(500).json({error:expirationError.message});
   requireFieldOfficerLocation(req.user,location,res,()=>{
   get('SELECT * FROM staff WHERE staff_id=? AND role IN ("officer","supervisor","guard")',[staffId],(e,s)=>{
    if(e)return res.status(500).json({error:e.message}); if(!s)return res.status(404).json({error:'Reliever Officer/Supervisor/Guard not found'});
    if(s.status!=='active')return res.status(400).json({error:'Only active staff can be assigned as Reliever'});
    if(req.user.role==='field_officer'&&!['supervisor','guard'].includes(s.role))return res.status(403).json({error:'Field Officers can assign only Guards or Supervisors as Relievers'});
    requireFieldOfficerLocation(req.user,s.location_code,res,()=>{
    const needsReturnLocation=Number(s.is_reliever)===1&&s.reliever_original_location_code==null;
    const requestedReturnLocation=String(req.body?.return_location_code||'').trim();
    if(needsReturnLocation&&!requestedReturnLocation)return res.status(400).json({error:'Select the location to restore after this existing reliever assignment'});
    const originalLocation=Number(s.is_reliever)===1
      ? (s.reliever_original_location_code??requestedReturnLocation)
      : String(s.location_code||'');
    requireFieldOfficerLocation(req.user,originalLocation,res,()=>{
    get('SELECT code FROM locations WHERE code=? AND active=1',[location],(le,lr)=>{
      if(le)return res.status(500).json({error:le.message}); if(!lr)return res.status(400).json({error:'Invalid or inactive Location Code'});
      const notifyReliever=async()=>{
        const text=`SNDF MANAGEMENT – Reliever Duty\n\nHello ${s.name},\nYou have been assigned as a RELIEVER.\n\nLocation: ${location}\nDuty Hours: ${dutyHours} Hours\nShift: ${shift} (${SHIFT_SCHEDULES[shift].start} - ${SHIFT_SCHEDULES[shift].end})\nAssignment End Date: ${endDate}\nStaff ID: ${s.staff_id}\nAssigned by: ${req.user.name||req.user.staff_id}\n\nPlease report to the assigned location and complete live attendance check-in.\n\nSNDF Support Services\nWhatsApp: ${process.env.WHATSAPP_SENDER_NUMBER||'8959872715'}`;
        const wa=await sendWhatsAppMessage(s.contact_number,text);
        audit(req.user,'RELIEVER_ASSIGNED',s.staff_id,`${location}; ${dutyHours} hour; ${shift}; until=${endDate}; whatsapp=${wa.sent?'sent':'not-sent'}`);
        res.json({message:'Reliever assignment saved',whatsapp_sent:wa.sent,whatsapp_url:wa.whatsapp_url||'',whatsapp_sender:wa.sender,whatsapp_error:wa.error||'',duty_hours:dutyHours,shift,shift_time:`${SHIFT_SCHEDULES[shift].start} - ${SHIFT_SCHEDULES[shift].end}`,end_date:endDate});
      };
      const saveAssignment=()=>{
        if(s.role!=='guard'){
          return run(`UPDATE staff SET is_reliever=1,location_code=?,reliever_duty_hours=?,reliever_shift=?,
            reliever_until=?,reliever_original_location_code=? WHERE id=?`,
          [location,dutyHours,shift,endDate,originalLocation,s.id],res,notifyReliever);
        }
        const startDate=getLocalDate(new Date());
        if(!s.parent_id)return res.status(409).json({error:'Guard has no permanent Supervisor; establish its permanent assignment first'});
        get(`SELECT staff_id FROM staff WHERE role='supervisor' AND status='active'
          AND location_code=? ORDER BY CASE WHEN staff_id=? THEN 0 ELSE 1 END,id LIMIT 1`,
        [location,s.parent_id],(targetError,targetSupervisor)=>{
          if(targetError)return res.status(500).json({error:targetError.message});
          if(!targetSupervisor)return res.status(400).json({error:'An active Supervisor must be assigned to the reliever location'});
          const conflictEnd=isAssignmentDate(endDate)?endDate:'';
          const conflictSql=`SELECT id FROM guard_assignment_history WHERE guard_id=? AND (
            (assignment_type='TEMPORARY' AND status IN ('ACTIVE','PENDING') AND effective_date<=? AND end_date>=?) OR
            (assignment_type='PERMANENT' AND effective_date BETWEEN ? AND ?)) LIMIT 1`;
          const conflictParams=[s.staff_id,conflictEnd,startDate,startDate,conflictEnd];
          get(conflictSql,conflictParams,(conflictError,conflict)=>{
            if(conflictError)return res.status(500).json({error:conflictError.message});
            if(conflict)return res.status(409).json({error:'Guard already has an overlapping temporary or scheduled permanent assignment'});
            db.run('BEGIN IMMEDIATE',beginError=>{
              if(beginError)return res.status(500).json({error:beginError.message});
              get(`SELECT role,status,parent_id,location_code FROM staff WHERE staff_id=?`,[s.staff_id],(lockedGuardError,lockedGuard)=>{
              if(lockedGuardError)return db.run('ROLLBACK',()=>res.status(500).json({error:lockedGuardError.message}));
              if(!lockedGuard||lockedGuard.role!=='guard'||lockedGuard.status!=='active'||
                lockedGuard.parent_id!==s.parent_id||lockedGuard.location_code!==s.location_code){
                return db.run('ROLLBACK',()=>res.status(409).json({error:'Guard permanent assignment changed; reload and submit the Reliever assignment again'}));
              }
              get(conflictSql,conflictParams,(lockedError,lockedConflict)=>{
              if(lockedError)return db.run('ROLLBACK',()=>res.status(500).json({error:lockedError.message}));
              if(lockedConflict)return db.run('ROLLBACK',()=>res.status(409).json({error:'Guard already has an overlapping temporary or scheduled permanent assignment'}));
              db.run(`INSERT INTO guard_assignment_history
                (guard_id,assignment_type,from_supervisor_id,to_supervisor_id,from_location_code,to_location_code,
                 transfer_date,effective_date,end_date,duty_shift,duty_hours,status,created_by)
                VALUES(?,'TEMPORARY',?,?,?,?,?,?,?,?,?,'ACTIVE',?)`,
              [s.staff_id,s.parent_id,targetSupervisor.staff_id,originalLocation,location,startDate,startDate,endDate,shift,dutyHours,req.user.staff_id],
              function(historyError){
                if(historyError)return db.run('ROLLBACK',()=>res.status(500).json({error:historyError.message}));
                db.run(`UPDATE staff SET is_reliever=1,reliever_duty_hours=?,reliever_shift=?,
                  reliever_until=?,reliever_original_location_code=? WHERE id=? AND role='guard'`,
                [dutyHours,shift,endDate,originalLocation,s.id],function(updateError){
                  if(updateError)return db.run('ROLLBACK',()=>res.status(500).json({error:updateError.message}));
                  if(this.changes!==1)return db.run('ROLLBACK',()=>res.status(409).json({error:'Guard assignment changed while the reliever duty was being saved'}));
                  db.run('COMMIT',commitError=>{
                    if(commitError)return res.status(500).json({error:commitError.message});
                    notifyReliever();
                  });
                });
              });
                });
              });
            });
          });
        });
      };
      if(!needsReturnLocation)return saveAssignment();
      requireFieldOfficerLocation(req.user,requestedReturnLocation,res,()=>{
      get('SELECT code FROM locations WHERE code=? AND active=1',[requestedReturnLocation],(returnError,returnRow)=>{
        if(returnError)return res.status(500).json({error:returnError.message});
        if(!returnRow)return res.status(400).json({error:'Select a valid active return location'});
        saveAssignment();
      });
      });
    });
    });
    });
  });
   });
  });
});

// Reliever assignment is location-scoped for Field Officers; Admin retains global management.
app.get('/api/relievers',auth,roles('admin','master_admin','field_officer'),(req,res)=>{
  expireRelieverAssignments(error=>{
    if(error)return res.status(500).json({error:error.message});
    const fieldOfficer=req.user.role==='field_officer';
    const locationScope=fieldOfficer?' AND location_code IN (SELECT location_code FROM location_assignments WHERE staff_id=?)':'';
    all(`SELECT id,role,name,staff_id,location_code,parent_id,status,is_reliever,
      reliever_duty_hours,reliever_shift,reliever_until,reliever_original_location_code FROM staff
      WHERE role IN ('officer','supervisor','guard')${locationScope} ORDER BY role,name`,
    fieldOfficer?[req.user.staff_id]:[],res);
  });
});
app.put('/api/staff/:id/location',auth,roles('admin','master_admin'),(req,res)=>{
  const location=String(req.body?.location_code||'').trim();
  if(!location)return res.status(400).json({error:'Select a Location Code'});
  get('SELECT code FROM locations WHERE code=? AND active=1',[location],(le,lr)=>{
    if(le)return res.status(500).json({error:le.message});
    if(!lr)return res.status(400).json({error:'Invalid or inactive Location Code'});
  get('SELECT id,staff_id,role FROM staff WHERE id=?',[req.params.id],(e,s)=>{
    if(e)return res.status(500).json({error:e.message}); if(!s)return res.status(404).json({error:'Staff not found'});
    if(!['officer','supervisor','guard'].includes(s.role))return res.status(400).json({error:'Reliever location can be changed only for Guard/Supervisor'});
    if(s.role==='guard')return res.status(409).json({error:'Use Temporary Duty or Permanent Transfer in Guard Transfer Management; this action cannot change a Guard permanent location.'});
    const saveLocation=(relieverParent)=>{
      run("UPDATE staff SET location_code=?,reliever_parent_id=?,assigned_shift=NULL,assigned_duty_hours=NULL,assigned_by=NULL,assigned_at=NULL WHERE id=?",[location,relieverParent||'',s.id],res,()=>{audit(req.user,'RELIEVER_LOCATION_CHANGED',s.staff_id,`${location}; reliever parent=${relieverParent||''}`);res.json({message:'Location changed',location_code:location,reliever_parent_id:relieverParent||''});});
    };
    get("SELECT staff_id FROM staff WHERE role='supervisor' AND location_code=? AND status='active' ORDER BY id LIMIT 1",[location],(pe,sp)=>{
      if(pe)return res.status(500).json({error:pe.message});
      saveLocation(['guard','supervisor','officer'].includes(s.role) ? (sp?.staff_id||'') : '');
    });
  });
  });
});
app.post('/api/reliever-checkin',auth,roles('admin','master_admin'),(req,res)=>{
  const x=req.body||{}, targetId=String(x.staff_id||'').trim(), location=String(x.location_code||'').trim();
  const shift=SHIFT_SCHEDULES[x.shift]?x.shift:'Day Shift';
  if(!targetId||!location)return res.status(400).json({error:'Select reliever and location'});
  get('SELECT * FROM staff WHERE staff_id=? AND role IN ("officer","supervisor","guard")',[targetId],(err,s)=>{
    if(err)return res.status(500).json({error:err.message});
    if(!s)return res.status(404).json({error:'Reliever Officer/Supervisor/Guard not found'});
    if(!s.is_reliever)return res.status(403).json({error:'Selected member is not marked as Reliever'});
    const now=new Date(), date=getLocalDate(now), time=getLocalTime(now), iso=now.toISOString();
    const scheduledCheckoutAt=getAttendancePolicyWindow(now,SHIFT_SCHEDULES[shift].start,SHIFT_SCHEDULES[shift].end).auto_checkout_at;
    get('SELECT id FROM attendance WHERE staff_id=? AND date=? ORDER BY id DESC LIMIT 1',[targetId,date],(ae,existing)=>{
      if(ae)return res.status(500).json({error:ae.message});
      if(existing)return res.status(409).json({error:'Reliever already has attendance today'});
      db.run("UPDATE staff SET location_code=? WHERE id=? AND role!='guard'",[location,s.id],(ue)=>{
        if(ue)return res.status(500).json({error:ue.message});
        uploadPhoto(String(x.photo||''),{staffId:s.staff_id,category:'attendance-check-in',recordId:date}).then(photoAsset=>{
          db.run('INSERT INTO attendance(staff_id,name,date,photo,location,duty_location_code,shift,check_in,check_in_at,scheduled_checkout_at,attendance_status,attendance_shift_key) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
            [s.staff_id,s.name,date,photoAsset.value,location,location,shift,time,iso,scheduledCheckoutAt,'Present - Reliever Check-In',attendanceShiftClaimKey(s.staff_id,date,shift)],function(insertError){
              if(insertError)return removePhoto(photoAsset.value).catch(cleanupError=>
                console.error('Reliever check-in photo cleanup failed:',cleanupError.message))
                .finally(()=>res.status(insertError.code==='SQLITE_CONSTRAINT'?409:500).json({error:insertError.code==='SQLITE_CONSTRAINT'?'This shift already has attendance today':insertError.message}));
              const attendanceId=this.lastID;
              recordStoredPhoto('attendance',attendanceId,'photo',photoAsset).then(()=>{
                audit(req.user,'RELIEVER_CHECKIN',s.staff_id,`${shift}; location=${location}`);
                res.status(201).json({id:attendanceId,message:'Reliever check-in saved'});
              }).catch(metadataError=>db.run('DELETE FROM attendance WHERE id=?',[attendanceId],deleteError=>{
                if(deleteError)console.error(`Reliever attendance ${attendanceId} rollback failed:`,deleteError.message);
                removePhoto(photoAsset.value).catch(cleanupError=>
                  console.error('Reliever check-in photo cleanup failed:',cleanupError.message))
                  .finally(()=>res.status(500).json({error:metadataError.message}));
              }));
            });
        }).catch(uploadError=>{
          console.error(`Reliever check-in photo upload failed for staff ${s.staff_id}:`,uploadError.message);
          res.status(uploadError.status||502).json({error:uploadError.message||'Reliever check-in photo could not be uploaded'});
        });
      });
    });
  });
});

// TEAM ATTENDANCE - Supervisor sees only guards assigned to them; Field Officer sees assigned supervisors/guards.
app.get('/api/team-attendance',auth,roles('field_officer','officer','supervisor'),(req,res)=>{
  const parent=req.user.staff_id;
  applyDueGuardAssignments(error=>{
    if(error)return res.status(500).json({error:error.message});
    const locationForAttendance=`COALESCE(a.duty_location_code,
      (SELECT h.to_location_code FROM guard_assignment_history h WHERE h.guard_id=a.staff_id
        AND h.assignment_type='PERMANENT' AND h.effective_date<=a.date ORDER BY h.effective_date DESC,h.id DESC LIMIT 1),
      (SELECT h.from_location_code FROM guard_assignment_history h WHERE h.guard_id=a.staff_id
        AND h.assignment_type='PERMANENT' ORDER BY h.effective_date,h.id LIMIT 1),s.location_code)`;
    if(req.user.role==='supervisor'){
      const responsibility=`COALESCE(
        (SELECT h.to_supervisor_id FROM guard_assignment_history h WHERE h.guard_id=a.staff_id
          AND h.assignment_type='PERMANENT' AND h.effective_date<=a.date ORDER BY h.effective_date DESC,h.id DESC LIMIT 1),
        (SELECT h.from_supervisor_id FROM guard_assignment_history h WHERE h.guard_id=a.staff_id
          AND h.assignment_type='PERMANENT' ORDER BY h.effective_date,h.id LIMIT 1),s.parent_id)=?`;
      return db.all(`SELECT a.*,s.role,${locationForAttendance} AS staff_location_code,
        s.parent_id,s.reliever_parent_id FROM attendance a JOIN staff s ON s.staff_id=a.staff_id
        WHERE s.role='guard' AND (${responsibility} OR EXISTS(
          SELECT 1 FROM guard_assignment_history t WHERE t.guard_id=a.staff_id
          AND t.assignment_type='TEMPORARY' AND t.to_supervisor_id=?
          AND t.effective_date<=a.date AND t.end_date>=a.date))
        ORDER BY a.date DESC,a.id DESC`,[parent,parent],(queryError,rows)=>{
          if(queryError)return res.status(500).json({error:queryError.message});
          signPhotoFields(rows||[],['photo','check_out_photo'])
            .then(signedRows=>res.json(signedRows))
            .catch(photoError=>res.status(500).json({error:photoError.message}));
        });
    }
    const condition=req.user.role==='officer'
      ? `((s.role='supervisor' AND (s.parent_id=? OR s.reliever_parent_id=?)) OR (s.role='guard' AND (s.parent_id IN (SELECT staff_id FROM staff WHERE parent_id=?) OR s.reliever_parent_id IN (SELECT staff_id FROM staff WHERE parent_id=?))))`
      : `(s.location_code IN (SELECT location_code FROM location_assignments WHERE staff_id=?)) AND s.role IN ('officer','supervisor','guard')`;
    const params=req.user.role==='officer'?[parent,parent,parent,parent]:[parent];
    db.all(`SELECT a.*,s.role,${locationForAttendance} AS staff_location_code,s.parent_id,s.reliever_parent_id
      FROM attendance a JOIN staff s ON s.staff_id=a.staff_id WHERE ${condition}
      ORDER BY a.date DESC,a.id DESC`,params,(queryError,rows)=>{
        if(queryError)return res.status(500).json({error:queryError.message});
        signPhotoFields(rows||[],['photo','check_out_photo'])
          .then(signedRows=>res.json(signedRows))
          .catch(photoError=>res.status(500).json({error:photoError.message}));
      });
  });
});


// =====================================================
// TASK MANAGEMENT - only Master Admin and Admin can create/assign tasks
// Master Admin -> Admin/Field Officer/Officer/Supervisor/Guard
// Admin -> Field Officer/Officer/Supervisor/Guard
// All roles can view their assigned tasks and submit progress/reports.
// Multiple IDs can be assigned in one request; the backend creates one task
// record per assignee so every staff member has an independent status/report.
// =====================================================
const TASK_TARGETS = {
  master_admin:['admin','field_officer','officer','supervisor','guard'],
  admin:['field_officer','officer','supervisor','guard'],
  field_officer:[],
  officer:[],
  supervisor:[],
  guard:[]
};
function canAssignTask(from,to){ return (TASK_TARGETS[from]||[]).includes(to); }

app.get('/api/tasks',auth,(req,res)=>{
  const base=`SELECT t.*,s.name AS assignee_name,c.name AS creator_name
             FROM tasks t
             LEFT JOIN staff s ON s.staff_id=t.assigned_to
             LEFT JOIN staff c ON c.staff_id=t.created_by`;
  if(req.user.role==='master_admin') return all(base+' ORDER BY t.id DESC',[],res);
  all(base+' WHERE t.assigned_to=? OR t.created_by=? ORDER BY t.id DESC',[req.user.staff_id,req.user.staff_id],res);
});

app.post('/api/tasks',auth,roles('admin','master_admin'),(req,res)=>{
  const x=req.body||{};
  const values=[];
  const addValue=v=>{
    if(v===undefined||v===null)return;
    if(Array.isArray(v)) v.forEach(addValue);
    else String(v).split(',').map(z=>z.trim()).filter(Boolean).forEach(z=>values.push(z));
  };
  addValue(x.assigned_to);
  addValue(x.task_ids);
  const assigned=[...new Map(values.map(v=>[v.toLowerCase(),v])).values()];
  if(!x.title||!assigned.length)return res.status(400).json({error:'Task title and at least one assignee ID/member are required'});
  const priority=['Low','Normal','High','Urgent'].includes(x.priority)?x.priority:'Normal';
  const created=[];

  function resolveStaff(target,cb){
    get('SELECT staff_id,name,role,status FROM staff WHERE LOWER(TRIM(staff_id))=LOWER(TRIM(?)) LIMIT 1',[target],(e,s)=>{
      if(e)return cb(e);
      if(s)return cb(null,s);
      if(/^\d+$/.test(target)){
        return get('SELECT staff_id,name,role,status FROM staff WHERE id=? LIMIT 1',[Number(target)],(e2,s2)=>cb(e2,s2||null));
      }
      cb(null,null);
    });
  }

  function createNext(i){
    if(i>=assigned.length){
      return res.status(201).json({message:`${created.length} task(s) assigned successfully`,count:created.length,created});
    }
    const target=assigned[i];
    resolveStaff(target,(e,s)=>{
      if(e)return res.status(500).json({error:e.message});
      if(!s)return res.status(404).json({error:`Assignee not found: ${target}`});
      if(s.status==='suspended')return res.status(403).json({error:`Cannot assign a task to suspended member: ${s.staff_id}`});
      if(!canAssignTask(req.user.role,s.role))return res.status(403).json({error:`${labelRole(req.user.role)} cannot assign tasks to ${labelRole(s.role)} (${s.staff_id})`});
      run(`INSERT INTO tasks(title,description,priority,created_by,created_by_role,assigned_to,assigned_role,due_at,status,created_at)
           VALUES(?,?,?,?,?,?,?,?,'Pending',?)`,
        [String(x.title).trim(),String(x.description||'').trim(),priority,req.user.staff_id,req.user.role,s.staff_id,s.role,x.due_at||'',new Date().toISOString()],
        res,row=>{
          created.push({id:row.lastID,assigned_to:s.staff_id,assigned_role:s.role,name:s.name});
          audit(req.user,'TASK_CREATED',s.staff_id,`${x.title}; priority=${priority}`);
          createNext(i+1);
        });
    });
  }
  createNext(0);
});
// =====================================================
// SECTION: FUNCTION labelRole
// =====================================================
function labelRole(r){return ({master_admin:'Master Admin',admin:'Admin',field_officer:'Field Officer',officer:'Officer',supervisor:'Supervisor',guard:'Guard'}[r]||r)}
// END SECTION: FUNCTION labelRole

// =====================================================
// SECTION: FUNCTION taskAccess
// =====================================================
function taskAccess(task,user){
  return task && (task.assigned_to===user.staff_id || task.created_by===user.staff_id);
}
// END SECTION: FUNCTION taskAccess

app.put('/api/tasks/:id/start',auth,(req,res)=>{
  get('SELECT * FROM tasks WHERE id=?',[req.params.id],(e,t)=>{
    if(e)return res.status(500).json({error:e.message}); if(!t)return res.status(404).json({error:'Task not found'});
    if(t.assigned_to!==req.user.staff_id)return res.status(403).json({error:'Only the assigned member can start this task'});
    if(t.status==='Completed')return res.status(409).json({error:'Completed task cannot be started again'});
    const now=new Date().toISOString();
    run("UPDATE tasks SET status='Started',started_at=?,last_update=? WHERE id=?",[now,'Task started',t.id],res,()=>{
      run("INSERT INTO task_updates(task_id,staff_id,staff_name,update_text,status,created_at) VALUES(?,?,?,?,?,?)",[t.id,req.user.staff_id,req.user.name,'Task started','Started',now],res,()=>{
        audit(req.user,'TASK_STARTED',t.id,t.title);res.json({message:'Task started',started_at:now});
      });
    });
  });
});
app.post('/api/tasks/:id/update',auth,(req,res)=>{
  const text=String(req.body?.update_text||'').trim();
  if(!text)return res.status(400).json({error:'Task update is required'});
  get('SELECT * FROM tasks WHERE id=?',[req.params.id],(e,t)=>{
    if(e)return res.status(500).json({error:e.message}); if(!t)return res.status(404).json({error:'Task not found'});
    if(!taskAccess(t,req.user))return res.status(403).json({error:'You cannot update this task'});
    if(t.status==='Completed')return res.status(409).json({error:'Completed task cannot be updated'});
    const now=new Date().toISOString(), newStatus=req.body?.status==='Started'?'Started':(t.status==='Pending'?'Started':t.status);
    run("UPDATE tasks SET status=?,last_update=? WHERE id=?",[newStatus,text,t.id],res,()=>{
      run("INSERT INTO task_updates(task_id,staff_id,staff_name,update_text,status,created_at) VALUES(?,?,?,?,?,?)",[t.id,req.user.staff_id,req.user.name,text,newStatus,now],res,()=>{
        audit(req.user,'TASK_UPDATED',t.id,text);res.json({message:'Task update saved',status:newStatus});
      });
    });
  });
});
app.post('/api/tasks/:id/complete',auth,(req,res)=>{
  const x=req.body||{};
  const summary=String(x.report_summary||'').trim();
  const timeSummary=String(x.report_time_summary||'').trim();
  const result=String(x.report_result||'').trim();
  if(!summary||!timeSummary||!result)return res.status(400).json({error:'Report Summary, Time Summary and Result are required'});
  get('SELECT * FROM tasks WHERE id=?',[req.params.id],(e,t)=>{
    if(e)return res.status(500).json({error:e.message}); if(!t)return res.status(404).json({error:'Task not found'});
    if(t.assigned_to!==req.user.staff_id)return res.status(403).json({error:'Only the assigned member can complete this task'});
    if(t.status==='Completed')return res.status(409).json({error:'Task is already completed'});
    const now=new Date().toISOString();
    run(`UPDATE tasks SET status='Completed',completed_at=?,last_update=?,report_summary=?,report_time_summary=?,report_result=?,report_issues=?,report_next_action=? WHERE id=?`,
      [now,'Task completed and report submitted',summary,timeSummary,result,String(x.report_issues||'').trim(),String(x.report_next_action||'').trim(),t.id],res,()=>{
        run("INSERT INTO task_updates(task_id,staff_id,staff_name,update_text,status,created_at) VALUES(?,?,?,?,?,?)",[t.id,req.user.staff_id,req.user.name,'Task completed and report submitted','Completed',now],res,()=>{
          audit(req.user,'TASK_COMPLETED',t.id,summary);res.json({message:'Task completed and report submitted',completed_at:now});
        });
      });
  });
});
app.get('/api/tasks/:id/updates',auth,(req,res)=>{
  get('SELECT * FROM tasks WHERE id=?',[req.params.id],(e,t)=>{
    if(e)return res.status(500).json({error:e.message}); if(!taskAccess(t,req.user))return res.status(403).json({error:'Access denied'});
    all('SELECT * FROM task_updates WHERE task_id=? ORDER BY id DESC',[req.params.id],res);
  });
});
app.get('/api/task-targets',auth,(req,res)=>{
  const targets=TASK_TARGETS[req.user.role]||[];
  if(!targets.length)return res.json([]);
  all(`SELECT id,name,staff_id,role,location_code,status FROM staff WHERE role IN (${targets.map(()=>'?').join(',')}) AND status='active' ORDER BY role,name`,targets,res);
});


// Temporary ID suspension - Admin, Master Admin, or assigned-location Field Officer.
app.put('/api/staff/:id/suspend',auth,roles('admin','master_admin','field_officer'),(req,res)=>{
  const hours=Number(req.body?.hours); const reason=String(req.body?.reason||'Admin suspension').trim();
  if(!Number.isFinite(hours)||hours<=0||hours>720) return res.status(400).json({error:'Suspension must be 1-720 hours'});
  getStaffInManagerScope(req.params.id,req.user,
    req.user.role==='field_officer'?['supervisor','guard']:['field_officer','officer','supervisor','guard'],
    (err,s,scopeError)=>{
    if(err)return res.status(500).json({error:err.message});
    if(!s)return res.status(scopeError==='Staff member not found'?404:403).json({error:scopeError});
    const until=new Date(Date.now()+hours*3600000).toISOString();
    run("UPDATE staff SET status='suspended',suspended_until=?,suspension_reason=? WHERE id=?",[until,reason,s.id],res,()=>{
      run('INSERT INTO suspension_notifications(staff_id,staff_name,staff_role,reason,suspended_until,created_at) VALUES(?,?,?,?,?,?)',[s.staff_id,s.name,s.role,reason,until,new Date().toISOString()],res,row=>{audit(req.user,'ID_SUSPENDED',s.staff_id,`${reason}; until ${until}`);res.json({message:'ID suspended',notification_id:row.lastID,suspended_until:until});});
    });
  });
});
app.put('/api/staff/:id/activate',auth,roles('admin','master_admin'),(req,res)=>run("UPDATE staff SET status='active',suspended_until=NULL,suspension_reason=NULL WHERE id=?",[req.params.id],res,()=>res.json({message:'Staff activated'})));
app.get('/api/suspension-notifications',auth,roles('admin','master_admin'),(req,res)=>all('SELECT * FROM suspension_notifications ORDER BY id DESC LIMIT 100',[],res));

// =====================================================
// HOURLY POINT UPDATE
// Guard + Supervisor submit a live photo + GPS during selected attendance shifts.
// Demo submissions use isolated tables and never write production attendance/payroll.
// =====================================================
// =====================================================
// SECTION: FUNCTION pointShiftFromAttendance
// =====================================================
function pointShiftFromAttendance(row){ return row?.shift==='Night Shift' ? 'Night Shift' : (row?.shift||''); }
// END SECTION: FUNCTION pointShiftFromAttendance

// =====================================================
// SECTION: FUNCTION pointStatusForStaff
// =====================================================
function pointStatusForStaff(staffId, cb, suppliedSettings=null){
  const withSettings=settings=>{
  get(`SELECT a.*,s.role,s.name,COALESCE(a.duty_location_code,s.location_code) AS location_code FROM attendance a JOIN staff s ON s.staff_id=a.staff_id
       WHERE a.staff_id=? AND a.check_out IS NULL ORDER BY a.id DESC LIMIT 1`,[staffId],(e,att)=>{
    if(e)return cb(e);
    if(!att)return cb(null,{
      required:false,
      reason:'Point Update is available during an active selected attendance shift.'
    });
    const calculateStatus=activeSettings=>{
    const now=new Date();
    const checkInValue=att.check_in_at||`${att.date}T${att.check_in||'00:00:00'}`;
    const checkIn=new Date(checkInValue);
    if(!Number.isFinite(checkIn.getTime()))return cb(new Error(`Invalid attendance check-in timestamp for ${staffId}`));
    const shiftEnd=getAttendanceCheckoutDeadline(att)||new Date(checkIn.getTime()+(Number(att.duty_hours)||12)*3600000);
    const shiftActive=now>=checkIn&&now<shiftEnd;
    get(`SELECT captured_at FROM point_updates WHERE staff_id=? AND attendance_id=? ORDER BY id DESC LIMIT 1`,[staffId,att.id],(pe,last)=>{
      if(pe)return cb(pe);
      const base=last?.captured_at||checkIn.toISOString();
      const dueAt=new Date(new Date(base).getTime()+Number(activeSettings.interval_minutes)*60000);
      const missedAt=new Date(dueAt.getTime()+Number(activeSettings.grace_minutes)*60000);
      const minutesSince=Math.max(0,Math.floor((now-new Date(base))/60000));
      get(`SELECT l.name AS location_name FROM locations l WHERE l.code=? LIMIT 1`,[att.location_code||''],(locationError,location)=>{
        if(locationError)return cb(locationError);
        cb(null,{
          required:true,attendance_id:att.id,shift:att.shift,location_code:att.location_code||'',
          photo_update_enabled:activeSettings.photo_update_enabled??true,
          night_requirement_enabled:activeSettings.night_requirement_enabled??null,
          location_name:location?.location_name||'',last_at:last?.captured_at||null,
          check_in_at:att.check_in_at||att.check_in||null,due_at:dueAt.toISOString(),
          missed_at:missedAt.toISOString(),shift_start_at:checkIn.toISOString(),
          shift_end_at:shiftEnd.toISOString(),shift_active:shiftActive,
          minutes_since_last:minutesSince,due:now>=dueAt&&shiftActive,
          missed:now>=missedAt&&shiftActive,
          overdue_minutes:Math.max(0,Math.floor((now-dueAt)/60000)),
          interval_minutes:Number(activeSettings.interval_minutes),grace_minutes:Number(activeSettings.grace_minutes),
          time_zone:activeSettings.time_zone
        });
      });
    });
    };
    getPointShiftPhotoEnabled(att.location_code,att.shift,(settingError,enabled)=>{
      if(settingError)return cb(settingError);
      if(!enabled)return cb(null,{
        required:false,photo_update_enabled:false,night_requirement_enabled:false,shift:att.shift,
        attendance_id:att.id,location_code:att.location_code||'',
        shift_active:!att.check_out,reason:'Point Update is not enabled for this location and shift.'
      });
      calculateStatus({
        ...settings,interval_minutes:60,grace_minutes:5,
        photo_update_enabled:true,night_requirement_enabled:null
      });
    });
  });
  };
  if(suppliedSettings)return withSettings(suppliedSettings);
  getPointMonitoringSettings((settingsError,settings)=>{
    if(settingsError)return cb(settingsError);
    if(!settings)return cb(new Error('Point monitoring settings are unavailable'));
    withSettings(settings);
  });
}
// END SECTION: FUNCTION pointStatusForStaff

app.get('/api/point-updates/status',auth,roles('guard','supervisor'),(req,res)=>{
  pointStatusForStaff(req.user.staff_id,(error,status)=>{
    if(error)return res.status(500).json({error:error.message});
    res.json(status);
  });
});

function pointAlarmSetupResponse(callback){
  db.all(`SELECT code,name,duty_hours,active FROM locations ORDER BY name,code`,[],(locationError,locations)=>{
    if(locationError)return callback(locationError);
    db.all(`SELECT lst.location_code,st.name AS shift
      FROM location_shift_types lst JOIN shift_types st ON st.id=lst.shift_type_id
      WHERE lst.active=1 AND st.active=1 ORDER BY lst.location_code,st.name`,[],(shiftError,shiftRows)=>{
      if(shiftError)return callback(shiftError);
      db.all(`SELECT location_code,shift FROM point_update_shift_settings WHERE enabled=1`,[],(settingError,enabledRows)=>{
        if(settingError)return callback(settingError);
        const configured=new Map();
        (shiftRows||[]).forEach(row=>{
          if(!configured.has(row.location_code))configured.set(row.location_code,[]);
          configured.get(row.location_code).push(row.shift);
        });
        const enabled=new Map();
        (enabledRows||[]).forEach(row=>{
          if(!enabled.has(row.location_code))enabled.set(row.location_code,[]);
          enabled.get(row.location_code).push(row.shift);
        });
        callback(null,(locations||[]).filter(row=>Number(row.active)!==0).map(row=>({
          location_code:row.code,
          point_id:row.code,
          location_name:row.name,
          point_name:row.name,
          duty_hours:Number(row.duty_hours)||12,
          shifts:configured.get(row.code)?.length
            ?configured.get(row.code):shiftForDutyHours(row.duty_hours),
          enabled_shifts:enabled.get(row.code)||[]
        })));
      });
    });
  });
}

app.get('/api/point-update-alarm/setup',auth,roles('admin','master_admin'),(req,res)=>{
  pointAlarmSetupResponse((error,points)=>error
    ?res.status(500).json({error:error.message})
    :res.json({points}));
});

app.put('/api/point-update-alarm/setup',auth,roles('admin','master_admin'),(req,res)=>{
  const requested=req.body?.points;
  if(!Array.isArray(requested)||requested.length>500){
    return res.status(400).json({error:'points must be an array of selected points'});
  }
  pointAlarmSetupResponse((setupError,points)=>{
    if(setupError)return res.status(500).json({error:setupError.message});
    const pointsByCode=new Map(points.map(point=>[point.point_id,point]));
    const desired=new Map();
    for(const entry of requested){
      const code=String(entry?.location_code||'').trim();
      const point=pointsByCode.get(code);
      if(!point)return res.status(400).json({error:`Select a valid active Point ID: ${code||'(empty)'}`});
      if(desired.has(code))return res.status(400).json({error:`Point ${code} was selected more than once`});
      if(!Array.isArray(entry.shifts))return res.status(400).json({error:`Shifts must be selected for Point ${code}`});
      for(const value of entry.shifts){
        const shift=String(value||'').trim();
        if(!point.shifts.includes(shift)){
          return res.status(400).json({error:`${shift||'A shift'} is not configured for Point ${code}`});
        }
        const key=`${code}\u0000${shift}`;
        if(desired.has(key))return res.status(400).json({error:`${shift} was selected more than once for Point ${code}`});
        desired.set(key,{location_code:code,shift});
      }
    }
    const changedAt=new Date().toISOString();
    db.run('BEGIN IMMEDIATE',beginError=>{
      if(beginError)return res.status(500).json({error:beginError.message});
      db.all(`SELECT location_code,shift,enabled FROM point_update_shift_settings`,[],(readError,existingRows)=>{
        if(readError)return db.run('ROLLBACK',()=>res.status(500).json({error:readError.message}));
        const existing=new Map((existingRows||[]).map(row=>[
          `${row.location_code}\u0000${row.shift}`,Number(row.enabled)===1
        ]));
        const allKeys=new Set([...existing.keys(),...desired.keys()]);
        const updates=[...allKeys].filter(key=>existing.get(key)!==desired.has(key));
        let index=0;
        const next=()=>{
          if(index>=updates.length){
            return db.run('COMMIT',commitError=>{
              if(commitError)return db.run('ROLLBACK',()=>res.status(500).json({error:commitError.message}));
              audit(req.user,'POINT_UPDATE_ALARM_SETUP_SAVED','all-locations',
                `${desired.size} location/shift combination(s) enabled`);
              pointAlarmSetupResponse((responseError,savedPoints)=>responseError
                ?res.status(500).json({error:responseError.message})
                :res.json({message:'Point Update Alarm Setup saved.',points:savedPoints}));
            });
          }
          const key=updates[index++];
          const pair=desired.get(key)||{
            location_code:key.split('\u0000')[0],shift:key.split('\u0000')[1]
          };
          const enabled=desired.has(key)?1:0;
          const wasEnabled=existing.get(key)?1:0;
          db.run(`INSERT INTO point_update_shift_settings(location_code,shift,enabled,updated_by,updated_at)
            VALUES(?,?,?,?,?) ON CONFLICT(location_code,shift) DO UPDATE SET
            enabled=excluded.enabled,updated_by=excluded.updated_by,updated_at=excluded.updated_at`,
          [pair.location_code,pair.shift,enabled,req.user.staff_id,changedAt],writeError=>{
            if(writeError)return db.run('ROLLBACK',()=>res.status(500).json({error:writeError.message}));
            db.run(`INSERT INTO point_update_shift_setting_history
              (location_code,shift,previous_enabled,enabled,changed_by,changed_at)
              VALUES(?,?,?,?,?,?)`,
            [pair.location_code,pair.shift,wasEnabled,enabled,req.user.staff_id,changedAt],historyError=>{
              if(historyError)return db.run('ROLLBACK',()=>res.status(500).json({error:historyError.message}));
              if(enabled)return next();
              db.run(`UPDATE point_update_alerts SET status='DISABLED',completed_at=?,updated_at=?
                WHERE location_code=? AND status IN ('ACTIVE','ACKNOWLEDGED') AND attendance_id IN (
                  SELECT a.id FROM attendance a JOIN staff s ON s.staff_id=a.staff_id
                  WHERE a.check_out IS NULL AND a.shift=?
                    AND COALESCE(a.duty_location_code,s.location_code)=?
                )`,[changedAt,changedAt,pair.location_code,pair.shift,pair.location_code],alertError=>{
                if(alertError)return db.run('ROLLBACK',()=>res.status(500).json({error:alertError.message}));
                next();
              });
            });
          });
        };
        next();
      });
    });
  });
});

app.post('/api/point-updates',auth,roles('guard','supervisor'),(req,res)=>{
  const photo=String(req.body?.photo||'');
  const location=String(req.body?.location||'').trim();
  const status=String(req.body?.status||'ALL OK').trim();
  const uploadId=String(req.body?.upload_id||'').trim();
  if(uploadId&&!/^[a-zA-Z0-9_-]{8,100}$/.test(uploadId)){
    return res.status(400).json({error:'Invalid Point Update upload identifier'});
  }
  const photoBuffer=profileImageBuffer(photo);
  if(!photoBuffer||photoBuffer.length>8*1024*1024){
    return res.status(400).json({error:'A valid captured photo is required (maximum 8 MB)'});
  }
  if(!/^-?\d+(?:\.\d+)?,\s*-?\d+(?:\.\d+)?$/.test(location)){
    return res.status(400).json({error:'A valid live GPS location is required'});
  }
  if(!status||status.length>1000){
    return res.status(400).json({error:'Point Update status is required (maximum 1000 characters)'});
  }
  get(`SELECT a.*,s.name,s.role,COALESCE(a.duty_location_code,s.location_code) AS location_code
    FROM attendance a JOIN staff s ON s.staff_id=a.staff_id
    WHERE a.staff_id=? AND a.check_out IS NULL ORDER BY a.id DESC LIMIT 1`,
  [req.user.staff_id],(attendanceError,attendance)=>{
    if(attendanceError)return res.status(500).json({error:attendanceError.message});
    if(!attendance)return res.status(409).json({error:'An active attendance shift is required'});
    if(uploadId){
      return get(`SELECT id,attendance_id,captured_at,due_at FROM point_updates
        WHERE staff_id=? AND attendance_id=? AND upload_id=? LIMIT 1`,
      [req.user.staff_id,attendance.id,uploadId],(duplicateError,existing)=>{
        if(duplicateError)return res.status(500).json({error:duplicateError.message});
        if(existing)return res.status(200).json({
          id:existing.id,attendance_id:existing.attendance_id,captured_at:existing.captured_at,
          due_at:existing.due_at,message:'Point Update photo was already saved'
        });
        savePointUpdatePhoto();
      });
    }
    savePointUpdatePhoto();
    function savePointUpdatePhoto(){
    const now=new Date();
    const shiftEnd=getAttendanceCheckoutDeadline(attendance);
    if(shiftEnd&&shiftEnd<=now)return res.status(409).json({error:'The assigned shift has ended'});
    getPointShiftPhotoEnabled(attendance.location_code,attendance.shift,(settingError,enabled)=>{
      if(settingError)return res.status(500).json({error:settingError.message});
      if(!enabled)return res.status(409).json({error:'Point Updates are disabled for this location and shift'});
      const capturedAt=now.toISOString();
      uploadPhoto(photo,{staffId:req.user.staff_id,category:'point-update',recordId:attendance.id}).then(photoAsset=>{
      db.run('BEGIN IMMEDIATE',beginError=>{
        if(beginError)return removePhoto(photoAsset.value).catch(cleanupError=>
          console.error('Point Update photo cleanup failed:',cleanupError.message))
          .finally(()=>res.status(500).json({error:beginError.message}));
        get(`SELECT id,check_out,shift FROM attendance WHERE id=? AND staff_id=?`,
          [attendance.id,req.user.staff_id],(lockedError,lockedAttendance)=>{
            if(lockedError)return db.run('ROLLBACK',()=>removePhoto(photoAsset.value).catch(cleanupError=>
              console.error('Point Update photo cleanup failed:',cleanupError.message))
              .finally(()=>res.status(500).json({error:lockedError.message})));
            if(!lockedAttendance||lockedAttendance.check_out){
              return db.run('ROLLBACK',()=>removePhoto(photoAsset.value).catch(cleanupError=>
                console.error('Point Update photo cleanup failed:',cleanupError.message))
                .finally(()=>res.status(409).json({error:'Attendance ended before the photo could be saved'})));
            }
            db.run(`INSERT INTO point_updates
              (staff_id,name,role,location_code,location,photo,shift,captured_at,date,due_at,status,attendance_id,upload_id)
              VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
            [req.user.staff_id,attendance.name,attendance.role,attendance.location_code||'',
              location,photoAsset.value,attendance.shift,capturedAt,getLocalDate(now),
              new Date(now.getTime()+60*60000).toISOString(),status,attendance.id,uploadId||null],function(insertError){
              if(insertError)return db.run('ROLLBACK',()=>removePhoto(photoAsset.value).catch(cleanupError=>
                console.error('Point Update photo cleanup failed:',cleanupError.message))
                .finally(()=>res.status(500).json({error:insertError.message})));
              const updateId=this.lastID;
              recordStoredPhoto('point_update',updateId,'photo',photoAsset).then(()=>{
                db.run(`UPDATE point_update_alerts SET status='COMPLETED',completed_at=?,last_update_at=?,updated_at=?
                  WHERE staff_id=? AND attendance_id=? AND status IN ('ACTIVE','ACKNOWLEDGED')`,
                [capturedAt,capturedAt,capturedAt,req.user.staff_id,attendance.id],alertError=>{
                  if(alertError)return db.run('ROLLBACK',()=>removePhoto(photoAsset.value).catch(cleanupError=>
                    console.error('Point Update photo cleanup failed:',cleanupError.message))
                    .finally(()=>res.status(500).json({error:alertError.message})));
                  db.run('COMMIT',commitError=>{
                    if(commitError)return db.run('ROLLBACK',()=>removePhoto(photoAsset.value).catch(cleanupError=>
                      console.error('Point Update photo cleanup failed:',cleanupError.message))
                      .finally(()=>res.status(500).json({error:commitError.message})));
                    dismissPointUpdateAlertsForAttendance(req.user.staff_id,attendance.id);
                    audit(req.user,'POINT_UPDATE_SUBMITTED',String(updateId),
                      `${attendance.location_code||''}; ${attendance.shift}; attendance=${attendance.id}`);
                    res.status(201).json({
                      id:updateId,attendance_id:attendance.id,captured_at:capturedAt,
                      due_at:new Date(now.getTime()+60*60000).toISOString(),
                      message:'Point Update photo submitted'
                    });
                  });
                });
              }).catch(metadataError=>db.run('ROLLBACK',()=>removePhoto(photoAsset.value).catch(cleanupError=>
                console.error('Point Update photo cleanup failed:',cleanupError.message))
                .finally(()=>res.status(500).json({error:metadataError.message}))));
              });
          });
      });
      }).catch(uploadError=>{
        console.error(`Point Update photo upload failed for staff ${req.user.staff_id}:`,uploadError.message);
        res.status(uploadError.status||502).json({error:uploadError.message||'Point Update photo could not be uploaded'});
      });
    });
    }
  });
});
app.get('/api/point-updates',auth,roles('admin','master_admin'),(req,res)=>{
  const role=String(req.query.role||'all'), location=String(req.query.location||'all'), date=String(req.query.date||'');
  const where=[],params=[];
  if(['guard','supervisor'].includes(role)){where.push('p.role=?');params.push(role)}
  if(location!=='all'&&location){where.push('p.location_code=?');params.push(location)}
  if(date){where.push('substr(p.captured_at,1,10)=?');params.push(date)}
  let sql=`SELECT p.*,l.name AS location_name FROM point_updates p LEFT JOIN locations l ON l.code=p.location_code`;
  if(where.length)sql+=' WHERE '+where.join(' AND ');
  sql+=' ORDER BY p.captured_at DESC,p.id DESC LIMIT 1000';
  all(sql,params,res);
});

function pointUpdateSupervisorScope(dateExpression,supervisorId){
  return {
    sql:`(s.staff_id=? OR (s.role='guard' AND (
      s.parent_id=? OR s.reliever_parent_id=? OR
      COALESCE(
        (SELECT h.to_supervisor_id FROM guard_assignment_history h WHERE h.guard_id=s.staff_id
          AND h.assignment_type='PERMANENT' AND h.effective_date<=${dateExpression}
          ORDER BY h.effective_date DESC,h.id DESC LIMIT 1),
        (SELECT h.from_supervisor_id FROM guard_assignment_history h WHERE h.guard_id=s.staff_id
          AND h.assignment_type='PERMANENT' ORDER BY h.effective_date,h.id LIMIT 1),s.parent_id)=? OR
      EXISTS(SELECT 1 FROM guard_assignment_history t WHERE t.guard_id=s.staff_id
        AND t.assignment_type='TEMPORARY' AND t.to_supervisor_id=?
        AND t.effective_date<=${dateExpression} AND t.end_date>=${dateExpression})
    )))`,
    params:[supervisorId,supervisorId,supervisorId,supervisorId,supervisorId]
  };
}

app.get('/api/point-updates/history',auth,roles('guard','supervisor','admin','master_admin'),(req,res)=>{
  const filterRole=String(req.query.role||'all');
  const filterLocation=String(req.query.location||'all');
  const filterDate=String(req.query.date||'');
  const submissionsWhere=[];
  const alertWhere=["a.status IN ('ACTIVE','ACKNOWLEDGED','COMPLETED','EXPIRED')"];
  const submissionParams=[];
  const alertParams=[];
  if(['guard','supervisor'].includes(filterRole)){
    submissionsWhere.push('p.role=?');submissionParams.push(filterRole);
    alertWhere.push('s.role=?');alertParams.push(filterRole);
  }
  if(filterLocation!=='all'&&filterLocation){
    submissionsWhere.push('p.location_code=?');submissionParams.push(filterLocation);
    alertWhere.push('a.location_code=?');alertParams.push(filterLocation);
  }
  if(filterDate){
    submissionsWhere.push('substr(p.captured_at,1,10)=?');submissionParams.push(filterDate);
    alertWhere.push('substr(a.missed_at,1,10)=?');alertParams.push(filterDate);
  }
  if(req.user.role==='guard'){
    submissionsWhere.push('p.staff_id=?');submissionParams.push(req.user.staff_id);
    alertWhere.push('a.staff_id=?');alertParams.push(req.user.staff_id);
  }else if(req.user.role==='supervisor'){
    const submissionScope=pointUpdateSupervisorScope("COALESCE(att.date,substr(p.captured_at,1,10))",req.user.staff_id);
    const alertScope=pointUpdateSupervisorScope('att.date',req.user.staff_id);
    submissionsWhere.push(submissionScope.sql);
    submissionParams.push(...submissionScope.params);
    alertWhere.push(alertScope.sql);
    alertParams.push(...alertScope.params);
  }
  const submissionsSql=`SELECT p.id,'SUBMITTED' AS event_type,p.staff_id,p.name,p.role,
      p.location_code,l.name AS location_name,p.location,p.photo,p.shift,p.attendance_id,
      p.captured_at AS event_at,p.captured_at,p.status,NULL AS alert_status,NULL AS due_at
    FROM point_updates p LEFT JOIN locations l ON l.code=p.location_code
    LEFT JOIN attendance att ON att.id=p.attendance_id
    LEFT JOIN staff s ON s.staff_id=p.staff_id
    ${submissionsWhere.length?'WHERE '+submissionsWhere.join(' AND '):''}`;
  const alertsSql=`SELECT a.id,'MISSED' AS event_type,a.staff_id,s.name,s.role,
      a.location_code,COALESCE(a.location_name,l.name) AS location_name,'' AS location,
      '' AS photo,att.shift,a.attendance_id,a.missed_at AS event_at,a.missed_at AS captured_at,
      'Missed' AS status,a.status AS alert_status,a.due_at
    FROM point_update_alerts a JOIN staff s ON s.staff_id=a.staff_id
    LEFT JOIN attendance att ON att.id=a.attendance_id
    LEFT JOIN locations l ON l.code=a.location_code
    ${alertWhere.length?'WHERE '+alertWhere.join(' AND '):''}`;
  const sql=`SELECT * FROM (${submissionsSql} UNION ALL ${alertsSql})
    ORDER BY event_at DESC,id DESC LIMIT 1000`;
  db.all(sql,[...submissionParams,...alertParams],(error,rows)=>{
    if(error)return res.status(500).json({error:error.message});
    signPhotoFields(rows||[],['photo']).then(history=>res.json({history}))
      .catch(signError=>res.status(500).json({error:signError.message}));
  });
});

app.get('/api/point-updates/team-status',auth,roles('supervisor','admin','master_admin'),(req,res)=>{
  const activeDate=getLocalDate(new Date());
  const supervisorScope=pointUpdateSupervisorScope('a.date',req.user.staff_id);
  const scopeWhere=req.user.role==='supervisor'?`AND ${supervisorScope.sql}`:'';
  const scopeParams=req.user.role==='supervisor'?supervisorScope.params:[];
  db.all(`SELECT a.id AS attendance_id,a.staff_id,s.name,s.role,a.shift,a.date,
      COALESCE(a.duty_location_code,s.location_code) AS location_code
    FROM attendance a JOIN staff s ON s.staff_id=a.staff_id
    WHERE a.check_out IS NULL AND s.role IN ('guard','supervisor')
      AND EXISTS(SELECT 1 FROM point_update_shift_settings ps
        WHERE ps.location_code=COALESCE(a.duty_location_code,s.location_code)
          AND ps.shift=a.shift AND ps.enabled=1)
      ${scopeWhere}
    ORDER BY a.date DESC,a.id DESC`,scopeParams,(error,guards)=>{
      if(error)return res.status(500).json({error:error.message});
      const statuses=[];
      let index=0;
      const next=()=>{
        if(index>=guards.length)return res.json({date:activeDate,rows:statuses});
        const guard=guards[index++];
        pointStatusForStaff(guard.staff_id,(statusError,status)=>{
          if(statusError)return res.status(500).json({error:statusError.message});
          if(status?.required&&status.shift_active){
            statuses.push({...guard,...status,monitoring_status:status.missed?'MISSED':status.due?'OVERDUE':'PENDING'});
          }
          next();
        });
      };
      next();
    });
});

app.use('/api/point-monitoring',auth,(req,res)=>
  res.status(410).json({error:'Legacy point monitoring and demo alarms are retired. Configure schedules in Point Update & Alarm Management.'}));

app.get('/api/point-monitoring/settings',auth,roles('admin','master_admin'),(req,res)=>{
  getPointMonitoringSettings((error,settings)=>error?res.status(500).json({error:error.message}):res.json(settings));
});

app.get('/api/point-monitoring/night-hourly/settings',auth,roles('admin','master_admin'),(req,res)=>{
  db.all(`SELECT l.code AS location_code,l.name AS location_name,l.active,
      COALESCE(s.enabled,1) AS enabled,s.updated_by,s.updated_at,
      u.name AS updated_by_name
    FROM locations l LEFT JOIN night_hourly_photo_settings s ON s.location_code=l.code
    LEFT JOIN staff u ON u.staff_id=s.updated_by
    ORDER BY l.name,l.code`,[],(error,rows)=>error?res.status(500).json({error:error.message}):res.json(rows));
});

app.get('/api/point-monitoring/night-hourly/history',auth,roles('admin','master_admin'),(req,res)=>{
  all(`SELECT h.*,l.name AS location_name,s.name AS changed_by_name
    FROM night_hourly_photo_setting_history h
    LEFT JOIN locations l ON l.code=h.location_code
    LEFT JOIN staff s ON s.staff_id=h.changed_by
    ORDER BY h.id DESC LIMIT 1000`,[],res);
});

app.put('/api/point-monitoring/night-hourly/settings/:location_code',auth,roles('admin','master_admin'),(req,res)=>{
  const locationCode=String(req.params.location_code||'').trim();
  const input=req.body||{};
  if(input.enabled!==true&&input.enabled!==false&&input.enabled!==0&&input.enabled!==1){
    return res.status(400).json({error:'enabled must be a boolean or 0/1'});
  }
  const enabled=input.enabled===true||input.enabled===1?1:0;
  get('SELECT code FROM locations WHERE code=?',[locationCode],(locationError,location)=>{
    if(locationError)return res.status(500).json({error:locationError.message});
    if(!location)return res.status(404).json({error:'Location not found'});
    getNightHourlyPhotoEnabled(locationCode,(settingError,wasEnabled)=>{
      if(settingError)return res.status(500).json({error:settingError.message});
      if(Number(wasEnabled)===enabled)return res.json({location_code:locationCode,enabled,changed:false});
      const changedAt=new Date().toISOString();
      db.run('BEGIN IMMEDIATE',beginError=>{
        if(beginError)return res.status(500).json({error:beginError.message});
        db.run(`INSERT INTO night_hourly_photo_settings(location_code,enabled,updated_by,updated_at)
          VALUES(?,?,?,?) ON CONFLICT(location_code) DO UPDATE SET
          enabled=excluded.enabled,updated_by=excluded.updated_by,updated_at=excluded.updated_at`,
        [locationCode,enabled,req.user.staff_id,changedAt],settingWriteError=>{
          if(settingWriteError)return db.run('ROLLBACK',()=>res.status(500).json({error:settingWriteError.message}));
          db.run(`INSERT INTO night_hourly_photo_setting_history
            (location_code,previous_enabled,enabled,changed_by,changed_at)
            VALUES(?,?,?,?,?)`,[locationCode,wasEnabled?1:0,enabled,req.user.staff_id,changedAt],historyError=>{
            if(historyError)return db.run('ROLLBACK',()=>res.status(500).json({error:historyError.message}));
            const alertSql=enabled
              ? `UPDATE point_update_alerts SET status='ACTIVE',completed_at=NULL,updated_at=?
                 WHERE location_code=? AND status='DISABLED' AND attendance_id IN
                 (SELECT id FROM attendance WHERE check_out IS NULL AND shift IN ('Night Shift','Night Shift 8H'))`
              : `UPDATE point_update_alerts SET status='DISABLED',completed_at=?,updated_at=?
                 WHERE location_code=? AND status IN ('ACTIVE','ACKNOWLEDGED') AND attendance_id IN
                 (SELECT id FROM attendance WHERE check_out IS NULL AND shift IN ('Night Shift','Night Shift 8H'))`;
            const alertParams=enabled?[changedAt,locationCode]:[changedAt,changedAt,locationCode];
            db.run(alertSql,alertParams,alertError=>{
              if(alertError)return db.run('ROLLBACK',()=>res.status(500).json({error:alertError.message}));
              db.run('COMMIT',commitError=>{
                if(commitError)return res.status(500).json({error:commitError.message});
                audit(req.user,'NIGHT_HOURLY_PHOTO_SETTING_CHANGED',locationCode,
                  `${wasEnabled?'ON':'OFF'} -> ${enabled?'ON':'OFF'}`);
                res.json({location_code:locationCode,enabled,changed:true,updated_by:req.user.staff_id,updated_at:changedAt});
              });
            });
          });
        });
      });
    });
  });
});

app.get('/api/point-monitoring/shift-photo/settings',auth,roles('admin','master_admin'),(req,res)=>{
  db.all(`SELECT choices.location_code,choices.location_name,choices.active,choices.duty_hours,choices.shift,
      COALESCE(photo.enabled,
        CASE WHEN choices.shift IN ('Night Shift','Night Shift 8H')
          THEN COALESCE(legacy.enabled,1) ELSE 1 END) AS enabled,
      COALESCE(photo.updated_by,legacy.updated_by) AS updated_by,
      COALESCE(photo.updated_at,legacy.updated_at) AS updated_at,
      COALESCE(photo_user.name,legacy_user.name) AS updated_by_name
    FROM (
      SELECT l.code AS location_code,l.name AS location_name,l.active,l.duty_hours,'Morning Shift' AS shift
        FROM locations l WHERE l.duty_hours=8
      UNION ALL
      SELECT l.code,l.name,l.active,l.duty_hours,'Evening Shift'
        FROM locations l WHERE l.duty_hours=8
      UNION ALL
      SELECT l.code,l.name,l.active,l.duty_hours,'Night Shift 8H'
        FROM locations l WHERE l.duty_hours=8
      UNION ALL
      SELECT l.code,l.name,l.active,l.duty_hours,'Day Shift'
        FROM locations l WHERE l.duty_hours<>8
      UNION ALL
      SELECT l.code,l.name,l.active,l.duty_hours,'Night Shift'
        FROM locations l WHERE l.duty_hours<>8
    ) choices
    LEFT JOIN point_update_shift_settings photo
      ON photo.location_code=choices.location_code AND photo.shift=choices.shift
    LEFT JOIN night_hourly_photo_settings legacy ON legacy.location_code=choices.location_code
    LEFT JOIN staff photo_user ON photo_user.staff_id=photo.updated_by
    LEFT JOIN staff legacy_user ON legacy_user.staff_id=legacy.updated_by
    ORDER BY choices.location_name,choices.location_code,choices.shift`,[],(error,rows)=>
      error?res.status(500).json({error:error.message}):res.json(rows));
});

app.get('/api/point-monitoring/shift-photo/history',auth,roles('admin','master_admin'),(req,res)=>{
  db.all(`SELECT h.id,h.location_code,h.shift,h.previous_enabled,h.enabled,h.changed_by,h.changed_at,
      l.name AS location_name,s.name AS changed_by_name
    FROM point_update_shift_setting_history h
    LEFT JOIN locations l ON l.code=h.location_code
    LEFT JOIN staff s ON s.staff_id=h.changed_by
    UNION ALL
    SELECT h.id,h.location_code,'Night Shift' AS shift,h.previous_enabled,h.enabled,h.changed_by,h.changed_at,
      l.name AS location_name,s.name AS changed_by_name
    FROM night_hourly_photo_setting_history h
    LEFT JOIN locations l ON l.code=h.location_code
    LEFT JOIN staff s ON s.staff_id=h.changed_by
    ORDER BY changed_at DESC LIMIT 100`,[],(error,rows)=>
      error?res.status(500).json({error:error.message}):res.json(rows));
});

app.put('/api/point-monitoring/shift-photo/settings/:location_code/:shift',auth,roles('admin','master_admin'),(req,res)=>{
  const locationCode=String(req.params.location_code||'').trim();
  const shift=String(req.params.shift||'').trim();
  const input=req.body||{};
  if(input.enabled!==true&&input.enabled!==false&&input.enabled!==0&&input.enabled!==1){
    return res.status(400).json({error:'enabled must be a boolean or 0/1'});
  }
  const enabled=input.enabled===true||input.enabled===1?1:0;
  get('SELECT code,duty_hours FROM locations WHERE code=?',[locationCode],(locationError,location)=>{
    if(locationError)return res.status(500).json({error:locationError.message});
    if(!location)return res.status(404).json({error:'Location not found'});
    if(!shiftForDutyHours(location.duty_hours).includes(shift)){
      return res.status(400).json({error:'Select a shift that matches this Location duty type'});
    }
    get('SELECT enabled FROM point_update_shift_settings WHERE location_code=? AND shift=?',
      [locationCode,shift],(settingError,setting)=>{
        if(settingError)return res.status(500).json({error:settingError.message});
        const checkLegacy=callback=>{
          if(setting)return callback(null,Number(setting.enabled)===1);
          if(isNightDutyShift(shift))return getNightHourlyPhotoEnabled(locationCode,callback);
          callback(null,true);
        };
        checkLegacy((currentError,wasEnabled)=>{
          if(currentError)return res.status(500).json({error:currentError.message});
          if(Number(wasEnabled)===enabled)return res.json({location_code:locationCode,shift,enabled,changed:false});
          const changedAt=new Date().toISOString();
          db.run('BEGIN IMMEDIATE',beginError=>{
            if(beginError)return res.status(500).json({error:beginError.message});
            db.run(`INSERT INTO point_update_shift_settings(location_code,shift,enabled,updated_by,updated_at)
              VALUES(?,?,?,?,?) ON CONFLICT(location_code,shift) DO UPDATE SET
              enabled=excluded.enabled,updated_by=excluded.updated_by,updated_at=excluded.updated_at`,
            [locationCode,shift,enabled,req.user.staff_id,changedAt],writeError=>{
              if(writeError)return db.run('ROLLBACK',()=>res.status(500).json({error:writeError.message}));
              db.run(`INSERT INTO point_update_shift_setting_history
                (location_code,shift,previous_enabled,enabled,changed_by,changed_at)
                VALUES(?,?,?,?,?,?)`,
              [locationCode,shift,wasEnabled?1:0,enabled,req.user.staff_id,changedAt],historyError=>{
                if(historyError)return db.run('ROLLBACK',()=>res.status(500).json({error:historyError.message}));
                const alertSql=enabled
                  ? `UPDATE point_update_alerts SET status='ACTIVE',completed_at=NULL,updated_at=?
                     WHERE location_code=? AND status='DISABLED' AND attendance_id IN
                     (SELECT id FROM attendance WHERE check_out IS NULL AND shift=?)`
                  : `UPDATE point_update_alerts SET status='DISABLED',completed_at=?,updated_at=?
                     WHERE location_code=? AND status IN ('ACTIVE','ACKNOWLEDGED') AND attendance_id IN
                     (SELECT id FROM attendance WHERE check_out IS NULL AND shift=?)`;
                const alertParams=enabled?[changedAt,locationCode,shift]:[changedAt,changedAt,locationCode,shift];
                db.run(alertSql,alertParams,alertError=>{
                  if(alertError)return db.run('ROLLBACK',()=>res.status(500).json({error:alertError.message}));
                  db.run('COMMIT',commitError=>{
                    if(commitError)return res.status(500).json({error:commitError.message});
                    audit(req.user,'POINT_SHIFT_PHOTO_SETTING_CHANGED',locationCode,
                      `${shift}: ${wasEnabled?'ON':'OFF'} -> ${enabled?'ON':'OFF'}`);
                    res.json({location_code:locationCode,shift,enabled,changed:true,
                      updated_by:req.user.staff_id,updated_at:changedAt});
                  });
                });
              });
            });
          });
        });
      });
  });
});

app.put('/api/point-monitoring/settings',auth,roles('admin','master_admin'),(req,res)=>{
  const input=req.body||{};
  const hasShiftWindow=input.shift_start!==undefined||input.shift_end!==undefined;
  const shiftStart=hasShiftWindow?String(input.shift_start||'').trim():null;
  const shiftEnd=hasShiftWindow?String(input.shift_end||'').trim():null;
  const timeZone=input.time_zone===undefined?null:String(input.time_zone||'Asia/Kolkata').trim();
  const interval=Number(input.interval_minutes);
  const grace=Number(input.grace_minutes);
  const reminder=Number(input.reminder_minutes);
  const escalation=Number(input.escalation_minutes);
  try{
    if(hasShiftWindow&&parseTimeMinutes(shiftStart)===parseTimeMinutes(shiftEnd))throw new Error('Shift start and end times must be different');
    if(timeZone)new Intl.DateTimeFormat('en-GB',{timeZone}).format(new Date());
  }catch(error){return res.status(400).json({error:error.message||'Invalid shift time or time zone'});}
  if(!Number.isInteger(interval)||interval<5||interval>720||
    !Number.isInteger(grace)||grace<0||grace>120||
    !Number.isInteger(reminder)||reminder<1||reminder>240||
    !Number.isInteger(escalation)||escalation<1||escalation>720){
    return res.status(400).json({error:'Interval 5-720 min, grace 0-120 min, reminder 1-240 min and escalation 1-720 min are required'});
  }
  const updatedAt=new Date().toISOString();
  db.run(`UPDATE point_monitoring_settings SET shift_start=COALESCE(?,shift_start),shift_end=COALESCE(?,shift_end),
    time_zone=COALESCE(?,time_zone),interval_minutes=?,
    grace_minutes=?,reminder_minutes=?,escalation_minutes=?,updated_by=?,updated_at=? WHERE id=1`,
    [shiftStart,shiftEnd,timeZone,interval,grace,reminder,escalation,req.user.staff_id,updatedAt],function(error){
      if(error)return res.status(500).json({error:error.message});
      if(!this.changes)return res.status(500).json({error:'Monitoring settings were not initialized'});
      audit(req.user,'POINT_MONITORING_SETTINGS_UPDATED','system',
        `${shiftStart}-${shiftEnd} ${timeZone}; interval ${interval}; grace ${grace}; reminder ${reminder}; escalation ${escalation}`);
      getPointMonitoringSettings((readError,settings)=>readError?res.status(500).json({error:readError.message}):res.json(settings));
    });
});

app.get('/api/point-monitoring/dashboard',auth,roles('admin','master_admin'),(req,res)=>{
  getPointMonitoringSettings((settingsError,settings)=>{
    if(settingsError)return res.status(500).json({error:settingsError.message});
    const filters=req.query||{};
    const sql=`SELECT g.staff_id,g.name,g.role,g.location_code,g.parent_id,g.reliever_parent_id,
      (SELECT s.staff_id FROM staff s WHERE s.role='supervisor' AND s.status='active'
        AND s.staff_id IN (g.parent_id,g.reliever_parent_id)
        ORDER BY CASE WHEN s.staff_id=g.parent_id THEN 0 WHEN s.staff_id=g.reliever_parent_id THEN 1 ELSE 2 END LIMIT 1) AS supervisor_id,
      (SELECT f.staff_id FROM staff f WHERE f.role IN ('field_officer','officer') AND f.status='active'
        AND (f.staff_id IN (SELECT la.staff_id FROM location_assignments la WHERE la.location_code=g.location_code)
          OR f.staff_id IN (SELECT parent_id FROM staff WHERE role='supervisor'
              AND staff_id IN (g.parent_id,g.reliever_parent_id)))
        ORDER BY CASE WHEN f.staff_id=g.parent_id THEN 0 ELSE 1 END LIMIT 1) AS field_officer_id
      FROM staff g WHERE g.role='guard' AND g.status='active' AND trim(COALESCE(g.location_code,''))<>'' ORDER BY g.location_code,g.name`;
    db.all(sql,[],(guardError,guards)=>{
      if(guardError)return res.status(500).json({error:guardError.message});
      const statuses=[];
      let index=0;
      const next=()=>{
        if(index<guards.length){
          const guard=guards[index++];
          return pointStatusForStaff(guard.staff_id,(statusError,status)=>{
            if(statusError)return res.status(500).json({error:statusError.message});
            if(status?.required&&status.shift_active)statuses.push({...guard,...status});
            next();
          },settings);
        }
        let visible=statuses;
        if(filters.location&&filters.location!=='all')visible=visible.filter(row=>row.location_code===filters.location);
        if(filters.staff_id)visible=visible.filter(row=>row.staff_id.toLowerCase().includes(String(filters.staff_id).toLowerCase()));
        if(filters.field_officer&&filters.field_officer!=='all')visible=visible.filter(row=>row.field_officer_id===filters.field_officer);
        if(filters.supervisor&&filters.supervisor!=='all')visible=visible.filter(row=>row.supervisor_id===filters.supervisor);
        if(filters.shift&&filters.shift!=='all')visible=visible.filter(row=>row.shift===filters.shift);
        const today=getLocalDate(new Date(),settings.time_zone);
        const date=String(filters.date||today);
        db.all(`SELECT a.*,s.name AS staff_name,attendance.shift AS shift FROM point_update_alerts a
          LEFT JOIN staff s ON s.staff_id=a.staff_id
          LEFT JOIN attendance ON attendance.id=a.attendance_id
          WHERE a.status IN ('ACTIVE','ACKNOWLEDGED','COMPLETED','EXPIRED')
          ORDER BY a.missed_at DESC LIMIT 1000`,[],(alertError,alerts)=>{
          if(alertError)return res.status(500).json({error:alertError.message});
          const filteredAlerts=alerts.filter(alert=>
            getLocalDate(alert.missed_at,settings.time_zone)===date&&
            (!filters.location||filters.location==='all'||alert.location_code===filters.location)&&
            (!filters.shift||filters.shift==='all'||alert.shift===filters.shift)&&
            (!filters.staff_id||alert.staff_id.toLowerCase().includes(String(filters.staff_id).toLowerCase()))
          );
          const liveAlerts=filteredAlerts.filter(alert=>['ACTIVE','ACKNOWLEDGED'].includes(alert.status));
          const updatedToday=new Set();
          db.all('SELECT staff_id,captured_at,shift FROM point_updates ORDER BY captured_at DESC',[],(updateError,updates)=>{
            if(updateError)return res.status(500).json({error:updateError.message});
            updates.forEach(update=>{if(getLocalDate(update.captured_at,settings.time_zone)===date)updatedToday.add(update.staff_id);});
            const rows=visible.map(row=>{
              const activeAlert=liveAlerts.find(alert=>alert.staff_id===row.staff_id&&Number(alert.attendance_id)===Number(row.attendance_id));
              const state=activeAlert?activeAlert.status==='ACKNOWLEDGED'?'ACKNOWLEDGED':'MISSED':
                row.due?'OVERDUE':'PENDING';
              return {...row,monitoring_status:state,updated_today:updatedToday.has(row.staff_id)};
            });
            const locations=new Set(visible.map(row=>row.location_code).filter(Boolean));
            const summary={
              active_guards:visible.length,
              assigned_locations:locations.size,
              updates_completed:rows.filter(row=>row.last_at&&!row.due).length,
              updates_pending:rows.filter(row=>row.monitoring_status==='PENDING').length,
              overdue_updates:rows.filter(row=>row.monitoring_status==='OVERDUE').length,
              missed_updates:rows.filter(row=>row.monitoring_status==='MISSED'||row.monitoring_status==='ACKNOWLEDGED').length
            };
            const lastUpdate=updates.find(update=>visible.some(row=>row.staff_id===update.staff_id&&row.shift===update.shift));
            const lastAlert=liveAlerts[0];
            const latestUpdate=lastUpdate?.captured_at||null;
            const nextDue=rows.filter(row=>row.due_at).sort((a,b)=>a.due_at.localeCompare(b.due_at))[0]?.due_at||null;
            res.json({settings,summary,rows,alerts:filteredAlerts,last_update_at:latestUpdate,
              next_update_due_at:nextDue,missed_location:lastAlert?.location_name||lastAlert?.location_code||null});
          });
        });
      };
      next();
    });
  });
});

app.post('/api/point-monitoring/alerts/:id/acknowledge',auth,(req,res)=>{
  if(!['admin','master_admin'].includes(req.user.role)){
    return res.status(403).json({error:'Only Admin or Master Admin can acknowledge alerts'});
  }
  get(`SELECT a.*,s.name AS staff_name FROM point_update_alerts a
    LEFT JOIN staff s ON s.staff_id=a.staff_id WHERE a.id=?`,[req.params.id],(error,alert)=>{
    if(error)return res.status(500).json({error:error.message});
    if(!alert)return res.status(404).json({error:'Missed Point Update alert not found'});
    acknowledgePointAlert(req,res,alert);
  });
});

function acknowledgePointAlert(req,res,alert){
  if(alert.status!=='ACTIVE')return res.status(409).json({error:`Alert is ${String(alert.status).toLowerCase()} and cannot be acknowledged`});
  const acknowledgedAt=new Date().toISOString();
  db.run(`UPDATE point_update_alerts SET status='ACKNOWLEDGED',acknowledged_by=?,acknowledged_at=?,updated_at=?
    WHERE id=? AND status='ACTIVE'`,[req.user.staff_id,acknowledgedAt,acknowledgedAt,alert.id],function(error){
    if(error)return res.status(500).json({error:error.message});
    if(!this.changes)return res.status(409).json({error:'Alert was already updated by another user'});
    audit(req.user,'POINT_UPDATE_ALERT_ACKNOWLEDGED',alert.staff_id,`Alert ${alert.id}; update remains pending`);
    res.json({ok:true,status:'ACKNOWLEDGED',acknowledged_at:acknowledgedAt,update_completed:false});
  });
}

function getAlarmHistory(filters,done){
  const actualSql=`SELECT 'PRODUCTION' AS mode,a.id,a.staff_id,COALESCE(s.name,a.staff_id) AS staff_name,
    a.location_code,COALESCE(a.location_name,l.name,a.location_code,'') AS location_name,
    a.due_at AS scheduled_update_time,p.captured_at AS actual_update_time,a.created_at AS alarm_trigger_time,
    (SELECT group_concat(DISTINCT d.recipient_id) FROM point_alert_deliveries d WHERE d.alert_id=a.id) AS alert_recipient,
    a.status AS alarm_status,a.completed_at AS resolution_time,
    (SELECT group_concat(DISTINCT la.staff_id) FROM location_assignments la
      JOIN staff f ON f.staff_id=la.staff_id AND f.status='active'
      WHERE la.location_code=a.location_code AND f.role IN ('field_officer','officer')) AS field_officer_ids
    FROM point_update_alerts a
    LEFT JOIN staff s ON s.staff_id=a.staff_id
    LEFT JOIN locations l ON l.code=a.location_code
    LEFT JOIN point_updates p ON p.staff_id=a.staff_id AND p.attendance_id=a.attendance_id AND p.due_at=a.due_at
    ORDER BY a.created_at DESC LIMIT 3000`;
  db.all(actualSql,[],(actualError,actualRows)=>{
    if(actualError)return done(actualError);
    const demoSql=`SELECT 'DEMO' AS mode,c.id,c.staff_id,c.staff_name,c.location_code,c.location_name,
      c.scheduled_at AS scheduled_update_time,u.captured_at AS actual_update_time,c.triggered_at AS alarm_trigger_time,
      (SELECT group_concat(DISTINCT d.recipient_id) FROM point_monitoring_demo_deliveries d WHERE d.cycle_id=c.id) AS alert_recipient,
      c.status AS alarm_status,COALESCE(c.resolved_at,c.completed_at) AS resolution_time,
      (SELECT group_concat(DISTINCT la.staff_id) FROM location_assignments la
        JOIN staff f ON f.staff_id=la.staff_id AND f.status='active'
        WHERE la.location_code=c.location_code AND f.role IN ('field_officer','officer')) AS field_officer_ids
      FROM point_monitoring_demo_cycles c
      LEFT JOIN point_monitoring_demo_updates u ON u.cycle_id=c.id
      ORDER BY c.scheduled_at DESC LIMIT 3000`;
    db.all(demoSql,[],(demoError,demoRows)=>{
      if(demoError)return done(demoError);
      let rows=[...(actualRows||[]),...(demoRows||[])];
      if(filters.from)rows=rows.filter(row=>String(row.scheduled_update_time||'').slice(0,10)>=filters.from);
      if(filters.to)rows=rows.filter(row=>String(row.scheduled_update_time||'').slice(0,10)<=filters.to);
      if(filters.location)rows=rows.filter(row=>row.location_code===filters.location);
      if(filters.guard)rows=rows.filter(row=>row.staff_id===filters.guard);
      if(filters.field_officer)rows=rows.filter(row=>String(row.field_officer_ids||'').split(',').includes(filters.field_officer));
      if(filters.status){
        const status=filters.status.toLowerCase();
        rows=rows.filter(row=>{
          const value=String(row.alarm_status||'').toUpperCase();
          if(status==='pending')return ['ACTIVE','ACKNOWLEDGED','PENDING'].includes(value);
          if(status==='resolved')return ['COMPLETED','RESOLVED'].includes(value);
          if(status==='missed')return ['MISSED','ACTIVE','ACKNOWLEDGED','EXPIRED'].includes(value);
          return true;
        });
      }
      rows.sort((a,b)=>String(b.alarm_trigger_time||b.scheduled_update_time).localeCompare(String(a.alarm_trigger_time||a.scheduled_update_time)));
      done(null,rows);
    });
  });
}

app.get('/api/point-monitoring/alerts',auth,roles('admin','master_admin','field_officer','officer','supervisor','guard'),(req,res)=>{
  const role=req.user.role,staffId=req.user.staff_id;
  const scope=role==='guard'
    ? 'a.staff_id=?'
    : role==='supervisor'
      ? 'a.staff_id IN (SELECT staff_id FROM staff WHERE role=\'guard\' AND (parent_id=? OR reliever_parent_id=?))'
      : ['field_officer','officer'].includes(role)
        ? '(a.location_code IN (SELECT location_code FROM location_assignments WHERE staff_id=?) OR a.staff_id IN (SELECT g.staff_id FROM staff g WHERE g.parent_id=? OR g.reliever_parent_id=?))'
        : '1=1';
  const params=role==='guard'?[staffId]:role==='supervisor'?[staffId,staffId]:['field_officer','officer'].includes(role)?[staffId,staffId,staffId]:[];
  db.all(`SELECT a.id,a.staff_id,COALESCE(s.name,a.staff_id) AS staff_name,a.location_code,a.location_name,
      attendance.shift,
      a.due_at,a.missed_at,a.created_at,a.status,a.priority,a.last_update_at
    FROM point_update_alerts a LEFT JOIN staff s ON s.staff_id=a.staff_id
    LEFT JOIN attendance ON attendance.id=a.attendance_id
    WHERE ${scope} AND a.status IN ('ACTIVE','ACKNOWLEDGED')
    ORDER BY a.missed_at DESC LIMIT 200`,params,(error,production)=>{
    if(error)return res.status(500).json({error:error.message});
    const demoScope=role==='guard'?'c.staff_id=?':
      role==='supervisor'?'c.staff_id IN (SELECT staff_id FROM staff WHERE role=\'guard\' AND (parent_id=? OR reliever_parent_id=?))':
      ['field_officer','officer'].includes(role)?'(c.location_code IN (SELECT location_code FROM location_assignments WHERE staff_id=?) OR c.staff_id IN (SELECT g.staff_id FROM staff g WHERE g.parent_id=? OR g.reliever_parent_id=?))':'1=1';
    const demoParams=role==='guard'?[staffId]:role==='supervisor'?[staffId,staffId]:['field_officer','officer'].includes(role)?[staffId,staffId,staffId]:[];
    db.all(`SELECT c.id,c.staff_id,c.staff_name,c.location_code,c.location_name,c.scheduled_at AS due_at,
      c.triggered_at AS missed_at,c.status,c.reminder_count,u.captured_at AS completed_at
      FROM point_monitoring_demo_cycles c LEFT JOIN point_monitoring_demo_updates u ON u.cycle_id=c.id
      WHERE ${demoScope} AND c.status IN ('MISSED','PENDING') ORDER BY c.scheduled_at DESC LIMIT 200`,
    demoParams,(demoError,demoRows)=>{
      if(demoError)return res.status(500).json({error:demoError.message});
      res.json([
        ...(production||[]).map(row=>({...row,mode:'PRODUCTION'})),
        ...(demoRows||[]).map(row=>({...row,mode:'DEMO',priority:'NORMAL'}))
      ]);
    });
  });
});

app.get('/api/point-monitoring/team',auth,roles('field_officer','officer','supervisor'),(req,res)=>{
  const isSupervisor=req.user.role==='supervisor';
  const scope=isSupervisor
    ? `g.role='guard' AND (g.parent_id=? OR g.reliever_parent_id=?)`
    : `g.role='guard' AND g.location_code IN (SELECT location_code FROM location_assignments WHERE staff_id=?)`;
  const params=isSupervisor?[req.user.staff_id,req.user.staff_id]:[req.user.staff_id];
  getPointMonitoringSettings((settingsError,settings)=>{
    if(settingsError)return res.status(500).json({error:settingsError.message});
    db.all(`SELECT g.staff_id,g.name,g.location_code,g.assigned_shift,g.parent_id,g.reliever_parent_id,
        l.name AS location_name
      FROM staff g LEFT JOIN locations l ON l.code=g.location_code
      WHERE g.status='active' AND ${scope} ORDER BY g.location_code,g.name`,params,(guardError,guards)=>{
      if(guardError)return res.status(500).json({error:guardError.message});
      const rows=[];
      let index=0;
      const next=()=>{
        if(index>=guards.length)return res.json(rows);
        const guard=guards[index++];
        pointStatusForStaff(guard.staff_id,(statusError,status)=>{
          if(statusError)return res.status(500).json({error:statusError.message});
          const current=status?.required&&status.shift_active;
          rows.push({
            ...guard,
            shift:status?.shift||guard.assigned_shift||'',
            location_name:status?.location_name||guard.location_name||'',
            last_update_at:status?.last_at||null,
            due_at:current?status.due_at:null,
            monitoring_status:status?.photo_update_enabled===false||status?.night_requirement_enabled===false?'DISABLED':
              !current?'OFF_DUTY':status.missed?'MISSED':status.due?'PENDING':'COMPLETED'
          });
          next();
        },settings);
      };
      next();
    });
  });
});

app.get('/api/point-monitoring/history',auth,roles('admin','master_admin'),(req,res)=>{
  const filters={
    from:String(req.query.from||''),
    to:String(req.query.to||''),
    location:String(req.query.location||''),
    guard:String(req.query.guard||''),
    field_officer:String(req.query.field_officer||''),
    status:String(req.query.status||'')
  };
  if((filters.from&&!/^\d{4}-\d{2}-\d{2}$/.test(filters.from))||
    (filters.to&&!/^\d{4}-\d{2}-\d{2}$/.test(filters.to))||
    !['','pending','resolved','missed'].includes(filters.status.toLowerCase())){
    return res.status(400).json({error:'Invalid alarm history filter'});
  }
  getAlarmHistory(filters,(error,rows)=>error?res.status(500).json({error:error.message}):res.json(rows));
});

app.get('/api/point-monitoring/history/export',auth,roles('admin','master_admin'),(req,res)=>{
  const filters={
    from:String(req.query.from||''),to:String(req.query.to||''),
    location:String(req.query.location||''),guard:String(req.query.guard||''),
    field_officer:String(req.query.field_officer||''),status:String(req.query.status||'')
  };
  const format=String(req.query.format||'xls').toLowerCase();
  if(!['xls','pdf'].includes(format))return res.status(400).json({error:'Choose Excel or PDF format'});
  if((filters.from&&!/^\d{4}-\d{2}-\d{2}$/.test(filters.from))||
    (filters.to&&!/^\d{4}-\d{2}-\d{2}$/.test(filters.to))||
    !['','pending','resolved','missed'].includes(filters.status.toLowerCase())){
    return res.status(400).json({error:'Invalid alarm history filter'});
  }
  getAlarmHistory(filters,(error,rows)=>{
    if(error)return res.status(500).json({error:error.message});
    const headers=['Mode','Staff Name','Staff ID','Location','Scheduled Update Time','Actual Update Time',
      'Alarm Trigger Time','Alert Recipient','Alarm Status','Resolution Time'];
    const values=rows.map(row=>[
      row.mode,row.staff_name,row.staff_id,row.location_name||row.location_code,
      row.scheduled_update_time,row.actual_update_time,row.alarm_trigger_time,
      row.alert_recipient,row.alarm_status,row.resolution_time
    ]);
    const filename=`sndf-alarm-history-${new Date().toISOString().slice(0,10)}.${format}`;
    if(format==='xls'){
      const xmlCell=value=>`<Cell><Data ss:Type="String">${excelXml(value)}</Data></Cell>`;
      const workbook=`<?xml version="1.0"?>
        <Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
          xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
          <Worksheet ss:Name="Alarm History"><Table>
            <Row>${headers.map(xmlCell).join('')}</Row>
            ${values.map(row=>`<Row>${row.map(xmlCell).join('')}</Row>`).join('')}
          </Table></Worksheet>
        </Workbook>`;
      res.setHeader('Content-Type','application/vnd.ms-excel; charset=utf-8');
      res.setHeader('Content-Disposition',`attachment; filename="${filename}"`);
      return res.send(workbook);
    }
    res.setHeader('Content-Type','application/pdf');
    res.setHeader('Content-Disposition',`attachment; filename="${filename}"`);
    const doc=new PDFDocument({size:'A3',layout:'landscape',margin:24,info:{Title:'SNDF Alarm History',Author:'SNDF Management'}});
    doc.on('error',pdfError=>{
      console.error('Alarm history PDF generation failed:',pdfError.message);
      if(!res.headersSent)res.status(500).end();else res.destroy(pdfError);
    });
    doc.pipe(res);
    doc.font('Helvetica-Bold').fontSize(18).text('SNDF MANAGEMENT | ALARM HISTORY');
    doc.moveDown(0.5).font('Helvetica').fontSize(8);
    const widths=[55,100,65,90,100,100,100,95,60,100];
    const rowHeight=28;
    const drawRow=(row,bold=false)=>{
      if(doc.y+rowHeight>doc.page.height-24){doc.addPage({size:'A3',layout:'landscape',margin:24});}
      const y=doc.y,x0=24;
      let x=x0;
      row.forEach((value,index)=>{
        doc.rect(x,y,widths[index],rowHeight).fill(bold?'#155bb2':'#ffffff').stroke('#dbe3eb');
        doc.fillColor(bold?'#ffffff':'#17283d').font(bold?'Helvetica-Bold':'Helvetica').fontSize(7)
          .text(String(value??'—'),x+3,y+4,{width:widths[index]-6,height:rowHeight-5,lineBreak:false,ellipsis:true});
        x+=widths[index];
      });
      doc.y=y+rowHeight;
    };
    drawRow(headers,true);
    if(!values.length)doc.text('No alarm history matches these filters.');
    values.forEach(row=>drawRow(row));
    doc.end();
  });
});

app.get('/api/point-monitoring/demo/settings',auth,roles('admin','master_admin'),(req,res)=>{
  get(`SELECT d.*,s.name AS staff_name,l.name AS location_name
    FROM point_monitoring_demo_settings d
    LEFT JOIN staff s ON s.staff_id=d.staff_id LEFT JOIN locations l ON l.code=d.location_code
    WHERE d.id=1`,[],(error,settings)=>error?res.status(500).json({error:error.message}):res.json(settings));
});

app.put('/api/point-monitoring/demo/settings',auth,roles('admin','master_admin'),(req,res)=>{
  const input=req.body||{};
  const enabled=Number(input.enabled)?1:0;
  const testInterval=Number(input.test_interval_minutes);
  const reminderInterval=Number(input.reminder_interval_minutes);
  const alarmDuration=Number(input.alarm_duration_minutes);
  const cameraEnabled=Number(input.camera_enabled)?1:0;
  const locationCode=String(input.location_code||'').trim();
  const staffId=String(input.staff_id||'').trim();
  if(!Number.isInteger(testInterval)||testInterval<1||testInterval>720||
    !Number.isInteger(reminderInterval)||reminderInterval<1||reminderInterval>240||
    !Number.isInteger(alarmDuration)||alarmDuration<1||alarmDuration>120){
    return res.status(400).json({error:'Test interval 1-720 min, reminder 1-240 min, and alarm duration 1-120 min are required'});
  }
  if(enabled&&(!locationCode||!staffId))return res.status(400).json({error:'Choose a test location and active Guard before enabling Demo Mode'});
  const saveSettings=()=>{
    const now=new Date().toISOString();
    const firstCycleAt=enabled?now:null;
    db.run(`UPDATE point_monitoring_demo_settings SET enabled=?,test_interval_minutes=?,reminder_interval_minutes=?,
      alarm_duration_minutes=?,camera_enabled=?,location_code=?,staff_id=?,next_cycle_at=?,updated_by=?,updated_at=? WHERE id=1`,
    [enabled,testInterval,reminderInterval,alarmDuration,cameraEnabled,locationCode||null,staffId||null,
      firstCycleAt,req.user.staff_id,now],function(updateError){
      if(updateError)return res.status(500).json({error:updateError.message});
      if(!enabled){
        db.run(`UPDATE point_monitoring_demo_cycles SET
          status=CASE WHEN status='MISSED' THEN 'RESOLVED' ELSE 'DISABLED' END,
          resolved_at=CASE WHEN status='MISSED' THEN ? ELSE resolved_at END,updated_at=?
          WHERE status IN ('PENDING','MISSED')`,[now,now],resolveError=>{
          if(resolveError)return res.status(500).json({error:resolveError.message});
          audit(req.user,'POINT_DEMO_MODE_DISABLED','system','Demo alarms resolved; real attendance and point records unchanged');
          get(`SELECT d.*,s.name AS staff_name,l.name AS location_name FROM point_monitoring_demo_settings d
            LEFT JOIN staff s ON s.staff_id=d.staff_id LEFT JOIN locations l ON l.code=d.location_code WHERE d.id=1`,
          [],(readError,settings)=>readError?res.status(500).json({error:readError.message}):res.json(settings));
        });
        return;
      }
      audit(req.user,'POINT_DEMO_SETTINGS_UPDATED','system',`${locationCode}; ${staffId}; cycle ${testInterval}m; reminder ${reminderInterval}m`);
      get(`SELECT d.*,s.name AS staff_name,l.name AS location_name FROM point_monitoring_demo_settings d
        LEFT JOIN staff s ON s.staff_id=d.staff_id LEFT JOIN locations l ON l.code=d.location_code WHERE d.id=1`,
      [],(readError,settings)=>readError?res.status(500).json({error:readError.message}):res.json(settings));
    });
  };
  if(!enabled)return saveSettings();
  get(`SELECT staff_id,role,status,location_code FROM staff WHERE staff_id=?`,[staffId],(staffError,guard)=>{
    if(staffError)return res.status(500).json({error:staffError.message});
    if(!guard||guard.role!=='guard'||guard.status!=='active')return res.status(400).json({error:'Test Staff must be an active Guard'});
    if(guard.location_code!==locationCode)return res.status(400).json({error:'Test Location must match the Guard assigned location'});
    get('SELECT code FROM locations WHERE code=? AND active=1',[locationCode],(locationError,location)=>{
      if(locationError)return res.status(500).json({error:locationError.message});
      if(!location)return res.status(400).json({error:'Test Location must be active'});
      saveSettings();
    });
  });
});

app.get('/api/point-monitoring/demo/status',auth,roles('guard','supervisor','field_officer','officer','admin','master_admin'),(req,res)=>{
  get(`SELECT d.enabled,d.test_interval_minutes,d.reminder_interval_minutes,d.alarm_duration_minutes,
      d.camera_enabled,d.location_code,d.staff_id,s.name AS staff_name,l.name AS location_name
    FROM point_monitoring_demo_settings d LEFT JOIN staff s ON s.staff_id=d.staff_id
    LEFT JOIN locations l ON l.code=d.location_code WHERE d.id=1`,[],(error,settings)=>{
    if(error)return res.status(500).json({error:error.message});
    if(!settings)return res.status(500).json({error:'Demo monitoring settings are unavailable'});
    let access='none';
    if(['admin','master_admin'].includes(req.user.role))access='admin';
    else if(req.user.role==='guard'&&req.user.staff_id===settings.staff_id)access='guard';
    else if(req.user.role==='supervisor')access='supervisor';
    else if(['field_officer','officer'].includes(req.user.role))access='officer';
    if(access==='supervisor'||access==='officer'){
      get(`SELECT 1 AS allowed WHERE EXISTS (
        SELECT 1 FROM staff g WHERE g.staff_id=? AND (
          g.parent_id=? OR g.reliever_parent_id=? OR g.location_code IN
            (SELECT location_code FROM location_assignments WHERE staff_id=?)
        ))`,[settings.staff_id,req.user.staff_id,req.user.staff_id,req.user.staff_id],(permissionError,permission)=>{
        if(permissionError)return res.status(500).json({error:permissionError.message});
        if(!permission)access='none';
        return sendStatus();
      });
      return;
    }
    sendStatus();
    function sendStatus(){
      const query=access==='admin'?'SELECT * FROM point_monitoring_demo_cycles ORDER BY scheduled_at DESC LIMIT 100':
        access==='none'?'SELECT * FROM point_monitoring_demo_cycles WHERE 1=0':
        `SELECT * FROM point_monitoring_demo_cycles WHERE staff_id=? ORDER BY scheduled_at DESC LIMIT 10`;
      const params=['admin','none'].includes(access)?[]:[settings.staff_id];
      db.all(query,params,(cycleError,cycles)=>{
        if(cycleError)return res.status(500).json({error:cycleError.message});
        const active=cycles.find(cycle=>['PENDING','MISSED'].includes(cycle.status))||null;
        const visibleSettings=access==='none'
          ?{...settings,staff_id:null,staff_name:null,location_code:null,location_name:null}
          :settings;
        res.json({settings:visibleSettings,access,cycle:active,history:access==='guard'?[]:cycles});
      });
    }
  });
});

app.post('/api/point-monitoring/demo/update',auth,roles('guard'),(req,res)=>{
  const input=req.body||{};
  const gps=String(input.gps_coordinates||'').trim();
  const pointStatus=String(input.point_status||'SAFE').trim().toUpperCase();
  const remarks=String(input.remarks||'').trim();
  const photo=String(input.photo||'').trim();
  const coordinates=/^(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)$/.exec(gps);
  if(!coordinates)return res.status(400).json({error:'Valid live GPS coordinates are required'});
  const latitude=Number(coordinates[1]),longitude=Number(coordinates[2]);
  if(!Number.isFinite(latitude)||latitude < -90||latitude > 90||!Number.isFinite(longitude)||longitude < -180||longitude > 180){
    return res.status(400).json({error:'GPS coordinates are outside valid latitude/longitude ranges'});
  }
  if(!['SAFE','ISSUE'].includes(pointStatus))return res.status(400).json({error:'Point Status must be Safe or Issue'});
  if(remarks.length>500)return res.status(400).json({error:'Remarks must be 500 characters or fewer'});
  get(`SELECT * FROM point_monitoring_demo_settings WHERE id=1`,[],(settingsError,settings)=>{
    if(settingsError)return res.status(500).json({error:settingsError.message});
    if(!settings?.enabled||settings.staff_id!==req.user.staff_id)return res.status(403).json({error:'Demo update is not enabled for this Guard'});
    if(settings.camera_enabled&&(!photo.startsWith('data:image/')||photo.length>8*1024*1024)){
      return res.status(400).json({error:'A camera photo is required and must be 8 MB or smaller'});
    }
    get(`SELECT staff_id,name,location_code,status FROM staff WHERE staff_id=?`,[req.user.staff_id],(staffError,guard)=>{
      if(staffError)return res.status(500).json({error:staffError.message});
      if(!guard||guard.status!=='active'||guard.location_code!==settings.location_code){
        return res.status(403).json({error:'This Guard is not assigned to the configured demo location'});
      }
      get(`SELECT * FROM point_monitoring_demo_cycles WHERE staff_id=? AND status IN ('PENDING','MISSED')
        ORDER BY scheduled_at LIMIT 1`,[req.user.staff_id],(cycleError,cycle)=>{
        if(cycleError)return res.status(500).json({error:cycleError.message});
        if(!cycle)return res.status(409).json({error:'No active Demo update cycle is available yet'});
        checkGeofence(settings.location_code,gps,(geoError,geo)=>{
          if(geoError)return res.status(500).json({error:geoError.message});
          if(geo.configured&&!geo.allowed)return res.status(403).json({error:geo.error||'Outside the configured demo location geofence'});
          const now=new Date().toISOString();
          const nextStatus=cycle.status==='MISSED'?'RESOLVED':'COMPLETED';
          db.run(`UPDATE point_monitoring_demo_cycles SET status=?,completed_at=?,resolved_at=?,updated_at=?
            WHERE id=? AND status=?`,
          [nextStatus,now,cycle.status==='MISSED'?now:null,now,cycle.id,cycle.status],function(updateError){
            if(updateError)return res.status(500).json({error:updateError.message});
            if(!this.changes)return res.status(409).json({error:'Demo cycle was already updated'});
            db.run(`INSERT INTO point_monitoring_demo_updates
              (cycle_id,staff_id,location_code,gps_coordinates,photo,point_status,remarks,captured_at,server_timestamp)
              VALUES(?,?,?,?,?,?,?,?,?)`,
            [cycle.id,guard.staff_id,settings.location_code,gps,photo||null,pointStatus,remarks,now,now],insertError=>{
              if(insertError){
                db.run(`UPDATE point_monitoring_demo_cycles SET status=?,completed_at=NULL,resolved_at=NULL,updated_at=?
                  WHERE id=? AND status=?`,[cycle.status,new Date().toISOString(),cycle.id,nextStatus],rollbackError=>{
                  if(rollbackError)console.error('Demo cycle recovery failed:',rollbackError.message);
                });
                return res.status(insertError.code==='SQLITE_CONSTRAINT'?409:500)
                  .json({error:insertError.code==='SQLITE_CONSTRAINT'?'This Demo cycle already has an update':insertError.message});
              }
              audit(req.user,'POINT_DEMO_UPDATE_SUBMITTED',guard.staff_id,`Cycle ${cycle.id}; ${settings.location_code}; ${pointStatus}`);
              res.status(201).json({message:'Demo Point Update submitted',status:nextStatus,server_timestamp:now});
            });
          });
        });
      });
    });
  });
});

// Profile viewer for Admin/Master Admin. Read-only; no edit action is exposed.
app.get('/api/staff/:id/profile-view',auth,roles('admin','master_admin'),(req,res)=>{
  get(`SELECT id,role,name,staff_id,post,salary,location_code,parent_id,status,suspended_until,suspension_reason,dob,department,contact_number,dp,
      age,height,weight,blood_group,qualification,physical_level,medical_level,skills,police_verification,driving_license,
      training_details,work_experience,photo_front,photo_back,photo_left,photo_right,is_reliever FROM staff WHERE id=?`,[req.params.id],(e,row)=>{
    if(e)return res.status(500).json({error:e.message}); if(!row)return res.status(404).json({error:'Profile not found'});
    signPhotoFields([row],['dp','photo_front','photo_back','photo_left','photo_right'])
      .then(([profile])=>res.json(profile))
      .catch(photoError=>res.status(500).json({error:photoError.message}));
  });
});


// PROFILE PDF DOWNLOAD - Admin/Master Admin only.
// Generates a real PDF and embeds all four full-body photos stored as data URLs.
// =====================================================
// SECTION: FUNCTION profileImageBuffer
// =====================================================
function profileImageBuffer(value){
  const v=String(value||'');
  const m=v.match(/^data:image\/(?:jpeg|jpg|png|webp);base64,(.+)$/i);
  if(!m)return null;
  try{return Buffer.from(m[1],'base64');}catch{return null;}
}
// END SECTION: FUNCTION profileImageBuffer

// =====================================================
// SECTION: FUNCTION pdfSafe
// =====================================================
function pdfSafe(v){
  return String(v??'—').replace(/[^\x20-\x7E₹]/g,'?');
}
// END SECTION: FUNCTION pdfSafe

// =====================================================
// SECTION: FUNCTION addPdfField
// =====================================================
function addPdfField(doc,label,value,x,y,w=240){
  doc.font('Helvetica-Bold').fontSize(9).fillColor('#555').text(pdfSafe(label),x,y,{width:w});
  doc.font('Helvetica').fontSize(10).fillColor('#111').text(pdfSafe(value||'—'),x,y+12,{width:w});
}
// END SECTION: FUNCTION addPdfField

app.get('/api/staff/:id/profile-pdf',auth,roles('admin','master_admin'),(req,res)=>{
  get(`SELECT id,role,name,staff_id,post,salary,location_code,parent_id,status,suspended_until,suspension_reason,dob,department,contact_number,dp,
      age,height,weight,blood_group,qualification,physical_level,medical_level,skills,police_verification,driving_license,
      training_details,work_experience,photo_front,photo_back,photo_left,photo_right,is_reliever FROM staff WHERE id=?`,[req.params.id],(e,p)=>{
    if(e)return res.status(500).json({error:e.message});
    if(!p)return res.status(404).json({error:'Profile not found'});

    const roleLabel={master_admin:'Master Admin',admin:'Admin',field_officer:'Field Officer',supervisor:'Supervisor',guard:'Guard'}[p.role]||p.role;
    const doc=new PDFDocument({size:'A4',margin:42,info:{Title:`SNDF Profile - ${p.name}`,Author:'SNDF Management'}});
    const chunks=[];
    doc.on('data',c=>chunks.push(c));
    doc.on('error',err=>res.status(500).json({error:'PDF generation failed: '+err.message}));
    doc.on('end',()=>{
      const pdf=Buffer.concat(chunks);
      res.setHeader('Content-Type','application/pdf');
      res.setHeader('Content-Disposition',`attachment; filename="SNDF-profile-${String(p.staff_id).replace(/[^a-zA-Z0-9_-]/g,'_')}.pdf"`);
      res.setHeader('Content-Length',pdf.length);
      res.end(pdf);
    });

    doc.fillColor('#123').font('Helvetica-Bold').fontSize(20).text('SNDF MANAGEMENT');
    doc.font('Helvetica').fontSize(9).fillColor('#666').text('STAFF PROFILE • OFFICIAL PROFILE REPORT');
    doc.moveDown(1);
    doc.strokeColor('#bbb').moveTo(42,90).lineTo(553,90).stroke();

    const avatar=profileImageBuffer(p.dp||p.photo_front);
    if(avatar){try{doc.image(avatar,455,105,{fit:[95,115],align:'center',valign:'center'});}catch(_){} }
    doc.fillColor('#111').font('Helvetica-Bold').fontSize(18).text(pdfSafe(p.name||'Staff Member'),42,108,{width:390});
    doc.font('Helvetica').fontSize(11).fillColor('#333').text(`${pdfSafe(roleLabel)}  |  ID: ${pdfSafe(p.staff_id)}`,42,133,{width:390});
    doc.fontSize(10).text(`Post: ${pdfSafe(p.post)}   Location: ${pdfSafe(p.location_code)}   Parent: ${pdfSafe(p.parent_id)}`,42,153,{width:390});
    doc.text(`Status: ${pdfSafe(p.status)}   Reliever: ${p.is_reliever?'Yes':'No'}`,42,171,{width:390});

    let y=215;
    doc.font('Helvetica-Bold').fontSize(13).fillColor('#123').text('Personal & Professional Details',42,y); y+=24;
    const fields=[
      ['Age',p.age],['Height',p.height?`${p.height} cm`:'' ],['Weight',p.weight?`${p.weight} kg`:'' ],['Blood Group',p.blood_group],
      ['Qualification',p.qualification],['Physical Level',p.physical_level],['Medical Level',p.medical_level],['Skills',p.skills],
      ['Police Verification',p.police_verification],['Driving License',p.driving_license],['Training Details',p.training_details],['Work Experience',p.work_experience],
      ['Contact Number',p.contact_number],['Department',p.department],['DOB',p.dob],['Salary',p.salary!=null?`₹${p.salary}`:''],['Suspension Reason',p.suspension_reason]
    ];
    for(let i=0;i<fields.length;i++){
      const col=i%2, row=Math.floor(i/2), x=42+col*255, yy=y+row*43;
      addPdfField(doc,fields[i][0],fields[i][1],x,yy,235);
    }
    y += Math.ceil(fields.length/2)*43 + 8;
    doc.strokeColor('#ddd').moveTo(42,y).lineTo(553,y).stroke();
    y+=15;
    doc.font('Helvetica-Bold').fontSize(13).fillColor('#123').text('Profile Photos',42,y); y+=22;
    doc.font('Helvetica').fontSize(9).fillColor('#666').text('Front / Back / Left / Right full-body photographs are embedded in this PDF.',42,y);

    doc.addPage();
    doc.font('Helvetica-Bold').fontSize(18).fillColor('#123').text('SNDF MANAGEMENT — 4 FULL-BODY PHOTOS',42,42);
    const photos=[['Front Full',p.photo_front],['Back Full',p.photo_back],['Left Full',p.photo_left],['Right Full',p.photo_right]];
    const boxes=[[42,85],[305,85],[42,390],[305,390]];
    photos.forEach(([label,img],i)=>{
      const [x,yy]=boxes[i];
      doc.roundedRect(x,yy,248,275,8).stroke('#ccc');
      doc.font('Helvetica-Bold').fontSize(11).fillColor('#222').text(label,x+10,yy+10,{width:228,align:'center'});
      const b=profileImageBuffer(img);
      if(b){try{doc.image(b,x+18,yy+34,{fit:[212,220],align:'center',valign:'center'});}catch(_){doc.font('Helvetica').fontSize(9).fillColor('#888').text('Photo format could not be embedded',x+20,yy+150,{width:208,align:'center'});}}
      else doc.font('Helvetica').fontSize(10).fillColor('#888').text('No photo submitted',x+20,yy+150,{width:208,align:'center'});
    });
    doc.font('Helvetica').fontSize(8).fillColor('#777').text(`Generated by SNDF Management • Staff ID: ${pdfSafe(p.staff_id)} • ${new Date().toLocaleString('en-IN')}`,42,770,{width:510,align:'center'});
    doc.end();
  });
});

// ATTENDANCE - Two 12-hour shifts: Day 08:00-20:00 / Night 20:00-08:00.
// 12-hour shift attendance rule: under 6h = Absent (0 pay); 6h to under 12h = Half Day (0.5 pay); 12h+ = Present (1 pay).
// Field Officer, Supervisor and Guard can mark/view ONLY their own attendance.
const SHIFT_SCHEDULES = {
  // 12-hour locations: 2 shifts
  'Day Shift': { start: '08:00', end: '20:00', targetHours: 12, dutyHours: 12, halfDayThreshold: 6 },
  'Night Shift': { start: '20:00', end: '08:00', targetHours: 12, dutyHours: 12, halfDayThreshold: 6 },
  // 8-hour locations: 3 shifts
  'Morning Shift': { start: '06:00', end: '14:00', targetHours: 8, dutyHours: 8 },
  'Evening Shift': { start: '14:00', end: '22:00', targetHours: 8, dutyHours: 8 },
  'Night Shift 8H': { start: '22:00', end: '06:00', targetHours: 8, dutyHours: 8 }
};
// =====================================================
// SECTION: FUNCTION shiftForDutyHours
// =====================================================
function shiftForDutyHours(hours){ return Number(hours)===8 ? ['Morning Shift','Evening Shift','Night Shift 8H'] : ['Day Shift','Night Shift']; }
// END SECTION: FUNCTION shiftForDutyHours

// =====================================================
// SECTION: FUNCTION isShiftAllowedForDuty
// =====================================================
function isShiftAllowedForDuty(shift,hours){ return shiftForDutyHours(hours).includes(shift); }
// END SECTION: FUNCTION isShiftAllowedForDuty

function getAttendanceCheckoutDeadline(row){
  if(row.scheduled_checkout_at && Number.isFinite(Date.parse(row.scheduled_checkout_at))){
    return new Date(row.scheduled_checkout_at);
  }
  const schedule=SHIFT_SCHEDULES[row.shift];
  if(!schedule)return null;
  const checkInAt=row.check_in_at||`${row.date}T${row.check_in||'00:00:00'}Z`;
  return new Date(getAttendancePolicyWindow(checkInAt,schedule.start,schedule.end).auto_checkout_at);
}

function getAttendanceCheckoutDetails(row,checkoutAt){
  let hours=row.check_in_at
    ? (checkoutAt-new Date(row.check_in_at))/3600000
    : (checkoutAt-new Date(`${row.date}T${row.check_in||'00:00:00'}Z`))/3600000;
  if(hours<0 || hours>24)return null;
  hours=Number(hours.toFixed(2));
  const dutyHours=Number(row.duty_hours)===8?8:12;
  const halfDay=dutyHours===12 && hours>=6 && hours<12;
  const absent=dutyHours===12 && hours<6;
  const overtimeHours=dutyHours===12 ? Math.max(0,Number((hours-12).toFixed(2))) : Math.max(0,Number((hours-dutyHours).toFixed(2)));
  const status=absent?'Absent - Less Than 6 Hours':halfDay?'Half Day - 6 To Under 12 Hours':`Present - Shift Completed${overtimeHours>0?` + OT (${overtimeHours}h)`:''}`;
  return {
    hours,
    dutyHours,
    halfDay,
    absent,
    overtimeHours,
    status,
    time:getLocalTime(checkoutAt)
  };
}

app.get('/api/attendance',auth,(req,res)=>{
  // Admins and Field Officers can review all attendance. Other accounts see
  // only personal records here; team records are served separately.
  const canReviewAll=['admin','master_admin','field_officer'].includes(req.user.role);
  const actualLocation=`COALESCE(a.duty_location_code,
    (SELECT h.to_location_code FROM guard_assignment_history h WHERE h.guard_id=a.staff_id
      AND h.assignment_type='PERMANENT' AND h.effective_date<=a.date ORDER BY h.effective_date DESC,h.id DESC LIMIT 1),
    (SELECT h.from_location_code FROM guard_assignment_history h WHERE h.guard_id=a.staff_id
      AND h.assignment_type='PERMANENT' ORDER BY h.effective_date,h.id LIMIT 1),s.location_code)`;
  const sql=canReviewAll
    ? `SELECT a.*,s.role,${actualLocation} AS staff_location_code FROM attendance a LEFT JOIN staff s ON s.staff_id=a.staff_id ORDER BY a.id DESC`
    : `SELECT a.*,s.role,${actualLocation} AS staff_location_code FROM attendance a LEFT JOIN staff s ON s.staff_id=a.staff_id WHERE a.staff_id=? ORDER BY a.id DESC`;
  applyDueGuardAssignments(error=>{
    if(error)return res.status(500).json({error:error.message});
    db.all(sql,canReviewAll?[]:[req.user.staff_id],(queryError,rows)=>{
      if(queryError)return res.status(500).json({error:queryError.message});
      signPhotoFields(rows||[],['photo','check_out_photo'])
        .then(signedRows=>res.json(signedRows))
        .catch(photoError=>res.status(500).json({error:photoError.message}));
    });
  });
});
app.get('/api/attendance/current/status',auth,(req,res)=>{
  if(!['field_officer','officer','supervisor','guard'].includes(req.user.role)){
    return res.status(403).json({error:'Shift status is available only for self-attendance roles'});
  }
  const attendanceId=req.query.attendance_id===undefined?null:Number(req.query.attendance_id);
  if(attendanceId!==null&&(!Number.isSafeInteger(attendanceId)||attendanceId<1)){
    return res.status(400).json({error:'A valid attendance ID is required'});
  }
  const sql=attendanceId
    ?'SELECT id,check_out,scheduled_checkout_at FROM attendance WHERE id=? AND staff_id=?'
    :'SELECT id,check_out,scheduled_checkout_at FROM attendance WHERE staff_id=? AND check_out IS NULL ORDER BY id DESC LIMIT 1';
  const params=attendanceId?[attendanceId,req.user.staff_id]:[req.user.staff_id];
  db.get(sql,params,(error,row)=>{
    if(error)return res.status(500).json({error:error.message});
    if(attendanceId&&!row)return res.json({attendance_id:attendanceId,checked_out:true});
    res.json({
      attendance_id:row?.id||null,
      checked_out:!!row?.check_out,
      checkout_deadline:row?.scheduled_checkout_at||null
    });
  });
});
app.post('/api/attendance',auth,(req,res)=>{
  // Self check-in is available only to Field Officers, Officers, Supervisors and Guards.
  // Admin and Master Admin must use management/reliever workflows, not self attendance.
  const selfAttendanceRoles=['field_officer','officer','supervisor','guard'];
  if(!selfAttendanceRoles.includes(req.user.role)) return res.status(403).json({error:'Self attendance is not available for Admin or Master Admin accounts'});
  const x=req.body||{};
  if(!x.photo || typeof x.photo!=='string') return res.status(400).json({error:'Live attendance photo is required'});
  const gpsMatch=String(x.location||'').match(/(-?\d+(?:\.\d+)?)[,\s]+(-?\d+(?:\.\d+)?)/);
  if(!gpsMatch) return res.status(400).json({error:'Live GPS coordinates are required for self attendance'});
  const targetId=req.user.staff_id;
  applyDueGuardAssignments(syncError=>{
  if(syncError)return res.status(500).json({error:syncError.message});
  get('SELECT * FROM staff WHERE staff_id=?',[targetId],(err,s)=>{
    if(err)return res.status(500).json({error:err.message}); if(!s)return res.status(404).json({error:'Staff ID not found'});
    if(!['admin','master_admin'].includes(req.user.role) && s.staff_id!==req.user.staff_id)return res.status(403).json({error:'You can mark attendance only for yourself'});
    const date=getLocalDate(new Date());
    get(`SELECT to_location_code,duty_shift,duty_hours FROM guard_assignment_history
      WHERE guard_id=? AND assignment_type='TEMPORARY' AND status='ACTIVE'
      AND effective_date<=? AND end_date>=? ORDER BY effective_date DESC,id DESC LIMIT 1`,
    [s.staff_id,date,date],(temporaryError,temporaryAssignment)=>{
    if(temporaryError)return res.status(500).json({error:temporaryError.message});
    const dutyLocationCode=temporaryAssignment?.to_location_code||s.location_code;
    get('SELECT duty_hours FROM locations WHERE code=? AND active=1',[dutyLocationCode],(le,loc)=>{
    if(le)return res.status(500).json({error:le.message});
    const activeReliever=Number(s.is_reliever)===1&&
      (!s.reliever_until||s.reliever_until>=getLocalDate(new Date()));
    get(`SELECT st.name AS assigned_shift,l.duty_hours,lst.start_time,lst.end_time
      FROM regular_duty_assignments a
      JOIN shift_types st ON st.id=a.shift_type_id
      JOIN locations l ON l.code=a.location_code
      JOIN location_shift_types lst ON lst.location_code=a.location_code AND lst.shift_type_id=a.shift_type_id
      WHERE a.guard_id=? AND a.location_code=? AND a.active=1 AND a.start_date<=? AND l.active=1
      ORDER BY a.start_date DESC,a.id DESC LIMIT 1`,
    [s.staff_id,dutyLocationCode,date],(assignmentError,regularAssignment)=>{
    if(assignmentError)return res.status(500).json({error:assignmentError.message});
    const dutyHours=Number(s.assigned_duty_hours)===8?8:(Number(loc?.duty_hours)===8?8:12);
    const shift=String((activeReliever?s.reliever_shift:
      (temporaryAssignment?.duty_shift||(regularAssignment&&regularAssignment.assigned_shift)||s.assigned_shift))||'');
    const effectiveDutyHours=activeReliever
      ? (Number(s.reliever_duty_hours)===8?8:12)
      : Number(temporaryAssignment?.duty_hours)===8||Number(temporaryAssignment?.duty_hours)===12
        ? Number(temporaryAssignment.duty_hours)
        : regularAssignment
        ? (Number(regularAssignment.duty_hours)===8?8:12)
        : dutyHours;
    if(!shift) return res.status(400).json({error:'No shift has been assigned to this Guard ID. Please contact your Admin.'});
    if(!isShiftAllowedForDuty(shift,effectiveDutyHours)) return res.status(400).json({error:`Invalid shift for ${effectiveDutyHours}-hour location. Allowed: ${shiftForDutyHours(effectiveDutyHours).join(', ')}`});
    checkGeofence(dutyLocationCode,x.location||'',(ge,geo)=>{
    if(ge)return res.status(500).json({error:ge.message});
    if(geo.configured && !geo.allowed) return res.status(403).json({error:geo.error||`You are outside ${dutyLocationCode} geofence (${geo.distance}m / ${geo.radius}m).`});
    const now=new Date(), attendanceDate=getLocalDate(now), time=getLocalTime(now), iso=now.toISOString();
    let scheduledCheckoutAt=null;
    if(!['admin','master_admin'].includes(req.user.role)){
      const standardSchedule=SHIFT_SCHEDULES[shift];
      const schedule=!activeReliever&&!temporaryAssignment?.duty_shift&&regularAssignment&&regularAssignment.assigned_shift===shift
        ? {start:regularAssignment.start_time,end:regularAssignment.end_time}
        : standardSchedule;
      const attendanceWindow=getAttendancePolicyWindow(now,schedule.start,schedule.end);
      if(!isCheckInAllowed(now,attendanceWindow)){
        return res.status(403).json({error:`Check-in is allowed from 15 minutes before through 30 minutes after ${schedule.start} for ${shift}.`});
      }
      scheduledCheckoutAt=attendanceWindow.auto_checkout_at;
    }
    // Never allow a second open shift. This also protects an overnight Night Shift.
    get('SELECT id,check_out FROM attendance WHERE staff_id=? AND check_out IS NULL ORDER BY id DESC LIMIT 1',[targetId],(ae,open)=>{
      if(ae)return res.status(500).json({error:ae.message});
      if(open)return res.status(409).json({error:'An attendance shift is already open. Please Check Out first.'});
      // One attendance record is allowed per shift, so 8-hour locations can have 3
      // separate records on the same calendar date and 12-hour locations can have 2.
      get('SELECT id FROM attendance WHERE staff_id=? AND date=? AND shift=? ORDER BY id DESC LIMIT 1',[targetId,attendanceDate,shift],(de,existing)=>{
        if(de)return res.status(500).json({error:de.message});
        if(existing)return res.status(409).json({error:`${shift} attendance is already completed today`});
        uploadPhoto(x.photo,{staffId:s.staff_id,category:'attendance-check-in',recordId:attendanceDate}).then(photoAsset=>{
          db.run('INSERT INTO attendance(staff_id,name,date,photo,location,duty_location_code,shift,duty_hours,check_in,check_in_at,scheduled_checkout_at,attendance_status,attendance_shift_key) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
            [s.staff_id,s.name,attendanceDate,photoAsset.value,x.location||'',dutyLocationCode,shift,effectiveDutyHours,time,iso,scheduledCheckoutAt,'Present - Shift Started',attendanceShiftClaimKey(s.staff_id,attendanceDate,shift)],function(insertError){
              if(insertError)return removePhoto(photoAsset.value).catch(cleanupError=>
                console.error('Check-in photo cleanup failed:',cleanupError.message))
                .finally(()=>res.status(insertError.code==='SQLITE_CONSTRAINT'?409:500).json({error:insertError.code==='SQLITE_CONSTRAINT'?`${shift} attendance is already completed today`:insertError.message}));
              const attendanceId=this.lastID;
              recordStoredPhoto('attendance',attendanceId,'photo',photoAsset).then(()=>{
                audit(req.user,'ATTENDANCE_CHECKIN',s.staff_id,`${shift}; ${effectiveDutyHours} hour duty; duty location=${dutyLocationCode}`);
                res.status(201).json({
                  id:attendanceId,shift,shift_time:`${SHIFT_SCHEDULES[shift].start} - ${SHIFT_SCHEDULES[shift].end}`,
                  duty_hours:effectiveDutyHours,location_code:dutyLocationCode,checkout_deadline:scheduledCheckoutAt,
                  message:`${shift} check-in saved (${effectiveDutyHours} hour duty)`
                });
              }).catch(metadataError=>db.run('DELETE FROM attendance WHERE id=?',[attendanceId],deleteError=>{
                if(deleteError)console.error(`Attendance ${attendanceId} rollback failed:`,deleteError.message);
                removePhoto(photoAsset.value).catch(cleanupError=>
                  console.error('Check-in photo cleanup failed:',cleanupError.message))
                  .finally(()=>res.status(500).json({error:metadataError.message}));
              }));
            });
        }).catch(uploadError=>{
          console.error(`Check-in photo upload failed for staff ${s.staff_id}:`,uploadError.message);
          res.status(uploadError.status||502).json({error:uploadError.message||'Check-in photo could not be uploaded'});
        });
      });
    });
      });
    });
    });
      });
  });
  });
});
app.put('/api/attendance/:id/checkout',auth,(req,res)=>{
  const selfAttendanceRoles=['field_officer','officer','supervisor','guard'];
  if(!selfAttendanceRoles.includes(req.user.role)) return res.status(403).json({error:'Self check-out is not available for Admin or Master Admin accounts'});
  const checkoutPhoto=String(req.body?.photo||'');
  if(checkoutPhoto&&(!profileImageBuffer(checkoutPhoto)||profileImageBuffer(checkoutPhoto).length>8*1024*1024)){
    return res.status(400).json({error:'Check-out photo must be JPG, JPEG, PNG or WEBP and no larger than 8 MB'});
  }
  const lookup=(cb)=>{ if(req.params.id==='current') return get('SELECT a.*,s.role FROM attendance a LEFT JOIN staff s ON s.staff_id=a.staff_id WHERE a.staff_id=? AND a.check_out IS NULL ORDER BY a.id DESC LIMIT 1',[req.user.staff_id],cb); get('SELECT a.*,s.role FROM attendance a LEFT JOIN staff s ON s.staff_id=a.staff_id WHERE a.id=?',[req.params.id],cb); };
  lookup((err,row)=>{
    if(err)return res.status(500).json({error:err.message}); if(!row)return res.status(404).json({error:'Attendance record not found'});
    if(row.staff_id!==req.user.staff_id)return res.status(403).json({error:'You can check out only your own attendance'});
    if(row.check_out)return res.status(409).json({error:'Already checked out'});
    const now=new Date();
    const deadline=getAttendanceCheckoutDeadline(row);
    const autoCheckout=Boolean(deadline&&deadline<=now);
    const checkoutAt=autoCheckout?deadline:now;
    const details=getAttendanceCheckoutDetails(row,checkoutAt);
    if(!details)return res.status(409).json({error:'Invalid check-in time'});
    const saveCheckout=(photoAsset=null)=>{
    db.run('UPDATE attendance SET check_out=?,hours_worked=?,attendance_status=?,check_out_photo=COALESCE(?,check_out_photo) WHERE id=? AND check_out IS NULL',
      [details.time,details.hours,details.status,photoAsset?.value||null,row.id],function(updateError){
        if(updateError)return photoAsset
          ?removePhoto(photoAsset.value).catch(cleanupError=>console.error('Check-out photo cleanup failed:',cleanupError.message))
            .finally(()=>res.status(500).json({error:updateError.message}))
          :res.status(500).json({error:updateError.message});
        if(!this.changes)return photoAsset
          ?removePhoto(photoAsset.value).catch(cleanupError=>console.error('Check-out photo cleanup failed:',cleanupError.message))
            .finally(()=>res.status(409).json({error:'Already checked out'}))
          :res.status(409).json({error:'Already checked out'});
        const finalizeCheckout=()=>{
        db.run(`UPDATE night_duty_photo_reminders SET status='STOPPED',updated_at=?
          WHERE attendance_id=? AND status IN ('PENDING','TRIGGERED')`,
        [now.toISOString(),row.id],stopError=>{
          if(stopError)console.error(`Night Duty reminders for attendance ${row.id} could not be stopped:`,stopError.message);
        });
        audit(req.user,autoCheckout?'ATTENDANCE_AUTO_CHECKOUT':'ATTENDANCE_CHECKOUT',row.staff_id,`${details.hours} hours; duty=${details.dutyHours}; ${details.status}`);
        res.json({message:autoCheckout?'Automatic check-out time applied':'Check-out saved',hours_worked:details.hours,duty_hours:details.dutyHours,attendance_status:details.status,half_day:details.halfDay,auto_checkout:autoCheckout});
        };
        if(!photoAsset?.uploaded)return finalizeCheckout();
        recordStoredPhoto('attendance',row.id,'check_out_photo',photoAsset).then(finalizeCheckout).catch(metadataError=>{
          db.run(`UPDATE attendance SET check_out=NULL,hours_worked=?,attendance_status=?,
            check_out_photo=NULL WHERE id=?`,[row.hours_worked||0,row.attendance_status||'Present',row.id],rollbackError=>{
            if(rollbackError)console.error(`Check-out ${row.id} rollback failed:`,rollbackError.message);
            removePhoto(photoAsset.value).catch(cleanupError=>console.error('Check-out photo cleanup failed:',cleanupError.message))
              .finally(()=>res.status(500).json({error:metadataError.message}));
          });
        });
      });
    };
    if(!checkoutPhoto)return saveCheckout();
    uploadPhoto(checkoutPhoto,{staffId:row.staff_id,category:'attendance-check-out',recordId:row.id})
      .then(saveCheckout).catch(uploadError=>{
        console.error(`Check-out photo upload failed for staff ${row.staff_id}:`,uploadError.message);
        res.status(uploadError.status||502).json({error:uploadError.message||'Check-out photo could not be uploaded'});
      });
  });
});

app.get('/api/night-duty/photo-reminders/mine',auth,roles('guard','supervisor'),(req,res)=>
  res.status(410).json({error:'Scheduled Night Duty reminder records are retired. Use the attendance-based Point Update monitor.'}));

app.post('/api/night-duty/photo-reminders/:id/complete',auth,roles('guard','supervisor'),(req,res)=>{
  const reminderId=Number(req.params.id);
  const photo=String(req.body?.photo||'');
  const gps=String(req.body?.gps_coordinates||'').trim();
  const clientCapturedAt=String(req.body?.client_captured_at||'');
  const photoBuffer=profileImageBuffer(photo);
  if(!Number.isInteger(reminderId)||reminderId<1)return res.status(400).json({error:'Invalid Night Duty reminder ID'});
  if(!photoBuffer||photoBuffer.length>8*1024*1024)return res.status(400).json({error:'A valid captured photo is required (maximum 8 MB)'});
  if(gps&&!/^-?\d+(?:\.\d+)?,\s*-?\d+(?:\.\d+)?$/.test(gps))return res.status(400).json({error:'Invalid GPS coordinates'});
  if(clientCapturedAt&&!Number.isFinite(Date.parse(clientCapturedAt)))return res.status(400).json({error:'Invalid photo capture time'});
  get(`SELECT r.*,a.check_out,a.scheduled_checkout_at
    FROM night_duty_photo_reminders r JOIN attendance a ON a.id=r.attendance_id
    WHERE r.id=?`,[reminderId],(lookupError,reminder)=>{
    if(lookupError)return res.status(500).json({error:lookupError.message});
    if(!reminder)return res.status(404).json({error:'Night Duty photo reminder not found'});
    if(reminder.staff_id!==req.user.staff_id)return res.status(403).json({error:'You can upload only your own Night Duty photo'});
    if(reminder.check_out||!Number(reminder.enabled)||!['PENDING','TRIGGERED','MISSED'].includes(reminder.status)){
      return res.status(409).json({error:'This Night Duty reminder is no longer active'});
    }
    const now=new Date();
    if(new Date(reminder.scheduled_at)>now)return res.status(409).json({error:'This photo reminder is not due yet'});
    if(new Date(reminder.shift_end_at)<=now)return res.status(409).json({error:'The assigned Night Shift has ended'});
    const capturedAt=now.toISOString();
    db.run('BEGIN IMMEDIATE',beginError=>{
      if(beginError)return res.status(500).json({error:beginError.message});
      db.run(`UPDATE night_duty_photo_reminders SET status='COMPLETED',photo=?,gps_coordinates=?,
          client_captured_at=?,captured_at=?,updated_at=?
        WHERE id=? AND staff_id=? AND status IN ('PENDING','TRIGGERED','MISSED')`,
      [photo,gps,clientCapturedAt||capturedAt,capturedAt,capturedAt,reminderId,req.user.staff_id],function(updateError){
        if(updateError||!this.changes){
          return db.run('ROLLBACK',()=>res.status(409).json({error:updateError?.message||'Reminder was already completed or stopped'}));
        }
        db.run('COMMIT',commitError=>{
          if(commitError)return res.status(500).json({error:commitError.message});
          audit(req.user,'NIGHT_DUTY_PHOTO_UPLOADED',String(reminderId),`${reminder.location_code||''}; ${reminder.shift}`);
          res.json({message:'Night Duty photo uploaded',captured_at:capturedAt});
        });
      });
    });
  });
});

app.get('/api/night-duty/photo-reminders/missed',auth,roles('admin','master_admin','supervisor'),(req,res)=>{
  const supervisor=req.user.role==='supervisor';
  const where=supervisor?'AND (s.parent_id=? OR s.reliever_parent_id=?)':'';
  const params=supervisor?[req.user.staff_id,req.user.staff_id]:[];
  all(`SELECT r.id,r.staff_id,s.name AS staff_name,r.location_code,r.shift,
      r.scheduled_at,r.triggered_at,r.last_reminded_at,r.notification_attempts,r.status
    FROM night_duty_photo_reminders r JOIN staff s ON s.staff_id=r.staff_id
    WHERE r.status='MISSED' ${where}
    ORDER BY r.scheduled_at DESC LIMIT 300`,params,res);
});

let attendanceAutoCheckoutRunning=false;
function scanAttendanceAutoCheckout(){
  if(attendanceAutoCheckoutRunning)return;
  attendanceAutoCheckoutRunning=true;
  const now=new Date();
  db.all(`SELECT * FROM attendance WHERE check_out IS NULL AND COALESCE(check_in,'')!='Manual'
    AND (scheduled_checkout_at IS NULL OR scheduled_checkout_at<=?)`,
    [now.toISOString()],(queryError,rows)=>{
      if(queryError){
        attendanceAutoCheckoutRunning=false;
        console.error('Attendance auto-checkout scan failed:',queryError.message);
        return;
      }
      let remaining=rows.length;
      if(!remaining){attendanceAutoCheckoutRunning=false;return;}
      rows.forEach(row=>{
        const deadline=getAttendanceCheckoutDeadline(row);
        if(!deadline||deadline>now){
          if(!deadline)console.error(`Attendance ${row.id} has no valid shift schedule for automatic check-out`);
          if(!--remaining)attendanceAutoCheckoutRunning=false;
          return;
        }
        const details=getAttendanceCheckoutDetails(row,deadline);
        if(!details){
          console.error(`Attendance ${row.id} has an invalid time range; automatic check-out skipped`);
          if(!--remaining)attendanceAutoCheckoutRunning=false;
          return;
        }
        db.run(`UPDATE attendance SET check_out=?,hours_worked=?,attendance_status=?,scheduled_checkout_at=?
          WHERE id=? AND check_out IS NULL`,
        [details.time,details.hours,details.status,deadline.toISOString(),row.id],function(updateError){
          if(updateError)console.error(`Attendance ${row.id} auto-checkout failed:`,updateError.message);
          else if(this.changes){
            audit({staff_id:'system',role:'system'},'ATTENDANCE_AUTO_CHECKOUT',row.staff_id,
              `${details.hours} hours; duty=${details.dutyHours}; ${details.status}; deadline=${deadline.toISOString()}`);
            db.run(`UPDATE night_duty_photo_reminders SET status='STOPPED',updated_at=?
              WHERE attendance_id=? AND status IN ('PENDING','TRIGGERED')`,
            [now.toISOString(),row.id],stopError=>{
              if(stopError)console.error(`Night Duty reminders for attendance ${row.id} could not be stopped:`,stopError.message);
            });
          }
          if(!--remaining)attendanceAutoCheckoutRunning=false;
        });
      });
    });
}

app.delete('/api/attendance/:id',auth,roles('admin','master_admin'),(req,res)=>run('DELETE FROM attendance WHERE id=?',[req.params.id],res,()=>res.json({message:'Attendance deleted'})));
app.get('/api/attendance/export',auth,roles('admin','master_admin','field_officer'),(req,res)=>{
  const wanted=req.query.role;
  const allowed=['admin','field_officer','officer','supervisor','guard'];
  const roleFilter=allowed.includes(wanted)?wanted:null;
  const dateFilter=req.query.date||'';
  const monthFilter=req.query.month||'';
  const layout=String(req.query.layout||'records');
  if(!['records','matrix','daily'].includes(layout))return res.status(400).json({error:'Choose an attendance records, daily, or monthly matrix export'});
  if(layout==='matrix'&&!/^\d{4}-(0[1-9]|1[0-2])$/.test(monthFilter))return res.status(400).json({error:'A valid month is required for the attendance matrix'});
  if(layout==='daily'&&!/^\d{4}-\d{2}-\d{2}$/.test(dateFilter))return res.status(400).json({error:'A valid date is required for the daily attendance sheet'});
  const actualLocation=`COALESCE(a.duty_location_code,
    (SELECT h.to_location_code FROM guard_assignment_history h WHERE h.guard_id=a.staff_id
      AND h.assignment_type='PERMANENT' AND h.effective_date<=a.date ORDER BY h.effective_date DESC,h.id DESC LIMIT 1),
    (SELECT h.from_location_code FROM guard_assignment_history h WHERE h.guard_id=a.staff_id
      AND h.assignment_type='PERMANENT' ORDER BY h.effective_date,h.id LIMIT 1),s.location_code)`;
  let sql=`SELECT a.date,a.staff_id,a.name,s.role,${actualLocation} AS location_code,a.duty_hours,a.shift,a.check_in,a.check_out,a.hours_worked,a.attendance_status,a.location FROM attendance a LEFT JOIN staff s ON s.staff_id=a.staff_id`;
  const params=[]; const where=[];
  if(roleFilter){where.push('s.role=?');params.push(roleFilter)}
  if(dateFilter){where.push('a.date=?');params.push(dateFilter)}
  if(monthFilter && /^\d{4}-\d{2}$/.test(monthFilter)){where.push('substr(a.date,1,7)=?');params.push(monthFilter)}
  const staffIdFilter=String(req.query.staff_id||'').trim();
  if(layout!=='records'&&staffIdFilter){where.push('instr(lower(a.staff_id),lower(?))>0');params.push(staffIdFilter)}
  const locationFilter=String(req.query.location||'').trim();
  if(locationFilter){where.push(`(LOWER(${actualLocation})=LOWER(?) OR LOWER(COALESCE(a.location,'')) LIKE LOWER(?))`);params.push(locationFilter,'%'+locationFilter+'%')}
  const dutyFilter=String(req.query.duty_hours||'').trim();
  if(dutyFilter==='8' || dutyFilter==='12'){where.push('a.duty_hours=?');params.push(Number(dutyFilter))}
  const shiftFilter=String(req.query.shift||'').trim();
  if(shiftFilter && shiftFilter!=='all'){where.push('a.shift=?');params.push(shiftFilter)}
  if(where.length)sql+=' WHERE '+where.join(' AND ');
  sql+=' ORDER BY a.date DESC,a.id DESC';
  const format=String(req.query.format||'xlsx').toLowerCase();
  if(!['xlsx','csv'].includes(format))return res.status(400).json({error:'Choose Excel (.xlsx) or CSV format'});
  db.all(sql,params,(error,rows)=>{
    if(error)return res.status(500).json({error:error.message});
    let headers=['Date','Staff ID','Name','Role','Location Code','Duty Hours','Shift','Check In','Check Out','Hours','Status','Attendance Location'];
    let values=rows.map(row=>[
      row.date,row.staff_id,row.name,row.role,row.location_code,row.duty_hours,row.shift,
      row.check_in,row.check_out,row.hours_worked,row.attendance_status,row.location
    ]);
    if(layout==='matrix'){
      try{
        ({headers,values}=buildAttendanceMatrix(rows,monthFilter));
      }catch(matrixError){
        return res.status(400).json({error:matrixError.message});
      }
    }else if(layout==='daily'){
      try{
        ({headers,values}=buildDailyAttendanceSheet(rows,dateFilter));
      }catch(sheetError){
        return res.status(400).json({error:sheetError.message});
      }
    }
    const filename=layout==='matrix'
      ? `attendance-matrix-${monthFilter}`
      : layout==='daily'
        ? `attendance-daily-${dateFilter}`
        : `${roleFilter||'all'}-${dateFilter||monthFilter||'all'}-attendance`;
    if(format==='csv'){
      const csv=[headers.join(','),...values.map(row=>row.map(value=>'"'+String(value??'').replace(/"/g,'""')+'"').join(','))].join('\n');
      res.setHeader('Content-Type','text/csv; charset=utf-8');
      res.setHeader('Content-Disposition',`attachment; filename="${filename}.csv"`);
      return res.send('\ufeff'+csv);
    }
    res.setHeader('Content-Type','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition',`attachment; filename="${filename}.xlsx"`);
    res.send(buildAttendanceWorkbook(headers,values));
  });
});

// FINES - Admin and Field Officer can issue fines to Guard or Supervisor. Others can view.
app.get('/api/fines',auth,(req,res)=>{
  const isAdmin=['admin','master_admin'].includes(req.user.role);
  const sql=isAdmin?'SELECT * FROM fines ORDER BY id DESC':'SELECT * FROM fines WHERE guard_id=? ORDER BY id DESC';
  db.all(sql,isAdmin?[]:[req.user.staff_id],(error,rows)=>{
    if(error)return res.status(500).json({error:error.message});
    signPhotoFields(rows||[],['photo']).then(signedRows=>res.json(signedRows))
      .catch(photoError=>res.status(500).json({error:photoError.message}));
  });
});
app.post('/api/fines',auth,roles('admin','master_admin','field_officer'),(req,res)=>{
  const x=req.body||{}; if(!x.target_id||!x.reason||Number(x.amount)<=0)return res.status(400).json({error:'Target ID, reason and positive fine amount are required'});
  get('SELECT role FROM staff WHERE staff_id=?',[x.target_id],(err,s)=>{
    if(err)return res.status(500).json({error:err.message});
    if(!s)return res.status(404).json({error:'Target staff not found'});
    if(!['supervisor','guard'].includes(s.role))return res.status(403).json({error:'Fine can only be issued to Guard or Supervisor'});
    uploadPhoto(String(x.photo||''),{staffId:x.target_id,category:'fine'}).then(photoAsset=>{
      db.run('INSERT INTO fines(guard_id,reason,amount,issued_by,created_at,photo) VALUES(?,?,?,?,?,?)',
        [x.target_id,x.reason,Number(x.amount),req.user.staff_id,new Date().toISOString(),photoAsset.value],function(insertError){
          if(insertError)return removePhoto(photoAsset.value).catch(cleanupError=>
            console.error('Fine photo cleanup failed:',cleanupError.message))
            .finally(()=>res.status(500).json({error:insertError.message}));
          const fineId=this.lastID;
          recordStoredPhoto('fine',fineId,'photo',photoAsset).then(()=>{
            db.run(`INSERT INTO notifications(staff_id,title,message,type) VALUES(?,?,?,'fine')`,
              [x.target_id,'Fine Notification',`Fine of ₹${Number(x.amount)} issued for: ${x.reason}`]);
            audit(req.user,'FINE_ISSUED',x.target_id,`₹${Number(x.amount)} - ${x.reason}`);
            res.status(201).json({id:fineId,message:'Fine added and notification sent'});
          }).catch(metadataError=>db.run('DELETE FROM fines WHERE id=?',[fineId],deleteError=>{
            if(deleteError)console.error(`Fine ${fineId} rollback failed:`,deleteError.message);
            removePhoto(photoAsset.value).catch(cleanupError=>
              console.error('Fine photo cleanup failed:',cleanupError.message))
              .finally(()=>res.status(500).json({error:metadataError.message}));
          }));
        });
    }).catch(uploadError=>{
      console.error(`Fine photo upload failed for staff ${x.target_id}:`,uploadError.message);
      res.status(uploadError.status||502).json({error:uploadError.message||'Fine photo could not be uploaded'});
    });
  });
});

app.get('/api/notifications',auth,(req,res)=>all('SELECT * FROM notifications WHERE staff_id=? ORDER BY id DESC LIMIT 100',[req.user.staff_id],res));
app.put('/api/notifications/:id/read',auth,(req,res)=>run('UPDATE notifications SET is_read=1 WHERE id=? AND staff_id=?',[req.params.id,req.user.staff_id],res,()=>res.json({ok:true})));

// ADVANCE - Admin only.
app.get('/api/advances',auth,(req,res)=>{
  const isAdmin=['admin','master_admin'].includes(req.user.role);
  const sql=isAdmin
    ? `SELECT a.*, s.name AS staff_name, g.name AS given_by_name
       FROM advances a
       LEFT JOIN staff s ON s.staff_id=a.staff_id
       LEFT JOIN staff g ON g.staff_id=a.given_by
       ORDER BY a.id DESC`
    : `SELECT a.*, s.name AS staff_name, g.name AS given_by_name
       FROM advances a
       LEFT JOIN staff s ON s.staff_id=a.staff_id
       LEFT JOIN staff g ON g.staff_id=a.given_by
       WHERE a.staff_id=?
       ORDER BY a.id DESC`;
  all(sql,isAdmin?[]:[req.user.staff_id],res);
});
app.post('/api/advances',auth,roles('admin','master_admin'),(req,res)=>{const x=req.body||{}; if(!x.staff_id||Number(x.amount)<=0)return res.status(400).json({error:'Staff ID and positive advance are required'}); run('INSERT INTO advances(staff_id,amount,note,given_by,created_at) VALUES(?,?,?,?,?)',[x.staff_id,Number(x.amount),x.note||'',req.user.staff_id,new Date().toISOString()],res,row=>{audit(req.user,'ADVANCE_ADDED',x.staff_id,`₹${x.amount}`);res.status(201).json({id:row.lastID,message:'Advance recorded'});});});

app.post('/api/attendance/manual',auth,roles('admin','master_admin'),(req,res)=>{
  const staffId=String(req.body?.staff_id||'').trim(), date=String(req.body?.date||'').trim();
  const requestedShift=String(req.body?.shift||'').trim();
  if(!staffId||!isAssignmentDate(date))return res.status(400).json({error:'Staff ID and valid date are required'});
  if(requestedShift&&!shiftForDutyHours(8).includes(requestedShift)&&!shiftForDutyHours(12).includes(requestedShift)){
    return res.status(400).json({error:'Select a valid attendance shift'});
  }
  get('SELECT * FROM staff WHERE staff_id=?',[staffId],(e,s)=>{
    if(e)return res.status(500).json({error:e.message}); if(!s)return res.status(404).json({error:'Staff ID not found'});
    get(`SELECT id,shift,duty_hours,check_in,check_in_at,check_out,hours_worked,attendance_status,
        duty_location_code,location,attendance_shift_key
      FROM attendance WHERE staff_id=? AND date=?
        AND (?='' OR lower(trim(COALESCE(shift,'')))=lower(trim(?)) OR trim(COALESCE(shift,''))='')
      ORDER BY CASE WHEN ?='' OR lower(trim(COALESCE(shift,'')))=lower(trim(?)) THEN 0 ELSE 1 END,id DESC LIMIT 1`,
    [staffId,date,requestedShift,requestedShift,requestedShift,requestedShift],(de,existing)=>{
      if(de)return res.status(500).json({error:de.message});
      get(`SELECT COALESCE(
        (SELECT h.to_location_code FROM guard_assignment_history h WHERE h.guard_id=? AND h.assignment_type='TEMPORARY'
          AND h.effective_date<=? AND h.end_date>=? ORDER BY h.effective_date DESC,h.id DESC LIMIT 1),
        (SELECT h.to_location_code FROM guard_assignment_history h WHERE h.guard_id=? AND h.assignment_type='PERMANENT'
          AND h.effective_date<=? ORDER BY h.effective_date DESC,h.id DESC LIMIT 1),
        (SELECT h.from_location_code FROM guard_assignment_history h WHERE h.guard_id=? AND h.assignment_type='PERMANENT'
          ORDER BY h.effective_date,h.id LIMIT 1),?) AS duty_location_code,
        (SELECT h.duty_shift FROM guard_assignment_history h WHERE h.guard_id=? AND h.assignment_type='TEMPORARY'
          AND h.effective_date<=? AND h.end_date>=? ORDER BY h.effective_date DESC,h.id DESC LIMIT 1) AS temporary_shift,
        (SELECT h.duty_hours FROM guard_assignment_history h WHERE h.guard_id=? AND h.assignment_type='TEMPORARY'
          AND h.effective_date<=? AND h.end_date>=? ORDER BY h.effective_date DESC,h.id DESC LIMIT 1) AS temporary_duty_hours`,
      [staffId,date,date,staffId,date,staffId,s.location_code,staffId,date,date,staffId,date,date],(locationHistoryError,locationHistory)=>{
        if(locationHistoryError)return res.status(500).json({error:locationHistoryError.message});
        const dutyLocationCode=locationHistory?.duty_location_code||s.location_code;
      get('SELECT duty_hours FROM locations WHERE code=? AND active=1',[dutyLocationCode],(le,loc)=>{
        if(le)return res.status(500).json({error:le.message});
        get(`SELECT st.name AS assigned_shift,lst.start_time,lst.end_time,l.duty_hours
          FROM regular_duty_assignments a
          JOIN shift_types st ON st.id=a.shift_type_id
          JOIN locations l ON l.code=a.location_code
          JOIN location_shift_types lst ON lst.location_code=a.location_code AND lst.shift_type_id=a.shift_type_id
          WHERE a.guard_id=? AND a.location_code=? AND a.active=1 AND a.start_date<=? AND l.active=1
          ORDER BY a.start_date DESC,a.id DESC LIMIT 1`,
        [staffId,dutyLocationCode,date],(regularError,regularAssignment)=>{
          if(regularError)return res.status(500).json({error:regularError.message});
          const activeLegacyReliever=Number(s.is_reliever)===1&&(!s.reliever_until||s.reliever_until>=date);
          const assignedDutyHours=activeLegacyReliever?s.reliever_duty_hours:s.assigned_duty_hours;
          const dh=Number(locationHistory?.temporary_duty_hours)===8?8:
            (Number(locationHistory?.temporary_duty_hours)===12?12:
            (regularAssignment?Number(regularAssignment.duty_hours)===8?8:12:
            (Number(assignedDutyHours)===8?8:
            (Number(assignedDutyHours)===12?12:(Number(loc?.duty_hours)===8?8:12)))));
          const shift=locationHistory?.temporary_shift||
            (regularAssignment&&regularAssignment.assigned_shift)||
            s.reliever_shift||s.assigned_shift||(dh===8?'Morning Shift':'Day Shift');
          const selectedShift=requestedShift||shift;
          if(!isShiftAllowedForDuty(selectedShift,dh)){
            return res.status(400).json({error:`Select a valid ${dh}-hour shift: ${shiftForDutyHours(dh).join(', ')}`});
          }
          const manualCheckInAt=new Date(`${date}T09:00:00`).toISOString();
          if(existing){
            db.run(`UPDATE attendance SET attendance_status='Present - Manual Admin Entry',
              shift=COALESCE(NULLIF(shift,''),?),attendance_shift_key=COALESCE(attendance_shift_key,?),
              location=COALESCE(NULLIF(location,''),'Manual Admin Entry'),
              duty_location_code=COALESCE(NULLIF(duty_location_code,''),?),
              duty_hours=COALESCE(NULLIF(duty_hours,0),?),
              check_in=CASE WHEN COALESCE(check_in,'')='' THEN 'Manual' ELSE check_in END,
              check_in_at=CASE WHEN COALESCE(check_in_at,'')='' THEN ? ELSE check_in_at END,
              check_out=CASE WHEN (COALESCE(check_in,'')='' OR check_in='Manual')
                AND COALESCE(check_out,'')='' THEN 'Manual' ELSE check_out END,
              hours_worked=CASE WHEN (COALESCE(check_in,'')='' OR check_in='Manual')
                AND COALESCE(check_out,'')='' THEN ? ELSE COALESCE(hours_worked,0) END
              WHERE id=?`,
            [selectedShift,attendanceShiftClaimKey(staffId,date,selectedShift),dutyLocationCode,dh,manualCheckInAt,dh,existing.id],function(updateError){
              if(updateError)return res.status(500).json({error:updateError.message});
              audit(req.user,'MANUAL_ATTENDANCE',staffId,
                `${date}; updated existing record ${existing.id} to Present; duty location=${dutyLocationCode}; shift=${selectedShift}; duty hours=${dh}`);
              res.json({
                id:existing.id,
                message:String(existing.attendance_status||'').toLowerCase().startsWith('present')
                  ?'Existing attendance confirmed/updated as Present'
                  :'Existing attendance updated to Present'
              });
            });
            return;
          }
          db.run(`INSERT INTO attendance(staff_id,name,date,photo,location,duty_location_code,shift,duty_hours,
              check_in,check_in_at,check_out,hours_worked,attendance_status,attendance_shift_key)
            VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [s.staff_id,s.name,date,'','Manual Admin Entry',dutyLocationCode,selectedShift,dh,
            'Manual',manualCheckInAt,'Manual',dh,'Present - Manual Admin Entry',attendanceShiftClaimKey(s.staff_id,date,selectedShift)],
          function(insertError){
            if(insertError)return res.status(insertError.code==='SQLITE_CONSTRAINT'?409:500).json({
              error:insertError.code==='SQLITE_CONSTRAINT'?'Attendance for this shift already exists':insertError.message
            });
            audit(req.user,'MANUAL_ATTENDANCE',staffId,
              `${date}; duty location=${dutyLocationCode}; shift=${shift}; duty hours=${dh}`);
            res.status(201).json({id:this.lastID,message:'Manual attendance marked Present'});
          });
        });
      });
      });
    });
  });
});

// ACCOUNT + PAYROLL. Admin can view/pay all staff except Admin's own salary.
// =====================================================
// SECTION: FUNCTION accountForStaff
// =====================================================
function accountForStaff(staffId, payrollPeriod, cb){
  if(payrollPeriod){
    return getPayrollRows(payrollPeriod,(err,rows)=>{
      if(err)return cb(err);
      const row=(rows||[]).find(item=>item.staff_id===staffId);
      if(!row)return cb(new Error('Staff not found'));
      const staff={id:row.id,role:row.role,name:row.name,staff_id:row.staff_id,
        post:row.post,salary:row.salary,contact_number:row.contact_number,status:row.status};
      cb(null,{staff,duty_days:Number(row.duty_days||0),total_hours:0,
        fine:Number(row.fine||0),advance:Number(row.advance||0),paid:Number(row.paid||0),
        total_remaining:Number(row.remaining||0),payable_before_payment:Number(row.net_payable||0),
        paid_status:row.payment_status==='PAID'});
    });
  }
  get('SELECT id,role,name,staff_id,post,salary,contact_number,status FROM staff WHERE staff_id=?',[staffId],(err,st)=>{
    if(err || !st) return cb(err || new Error('Staff not found'));
    db.get('SELECT COALESCE(SUM(amount),0) fine FROM fines WHERE guard_id=?',[staffId],(fe,f)=>{
      if(fe)return cb(fe);
      db.get('SELECT COALESCE(SUM(amount),0) advance FROM advances WHERE staff_id=?',[staffId],(ae,a)=>{
        if(ae)return cb(ae);
        db.get('SELECT COALESCE(SUM(CASE WHEN attendance_status LIKE \'Half Day%\' THEN 0.5 ELSE 1 END),0) duty_days, COALESCE(SUM(hours_worked),0) total_hours FROM attendance WHERE staff_id=? AND check_out IS NOT NULL',[staffId],(de,d)=>{
          if(de)return cb(de);
          db.get('SELECT COALESCE(SUM(amount),0) paid FROM payments WHERE staff_id=?',[staffId],(pe,p)=>{
            if(pe)return cb(pe);
            const fine=Number(f?.fine||0),advance=Number(a?.advance||0),salary=Number(st.salary||0),paid=Number(p?.paid||0);
            const payable=Math.max(0,salary-fine-advance);
            cb(null,{staff:st,duty_days:Number(d?.duty_days||0),total_hours:Number(d?.total_hours||0),fine,advance,paid,total_remaining:Math.max(0,payable-paid),payable_before_payment:payable,paid_status:paid>=payable&&payable>0});
          });
        });
      });
    });
  });
}
// END SECTION: FUNCTION accountForStaff


app.get('/api/account/me',auth,(req,res)=>{
  accountForStaff(req.user.staff_id,null,(err,data)=>err?res.status(500).json({error:err.message}):res.json(data));
});

function parsePayrollPeriod(monthValue,yearValue){
  let month=String(monthValue||'').trim(),year=String(yearValue||'').trim();
  if(!month&&!year){
    const now=new Date();
    month=String(now.getMonth()+1);
    year=String(now.getFullYear());
  }
  if(!/^\d{1,2}$/.test(month)||!/^\d{4}$/.test(year))return null;
  const monthNumber=Number(month);
  if(monthNumber<1||monthNumber>12)return null;
  return `${year}-${String(monthNumber).padStart(2,'0')}`;
}

function payrollPeriodEnd(period){
  const [year,month]=period.split('-').map(Number);
  return new Date(Date.UTC(year,month,0)).toISOString().slice(0,10);
}

function getPayrollRows(period,cb){
  const locationAtPeriod=`COALESCE(
    (SELECT NULLIF(trim(pt.to_location),'') FROM point_transfer_requests pt
      WHERE pt.staff_id=s.staff_id AND pt.status IN ('Approved','Direct')
        AND date(COALESCE(pt.reviewed_at,pt.requested_at))<=date(?)
      ORDER BY COALESCE(pt.reviewed_at,pt.requested_at) DESC,pt.id DESC LIMIT 1),
    (SELECT NULLIF(trim(pt.from_location),'') FROM point_transfer_requests pt
      WHERE pt.staff_id=s.staff_id AND pt.status IN ('Approved','Direct')
      ORDER BY COALESCE(pt.reviewed_at,pt.requested_at) ASC,pt.id ASC LIMIT 1),
    s.location_code
  )`;
  const sql=`SELECT p.*,COALESCE(l.name,'') location_name,
      MAX(0,COALESCE(p.salary,0)-p.fine-p.advance) net_payable,
      MAX(0,MAX(0,COALESCE(p.salary,0)-p.fine-p.advance)-p.paid) remaining,
      CASE
        WHEN p.salary>0 AND MAX(0,MAX(0,COALESCE(p.salary,0)-p.fine-p.advance)-p.paid)=0 THEN 'PAID'
        WHEN p.paid>0 THEN 'PARTIAL'
        ELSE 'PENDING'
      END payment_status
    FROM (
      SELECT s.id,s.role,s.name,s.staff_id,s.contact_number,s.post,s.salary,
        ${locationAtPeriod} AS location_code,
        COALESCE((SELECT SUM(f.amount) FROM fines f WHERE f.guard_id=s.staff_id AND substr(f.created_at,1,7)=?),0) fine,
        COALESCE((SELECT SUM(a.amount) FROM advances a WHERE a.staff_id=s.staff_id AND substr(a.created_at,1,7)=?),0) advance,
        COALESCE((SELECT SUM(day_credit) FROM (
          SELECT at.date,MAX(CASE
            WHEN lower(COALESCE(at.attendance_status,'')) LIKE 'absent%' OR lower(COALESCE(at.attendance_status,'')) LIKE 'leave%' THEN 0
            WHEN lower(COALESCE(at.attendance_status,'')) LIKE 'half day%' THEN 0.5
            WHEN at.hours_worked>=12 OR lower(COALESCE(at.attendance_status,'')) LIKE 'present%'
              OR lower(COALESCE(at.attendance_status,'')) IN ('weekly off worked','weekly off duty','wo worked','wo duty','weeklyoff worked') THEN 1
            WHEN at.hours_worked>=6 THEN 0.5
            ELSE 0 END) AS day_credit
          FROM attendance at WHERE at.staff_id=s.staff_id AND at.check_out IS NOT NULL AND substr(at.date,1,7)=?
          GROUP BY at.date
        )),0) duty_days,
        COALESCE((SELECT COUNT(DISTINCT at.date) FROM attendance at
          WHERE at.staff_id=s.staff_id AND substr(at.date,1,7)=? AND at.check_out IS NOT NULL
            AND lower(COALESCE(at.attendance_status,'')) NOT LIKE 'absent%'
            AND lower(COALESCE(at.attendance_status,'')) NOT LIKE 'leave%'
            AND (at.hours_worked>=6 OR lower(COALESCE(at.attendance_status,'')) LIKE 'half day%'
              OR lower(COALESCE(at.attendance_status,'')) LIKE 'present%'
              OR lower(COALESCE(at.attendance_status,'')) IN ('weekly off worked','weekly off duty','wo worked','wo duty','weeklyoff worked'))),0) present_days,
        COALESCE((SELECT COUNT(DISTINCT at.date) FROM attendance at
          WHERE at.staff_id=s.staff_id AND substr(at.date,1,7)=?),0) attendance_marked_days,
        COALESCE((SELECT COUNT(DISTINCT at.date) FROM attendance at
          WHERE at.staff_id=s.staff_id AND substr(at.date,1,7)=?
            AND (at.check_out IS NOT NULL OR lower(COALESCE(at.attendance_status,''))='weekly off')),0) attendance_covered_days,
        COALESCE((SELECT COUNT(DISTINCT CASE WHEN lower(COALESCE(at.attendance_status,'')) LIKE 'absent%' THEN at.date END) FROM attendance at
          WHERE at.staff_id=s.staff_id AND substr(at.date,1,7)=?),0) absent_days,
        COALESCE((SELECT COUNT(DISTINCT CASE WHEN at.attendance_status LIKE 'Half Day%' THEN at.date END) FROM attendance at
          WHERE at.staff_id=s.staff_id AND substr(at.date,1,7)=?),0) half_day_count,
        COALESCE((SELECT COUNT(DISTINCT CASE WHEN lower(COALESCE(at.attendance_status,'')) LIKE 'leave%' THEN at.date END) FROM attendance at
          WHERE at.staff_id=s.staff_id AND substr(at.date,1,7)=?),0) leave_days,
        COALESCE((SELECT COUNT(DISTINCT CASE WHEN at.attendance_status='Weekly Off' THEN at.date END) FROM attendance at
          WHERE at.staff_id=s.staff_id AND substr(at.date,1,7)=?),0) weekly_off_days,
        COALESCE((SELECT COUNT(DISTINCT CASE WHEN lower(at.attendance_status) IN
          ('weekly off worked','weekly off duty','wo worked','wo duty','weeklyoff worked') THEN at.date END)
          FROM attendance at WHERE at.staff_id=s.staff_id AND substr(at.date,1,7)=?),0) weekly_off_worked_days,
        COALESCE((SELECT SUM(pay.amount) FROM payments pay WHERE pay.staff_id=s.staff_id
          AND COALESCE(NULLIF(pay.payroll_period,''),substr(pay.paid_at,1,7))=?),0) paid
      FROM staff s
      WHERE lower(COALESCE(s.status,'active'))='active'
        AND s.role IN ('field_officer','officer','supervisor','guard')
    ) p LEFT JOIN locations l ON upper(trim(l.code))=upper(trim(p.location_code))
    ORDER BY CASE p.role WHEN 'field_officer' THEN 1 WHEN 'supervisor' THEN 2 ELSE 3 END,p.name`;
  db.all(sql,[payrollPeriodEnd(period),period,period,period,period,period,period,period,period,period,period,period,period],(err,rows)=>{
     if(err)return cb(err);
     const [year,month]=period.split('-').map(Number);
     const calendarDays=new Date(year,month,0).getDate();
     rows=(rows||[]).map(row=>{
       const monthlyGross=Math.max(0,Number(row.salary||0));
       const payroll=calculateMonthlyPayroll({
         monthlyGross,calendarDays,dutyDays:row.duty_days,
         coveredDays:row.attendance_covered_days,absentDays:row.absent_days,leaveDays:row.leave_days
       });
       const {dailyRate,dutyDays,zeroLeaveBonusDays,zeroLeaveBonus}=payroll;
       const grossWithOT=payroll.grossWithOT;
       const payableDays=payroll.payableDays;
       const weeklyOffWorkedDays=Math.max(0,Number(row.weekly_off_worked_days||0));
       const weeklyOffOT=0;
       const proration=monthlyGross?grossWithOT/monthlyGross:0;
       const basic=Math.round(monthlyGross*(10021/22000)*proration*100)/100;
       const da=Math.round(monthlyGross*(4134/22000)*proration*100)/100;
       const hra=Math.round(monthlyGross*(4225/22000)*proration*100)/100;
       const conveyance=Math.round(monthlyGross*(1100/22000)*proration*100)/100;
       const washing=Math.round(monthlyGross*(660/22000)*proration*100)/100;
       const bonusLeave=Math.round((grossWithOT-basic-da-hra-conveyance-washing-zeroLeaveBonus)*100)/100;
       const pfWages=basic+da;
       const employeePF=Math.round(pfWages*0.12);
       const employeeESIC=grossWithOT<=21000?Math.round(grossWithOT*0.0075):0;
       const employerESIC=grossWithOT<=21000?Math.round(grossWithOT*0.0325):0;
       const professionalTax=grossWithOT>0?(month===2?300:200):0;
       const fine=Number(row.fine||0),advance=Number(row.advance||0),paid=Number(row.paid||0);
       const totalDeductions=employeePF+employeeESIC+professionalTax+fine+advance;
       const netPayable=Math.max(0,grossWithOT-totalDeductions);
       const remaining=Math.max(0,netPayable-paid);
       return {...row,duty_days:dutyDays,payable_days:payableDays,calendar_days:calendarDays,
         base_days:payroll.salaryDays,overtime_days:0,daily_rate:dailyRate,
         zero_leave_bonus_eligible:payroll.zeroLeaveBonusEligible,
         zero_leave_bonus_days:zeroLeaveBonusDays,zero_leave_bonus:zeroLeaveBonus,
         other_deductions:0,
         basic_salary:basic,da_vda:da,hra,conveyance_allowance:conveyance,washing_allowance:washing,
         bonus_leave_wages:bonusLeave,pf_wages:Math.round(pfWages*100)/100,
         employee_pf:employeePF,employer_pf:employeePF,employee_esic:employeeESIC,
         employer_esic:employerESIC,professional_tax:professionalTax,
         weekly_off_worked_days:weeklyOffWorkedDays,weekly_off_ot:weeklyOffOT,
         overtime:weeklyOffOT,gross_with_ot:grossWithOT,total_deductions:totalDeductions,
         net_payable:netPayable,remaining,
         payment_status:remaining<=0&&grossWithOT>0?'PAID':paid>0?'PARTIAL':'PENDING'};
     });
     cb(null,rows);
   });
}

app.get('/api/account/payslip',auth,(req,res)=>{
  const period=parsePayrollPeriod(req.query.month,req.query.year);
  if(!period)return res.status(400).json({error:'A valid month and year are required'});
  const isAdmin=['admin','master_admin'].includes(req.user.role);
  const staffId=isAdmin?String(req.query.staff_id||'').trim():'';
  const locationQuery=isAdmin?String(req.query.location_code||'').trim().toLowerCase():'';
  if(isAdmin&&!staffId&&!locationQuery)return res.status(400).json({error:'Search by Staff ID or location to view payslips'});
  getPayrollRows(period,(err,rows)=>{
    if(err)return res.status(500).json({error:err.message});
    if(!isAdmin){
      const own=rows.filter(row=>row.staff_id===req.user.staff_id);
      if(!own.length)return res.status(404).json({error:'No payslip is available for this staff member and month'});
      return res.json(own);
    }
    let filtered=rows;
    if(staffId)filtered=filtered.filter(row=>row.staff_id.toLowerCase()===staffId.toLowerCase());
    if(locationQuery)filtered=filtered.filter(row=>
      String(row.location_code||'').toLowerCase().includes(locationQuery)||
      String(row.location_name||'').toLowerCase().includes(locationQuery));
    if(staffId&&!filtered.length)return res.status(404).json({error:'No active payslip found for this Staff ID and month'});
    res.json(filtered);
  });
});

app.get('/api/account/payslip/pdf',auth,(req,res)=>{
  const period=parsePayrollPeriod(req.query.month,req.query.year);
  if(!period)return res.status(400).json({error:'A valid month and year are required'});
  const isAdmin=['admin','master_admin'].includes(req.user.role);
  const staffId=isAdmin?String(req.query.staff_id||'').trim():req.user.staff_id;
  if(isAdmin&&!staffId)return res.status(400).json({error:'A Staff ID is required'});
  getPayrollRows(period,(err,rows)=>{
    if(err)return res.status(500).json({error:err.message});
    const row=(rows||[]).find(item=>item.staff_id.toLowerCase()===staffId.toLowerCase());
    if(!row)return res.status(404).json({error:'No active payslip found for this Staff ID and month'});
    const filename=`sndf-salary-slip-${String(row.staff_id).replace(/[^a-zA-Z0-9_-]/g,'_')}-${period}.pdf`;
    res.setHeader('Content-Type','application/pdf');
    res.setHeader('Content-Disposition',`attachment; filename="${filename}"`);
    const doc=new PDFDocument({size:'A4',margin:42,info:{Title:`SNDF Salary Slip - ${row.staff_id} - ${period}`,Author:'SNDF Management'}});
    doc.on('error',pdfErr=>{
      console.error('Salary slip PDF generation failed:',pdfErr.message);
      if(!res.headersSent)res.status(500).json({error:'Unable to generate salary slip PDF'});
      else res.destroy(pdfErr);
    });
    doc.pipe(res);
    const left=42,right=doc.page.width-42,width=right-left;
    const logoPath=path.join(__dirname,'assets-logo.png');
    if(fs.existsSync(logoPath))doc.image(logoPath,left,42,{fit:[58,58]});
    doc.fillColor('#153f60').font('Helvetica-Bold').fontSize(17)
      .text('SNDF SECURITY SERVICES',left+(fs.existsSync(logoPath)?70:0),46,{width:width-70});
    doc.fillColor('#536b7e').font('Helvetica').fontSize(10)
      .text('Salary and Payment Statement',left+(fs.existsSync(logoPath)?70:0),70);
    doc.fillColor('#173f5f').font('Helvetica-Bold').fontSize(13)
      .text(`Salary Slip — ${period}`,left,116,{width,align:'right'});
    doc.moveTo(left,137).lineTo(right,137).strokeColor('#15466e').lineWidth(2).stroke();

    const money=value=>`INR ${Number(value||0).toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2})}`;
    let y=151;
    const rowLine=(label,value,{bold=false,fill=null}={})=>{
      const height=23;
      if(y+height>doc.page.height-48){doc.addPage();y=42;}
      if(fill)doc.rect(left,y,width,height).fill(fill);
      doc.fillColor('#21394b').font(bold?'Helvetica-Bold':'Helvetica').fontSize(9)
        .text(label,left+7,y+7,{width:width*0.65-10,lineBreak:false,ellipsis:true});
      doc.text(String(value),left+width*0.65,y+7,{width:width*0.35-8,align:'right',lineBreak:false,ellipsis:true});
      if(!fill)doc.moveTo(left,y+height).lineTo(right,y+height).strokeColor('#d5e0e8').lineWidth(0.5).stroke();
      y+=height;
    };
    const section=title=>{
      if(y+25>doc.page.height-48){doc.addPage();y=42;}
      doc.rect(left,y,width,20).fill('#173f5f');
      doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(9).text(title,left+7,y+6);
      y+=20;
    };
    section('EMPLOYEE DETAILS');
    rowLine('Employee Full Name',row.name||'—');
    rowLine('Employee ID / Staff ID',row.staff_id||'—');
    rowLine('Designation / Post',row.post||row.role||'—');
    rowLine('Location',[row.location_code,row.location_name].filter(Boolean).join(' — ')||'—');
    rowLine('Salary Month and Year',period);
    section('ATTENDANCE AND PAY');
    rowLine('Monthly Basic Salary',money(row.salary));
    rowLine('Total Calendar Days',Number(row.calendar_days||0));
    rowLine('Present Days',Number(row.present_days||0));
    rowLine('Absent Days',Number(row.absent_days||0));
    rowLine('Payable Duty Days',Number(row.duty_days||0).toLocaleString('en-IN',{maximumFractionDigits:1}));
    rowLine('Zero Leave Bonus Eligibility',row.zero_leave_bonus_eligible?'Yes':'No');
    rowLine('Bonus Days',Number(row.zero_leave_bonus_days||0));
    rowLine('Bonus Amount',money(row.zero_leave_bonus));
    rowLine('Gross Salary',money(row.gross_with_ot),{bold:true,fill:'#e8f0f7'});
    section('DEDUCTIONS AND NET PAY');
    rowLine('PF Deduction',money(row.employee_pf));
    rowLine('ESIC Deduction',money(row.employee_esic));
    rowLine('Professional Tax',money(row.professional_tax));
    rowLine('Fine',money(row.fine));
    rowLine('Advance',money(row.advance));
    rowLine('Other Deductions',money(row.other_deductions));
    rowLine('Total Deductions',money(row.total_deductions),{bold:true,fill:'#e8f0f7'});
    rowLine('Final Net Payable Salary',money(row.net_payable),{bold:true,fill:'#e5f1df'});
    rowLine('Amount Paid',money(row.paid));
    rowLine('Remaining Balance',money(row.remaining));
    rowLine('Payment Status',String(row.payment_status||'PENDING').toUpperCase());
    doc.end();
  });
});

app.get('/api/account/payroll',auth,roles('admin','master_admin'),(req,res)=>{
  const period=parsePayrollPeriod(req.query.month,req.query.year);
  if(!period)return res.status(400).json({error:'A valid month and year are required'});
  getPayrollRows(period,(err,rows)=>err?res.status(500).json({error:err.message}):res.json(rows));
});

app.post('/api/payments',auth,roles('admin','master_admin'),(req,res)=>{
  const x=req.body||{}; const staffId=String(x.staff_id||'').trim(),amount=Number(x.amount);
  const rawPeriod=String(x.period||'').trim(),[periodYear,periodMonth]=rawPeriod.split('-');
  const payrollPeriod=parsePayrollPeriod(periodMonth,periodYear);
  if(!staffId || !Number.isFinite(amount) || amount<=0)return res.status(400).json({error:'Staff ID and positive payment amount are required'});
  if(!payrollPeriod)return res.status(400).json({error:'A valid payroll month is required'});
  accountForStaff(staffId,payrollPeriod,(err,a)=>{
    if(err)return res.status(err.message==='Staff not found'?404:500).json({error:err.message});
    if(a.staff.status&&String(a.staff.status).toLowerCase()!=='active')return res.status(403).json({error:'Inactive staff cannot be paid from current payroll'});
    if(a.staff.role==='admin')return res.status(403).json({error:'Admin payment is not applicable'});
    if(amount>a.total_remaining)return res.status(400).json({error:`Payment cannot exceed remaining salary ₹${a.total_remaining}`});
    if(Math.abs(amount-a.total_remaining)>0.005)return res.status(400).json({error:'Only the full remaining balance can be paid from this screen'});
    const paidAt=new Date().toISOString(),note=x.note||'Salary payment';
    db.run(`INSERT INTO payments(staff_id,amount,paid_by,paid_at,note,payroll_period)
      SELECT ?,?,?,?,?,? WHERE ?<=MAX(0,
        ?-COALESCE((SELECT SUM(amount) FROM payments
          WHERE staff_id=? AND COALESCE(NULLIF(payroll_period,''),substr(paid_at,1,7))=?),0)
      )`,[staffId,amount,req.user.staff_id,paidAt,note,payrollPeriod,amount,
      a.payable_before_payment,staffId,payrollPeriod],function(writeErr){
      if(writeErr)return res.status(500).json({error:writeErr.message});
      if(!this.changes)return res.status(400).json({error:'The remaining salary changed. Reload payroll and try again.'});
      audit(req.user,'PAYMENT_COMPLETED',staffId,`₹${amount} for ${payrollPeriod}`);
      res.status(201).json({message:'Payment completed',amount,period:payrollPeriod,remaining:a.total_remaining-amount});
    });
  });
});

app.post('/api/payments/location',auth,roles('admin','master_admin'),(req,res)=>{
  const x=req.body||{},locationCode=String(x.location_code||'').trim(),rawPeriod=String(x.period||'').trim(),[periodYear,periodMonth]=rawPeriod.split('-');
  const payrollPeriod=parsePayrollPeriod(periodMonth,periodYear);
  if(!locationCode || locationCode.length>100)return res.status(400).json({error:'A valid location is required'});
  if(!payrollPeriod)return res.status(400).json({error:'A valid payroll month is required'});
  getPayrollRows(payrollPeriod,(payrollErr,rows)=>{
    if(payrollErr)return res.status(500).json({error:payrollErr.message});
    const dueRows=(rows||[]).filter(row=>row.location_code===locationCode&&Number(row.remaining||0)>0);
    if(!dueRows.length)return res.status(400).json({error:'No outstanding payroll balance at this location for the selected month'});
    const paidAt=new Date().toISOString(),note=`Location payroll payment - ${locationCode}`;
    const source=dueRows.map((_,index)=>`SELECT ? staff_id,? amount,? net_payable${index<dueRows.length-1?' UNION ALL ':''}`).join('');
    const rowParams=dueRows.flatMap(row=>[row.staff_id,row.remaining,row.net_payable]);
    db.run(`INSERT INTO payments(staff_id,amount,paid_by,paid_at,note,payroll_period)
      SELECT p.staff_id,p.amount,?,?,?,? FROM (${source}) p
      WHERE p.amount<=MAX(0,p.net_payable-COALESCE((SELECT SUM(old.amount) FROM payments old
        WHERE old.staff_id=p.staff_id AND COALESCE(NULLIF(old.payroll_period,''),substr(old.paid_at,1,7))=?),0))`,
    [req.user.staff_id,paidAt,note,payrollPeriod,...rowParams,payrollPeriod],function(writeErr){
      if(writeErr)return res.status(500).json({error:writeErr.message});
      if(!this.changes)return res.status(400).json({error:'No outstanding payroll balance at this location for the selected month'});
      audit(req.user,'LOCATION_PAYMENTS_COMPLETED',locationCode,`${this.changes} employees paid for ${payrollPeriod}`);
      res.status(201).json({message:'Location payroll payments completed',location_code:locationCode,period:payrollPeriod,count:this.changes});
    });
  });
});

app.get('/api/payments',auth,(req,res)=>{
  const adminUser=['admin','master_admin'].includes(req.user.role),requestedStaffId=String(req.query.staff_id||'').trim();
  const month=String(req.query.month||'').trim(),year=String(req.query.year||'').trim(),params=[];
  const payPeriod="COALESCE(NULLIF(pay.payroll_period,''),substr(pay.paid_at,1,7))";
  const historicalLocation=`COALESCE(
    (SELECT NULLIF(trim(pt.to_location),'') FROM point_transfer_requests pt
      WHERE pt.staff_id=pay.staff_id AND pt.status IN ('Approved','Direct')
        AND date(COALESCE(pt.reviewed_at,pt.requested_at))<=date(${payPeriod}||'-01','start of month','+1 month','-1 day')
      ORDER BY COALESCE(pt.reviewed_at,pt.requested_at) DESC,pt.id DESC LIMIT 1),
    (SELECT NULLIF(trim(pt.from_location),'') FROM point_transfer_requests pt
      WHERE pt.staff_id=pay.staff_id AND pt.status IN ('Approved','Direct')
      ORDER BY COALESCE(pt.reviewed_at,pt.requested_at) ASC,pt.id ASC LIMIT 1)
  )`;
  let sql=`SELECT p.*,s.name,s.role,COALESCE(p.payroll_location_code,s.location_code) location_code,COALESCE(l.name,'') location_name
    FROM (
      SELECT pay.*,${historicalLocation} payroll_location_code FROM payments pay WHERE 1=1`;
  if(adminUser&&requestedStaffId){sql+=' AND pay.staff_id=?';params.push(requestedStaffId);}
  else if(!adminUser){sql+=' AND pay.staff_id=?';params.push(req.user.staff_id);}
  if(month||year){
    const period=parsePayrollPeriod(month,year);
    if(!period)return res.status(400).json({error:'A valid month and year are required'});
    sql+=` AND ${payPeriod}=?`;
    params.push(period);
  }
  sql+=`) p LEFT JOIN staff s ON s.staff_id=p.staff_id
    LEFT JOIN locations l ON upper(trim(l.code))=upper(trim(COALESCE(p.payroll_location_code,s.location_code)))
    ORDER BY p.paid_at DESC,p.id DESC`;
  all(sql,params,res);
});

function excelColumnName(number){
  let name='';
  while(number){const remainder=(number-1)%26;name=String.fromCharCode(65+remainder)+name;number=Math.floor((number-1)/26);}
  return name;
}

function excelXml(value){
  return String(value??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&apos;');
}

function zipCrc32(buffer){
  let crc=0xffffffff;
  for(const byte of buffer){
    crc^=byte;
    for(let bit=0;bit<8;bit++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);
  }
  return (crc^0xffffffff)>>>0;
}

function makeZip(files){
  const localParts=[],centralParts=[];
  let localOffset=0;
  const now=new Date(),dosTime=(now.getHours()<<11)|(now.getMinutes()<<5)|Math.floor(now.getSeconds()/2);
  const dosDate=((Math.max(1980,now.getFullYear())-1980)<<9)|((now.getMonth()+1)<<5)|now.getDate();
  for(const file of files){
    const name=Buffer.from(file.name,'utf8'),contents=Buffer.from(file.contents,'utf8'),compressed=deflateRawSync(contents),crc=zipCrc32(contents);
    const local=Buffer.alloc(30+name.length);
    local.writeUInt32LE(0x04034b50,0);local.writeUInt16LE(20,4);local.writeUInt16LE(0x0800,6);local.writeUInt16LE(8,8);
    local.writeUInt16LE(dosTime,10);local.writeUInt16LE(dosDate,12);local.writeUInt32LE(crc,14);
    local.writeUInt32LE(compressed.length,18);local.writeUInt32LE(contents.length,22);local.writeUInt16LE(name.length,26);local.writeUInt16LE(0,28);name.copy(local,30);
    localParts.push(local,compressed);
    const central=Buffer.alloc(46+name.length);
    central.writeUInt32LE(0x02014b50,0);central.writeUInt16LE(20,4);central.writeUInt16LE(20,6);central.writeUInt16LE(0x0800,8);central.writeUInt16LE(8,10);
    central.writeUInt16LE(dosTime,12);central.writeUInt16LE(dosDate,14);central.writeUInt32LE(crc,16);
    central.writeUInt32LE(compressed.length,20);central.writeUInt32LE(contents.length,24);central.writeUInt16LE(name.length,28);
    central.writeUInt16LE(0,30);central.writeUInt16LE(0,32);central.writeUInt16LE(0,34);central.writeUInt16LE(0,36);
    central.writeUInt32LE(0,38);central.writeUInt32LE(localOffset,42);name.copy(central,46);
    centralParts.push(central);
    localOffset+=local.length+compressed.length;
  }
  const centralDirectory=Buffer.concat(centralParts),end=Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(0,4);end.writeUInt16LE(0,6);
  end.writeUInt16LE(files.length,8);end.writeUInt16LE(files.length,10);
  end.writeUInt32LE(centralDirectory.length,12);end.writeUInt32LE(localOffset,16);end.writeUInt16LE(0,20);
  return Buffer.concat([...localParts,centralDirectory,end]);
}

function buildSalaryWorkbook(period,reportLabel,locationCode,rows,headers,values){
  const rowXml=(rowIndex,items,styleIndex)=>{
    const cells=items.map((value,index)=>{
      const ref=`${excelColumnName(index+1)}${rowIndex}`,numeric=typeof value==='number'&&Number.isFinite(value);
      return numeric
        ?`<c r="${ref}" s="4"><v>${value}</v></c>`
        :`<c r="${ref}" s="${styleIndex||5}" t="inlineStr"><is><t xml:space="preserve">${excelXml(value)}</t></is></c>`;
    }).join('');
    return `<row r="${rowIndex}">${cells}</row>`;
  };
  const totals=key=>rows.reduce((sum,row)=>sum+Number(row[key]||0),0);
  const metadata=[reportLabel,`Salary month: ${period}`,`Location: ${locationCode||'All locations'}`,`Active staff: ${rows.length}`];
  const summary=[`Gross salary: INR ${totals('salary').toLocaleString('en-IN')}`,`Net payable: INR ${totals('net_payable').toLocaleString('en-IN')}`,`Paid: INR ${totals('paid').toLocaleString('en-IN')}`,`Remaining: INR ${totals('remaining').toLocaleString('en-IN')}`];
  const dataRows=values.map((row,index)=>rowXml(index+5,row,index%2?6:5)).join('');
  const widths=[24,16,20,16,24,14,16,14,14,16,16,18,16];
  const cols=widths.map((width,index)=>`<col min="${index+1}" max="${index+1}" width="${width}" customWidth="1"/>`).join('');
  const lastRow=Math.max(4,4+values.length),lastColumn=excelColumnName(headers.length);
  const worksheet=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
      <dimension ref="A1:${lastColumn}${lastRow}"/>
      <sheetViews><sheetView workbookViewId="0"><pane ySplit="4" topLeftCell="A5" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
      <sheetFormatPr defaultRowHeight="15"/><cols>${cols}</cols><sheetData>
        <row r="1" ht="28" customHeight="1">${rowXml(1,['SNDF MANAGEMENT | SALARY REPORT'],1)}</row>
        ${rowXml(2,metadata,2)}
        ${rowXml(3,summary,2)}
        ${rowXml(4,headers,3)}
        ${dataRows}
      </sheetData>
      <autoFilter ref="A4:${lastColumn}${lastRow}"/>
      <mergeCells count="1"><mergeCell ref="A1:${lastColumn}1"/></mergeCells>
      <pageMargins left="0.25" right="0.25" top="0.5" bottom="0.5" header="0.2" footer="0.2"/>
    </worksheet>`;
  const styles=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
      <numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;₹&quot;#,##0.00"/></numFmts>
      <fonts count="4">
        <font><sz val="11"/><name val="Calibri"/></font>
        <font><b/><sz val="16"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
        <font><b/><sz val="10"/><color rgb="FF173F5F"/><name val="Calibri"/></font>
        <font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
      </fonts>
      <fills count="5">
        <fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>
        <fill><patternFill patternType="solid"><fgColor rgb="FF08284F"/><bgColor indexed="64"/></patternFill></fill>
        <fill><patternFill patternType="solid"><fgColor rgb="FF155BB2"/><bgColor indexed="64"/></patternFill></fill>
        <fill><patternFill patternType="solid"><fgColor rgb="FFF4F8FC"/><bgColor indexed="64"/></patternFill></fill>
      </fills>
      <borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>
        <border><left/><right/><top/><bottom style="thin"><color rgb="FFDCE5ED"/></bottom><diagonal/></border>
      </borders>
      <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
      <cellXfs count="7">
        <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
        <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
        <xf numFmtId="0" fontId="2" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>
        <xf numFmtId="0" fontId="3" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
        <xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/>
        <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1"/>
        <xf numFmtId="0" fontId="0" fillId="4" borderId="1" xfId="0" applyFill="1" applyBorder="1"/>
      </cellXfs>
      <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
    </styleSheet>`;
  const workbook=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
      <sheets><sheet name="Salary Status" sheetId="1" r:id="rId1"/></sheets>
    </workbook>`;
  const files=[
    {name:'[Content_Types].xml',contents:'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>'},
    {name:'_rels/.rels',contents:'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'},
    {name:'xl/workbook.xml',contents:workbook},
    {name:'xl/_rels/workbook.xml.rels',contents:'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'},
    {name:'xl/worksheets/sheet1.xml',contents:worksheet},
    {name:'xl/styles.xml',contents:styles}
  ];
  return makeZip(files);
}

function buildAttendanceWorkbook(headers,values){
  const cellXml=(value,rowIndex,colIndex)=>{
    const ref=`${excelColumnName(colIndex+1)}${rowIndex}`;
    let style=0;
    if(rowIndex===1) style=1;
    else if(colIndex===0||colIndex===1||colIndex===2) style=2;
    else if(colIndex===headers.length-1) style=6;
    else if(value==='P') style=3;
    else if(value==='H') style=4;
    else if(value==='A') style=5;
    if(typeof value==='number'&&Number.isFinite(value))return `<c r="${ref}" s="${style}"><v>${value}</v></c>`;
    return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${excelXml(value)}</t></is></c>`;
  };
  const rowXml=(rowIndex,items)=>`<row r="${rowIndex}" ht="${rowIndex===1?28:22}" customHeight="1">${items.map((value,index)=>cellXml(value,rowIndex,index)).join('')}</row>`;
  const lastColumn=excelColumnName(headers.length),lastRow=Math.max(1,values.length+1);
  const widths=headers.map((header,index)=>index<3?(index===0?24:index===1?16:18):(index===headers.length-1?19:5.5));
  const cols=`<cols>${widths.map((width,index)=>`<col min="${index+1}" max="${index+1}" width="${width}" customWidth="1"/>`).join('')}</cols>`;
  const worksheet=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
      <dimension ref="A1:${lastColumn}${lastRow}"/>
      <sheetViews><sheetView workbookViewId="0"><pane xSplit="3" ySplit="1" topLeftCell="D2" activePane="bottomRight" state="frozen"/></sheetView></sheetViews>
      ${cols}<sheetFormatPr defaultRowHeight="20"/>
      <sheetData>${rowXml(1,headers)}${values.map((row,index)=>rowXml(index+2,row)).join('')}</sheetData>
      <autoFilter ref="A1:${lastColumn}${lastRow}"/>
    </worksheet>`;
  const styles=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
      <fonts count="3">
        <font><sz val="10"/><name val="Calibri"/></font>
        <font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font>
        <font><b/><sz val="10"/><name val="Calibri"/></font>
      </fonts>
      <fills count="5"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>
        <fill><patternFill patternType="solid"><fgColor rgb="FF23844B"/><bgColor indexed="64"/></patternFill></fill>
        <fill><patternFill patternType="solid"><fgColor rgb="FFFFE699"/><bgColor indexed="64"/></patternFill></fill>
        <fill><patternFill patternType="solid"><fgColor rgb="FFF4CCCC"/><bgColor indexed="64"/></patternFill></fill>
      </fills>
      <borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FFD9E2D9"/></left><right style="thin"><color rgb="FFD9E2D9"/></right><top style="thin"><color rgb="FFD9E2D9"/></top><bottom style="thin"><color rgb="FFD9E2D9"/></bottom><diagonal/></border></borders>
      <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
      <cellXfs count="7">
        <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1"/>
        <xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" />
        <xf numFmtId="0" fontId="2" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1"/>
        <xf numFmtId="0" fontId="2" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" />
        <xf numFmtId="0" fontId="2" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" />
        <xf numFmtId="0" fontId="2" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" />
        <xf numFmtId="0" fontId="2" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1"/>
      </cellXfs>
    </styleSheet>`;
  const files=[
    {name:'[Content_Types].xml',contents:'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>'},
    {name:'_rels/.rels',contents:'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'},
    {name:'xl/workbook.xml',contents:'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Attendance" sheetId="1" r:id="rId1"/></sheets></workbook>'},
    {name:'xl/_rels/workbook.xml.rels',contents:'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'},
    {name:'xl/worksheets/sheet1.xml',contents:worksheet},
    {name:'xl/styles.xml',contents:styles}
  ];
  return makeZip(files);
}

app.get('/api/account/payroll/report',auth,roles('admin','master_admin'),(req,res)=>{
  const period=parsePayrollPeriod(req.query.month,req.query.year);
  if(!period)return res.status(400).json({error:'A valid month and year are required'});
  const reportType=String(req.query.type||'monthly'),format=String(req.query.format||'xlsx');
  const reportLabels={monthly:'Monthly Salary Report',all_staff:'All Staff Salary Report',single_staff:'Single Staff Salary Report',location:'Location-wise Salary Report',pending:'Pending Payment Report'};
  if(!reportLabels[reportType])return res.status(400).json({error:'Invalid salary report type'});
  if(!['xlsx','pdf'].includes(format))return res.status(400).json({error:'Choose Excel or PDF format'});
  const staffId=String(req.query.staff_id||'').trim(),locationCode=String(req.query.location_code||'').trim();
  if(reportType==='single_staff'&&!staffId)return res.status(400).json({error:'Select a staff member for this report'});
  if(reportType==='location'&&!locationCode)return res.status(400).json({error:'Select a location for this report'});
  getPayrollRows(period,(err,allRows)=>{
    if(err)return res.status(500).json({error:err.message});
    let rows=allRows;
    if(reportType==='single_staff')rows=rows.filter(row=>row.staff_id===staffId);
    if(reportType==='location')rows=rows.filter(row=>row.location_code===locationCode);
    if(reportType==='pending')rows=rows.filter(row=>row.payment_status!=='PAID');
    const headers=['Staff Name','Staff ID','Designation','Location Code','Location Name','Salary Month','Monthly Salary','Fine','Advance','Net Payable','Amount Paid','Remaining Amount','Payment Status'];
    const values=rows.map(row=>[
      row.name,row.staff_id,row.post||row.role,row.location_code||'',row.location_name||'',period,
      Number(row.salary||0),Number(row.fine||0),Number(row.advance||0),Number(row.net_payable||0),
      Number(row.paid||0),Number(row.remaining||0),row.payment_status
    ]);
    const filename=`sndf-${reportType}-${period}.${format}`;
    if(format==='xlsx'){
      let buffer;
      try{buffer=buildSalaryWorkbook(period,reportLabels[reportType],locationCode,rows,headers,values);}
      catch(writeErr){
        console.error('Payroll Excel generation failed:',writeErr.message);
        return res.status(500).json({error:'Unable to generate salary report'});
      }
      res.setHeader('Content-Type','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition',`attachment; filename="${filename}"`);
      return res.status(200).send(buffer);
    }

    res.setHeader('Content-Type','application/pdf');
    res.setHeader('Content-Disposition',`attachment; filename="${filename}"`);
    const doc=new PDFDocument({size:'A3',layout:'landscape',margin:24,info:{Title:reportLabels[reportType],Author:'SNDF Management'}});
    doc.on('error',pdfErr=>{
      console.error('Payroll PDF generation failed:',pdfErr.message);
      if(!res.headersSent)res.status(500).end();
      else res.destroy(pdfErr);
    });
    doc.pipe(res);
    const columns=[
      ['Staff Name',140],['Staff ID',82],['Designation',110],['Location',130],['Month',75],
      ['Salary',90],['Fine',75],['Advance',80],['Net Payable',95],['Paid',85],['Remaining',95],['Status',80]
    ];
    const tableWidth=columns.reduce((sum,column)=>sum+column[1],0),margin=24,rowHeight=23;
    let y=24;
    const drawHeading=()=>{
      doc.fillColor('#08284f').font('Helvetica-Bold').fontSize(18).text('SNDF MANAGEMENT',margin,y);
      y+=25;
      doc.fillColor('#26384a').font('Helvetica-Bold').fontSize(12).text(reportLabels[reportType],margin,y);
      y+=18;
      doc.font('Helvetica').fontSize(9).text(`Salary month: ${period}    Location: ${locationCode||'All locations'}    Active staff: ${rows.length}`,margin,y);
      y+=15;
      const totals=[['Gross salary','salary'],['Net payable','net_payable'],['Paid','paid'],['Remaining','remaining']];
      doc.font('Helvetica-Bold').fontSize(9);
      let x=margin;
      totals.forEach(([label,key])=>{
        doc.text(`${label}: INR ${rows.reduce((sum,row)=>sum+Number(row[key]||0),0).toLocaleString('en-IN')}`,x,y,{width:250});
        x+=260;
      });
      y+=18;
      let cellX=margin;
      columns.forEach(([label,width])=>{
        doc.rect(cellX,y,width,rowHeight).fill('#155bb2');
        doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(8).text(label,cellX+4,y+7,{width:width-8,height:rowHeight-8,lineBreak:false,ellipsis:true});
        cellX+=width;
      });
      y+=rowHeight;
    };
    drawHeading();
    if(!rows.length){
      doc.fillColor('#607487').font('Helvetica').fontSize(11).text('No salary records match this report.',margin,y+8);
    }
    rows.forEach((row,index)=>{
      if(y+rowHeight>doc.page.height-24){
        doc.addPage({size:'A3',layout:'landscape',margin:24});
        y=24;
        drawHeading();
      }
      const data=[row.name,row.staff_id,row.post||row.role,row.location_code||'—',period,
        `INR ${Number(row.salary||0).toLocaleString('en-IN')}`,`INR ${Number(row.fine||0).toLocaleString('en-IN')}`,
        `INR ${Number(row.advance||0).toLocaleString('en-IN')}`,`INR ${Number(row.net_payable||0).toLocaleString('en-IN')}`,
        `INR ${Number(row.paid||0).toLocaleString('en-IN')}`,`INR ${Number(row.remaining||0).toLocaleString('en-IN')}`,row.payment_status];
      let x=margin;
      columns.forEach(([,width],columnIndex)=>{
        doc.rect(x,y,width,rowHeight).fill(index%2?'#f2f6fa':'#ffffff').stroke('#dbe3eb');
        doc.fillColor('#17283d').font('Helvetica').fontSize(8).text(String(data[columnIndex]??''),x+4,y+7,{width:width-8,height:rowHeight-8,lineBreak:false,ellipsis:true});
        x+=width;
      });
      y+=rowHeight;
    });
    doc.end();
  });
});


// Point Transfer: Supervisor / Field Officer request; Admin approves and changes the assigned point.
app.get('/api/point-transfers',auth,(req,res)=>{
  const sql=['admin','master_admin'].includes(req.user.role)
    ? "SELECT * FROM point_transfer_requests ORDER BY CASE status WHEN 'Pending' THEN 0 ELSE 1 END, id DESC LIMIT 200"
    : 'SELECT * FROM point_transfer_requests WHERE staff_id=? ORDER BY id DESC LIMIT 50';
  all(sql,['admin','master_admin'].includes(req.user.role)?[]:[req.user.staff_id],res);
});
app.post('/api/point-transfers',auth,roles('supervisor','officer','field_officer'),(req,res)=>{
  const to=String(req.body?.to_location||'').trim();
  const reason=String(req.body?.reason||'').trim();
  if(!to) return res.status(400).json({error:'Select the new point / Location Code'});
  if(to===String(req.user.location_code||'')) return res.status(400).json({error:'New point must be different from current point'});
  get('SELECT id FROM locations WHERE code=? AND active=1',[to],(e,loc)=>{
    if(e) return res.status(500).json({error:e.message});
    const allowed = !!loc;
    if(!allowed) return res.status(400).json({error:'Invalid Location Code'});
    get("SELECT id FROM point_transfer_requests WHERE staff_id=? AND status='Pending'",[req.user.staff_id],(pe,pending)=>{
      if(pe)return res.status(500).json({error:pe.message});
      if(pending)return res.status(409).json({error:'A point transfer request is already pending'});
      run('INSERT INTO point_transfer_requests(staff_id,staff_name,staff_role,from_location,to_location,reason,status,requested_at) VALUES(?,?,?,?,?,?,?,?)',
        [req.user.staff_id,req.user.name,req.user.role,req.user.location_code||'',to,reason,'Pending',new Date().toISOString()],res,row=>{
          audit(req.user,'POINT_TRANSFER_REQUESTED',req.user.staff_id,`${req.user.location_code||''} -> ${to}`);
          res.status(201).json({id:row.lastID,message:'Point transfer request sent to Admin'});
        });
    });
  });
});
app.put('/api/point-transfers/:id/approve',auth,roles('admin','master_admin'),(req,res)=>{
  get("SELECT * FROM point_transfer_requests WHERE id=?",[req.params.id],(e,r)=>{
    if(e)return res.status(500).json({error:e.message});
    if(!r)return res.status(404).json({error:'Transfer request not found'});
    if(r.status!=='Pending')return res.status(409).json({error:'Request already reviewed'});
    if(r.staff_role==='guard')return res.status(409).json({error:'Guard location transfers must use the Guard Transfer manager to preserve Parent ID and transfer history.'});
    db.serialize(()=>{
      db.run("UPDATE staff SET location_code=?, reliever_parent_id=COALESCE((SELECT staff_id FROM staff WHERE role='supervisor' AND location_code=? AND status='active' ORDER BY id LIMIT 1),''),assigned_shift=NULL,assigned_duty_hours=NULL,assigned_by=NULL,assigned_at=NULL WHERE staff_id=? AND role IN ('field_officer','officer','supervisor','guard')",[r.to_location,r.to_location,r.staff_id],function(ue){
        if(ue)return res.status(500).json({error:ue.message});
        if(this.changes!==1)return res.status(404).json({error:'Staff member not found'});
        db.run("UPDATE point_transfer_requests SET status='Approved',reviewed_at=?,reviewed_by=? WHERE id=?",[new Date().toISOString(),req.user.staff_id,r.id],(re)=>{
          if(re)return res.status(500).json({error:re.message});
          audit(req.user,'POINT_TRANSFER_APPROVED',r.staff_id,`${r.from_location||''} -> ${r.to_location}`);
          res.json({message:'Point transfer approved',staff_id:r.staff_id,new_location:r.to_location});
        });
      });
    });
  });
});
// DIRECT POINT TRANSFER - Admin/Master Admin can change any non-admin staff point by Staff ID without a request.
app.put('/api/point-transfers/direct',auth,roles('admin','master_admin'),(req,res)=>{
  const staffId=String(req.body?.staff_id||'').trim();
  const to=String(req.body?.to_location||'').trim();
  const reason=String(req.body?.reason||'').trim();
  if(!staffId||!to)return res.status(400).json({error:'Staff ID and new Location Code are required'});
  get('SELECT * FROM staff WHERE staff_id=?',[staffId],(e,s)=>{
    if(e)return res.status(500).json({error:e.message});
    if(!s)return res.status(404).json({error:'Staff ID not found'});
    if(['master_admin','admin'].includes(s.role))return res.status(403).json({error:'Admin/Master Admin point cannot be changed from Point Transfer'});
    if(s.role==='guard')return res.status(409).json({error:'Use the Guard Transfer manager for a Guard permanent transfer so Parent ID and history are updated together.'});
    get('SELECT code FROM locations WHERE code=? AND active=1',[to],(le,loc)=>{
      if(le)return res.status(500).json({error:le.message});
      if(!loc)return res.status(400).json({error:'Invalid or inactive Location Code'});
      if(String(s.location_code||'')===to)return res.status(400).json({error:'Staff is already assigned to this point'});
      db.run("UPDATE staff SET location_code=?, reliever_parent_id=COALESCE((SELECT staff_id FROM staff WHERE role='supervisor' AND location_code=? AND status='active' ORDER BY id LIMIT 1),''),assigned_shift=NULL,assigned_duty_hours=NULL,assigned_by=NULL,assigned_at=NULL WHERE staff_id=?",[to,to,staffId],function(ue){
        if(ue)return res.status(500).json({error:ue.message});
        if(this.changes!==1)return res.status(404).json({error:'Staff member not found'});
        run('INSERT INTO point_transfer_requests(staff_id,staff_name,staff_role,from_location,to_location,reason,status,requested_at,reviewed_at,reviewed_by) VALUES(?,?,?,?,?,?,?,?,?,?)',
          [s.staff_id,s.name,s.role,s.location_code||'',to,reason||'Direct transfer by Admin','Direct',new Date().toISOString(),new Date().toISOString(),req.user.staff_id],res,()=>{
            audit(req.user,'POINT_TRANSFER_DIRECT',s.staff_id,`${s.location_code||''} -> ${to}${reason?` | ${reason}`:''}`);
            res.json({message:`Point changed successfully for ${s.staff_id}`,staff_id:s.staff_id,new_location:to});
          });
      });
    });
  });
});

app.put('/api/point-transfers/:id/reject',auth,roles('admin','master_admin'),(req,res)=>{
  get("SELECT * FROM point_transfer_requests WHERE id=?",[req.params.id],(e,r)=>{
    if(e)return res.status(500).json({error:e.message}); if(!r)return res.status(404).json({error:'Transfer request not found'});
    if(r.status!=='Pending')return res.status(409).json({error:'Request already reviewed'});
    run("UPDATE point_transfer_requests SET status='Rejected',reviewed_at=?,reviewed_by=? WHERE id=?",[new Date().toISOString(),req.user.staff_id,r.id],res,()=>{audit(req.user,'POINT_TRANSFER_REJECTED',r.staff_id,r.to_location);res.json({message:'Point transfer rejected'});});
  });
});

// Notice / Help.
app.get('/api/notices',auth,(req,res)=>{ const sql=['admin','master_admin'].includes(req.user.role) ? 'SELECT * FROM notices ORDER BY id DESC LIMIT 200' : "SELECT * FROM notices WHERE to_role=? OR to_role='all' OR from_role=? ORDER BY id DESC LIMIT 200"; all(sql,['admin','master_admin'].includes(req.user.role)?[]:[req.user.role,req.user.role],res); });
app.post('/api/notices',auth,roles('admin','master_admin'),(req,res)=>{const x=req.body||{},message=String(x.message||'').trim(); if(!x.to_role||!message)return res.status(400).json({error:'Recipient and message required'}); run('INSERT INTO notices(from_role,to_role,message,created_at) VALUES(?,?,?,?)',[req.user.role,x.to_role,message,new Date().toISOString()],res,()=>res.status(201).json({message:'Notice sent'}));});

// Edit an existing notice (Admin / Master Admin only).
app.put('/api/notices/:id',auth,roles('admin','master_admin'),(req,res)=>{
  const id=Number(req.params.id);
  const message=String(req.body?.message||'').trim();
  if(!Number.isInteger(id)||id<=0)return res.status(400).json({error:'Invalid notice ID'});
  if(!message)return res.status(400).json({error:'Notice message is required'});
  db.run('UPDATE notices SET message=? WHERE id=?',[message,id],function(err){
    if(err)return res.status(500).json({error:err.message});
    if(!this.changes)return res.status(404).json({error:'Notice not found'});
    if(typeof audit==='function')audit(req.user,'NOTICE_UPDATED',String(id),message);
    res.json({message:'Notice updated successfully'});
  });
});

// Delete an existing notice (Admin / Master Admin only).
app.delete('/api/notices/:id',auth,roles('admin','master_admin'),(req,res)=>{
  const id=Number(req.params.id);
  if(!Number.isInteger(id)||id<=0)return res.status(400).json({error:'Invalid notice ID'});
  db.run('DELETE FROM notices WHERE id=?',[id],function(err){
    if(err)return res.status(500).json({error:err.message});
    if(!this.changes)return res.status(404).json({error:'Notice not found'});
    if(typeof audit==='function')audit(req.user,'NOTICE_DELETED',String(id),'Notice deleted');
    res.json({message:'Notice deleted successfully'});
  });
});

app.get('/api/help',auth,(req,res)=>{ const sql=['admin','master_admin'].includes(req.user.role)?'SELECT * FROM help_requests ORDER BY id DESC LIMIT 200':'SELECT * FROM help_requests WHERE from_id=? OR (from_id IS NULL AND from_role=?) ORDER BY id DESC LIMIT 200'; all(sql,['admin','master_admin'].includes(req.user.role)?[]:[req.user.staff_id,req.user.role],res); });
app.post('/api/help',auth,(req,res)=>{const message=String(req.body?.message||'').trim(); if(!message)return res.status(400).json({error:'Help message required'}); run('INSERT INTO help_requests(from_role,from_id,message,created_at) VALUES(?,?,?,?)',[req.user.role,req.user.staff_id,message,new Date().toISOString()],res,()=>res.status(201).json({message:'Help request sent'}));});
app.put('/api/help/:id/reply',auth,roles('admin','master_admin'),(req,res)=>{
  const response=String(req.body?.response||'').trim();
  if(!response)return res.status(400).json({error:'Reply message is required'});
  run('UPDATE help_requests SET response=? WHERE id=?',[response,req.params.id],res,result=>{
    if(!result.changes)return res.status(404).json({error:'Help request not found'});
    res.json({message:'Reply sent'});
  });
});

// REPORTS + AUDIT LOGS - Admin only.
app.get('/api/reports/summary',auth,roles('admin','master_admin'),(req,res)=>{
  const month=/^\\d{4}-\\d{2}$/.test(String(req.query.month||''))?String(req.query.month):new Date().toISOString().slice(0,7);
  const out={month};
  db.get(`SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN attendance_status LIKE 'Half Day%' THEN .5 ELSE 1 END),0) AS duty_days,
    COALESCE(SUM(hours_worked),0) AS hours FROM attendance WHERE substr(date,1,7)=? AND check_out IS NOT NULL`,[month],(e,a)=>{
    if(e)return res.status(500).json({error:e.message}); out.attendance=a;
    db.get(`SELECT COALESCE(SUM(amount),0) AS fines FROM fines WHERE substr(created_at,1,7)=?`,[month],(e,f)=>{
      if(e)return res.status(500).json({error:e.message}); out.fines=f?.fines||0;
      db.get(`SELECT COALESCE(SUM(amount),0) AS payments FROM payments
              WHERE COALESCE(NULLIF(payroll_period,''),substr(paid_at,1,7))=?`,[month],(e,p)=>{
        if(e)return res.status(500).json({error:e.message}); out.payments=p?.payments||0;
        res.json(out);
      });
    });
  });
});
app.get('/api/audit-logs',auth,roles('admin','master_admin'),(req,res)=>{
  const limit=Math.min(500,Math.max(1,Number(req.query.limit||200)));
  all(`SELECT * FROM audit_logs ORDER BY id DESC LIMIT ${limit}`,[],res);
});
app.get('/api/audit-logs/export',auth,roles('admin','master_admin'),(req,res)=>{
  db.all('SELECT * FROM audit_logs ORDER BY id DESC',(err,rows)=>{
    if(err)return res.status(500).json({error:err.message});
    const headers=['ID','Actor ID','Actor Role','Action','Target ID','Details','Created At'];
    const val=v=>{let x=String(v??'');return /[",\\n\\r]/.test(x)?'"'+x.replace(/"/g,'""')+'"':x};
    const csv=[headers.join(','),...rows.map(r=>[r.id,r.actor_id,r.actor_role,r.action,r.target_id,r.details,r.created_at].map(val).join(','))].join('\\n');
    res.setHeader('Content-Type','text/csv; charset=utf-8');
    res.setHeader('Content-Disposition','attachment; filename="sndf-audit-log.csv"');
    res.send('\\ufeff'+csv);
  });
});
app.get('/api/reports/payroll/export',auth,roles('admin','master_admin'),(req,res)=>{
  const month=/^\\d{4}-\\d{2}$/.test(String(req.query.month||''))?String(req.query.month):new Date().toISOString().slice(0,7);
  getPayrollRows(month,(error,rows)=>{
    if(error)return res.status(500).json({error:error.message});
    const headers=['Staff Name','Staff ID','Designation','Location Code','Salary Month','Salary','Fine','Advance','Net Payable','Paid','Remaining','Payment Status'];
    const csvCell=value=>'"'+String(value??'').replace(/"/g,'""')+'"';
    const csvRows=rows.map(row=>[
      row.name,row.staff_id,row.post||row.role,row.location_code,month,row.salary,row.fine,row.advance,
      row.net_payable,row.paid,row.remaining,row.payment_status
    ]);
    const csv=[headers,...csvRows].map(row=>row.map(csvCell).join(',')).join('\r\n');
    res.setHeader('Content-Type','text/csv; charset=utf-8');
    res.setHeader('Content-Disposition',`attachment; filename="sndf-payroll-${month}.csv"`);
    res.send('\ufeff'+csv);
  });
});

// Login supports all six configured staff roles.
app.post('/api/login',(req,res)=>{
  const {staff_id,password,role}=req.body||{};
  const validRoles=['master_admin','admin','field_officer','officer','supervisor','guard'];
  if(!staff_id||!password||(role!==undefined&&!validRoles.includes(role)))return res.status(400).json({error:'Enter a valid Staff ID and password'});

  // ============================= LOGIN =============================
  // Passwords are stored as bcrypt hashes. Verify the entered password
  // after finding the account by Staff ID; older clients may still supply a role.
  const roleFilter=role===undefined?'':' AND role=?';
  const loginParams=role===undefined?[String(staff_id).trim()]:[String(staff_id).trim(),role];
  get(`SELECT id,role,name,staff_id,password,post,salary,location_code,parent_id,status,suspended_until,dob,department,contact_number,dp,age,height,weight,blood_group,qualification,physical_level,medical_level,skills,police_verification,driving_license,training_details,work_experience,photo_front,photo_back,photo_left,photo_right,is_reliever FROM staff WHERE staff_id=?${roleFilter}`,loginParams,async (err,user)=>{
    if(err)return res.status(500).json({error:err.message});
    if(!user)return res.status(401).json({error:'Wrong Staff ID or password'});

    let passwordOk=false;
    try { passwordOk=await bcrypt.compare(String(password),String(user.password)); } catch(e) { passwordOk=false; }

    // Legacy plain-text passwords are migrated to bcrypt after a successful login.
    if(!passwordOk && String(user.password)===String(password)){
      passwordOk=true;
      try { const hashed=await bcrypt.hash(String(password),12); db.run('UPDATE staff SET password=? WHERE id=?',[hashed,user.id],()=>{}); } catch(e) {}
    }
    if(!passwordOk)return res.status(401).json({error:'Wrong Staff ID or password'});
    delete user.password;
    if(user.status==='suspended'&&user.suspended_until&&new Date(user.suspended_until)>new Date())return res.status(403).json({error:`Account suspended until ${new Date(user.suspended_until).toLocaleString()}`});
    const redirect={master_admin:'admin.html',admin:'admin.html',field_officer:'field-officer.html',officer:'officer.html',supervisor:'supervisor.html',guard:'guard.html'}[user.role];
    audit({staff_id:user.staff_id,role:user.role},'LOGIN_SUCCESS',user.staff_id,'Successful login');
    const token=signAuthToken(user);
    signPhotoFields([user],['dp','photo_front','photo_back','photo_left','photo_right'])
      .then(([signedUser])=>res.json({message:'Login successful',redirect,user:signedUser,token}))
      .catch(photoError=>res.status(500).json({error:photoError.message}));
  });
});

app.get('/api/stats',auth,(req,res)=>{
  const requestedDate=String(req.query.date||'').trim();
  const today=requestedDate||getLocalDate(new Date());
  if(!/^\d{4}-\d{2}-\d{2}$/.test(today))return res.status(400).json({error:'A valid attendance date is required'});
  const parsedDate=new Date(today+'T00:00:00Z');
  if(!Number.isFinite(parsedDate.getTime())||parsedDate.toISOString().slice(0,10)!==today)return res.status(400).json({error:'A valid attendance date is required'});
  const month=today.slice(0,7);
  const sql=`SELECT
    (SELECT COUNT(*) FROM staff WHERE status='active') staff,
    (SELECT COUNT(*) FROM staff WHERE status='active' AND role='guard') total_guards,
    (SELECT COUNT(DISTINCT staff_id) FROM attendance WHERE date=? AND (attendance_status LIKE 'Present%' OR attendance_status IS NULL)) present,
    (SELECT COUNT(DISTINCT staff_id) FROM attendance WHERE date=? AND check_in IS NOT NULL AND check_out IS NULL AND (attendance_status LIKE 'Present%' OR attendance_status IS NULL)) on_duty,
    (SELECT COUNT(*) FROM staff WHERE status='active' AND role='guard' AND staff_id NOT IN (SELECT DISTINCT staff_id FROM attendance WHERE date=? AND (attendance_status LIKE 'Present%' OR attendance_status IS NULL))) absent_guards,
    (SELECT COUNT(*) FROM staff WHERE is_reliever=1 AND status='active') relievers,
    (SELECT COUNT(*) FROM locations) active_sites,
    (SELECT COALESCE(SUM(salary),0) FROM staff WHERE status='active' AND role IN ('guard','supervisor','officer','field_officer')) monthly_payroll,
    (SELECT COALESCE(SUM(amount),0) FROM fines) fine_total,
    (SELECT COALESCE(SUM(salary),0) FROM staff WHERE role='guard') salary_total
  `;
  db.get(sql,[today,today,today],(err,row)=>err?res.status(500).json({error:err.message}):res.json({...row,report_date:today}));
});
app.get('/',(req,res)=>res.sendFile(path.join(frontendPath,'index.html')));

// =====================================================
// LOCATION MANAGEMENT
// Admin can create, edit, delete and list locations.
// GPS coordinates and allowed radius are stored in SQLite.
// =====================================================
db.run(`CREATE TABLE IF NOT EXISTS locations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  address TEXT DEFAULT '',
  latitude REAL NOT NULL,
  longitude REAL NOT NULL,
  radius_meters INTEGER NOT NULL DEFAULT 200,
  duty_shift TEXT NOT NULL DEFAULT '12_hour',
  duty_hours INTEGER NOT NULL DEFAULT 12,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP
)`);
// Location duty-shift migration: 12-hour or 8-hour duty per location.
db.run("ALTER TABLE locations ADD COLUMN duty_shift TEXT NOT NULL DEFAULT '12_hour'",()=>{});
// Reliever shift migration: stores assigned duty hours and shift separately.
db.run("ALTER TABLE staff ADD COLUMN reliever_duty_hours INTEGER DEFAULT 12",()=>{});
db.run("ALTER TABLE staff ADD COLUMN reliever_shift TEXT DEFAULT 'Day Shift'",()=>{});
db.run("ALTER TABLE locations ADD COLUMN duty_hours INTEGER NOT NULL DEFAULT 12",()=>{});
// Multiple-location assignment for Field Officer / Officer.
db.run(`CREATE TABLE IF NOT EXISTS location_assignments (
  id INTEGER PRIMARY KEY AUTOINCREMENT, location_id INTEGER, location_code TEXT NOT NULL,
  staff_id TEXT NOT NULL, assigned_by TEXT NOT NULL, assigned_at TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(location_id,staff_id)
)`);

// TEMP: Main Office assignments are enabled for Field Officer testing.
// Restore the Admin-only restriction after testing; do not delete these assignment rows here.
// Railway migration: older databases may already contain location_assignments
// without the newer location_id column. Add missing columns safely, then backfill
// location_id from the stored location_code. This prevents SQLITE_ERROR on the
// Location Management -> Location Assignment section after a redeploy.
function ensureLocationAssignmentSchema(done){
  db.run(`CREATE TABLE IF NOT EXISTS location_assignments (
    id INTEGER PRIMARY KEY AUTOINCREMENT, location_id INTEGER, location_code TEXT NOT NULL,
    staff_id TEXT NOT NULL, assigned_by TEXT NOT NULL, assigned_at TEXT DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(location_id,staff_id)
  )`,createError=>{
  if(createError)return done(createError);
  const required = [
    ['location_id','INTEGER'],
    ['location_code','TEXT'],
    ['staff_id','TEXT'],
    ['assigned_by','TEXT'],
    ['assigned_at','TEXT DEFAULT CURRENT_TIMESTAMP']
  ];
  db.all('PRAGMA table_info(location_assignments)', [], (err, cols)=>{
    if(err) return done(err);
    const existing = new Set((cols || []).map(c=>c.name));
    const missing = required.filter(([name])=>!existing.has(name));
    const addNext = (i)=>{
      if(i >= missing.length){
        db.run(`UPDATE location_assignments
                SET location_id=(SELECT l.id FROM locations l WHERE l.code=location_assignments.location_code)
                WHERE location_id IS NULL`, (e)=>{
          if(e) return done(e);
          db.run('CREATE INDEX IF NOT EXISTS idx_location_assignments_staff ON location_assignments(staff_id)',indexError=>{
            done(indexError||null);
          });
        });
        return;
      }
      const [name,type] = missing[i];
      db.run(`ALTER TABLE location_assignments ADD COLUMN ${name} ${type}`, (e)=>{
        if(e) return done(e);
        addNext(i+1);
      });
    };
    addNext(0);
  });
  });
}

function ensureTableColumns(table,definitions,done){
  db.all(`PRAGMA table_info(${table})`,[],(error,columns)=>{
    if(error)return done(error);
    const existing=new Set((columns||[]).map(column=>column.name));
    const missing=definitions.filter(([name])=>!existing.has(name));
    let index=0;
    const addNext=()=>{
      if(index>=missing.length)return done(null);
      const [name,type]=missing[index++];
      db.run(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`,alterError=>
        alterError?done(alterError):addNext());
    };
    addNext();
  });
}

function ensureAttendanceShiftKeySchema(done){
  ensureTableColumns('attendance',[['attendance_shift_key','TEXT']],columnError=>{
    if(columnError)return done(columnError);
    db.run(`CREATE UNIQUE INDEX IF NOT EXISTS idx_attendance_shift_key
      ON attendance(attendance_shift_key) WHERE attendance_shift_key IS NOT NULL`,done);
  });
}

function ensureAlarmTaskSchema(done){
  ensureTableColumns('alarm_schedule_settings',[['generation','INTEGER NOT NULL DEFAULT 1']],scheduleError=>{
    if(scheduleError)return done(scheduleError);
    ensureTableColumns('alarm_tasks',[
      ['generation','INTEGER NOT NULL DEFAULT 1'],
      ['client_captured_at','TEXT']
    ],taskError=>{
      if(taskError)return done(taskError);
      db.run(`CREATE UNIQUE INDEX IF NOT EXISTS idx_alarm_tasks_schedule_staff_time
        ON alarm_tasks(schedule_id,generation,staff_id,scheduled_at)`,indexError=>{
        if(indexError)return done(indexError);
        db.run(`CREATE INDEX IF NOT EXISTS idx_alarm_tasks_status_time ON alarm_tasks(status,scheduled_at)`,statusIndexError=>{
          if(statusIndexError)return done(statusIndexError);
          db.run(`CREATE INDEX IF NOT EXISTS idx_alarm_tasks_staff_status ON alarm_tasks(staff_id,status,scheduled_at)`,done);
        });
      });
    });
  });
}

function ensurePointMonitoringSchema(done){
  const statements=[
    `CREATE TABLE IF NOT EXISTS device_preferences (
      staff_id TEXT NOT NULL,
      device_id TEXT NOT NULL,
      camera_permission TEXT NOT NULL DEFAULT 'unknown',
      camera_setup_complete INTEGER NOT NULL DEFAULT 0 CHECK(camera_setup_complete IN (0,1)),
      notification_permission TEXT NOT NULL DEFAULT 'unknown',
      alarm_enabled INTEGER NOT NULL DEFAULT 0 CHECK(alarm_enabled IN (0,1)),
      push_supported INTEGER NOT NULL DEFAULT 0 CHECK(push_supported IN (0,1)),
      user_agent TEXT,
      updated_at TEXT NOT NULL,
      PRIMARY KEY(staff_id,device_id)
    )`,
    `CREATE TABLE IF NOT EXISTS night_duty_photo_reminders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      attendance_id INTEGER NOT NULL,
      staff_id TEXT NOT NULL,
      location_code TEXT,
      shift TEXT NOT NULL,
      scheduled_at TEXT NOT NULL,
      shift_end_at TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
      status TEXT NOT NULL DEFAULT 'PENDING'
        CHECK(status IN ('PENDING','TRIGGERED','MISSED','COMPLETED','STOPPED')),
      triggered_at TEXT,
      last_reminded_at TEXT,
      missed_notified_at TEXT,
      notification_attempts INTEGER NOT NULL DEFAULT 0,
      photo TEXT,
      gps_coordinates TEXT,
      client_captured_at TEXT,
      captured_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(attendance_id,scheduled_at)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_night_duty_photo_due
      ON night_duty_photo_reminders(status,scheduled_at,shift_end_at)`,
    `CREATE INDEX IF NOT EXISTS idx_night_duty_photo_staff
      ON night_duty_photo_reminders(staff_id,status,scheduled_at)`,
    `CREATE TABLE IF NOT EXISTS night_duty_photo_deliveries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      reminder_id INTEGER NOT NULL,
      recipient_id TEXT NOT NULL,
      event_key TEXT NOT NULL,
      delivered_at TEXT NOT NULL,
      UNIQUE(reminder_id,recipient_id,event_key)
    )`,
    `CREATE TABLE IF NOT EXISTS point_monitoring_settings (
      id INTEGER PRIMARY KEY CHECK(id=1),
      shift_start TEXT NOT NULL DEFAULT '22:00',
      shift_end TEXT NOT NULL DEFAULT '06:00',
      time_zone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
      interval_minutes INTEGER NOT NULL DEFAULT 60,
      grace_minutes INTEGER NOT NULL DEFAULT 10,
      reminder_minutes INTEGER NOT NULL DEFAULT 15,
      escalation_minutes INTEGER NOT NULL DEFAULT 30,
      updated_by TEXT,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS night_hourly_photo_settings (
      location_code TEXT PRIMARY KEY,
      enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
      updated_by TEXT,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS night_hourly_photo_setting_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      location_code TEXT NOT NULL,
      previous_enabled INTEGER NOT NULL CHECK(previous_enabled IN (0,1)),
      enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
      changed_by TEXT NOT NULL,
      changed_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS point_update_shift_settings (
      location_code TEXT NOT NULL,
      shift TEXT NOT NULL,
      enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
      updated_by TEXT,
      updated_at TEXT NOT NULL,
      PRIMARY KEY(location_code,shift)
    )`,
    `CREATE TABLE IF NOT EXISTS point_update_shift_setting_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      location_code TEXT NOT NULL,
      shift TEXT NOT NULL,
      previous_enabled INTEGER NOT NULL CHECK(previous_enabled IN (0,1)),
      enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
      changed_by TEXT NOT NULL,
      changed_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS point_update_alerts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      staff_id TEXT NOT NULL,
      attendance_id INTEGER NOT NULL,
      due_at TEXT NOT NULL,
      missed_at TEXT NOT NULL,
      shift_end_at TEXT NOT NULL,
      location_code TEXT,
      location_name TEXT,
      last_update_at TEXT,
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      priority TEXT NOT NULL DEFAULT 'NORMAL',
      acknowledged_by TEXT,
      acknowledged_at TEXT,
      escalated_at TEXT,
      last_reminded_at TEXT,
      reminder_count INTEGER NOT NULL DEFAULT 0,
      completed_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(staff_id,attendance_id,due_at)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_point_updates_attendance_time
      ON point_updates(attendance_id,captured_at,id)`,
    `CREATE INDEX IF NOT EXISTS idx_point_update_alerts_attendance
      ON point_update_alerts(attendance_id,status,due_at)`,
    `CREATE TABLE IF NOT EXISTS point_alert_deliveries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      alert_id INTEGER NOT NULL,
      recipient_id TEXT NOT NULL,
      event_key TEXT NOT NULL,
      delivered_at TEXT NOT NULL,
      UNIQUE(alert_id,recipient_id,event_key)
    )`,
    `CREATE TABLE IF NOT EXISTS point_monitoring_demo_settings (
      id INTEGER PRIMARY KEY CHECK(id=1),
      enabled INTEGER NOT NULL DEFAULT 0,
      test_interval_minutes INTEGER NOT NULL DEFAULT 2,
      reminder_interval_minutes INTEGER NOT NULL DEFAULT 1,
      alarm_duration_minutes INTEGER NOT NULL DEFAULT 10,
      camera_enabled INTEGER NOT NULL DEFAULT 0,
      location_code TEXT,
      staff_id TEXT,
      next_cycle_at TEXT,
      updated_by TEXT,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS point_monitoring_demo_cycles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      staff_id TEXT NOT NULL,
      staff_name TEXT NOT NULL,
      location_code TEXT NOT NULL,
      location_name TEXT NOT NULL,
      scheduled_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING',
      triggered_at TEXT,
      last_reminded_at TEXT,
      reminder_count INTEGER NOT NULL DEFAULT 0,
      completed_at TEXT,
      resolved_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(staff_id,scheduled_at)
    )`,
    `CREATE TABLE IF NOT EXISTS point_monitoring_demo_updates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      cycle_id INTEGER NOT NULL UNIQUE,
      staff_id TEXT NOT NULL,
      location_code TEXT NOT NULL,
      gps_coordinates TEXT NOT NULL,
      photo TEXT,
      point_status TEXT NOT NULL,
      remarks TEXT,
      captured_at TEXT NOT NULL,
      server_timestamp TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS point_monitoring_demo_deliveries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      cycle_id INTEGER NOT NULL,
      recipient_id TEXT NOT NULL,
      event_key TEXT NOT NULL,
      delivered_at TEXT NOT NULL,
      UNIQUE(cycle_id,recipient_id,event_key)
    )`,
    `CREATE TABLE IF NOT EXISTS point_monitoring_scheduler_lock (
      id INTEGER PRIMARY KEY CHECK(id=1),
      owner TEXT,
      lease_until TEXT
    )`,
    `CREATE TABLE IF NOT EXISTS alarm_schedule_settings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      location_code TEXT NOT NULL,
      shift TEXT NOT NULL,
      generation INTEGER NOT NULL DEFAULT 1,
      alarm_start_time TEXT NOT NULL,
      alarm_end_time TEXT NOT NULL,
      first_alarm_time TEXT NOT NULL,
      repeat_minutes INTEGER NOT NULL,
      reminder_minutes INTEGER NOT NULL DEFAULT 15,
      photo_reminder INTEGER NOT NULL DEFAULT 1 CHECK(photo_reminder IN (0,1)),
      point_update_reminder INTEGER NOT NULL DEFAULT 1 CHECK(point_update_reminder IN (0,1)),
      enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
      updated_by TEXT,
      updated_at TEXT NOT NULL,
      UNIQUE(location_code,shift)
    )`,
    `CREATE TABLE IF NOT EXISTS point_alarm_config (
      location_code TEXT NOT NULL,
      shift_type_id INTEGER NOT NULL,
      shift TEXT NOT NULL,
      alarm_start_time TEXT NOT NULL,
      alarm_end_time TEXT NOT NULL,
      first_alarm_time TEXT NOT NULL,
      repeat_minutes INTEGER NOT NULL DEFAULT 60,
      reminder_minutes INTEGER NOT NULL DEFAULT 15,
      photo_reminder INTEGER NOT NULL DEFAULT 1 CHECK(photo_reminder IN (0,1)),
      point_update_reminder INTEGER NOT NULL DEFAULT 1 CHECK(point_update_reminder IN (0,1)),
      enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
      generation INTEGER NOT NULL DEFAULT 1,
      updated_by TEXT,
      updated_at TEXT NOT NULL,
      PRIMARY KEY(location_code,shift_type_id)
    )`,
    `CREATE TABLE IF NOT EXISTS point_alarm_tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      location_code TEXT NOT NULL,
      shift_type_id INTEGER NOT NULL,
      shift TEXT NOT NULL,
      generation INTEGER NOT NULL,
      staff_id TEXT NOT NULL,
      scheduled_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING'
        CHECK(status IN ('PENDING','TRIGGERED','MISSED','COMPLETED','STOPPED')),
      triggered_at TEXT,
      completed_at TEXT,
      last_notified_at TEXT,
      notification_attempts INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(location_code,shift_type_id,generation,staff_id,scheduled_at)
    )`,
    `CREATE TABLE IF NOT EXISTS point_update_submissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id INTEGER NOT NULL UNIQUE REFERENCES point_alarm_tasks(id) ON DELETE CASCADE,
      location_code TEXT NOT NULL,
      shift_type_id INTEGER NOT NULL,
      staff_id TEXT NOT NULL,
      photo TEXT NOT NULL,
      gps_coordinates TEXT NOT NULL,
      point_update_text TEXT NOT NULL,
      client_captured_at TEXT,
      captured_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`,
    'CREATE INDEX IF NOT EXISTS idx_point_alarm_tasks_staff_status ON point_alarm_tasks(staff_id,status,scheduled_at)',
    'CREATE INDEX IF NOT EXISTS idx_point_alarm_tasks_location_status ON point_alarm_tasks(location_code,status,scheduled_at)',
    `CREATE TABLE IF NOT EXISTS alarm_tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      schedule_id INTEGER NOT NULL,
      generation INTEGER NOT NULL DEFAULT 1,
      staff_id TEXT NOT NULL,
      location_code TEXT NOT NULL,
      shift TEXT NOT NULL,
      scheduled_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING',
      triggered_at TEXT,
      completed_at TEXT,
      photo TEXT,
      gps_coordinates TEXT,
      point_update_text TEXT,
      client_captured_at TEXT,
      captured_at TEXT,
      last_notified_at TEXT,
      notification_attempts INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(schedule_id,generation,staff_id,scheduled_at)
    )`,
    `CREATE TABLE IF NOT EXISTS alarm_scheduler_state (
      id INTEGER PRIMARY KEY CHECK(id=1),
      last_scan_at TEXT
    )`,
    `CREATE TABLE IF NOT EXISTS alarm_scheduler_lock (
      id INTEGER PRIMARY KEY CHECK(id=1),
      owner TEXT,
      lease_until TEXT
    )`
  ];
  const runNext=(index)=>{
    if(index>=statements.length){
      db.all('PRAGMA table_info(point_alarm_config)',[],(configInfoError,configColumns)=>{
        if(configInfoError)return done(configInfoError);
        const primaryKeyColumns=(configColumns||[]).filter(column=>Number(column.pk)>0)
          .sort((a,b)=>a.pk-b.pk).map(column=>column.name);
        if(primaryKeyColumns.length===2&&primaryKeyColumns[0]==='location_code'&&primaryKeyColumns[1]==='shift_type_id'){
          return seedPointDefaults();
        }
        db.run('BEGIN IMMEDIATE',beginError=>{
          if(beginError)return done(beginError);
          const rollback=error=>db.run('ROLLBACK',()=>done(error));
          db.run('ALTER TABLE point_alarm_config RENAME TO point_alarm_config_legacy',renameError=>{
            if(renameError)return rollback(renameError);
            db.run(`CREATE TABLE point_alarm_config (
              location_code TEXT NOT NULL,
              shift_type_id INTEGER NOT NULL,
              shift TEXT NOT NULL,
              alarm_start_time TEXT NOT NULL,
              alarm_end_time TEXT NOT NULL,
              first_alarm_time TEXT NOT NULL,
              repeat_minutes INTEGER NOT NULL DEFAULT 60,
              reminder_minutes INTEGER NOT NULL DEFAULT 15,
              photo_reminder INTEGER NOT NULL DEFAULT 1 CHECK(photo_reminder IN (0,1)),
              point_update_reminder INTEGER NOT NULL DEFAULT 1 CHECK(point_update_reminder IN (0,1)),
              enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
              generation INTEGER NOT NULL DEFAULT 1,
              updated_by TEXT,
              updated_at TEXT NOT NULL,
              PRIMARY KEY(location_code,shift_type_id)
            )`,createError=>{
              if(createError)return rollback(createError);
              db.run(`INSERT INTO point_alarm_config
                (location_code,shift_type_id,shift,alarm_start_time,alarm_end_time,first_alarm_time,
                 repeat_minutes,reminder_minutes,photo_reminder,point_update_reminder,enabled,generation,updated_by,updated_at)
                SELECT location_code,shift_type_id,shift,alarm_start_time,alarm_end_time,first_alarm_time,
                  repeat_minutes,reminder_minutes,photo_reminder,point_update_reminder,enabled,generation,updated_by,updated_at
                FROM point_alarm_config_legacy`,copyError=>{
                if(copyError)return rollback(copyError);
                db.run('DROP TABLE point_alarm_config_legacy',dropError=>{
                  if(dropError)return rollback(dropError);
                  db.run('COMMIT',commitError=>commitError?done(commitError):seedPointDefaults());
                });
              });
            });
          });
        });
      });
      return;
    }
    db.run(statements[index],error=>error?done(error):runNext(index+1));
  };
  const seedPointDefaults=()=>{
      db.run(`INSERT OR IGNORE INTO night_hourly_photo_settings(location_code,enabled,updated_at)
        SELECT code,1,'' FROM locations`,defaultSettingsError=>{
        if(defaultSettingsError)return done(defaultSettingsError);
      ensureAlarmTaskSchema(alarmSchemaError=>{
        if(alarmSchemaError)return done(alarmSchemaError);
      db.all('PRAGMA table_info(point_updates)',[],(columnError,columns)=>{
        if(columnError)return done(columnError);
        const hasDueAt=(columns||[]).some(column=>column.name==='due_at');
        const hasSubmissionDate=(columns||[]).some(column=>column.name==='date');
        const hasUploadId=(columns||[]).some(column=>column.name==='upload_id');
        const createIndexes=()=>{
          db.run(`UPDATE point_updates SET date=substr(captured_at,1,10)
            WHERE date IS NULL OR date=''`,backfillError=>{
          if(backfillError)return done(backfillError);
          db.run('CREATE UNIQUE INDEX IF NOT EXISTS idx_point_updates_due_key ON point_updates(staff_id,attendance_id,due_at)',indexError=>{
            if(indexError)return done(indexError);
            db.run(`CREATE UNIQUE INDEX IF NOT EXISTS idx_point_updates_upload_id
              ON point_updates(staff_id,attendance_id,upload_id) WHERE upload_id IS NOT NULL`,uploadIndexError=>{
            if(uploadIndexError)return done(uploadIndexError);
            db.run('CREATE INDEX IF NOT EXISTS idx_point_alert_status ON point_update_alerts(status,missed_at)',alertIndexError=>{
              if(alertIndexError)return done(alertIndexError);
              db.run(`INSERT OR IGNORE INTO point_monitoring_settings
                (id,shift_start,shift_end,time_zone,interval_minutes,grace_minutes,reminder_minutes,escalation_minutes,updated_at)
                VALUES(1,'22:00','06:00','Asia/Kolkata',60,10,15,30,?)`,
                [new Date().toISOString()],settingsError=>{
                  if(settingsError)return done(settingsError);
                    db.run(`CREATE INDEX IF NOT EXISTS idx_demo_cycle_status ON point_monitoring_demo_cycles(status,scheduled_at)`,demoIndexError=>{
                      if(demoIndexError)return done(demoIndexError);
                      db.run(`INSERT OR IGNORE INTO point_monitoring_demo_settings
                        (id,enabled,test_interval_minutes,reminder_interval_minutes,alarm_duration_minutes,camera_enabled,updated_at)
                        VALUES(1,0,2,1,10,0,?)`,[new Date().toISOString()],demoSettingsError=>{
                        if(demoSettingsError)return done(demoSettingsError);
                        db.run(`INSERT OR IGNORE INTO point_monitoring_scheduler_lock(id,owner,lease_until)
                          VALUES(1,NULL,NULL)`,lockError=>{
                          if(lockError)return done(lockError);
                          db.run(`INSERT OR IGNORE INTO alarm_scheduler_state(id,last_scan_at) VALUES(1,NULL)`,stateError=>{
                            if(stateError)return done(stateError);
                            db.run(`INSERT OR IGNORE INTO alarm_scheduler_lock(id,owner,lease_until) VALUES(1,NULL,NULL)`,done);
                          });
                        });
                      });
                    });
                });
            });
          });
          });
          });
        };
        const ensureUploadId=()=>{
          if(hasUploadId)return createIndexes();
          db.run('ALTER TABLE point_updates ADD COLUMN upload_id TEXT',uploadAlterError=>
            uploadAlterError?done(uploadAlterError):createIndexes());
        };
        const ensureSubmissionDate=()=>{
          if(hasSubmissionDate)return ensureUploadId();
          db.run('ALTER TABLE point_updates ADD COLUMN date TEXT',dateAlterError=>
            dateAlterError?done(dateAlterError):ensureUploadId());
        };
        if(hasDueAt)return ensureSubmissionDate();
        db.run('ALTER TABLE point_updates ADD COLUMN due_at TEXT',alterError=>{
          if(alterError)return done(alterError);
          ensureSubmissionDate();
        });
        });
      });
      });
  };
  runNext(0);
}


// =====================================================

// SECTION: FUNCTION adminOnly

// =====================================================

function adminOnly(req, res, next) {
  auth(req,res,()=>roles('admin','master_admin')(req,res,next));
}

// END SECTION: FUNCTION adminOnly


app.get('/api/location-assignments', auth, roles('admin','master_admin'), (req,res)=>{
  all(`SELECT la.*,l.name AS location_name,l.address,s.name AS staff_name,s.role AS staff_role
       FROM location_assignments la JOIN locations l ON l.id=la.location_id
       JOIN staff s ON s.staff_id=la.staff_id
       ORDER BY l.code,s.name`,[],res);
});
app.get('/api/my-locations', auth, (req,res)=>{
  if(!['field_officer','officer'].includes(req.user.role)) return res.status(403).json({error:'Only Field Officer/Officer'});
  all(`SELECT l.* FROM location_assignments la JOIN locations l ON l.id=la.location_id
       WHERE la.staff_id=? AND l.active=1 ORDER BY l.code`,[req.user.staff_id],res);
});
app.post('/api/location-assignments', auth, roles('admin','master_admin'), (req,res)=>{
  const staffId=String(req.body?.staff_id||'').trim();
  const ids=[...new Set((Array.isArray(req.body?.location_ids)?req.body.location_ids:[]).map(Number).filter(Number.isFinite))];
  if(!staffId||!ids.length)return res.status(400).json({error:'Select Field Officer/Officer and locations'});
  get(`SELECT staff_id,name,role FROM staff WHERE staff_id=? AND role IN ('field_officer','officer') AND status='active'`,[staffId],(e,s)=>{
    if(e)return res.status(500).json({error:e.message}); if(!s)return res.status(404).json({error:'Field Officer/Officer not found'});
    db.all(`SELECT id,code FROM locations WHERE id IN (${ids.map(()=>'?').join(',')}) AND active=1`,ids,(le,locs)=>{
      if(le)return res.status(500).json({error:le.message});
      if(locs.length!==ids.length)return res.status(400).json({error:'Invalid/inactive location selected'});
      db.run('DELETE FROM location_assignments WHERE staff_id=?',[staffId],de=>{
        if(de)return res.status(500).json({error:de.message});
        const stmt=db.prepare('INSERT INTO location_assignments(location_id,location_code,staff_id,assigned_by) VALUES(?,?,?,?)');
        ids.forEach(id=>{const l=locs.find(x=>x.id===id);stmt.run(id,l.code,staffId,req.user.staff_id);});
        stmt.finalize(fe=>{
          if(fe)return res.status(500).json({error:fe.message});
          audit(req.user,'LOCATION_ASSIGNED',staffId,locs.map(x=>x.code).join(', '));
          res.json({message:'Location assignment saved',locations:locs.map(x=>x.code)});
        });
      });
    });
  });
});

app.get('/api/locations', auth, (req, res) => {
  const sql = ['field_officer','officer'].includes(req.user.role)
    ? 'SELECT l.* FROM locations l WHERE l.active=1 AND l.code IN (SELECT location_code FROM location_assignments WHERE staff_id=?) ORDER BY l.code ASC'
    : 'SELECT * FROM locations ORDER BY code ASC';
  const params = ['field_officer','officer'].includes(req.user.role) ? [req.user.staff_id] : [];
  db.all(sql, params, (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(rows);
  });
});

// The old scheduled Alarm Task system is retired. Hourly monitoring is derived
// only from active Night Duty attendance and point_updates server timestamps.
app.use('/api/point-alarm-management',auth,(req,res)=>{
  res.status(410).json({error:'Scheduled Alarm Tasks are retired. Use attendance-based hourly Point Updates.'});
});

function getPointAlarmLocationScope(user,callback){
  if(['admin','master_admin'].includes(user.role)){
    return db.all('SELECT code,name,duty_hours FROM locations WHERE active=1 ORDER BY name,code',[],callback);
  }
  if(['field_officer','officer'].includes(user.role)){
    return db.all(`SELECT l.code,l.name,l.duty_hours FROM locations l
      JOIN location_assignments a ON a.location_code=l.code
      WHERE a.staff_id=? AND l.active=1 ORDER BY l.name,l.code`,[user.staff_id],callback);
  }
  if(user.role==='supervisor'){
    return db.all(`SELECT DISTINCT l.code,l.name,l.duty_hours FROM locations l
      WHERE l.active=1 AND (l.code=(SELECT location_code FROM staff WHERE staff_id=?) OR EXISTS(
        SELECT 1 FROM staff s WHERE s.location_code=l.code
          AND s.role='guard' AND (s.parent_id=? OR s.reliever_parent_id=?)
      )) ORDER BY l.name,l.code`,[user.staff_id,user.staff_id,user.staff_id],callback);
  }
  callback(null,[]);
}

app.get('/api/point-alarm-management/locations',auth,roles('admin','master_admin','field_officer','officer','supervisor'),(req,res)=>{
  getPointAlarmLocationScope(req.user,(error,locations)=>{
    if(error)return res.status(500).json({error:error.message});
    const query=String(req.query.q||'').trim().toLowerCase();
    res.json((locations||[]).filter(location=>!query||
      location.code.toLowerCase().includes(query)||location.name.toLowerCase().includes(query)));
  });
});

app.get('/api/point-alarm-management/locations/:locationCode',auth,roles('admin','master_admin','field_officer','officer','supervisor'),(req,res)=>{
  const code=String(req.params.locationCode||'').trim();
  getPointAlarmLocationScope(req.user,(scopeError,locations)=>{
    if(scopeError)return res.status(500).json({error:scopeError.message});
    const location=(locations||[]).find(item=>item.code.toUpperCase()===code.toUpperCase());
    if(!location)return res.status(404).json({error:'Location not found or is outside your assigned locations'});
    seedLocationShiftDefaults(db,location.code).then(()=>db.all(`SELECT lst.shift_type_id,st.name,lst.start_time,lst.end_time
        FROM location_shift_types lst JOIN shift_types st ON st.id=lst.shift_type_id
        WHERE lst.location_code=? AND lst.active=1 AND st.active=1
        ORDER BY lst.start_time,st.name`,[location.code],(shiftError,shifts)=>{
        if(shiftError)return res.status(500).json({error:shiftError.message});
        res.json({location,shifts:shifts||[]});
      })).catch(error=>res.status(500).json({error:error.message}));
  });
});

app.get('/api/point-alarm-management/overview',auth,roles('admin','master_admin','field_officer','officer','supervisor'),(req,res)=>{
  getPointAlarmLocationScope(req.user,(scopeError,locations)=>{
    if(scopeError)return res.status(500).json({error:scopeError.message});
    const codes=(locations||[]).map(item=>item.code);
    if(!codes.length)return res.json({summary:{total:0,completed:0,pending:0,missed:0,next_alarm_at:null},configs:[],tasks:[]});
    const marks=codes.map(()=>'?').join(',');
    const now=new Date().toISOString();
    db.all(`SELECT c.*,l.name AS location_name,COALESCE(st.name,c.shift) AS shift_name,
        COALESCE(lst.start_time,c.alarm_start_time) AS current_start_time,
        COALESCE(lst.end_time,c.alarm_end_time) AS current_end_time,
        (SELECT t.status FROM point_alarm_tasks t
          WHERE t.location_code=c.location_code AND t.shift_type_id=c.shift_type_id
            AND t.generation=c.generation AND t.scheduled_at<=?
          ORDER BY t.scheduled_at DESC,t.id DESC LIMIT 1) AS point_update_status,
        (SELECT MIN(t.scheduled_at) FROM point_alarm_tasks t
          WHERE t.location_code=c.location_code AND t.shift_type_id=c.shift_type_id
            AND t.generation=c.generation AND t.status='PENDING' AND t.scheduled_at>?) AS next_alarm_at
      FROM point_alarm_config c JOIN locations l ON l.code=c.location_code
      LEFT JOIN location_shift_types lst ON lst.location_code=c.location_code
        AND lst.shift_type_id=c.shift_type_id AND lst.active=1
      LEFT JOIN shift_types st ON st.id=c.shift_type_id AND st.active=1
      WHERE c.location_code IN (${marks}) ORDER BY l.name,l.code`,
    [now,now,...codes],(configError,configs)=>{
      if(configError)return res.status(500).json({error:configError.message});
      db.all(`SELECT t.id,t.staff_id,s.name AS staff_name,s.role AS staff_role,t.location_code,
          l.name AS location_name,t.shift,t.scheduled_at,t.status,t.triggered_at,t.completed_at,
          t.last_notified_at,t.notification_attempts,p.captured_at,p.photo,p.gps_coordinates,p.point_update_text
        FROM point_alarm_tasks t JOIN staff s ON s.staff_id=t.staff_id
        LEFT JOIN locations l ON l.code=t.location_code
        LEFT JOIN point_update_submissions p ON p.task_id=t.id
        WHERE t.location_code IN (${marks}) ORDER BY t.scheduled_at DESC,t.id DESC LIMIT 300`,
      codes,(taskError,tasks)=>{
        if(taskError)return res.status(500).json({error:taskError.message});
        db.get(`SELECT COUNT(*) AS total,
            SUM(CASE WHEN status='COMPLETED' THEN 1 ELSE 0 END) AS completed,
            SUM(CASE WHEN status IN ('PENDING','TRIGGERED') THEN 1 ELSE 0 END) AS pending,
            SUM(CASE WHEN status='MISSED' THEN 1 ELSE 0 END) AS missed,
            MIN(CASE WHEN status='PENDING' AND scheduled_at>? THEN scheduled_at END) AS next_alarm_at
          FROM point_alarm_tasks WHERE location_code IN (${marks})`,
        [now,...codes],(summaryError,summary)=>{
          if(summaryError)return res.status(500).json({error:summaryError.message});
          res.json({summary:summary||{},configs:configs||[],tasks:tasks||[]});
        });
      });
    });
  });
});

app.put('/api/point-alarm-management/settings',auth,roles('admin','master_admin'),(req,res)=>{
  const input=req.body||{};
  const code=String(input.location_code||'').trim();
  const shiftSettings=Array.isArray(input.shift_settings)?input.shift_settings:
    [{shift_type_id:input.shift_type_id,first_alarm_time:input.first_alarm_time}];
  const repeat=Number(input.repeat_minutes);
  const reminder=Number(input.reminder_minutes||15);
  if(!code||!shiftSettings.length||shiftSettings.length>20||
    shiftSettings.some(setting=>!Number.isInteger(Number(setting.shift_type_id))||Number(setting.shift_type_id)<1)||
    !Number.isInteger(repeat)||repeat<1||repeat>720||
    !Number.isInteger(reminder)||reminder<1||reminder>240){
    return res.status(400).json({error:'Choose a location and one or more configured shifts, and enter valid repeat and reminder intervals.'});
  }
  get('SELECT code FROM locations WHERE code=? AND active=1',[code],(locationError,location)=>{
    if(locationError)return res.status(500).json({error:locationError.message});
    if(!location)return res.status(404).json({error:'Select an active, valid Location ID'});
    const shiftIds=[...new Set(shiftSettings.map(setting=>Number(setting.shift_type_id)))];
    db.all(`SELECT lst.shift_type_id,st.name,lst.start_time,lst.end_time
      FROM location_shift_types lst JOIN shift_types st ON st.id=lst.shift_type_id
      WHERE lst.location_code=? AND lst.shift_type_id IN (${shiftIds.map(()=>'?').join(',')})
        AND lst.active=1 AND st.active=1`,[code,...shiftIds],(shiftError,shifts)=>{
      if(shiftError)return res.status(500).json({error:shiftError.message});
      if(shifts.length!==shiftIds.length)return res.status(400).json({error:'One or more selected shifts are not configured for this location'});
      const selected=shiftSettings.map(setting=>{
        const shift=shifts.find(row=>Number(row.shift_type_id)===Number(setting.shift_type_id));
        const firstAlarm=String(setting.first_alarm_time||shift.start_time);
        if(!buildAlarmOccurrences(getLocalDate(new Date(),'Asia/Kolkata'),{
          alarm_start_time:shift.start_time,alarm_end_time:shift.end_time,
          first_alarm_time:firstAlarm,repeat_minutes:repeat
        }).length)return null;
        return {...shift,first_alarm_time:firstAlarm};
      });
      if(selected.some(shift=>!shift)){
        return res.status(400).json({error:'Each first alarm time must fall within its selected shift'});
      }
      const updatedAt=new Date().toISOString();
      db.run('BEGIN IMMEDIATE',beginError=>{
        if(beginError)return res.status(500).json({error:beginError.message});
        let index=0;
        const saveNext=()=>{
          if(index>=selected.length)return stopOldTasks();
          const shift=selected[index++];
          db.run(`INSERT INTO point_alarm_config
            (location_code,shift_type_id,shift,alarm_start_time,alarm_end_time,first_alarm_time,
             repeat_minutes,reminder_minutes,photo_reminder,point_update_reminder,enabled,generation,updated_by,updated_at)
            VALUES(?,?,?,?,?,?,?, ?,1,1,0,1,?,?)
            ON CONFLICT(location_code,shift_type_id) DO UPDATE SET
              shift=excluded.shift,alarm_start_time=excluded.alarm_start_time,
              alarm_end_time=excluded.alarm_end_time,first_alarm_time=excluded.first_alarm_time,
              repeat_minutes=excluded.repeat_minutes,reminder_minutes=excluded.reminder_minutes,
              photo_reminder=1,point_update_reminder=1,enabled=0,
              generation=point_alarm_config.generation+1,updated_by=excluded.updated_by,updated_at=excluded.updated_at`,
          [code,shift.shift_type_id,shift.name,shift.start_time,shift.end_time,shift.first_alarm_time,
            repeat,reminder,req.user.staff_id,updatedAt],error=>{
            if(error)return rollbackSave(error);
            saveNext();
          });
        };
        const rollbackSave=error=>db.run('ROLLBACK',()=>res.status(500).json({error:error.message}));
        const stopOldTasks=()=>{
          const ids=selected.map(shift=>shift.shift_type_id);
          db.run(`UPDATE point_alarm_tasks SET status='STOPPED',updated_at=?
            WHERE location_code=? AND status IN ('PENDING','TRIGGERED','MISSED')`,
          [updatedAt,code],stopError=>{
            if(stopError)return rollbackSave(stopError);
            db.run(`DELETE FROM point_alarm_config WHERE location_code=?
              AND shift_type_id NOT IN (${ids.map(()=>'?').join(',')})`,[code,...ids],deleteError=>{
              if(deleteError)return rollbackSave(deleteError);
              db.run('COMMIT',commitError=>{
                if(commitError)return res.status(500).json({error:commitError.message});
                db.all(`SELECT id,staff_id FROM point_alarm_tasks WHERE location_code=?
                  AND status='STOPPED' AND updated_at=?`,[code,updatedAt],(tasksError,tasks)=>{
                  if(tasksError)return res.status(500).json({error:tasksError.message});
                  (tasks||[]).forEach(task=>sendScheduledAlarmCancellation(task.staff_id,task.id));
                  audit(req.user,'POINT_ALARM_SETTINGS_SAVED',code,
                    `${selected.map(shift=>shift.name).join(', ')}; repeat=${repeat}m`);
                  res.json({message:`Settings saved for ${selected.length} shift(s). Alarms remain OFF until enabled.`,
                    location_code:code,shifts:selected.map(shift=>shift.name),enabled:0});
                });
              });
            });
          });
        };
        saveNext();
      });
    });
  });
});

app.post('/api/point-alarm-management/control',auth,roles('admin','master_admin','field_officer','officer','supervisor'),(req,res)=>{
  const action=String(req.body?.action||'');
  if(!['toggle','start_all','stop_all'].includes(action))return res.status(400).json({error:'Choose a valid alarm control action'});
  const code=String(req.body?.location_code||'').trim();
  const shiftTypeId=Number(req.body?.shift_type_id);
  const enabled=req.body?.enabled===true||req.body?.enabled===1?1:req.body?.enabled===false||req.body?.enabled===0?0:null;
  if(action==='toggle'&&(!code||!Number.isInteger(shiftTypeId)||shiftTypeId<1||enabled===null)){
    return res.status(400).json({error:'Choose a location, shift, and ON/OFF state'});
  }
  getPointAlarmLocationScope(req.user,(scopeError,locations)=>{
    if(scopeError)return res.status(500).json({error:scopeError.message});
    const codes=(locations||[]).map(item=>item.code);
    const selected=action==='toggle'?codes.filter(item=>item===code):codes;
    if(action==='toggle'&&!selected.length)return res.status(403).json({error:'Location is outside your assigned locations'});
    if(!selected.length)return res.json({message:'No saved location settings are available',changed:0});
    const marks=selected.map(()=>'?').join(',');
    const nextEnabled=action==='stop_all'?0:action==='start_all'?1:enabled;
    const changedAt=new Date().toISOString();
    const shiftClause=action==='toggle'?' AND shift_type_id=?':'';
    const updateParams=[nextEnabled,req.user.staff_id,changedAt,...selected];
    if(action==='toggle')updateParams.push(shiftTypeId);
    db.run(`UPDATE point_alarm_config SET enabled=?,updated_by=?,updated_at=?
      WHERE location_code IN (${marks})${shiftClause}`,updateParams,function(updateError){
      if(updateError)return res.status(500).json({error:updateError.message});
      if(action==='toggle'&&!this.changes)return res.status(404).json({error:'Saved settings for this location and shift were not found'});
      const finish=()=>{
        audit(req.user,'POINT_ALARM_CONTROL',action==='toggle'?`${code}:${shiftTypeId}`:'assigned-locations',
          `${action}; enabled=${nextEnabled}; locations=${this.changes}`);
        res.json({message:nextEnabled?'Saved alarms started':'Saved alarms stopped',changed:this.changes,enabled:nextEnabled});
      };
      if(nextEnabled)return finish();
      db.run(`UPDATE point_alarm_tasks SET status='STOPPED',updated_at=?
        WHERE location_code IN (${marks})${shiftClause} AND status IN ('PENDING','TRIGGERED','MISSED')`,
      action==='toggle'?[changedAt,...selected,shiftTypeId]:[changedAt,...selected],stopError=>{
        if(stopError)return res.status(500).json({error:stopError.message});
        const stoppedParams=[...selected];
        if(action==='toggle')stoppedParams.push(shiftTypeId);
        stoppedParams.push(changedAt);
        db.all(`SELECT id,staff_id FROM point_alarm_tasks WHERE location_code IN (${marks})${shiftClause}
          AND status='STOPPED' AND updated_at=?`,stoppedParams,(tasksError,tasks)=>{
          if(tasksError)return res.status(500).json({error:tasksError.message});
          (tasks||[]).forEach(task=>sendScheduledAlarmCancellation(task.staff_id,task.id));
          finish();
        });
      });
    });
  });
});

app.get('/api/point-alarm-management/tasks/mine',auth,roles('guard','supervisor'),(req,res)=>{
  all(`SELECT t.*,s.name AS staff_name,p.captured_at
    FROM point_alarm_tasks t JOIN staff s ON s.staff_id=t.staff_id
    LEFT JOIN point_update_submissions p ON p.task_id=t.id
    WHERE t.staff_id=? AND t.status IN ('PENDING','TRIGGERED','MISSED')
    ORDER BY t.scheduled_at DESC LIMIT 50`,[req.user.staff_id],res);
});

app.post('/api/point-alarm-management/tasks/:id/complete',auth,roles('guard','supervisor'),(req,res)=>{
  const taskId=Number(req.params.id);
  const photo=String(req.body?.photo||'');
  const gps=String(req.body?.gps_coordinates||'').trim();
  const updateText=String(req.body?.point_update_text||'').trim();
  const clientCapturedAt=String(req.body?.client_captured_at||'');
  const photoBuffer=profileImageBuffer(photo);
  if(!Number.isInteger(taskId)||taskId<1)return res.status(400).json({error:'Invalid alarm task ID'});
  if(!photoBuffer||photoBuffer.length>8*1024*1024)return res.status(400).json({error:'A valid captured photo is required (maximum 8 MB)'});
  if(!updateText||updateText.length>1000)return res.status(400).json({error:'Point update is required (maximum 1000 characters)'});
  if(!/^-?\d+(?:\.\d+)?,\s*-?\d+(?:\.\d+)?$/.test(gps))return res.status(400).json({error:'Current GPS coordinates are required'});
  if(clientCapturedAt&&!Number.isFinite(Date.parse(clientCapturedAt)))return res.status(400).json({error:'Invalid photo capture time'});
  get(`SELECT t.*,c.enabled AS schedule_enabled FROM point_alarm_tasks t
    JOIN point_alarm_config c ON c.location_code=t.location_code
      AND c.shift_type_id=t.shift_type_id AND c.generation=t.generation
    WHERE t.id=?`,[taskId],(taskError,task)=>{
    if(taskError)return res.status(500).json({error:taskError.message});
    if(!task)return res.status(404).json({error:'Point update task not found'});
    if(task.staff_id!==req.user.staff_id)return res.status(403).json({error:'You can complete only your own task'});
    if(!Number(task.schedule_enabled)||!['PENDING','TRIGGERED','MISSED'].includes(task.status)){
      return res.status(409).json({error:'This point update task is no longer active'});
    }
    if(!task.triggered_at)return res.status(409).json({error:'This alarm has not triggered yet'});
    checkGeofence(task.location_code,gps,(geoError,geo)=>{
      if(geoError)return res.status(500).json({error:geoError.message});
      if(geo.configured&&!geo.allowed)return res.status(403).json({error:geo.error||'You are outside the assigned location geofence'});
      const completedAt=new Date().toISOString();
      db.run('BEGIN IMMEDIATE',beginError=>{
        if(beginError)return res.status(500).json({error:beginError.message});
        db.run(`INSERT INTO point_update_submissions
          (task_id,location_code,shift_type_id,staff_id,photo,gps_coordinates,point_update_text,client_captured_at,captured_at,created_at)
          VALUES(?,?,?,?,?,?,?,?,?,?)`,
        [taskId,task.location_code,task.shift_type_id,req.user.staff_id,photo,gps,updateText,
          clientCapturedAt||completedAt,completedAt,completedAt],insertError=>{
          if(insertError)return db.run('ROLLBACK',()=>res.status(409).json({error:'Task submission already exists or could not be saved'}));
          db.run(`UPDATE point_alarm_tasks SET status='COMPLETED',completed_at=?,updated_at=?
            WHERE id=? AND staff_id=? AND status IN ('PENDING','TRIGGERED','MISSED')`,
          [completedAt,completedAt,taskId,req.user.staff_id],function(updateError){
            if(updateError||!this.changes)return db.run('ROLLBACK',()=>res.status(409).json({error:updateError?.message||'Alarm task was already completed or stopped'}));
            db.run('COMMIT',commitError=>{
              if(commitError)return res.status(500).json({error:commitError.message});
              audit(req.user,'POINT_UPDATE_TASK_COMPLETED',String(taskId),`${task.location_code}; ${task.shift}`);
              res.json({message:'Point update task completed',completed_at:completedAt});
            });
          });
        });
      });
    });
  });
});

app.use('/api/alarm-management',auth,(req,res)=>
  res.status(410).json({error:'Legacy alarm schedules are retired. Use the unified Point Update & Alarm Management page.'}));
app.use('/api/alarm-tasks',auth,(req,res)=>
  res.status(410).json({error:'Legacy alarm tasks are retired. Use the configured Point Update & Alarm Management schedule.'}));

app.get('/api/alarm-management/settings',auth,roles('admin','master_admin'),(req,res)=>{
  db.all(`SELECT l.code AS location_code,l.name AS location_name,l.duty_hours,c.id,c.shift,
      c.alarm_start_time,c.alarm_end_time,c.first_alarm_time,c.repeat_minutes,c.reminder_minutes,
      c.photo_reminder,c.point_update_reminder,COALESCE(c.enabled,0) AS enabled,c.updated_at,
      u.name AS updated_by_name
    FROM locations l
    LEFT JOIN (
      SELECT code AS location_code,duty_hours,'Morning Shift' AS shift FROM locations WHERE duty_hours=8
      UNION ALL SELECT code,duty_hours,'Evening Shift' FROM locations WHERE duty_hours=8
      UNION ALL SELECT code,duty_hours,'Night Shift 8H' FROM locations WHERE duty_hours=8
      UNION ALL SELECT code,duty_hours,'Day Shift' FROM locations WHERE duty_hours<>8
      UNION ALL SELECT code,duty_hours,'Night Shift' FROM locations WHERE duty_hours<>8
    ) choices ON choices.location_code=l.code
    LEFT JOIN alarm_schedule_settings c ON c.location_code=l.code AND c.shift=choices.shift
    LEFT JOIN staff u ON u.staff_id=c.updated_by
    WHERE choices.shift IS NOT NULL AND l.active=1
    ORDER BY l.name,l.code,choices.shift`,[],(error,rows)=>error?res.status(500).json({error:error.message}):res.json(rows));
});

app.put('/api/alarm-management/settings',auth,roles('admin','master_admin'),(req,res)=>{
  const input=req.body||{};
  const locationCode=String(input.location_code||'').trim();
  const shift=String(input.shift||'').trim();
  const start=String(input.alarm_start_time||'');
  const end=String(input.alarm_end_time||'');
  const first=String(input.first_alarm_time||'');
  const repeat=Number(input.repeat_minutes);
  const reminder=Number(input.reminder_minutes||15);
  const enabled=input.enabled===true||input.enabled===1?1:input.enabled===false||input.enabled===0?0:null;
  const photoReminder=input.photo_reminder===false||input.photo_reminder===0?0:input.photo_reminder===true||input.photo_reminder===1?1:null;
  const pointReminder=input.point_update_reminder===false||input.point_update_reminder===0?0:input.point_update_reminder===true||input.point_update_reminder===1?1:null;
  if(!locationCode||!shift||timeToMinutes(start)===null||timeToMinutes(end)===null||
    timeToMinutes(first)===null||!Number.isInteger(repeat)||repeat<1||repeat>720||
    !Number.isInteger(reminder)||reminder<1||reminder>240||enabled===null||
    photoReminder===null||pointReminder===null){
    return res.status(400).json({error:'Choose a location and shift, valid alarm times, interval (1–720 minutes), reminder interval (1–240 minutes), and alarm/reminder settings.'});
  }
  const occurrence=buildAlarmOccurrences(getLocalDate(new Date(),'Asia/Kolkata'),{
    alarm_start_time:start,alarm_end_time:end,first_alarm_time:first,repeat_minutes:repeat
  });
  if(!occurrence.length)return res.status(400).json({error:'First alarm time must fall between start and end. Start and end cannot be the same.'});
  get('SELECT code,duty_hours,active FROM locations WHERE code=?',[locationCode],(locationError,location)=>{
    if(locationError)return res.status(500).json({error:locationError.message});
    if(!location||Number(location.active)!==1)return res.status(404).json({error:'Select an active location'});
    if(!shiftForDutyHours(location.duty_hours).includes(shift)){
      return res.status(400).json({error:'Select a shift that matches the location duty type'});
    }
    const updatedAt=new Date().toISOString();
    db.run(`INSERT INTO alarm_schedule_settings
      (location_code,shift,generation,alarm_start_time,alarm_end_time,first_alarm_time,repeat_minutes,reminder_minutes,
       photo_reminder,point_update_reminder,enabled,updated_by,updated_at)
      VALUES(?,?,1,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(location_code,shift) DO UPDATE SET
       generation=alarm_schedule_settings.generation+1,
       alarm_start_time=excluded.alarm_start_time,alarm_end_time=excluded.alarm_end_time,
       first_alarm_time=excluded.first_alarm_time,repeat_minutes=excluded.repeat_minutes,
       reminder_minutes=excluded.reminder_minutes,photo_reminder=excluded.photo_reminder,
       point_update_reminder=excluded.point_update_reminder,enabled=excluded.enabled,
       updated_by=excluded.updated_by,updated_at=excluded.updated_at`,
    [locationCode,shift,start,end,first,repeat,reminder,photoReminder,pointReminder,enabled,req.user.staff_id,updatedAt],function(writeError){
      if(writeError)return res.status(500).json({error:writeError.message});
      const finish=()=>{
        audit(req.user,'ALARM_SCHEDULE_SAVED',locationCode,
          `${shift}; enabled=${enabled}; ${start}-${end}; first=${first}; repeat=${repeat}m`);
        res.json({message:'Alarm schedule saved',location_code:locationCode,shift,enabled,updated_at:updatedAt});
      };
      db.run(`UPDATE alarm_tasks SET status='STOPPED',updated_at=?
        WHERE location_code=? AND shift=? AND status='PENDING' AND scheduled_at>?`,
      [updatedAt,locationCode,shift,updatedAt],stopError=>{
        if(stopError)return res.status(500).json({error:stopError.message});
        if(!enabled){
          db.run(`UPDATE alarm_tasks SET status='STOPPED',updated_at=?
            WHERE location_code=? AND shift=? AND status IN ('PENDING','TRIGGERED','MISSED') AND completed_at IS NULL`,
          [updatedAt,locationCode,shift],activeStopError=>{
            if(activeStopError)return res.status(500).json({error:activeStopError.message});
            db.all(`SELECT id,staff_id FROM alarm_tasks WHERE location_code=? AND shift=?
              AND status='STOPPED' AND updated_at=?`,[locationCode,shift,updatedAt],(stoppedError,stoppedTasks)=>{
              if(stoppedError)return res.status(500).json({error:stoppedError.message});
              (stoppedTasks||[]).forEach(task=>sendScheduledAlarmCancellation(task.staff_id,task.id));
              finish();
            });
          });
        }else finish();
      });
    });
  });
});

app.get('/api/alarm-management/overview',auth,roles('admin','master_admin','field_officer','officer','supervisor'),(req,res)=>{
  let scope='1=1',params=[];
  if(['field_officer','officer'].includes(req.user.role)){
    scope='t.location_code IN (SELECT location_code FROM location_assignments WHERE staff_id=?)';
    params=[req.user.staff_id];
  }else if(req.user.role==='supervisor'){
    scope=`(t.staff_id=? OR t.staff_id IN
      (SELECT staff_id FROM staff WHERE role='guard' AND (parent_id=? OR reliever_parent_id=?)))`;
    params=[req.user.staff_id,req.user.staff_id,req.user.staff_id];
  }
  const now=new Date().toISOString();
  db.get(`SELECT COUNT(*) AS total,
      SUM(CASE WHEN t.status='COMPLETED' THEN 1 ELSE 0 END) AS completed,
      SUM(CASE WHEN t.status IN ('PENDING','TRIGGERED') THEN 1 ELSE 0 END) AS pending,
      SUM(CASE WHEN t.status='MISSED' THEN 1 ELSE 0 END) AS missed,
      MIN(CASE WHEN t.status='PENDING' AND t.scheduled_at>? THEN t.scheduled_at END) AS next_alarm_at
    FROM alarm_tasks t WHERE ${scope}`,[now,...params],(summaryError,summary)=>{
    if(summaryError)return res.status(500).json({error:summaryError.message});
    db.all(`SELECT t.location_code,t.shift,
        SUM(CASE WHEN t.status='COMPLETED' THEN 1 ELSE 0 END) AS completed,
        SUM(CASE WHEN t.status IN ('PENDING','TRIGGERED') THEN 1 ELSE 0 END) AS pending,
        SUM(CASE WHEN t.status='MISSED' THEN 1 ELSE 0 END) AS missed
      FROM alarm_tasks t WHERE ${scope} GROUP BY t.location_code,t.shift ORDER BY t.location_code,t.shift`,
    params,(locationError,byLocation)=>{
      if(locationError)return res.status(500).json({error:locationError.message});
      db.all(`SELECT t.id,t.schedule_id,t.generation,t.staff_id,t.location_code,t.shift,t.scheduled_at,t.status,
          t.triggered_at,t.completed_at,t.captured_at,t.last_notified_at,t.notification_attempts,t.updated_at,
          s.name AS staff_name,s.role AS staff_role,c.enabled AS schedule_enabled
        FROM alarm_tasks t JOIN staff s ON s.staff_id=t.staff_id
        JOIN alarm_schedule_settings c ON c.id=t.schedule_id
        WHERE ${scope} ORDER BY t.scheduled_at DESC LIMIT 1000`,params,(tasksError,tasks)=>{
        if(tasksError)return res.status(500).json({error:tasksError.message});
        res.json({summary:summary||{},by_location:byLocation,tasks});
      });
    });
  });
});

app.get('/api/alarm-tasks/mine',auth,roles('guard','supervisor'),(req,res)=>{
  all(`SELECT t.*,s.name AS staff_name FROM alarm_tasks t
    JOIN staff s ON s.staff_id=t.staff_id
    WHERE t.staff_id=? AND t.status IN ('PENDING','TRIGGERED','MISSED')
    ORDER BY t.scheduled_at DESC LIMIT 50`,[req.user.staff_id],res);
});

app.post('/api/alarm-tasks/:id/complete',auth,roles('guard','supervisor'),(req,res)=>{
  const taskId=Number(req.params.id);
  const photo=String(req.body?.photo||'');
  const gps=String(req.body?.gps_coordinates||'');
  const updateText=String(req.body?.point_update_text||'').trim();
  const clientCapturedAt=String(req.body?.client_captured_at||'');
  if(!Number.isInteger(taskId)||taskId<1)return res.status(400).json({error:'Invalid alarm task ID'});
  const photoBuffer=profileImageBuffer(photo);
  if(!photoBuffer||photoBuffer.length>8*1024*1024){
    return res.status(400).json({error:'A valid captured photo is required (maximum 8 MB)'});
  }
  if(!updateText||updateText.length>1000)return res.status(400).json({error:'Point update is required (maximum 1000 characters)'});
  if(!/^-?\d+(?:\.\d+)?,\s*-?\d+(?:\.\d+)?$/.test(gps)){
    return res.status(400).json({error:'Current GPS coordinates are required'});
  }
  if(clientCapturedAt&&!Number.isFinite(Date.parse(clientCapturedAt))){
    return res.status(400).json({error:'Invalid photo capture time'});
  }
  get(`SELECT t.*,s.role AS staff_role FROM alarm_tasks t
    JOIN staff s ON s.staff_id=t.staff_id WHERE t.id=?`,[taskId],(taskError,task)=>{
    if(taskError)return res.status(500).json({error:taskError.message});
    if(!task)return res.status(404).json({error:'Alarm task not found'});
    if(task.staff_id!==req.user.staff_id)return res.status(403).json({error:'You can complete only your own alarm task'});
    if(!['PENDING','TRIGGERED','MISSED'].includes(task.status))return res.status(409).json({error:`Alarm task is ${task.status.toLowerCase()}`});
    if(!task.triggered_at)return res.status(409).json({error:'This alarm has not triggered yet'});
    checkGeofence(task.location_code,gps,(geoError,geo)=>{
      if(geoError)return res.status(500).json({error:geoError.message});
      if(geo.configured&&!geo.allowed)return res.status(403).json({error:geo.error||'You are outside the assigned location geofence'});
      const completedAt=new Date().toISOString();
      db.run(`UPDATE alarm_tasks SET status='COMPLETED',photo=?,gps_coordinates=?,point_update_text=?,
        client_captured_at=?,captured_at=?,completed_at=?,updated_at=?
        WHERE id=? AND staff_id=? AND completed_at IS NULL AND status IN ('PENDING','TRIGGERED','MISSED')`,
      [photo,gps,updateText,clientCapturedAt||completedAt,completedAt,completedAt,completedAt,taskId,req.user.staff_id],function(updateError){
        if(updateError)return res.status(500).json({error:updateError.message});
        if(!this.changes)return res.status(409).json({error:'Alarm task was already completed or stopped'});
        audit(req.user,'ALARM_TASK_COMPLETED',String(taskId),`${task.location_code}; ${task.shift}`);
        res.json({message:'Alarm task completed',completed_at:completedAt});
      });
    });
  });
});

app.post('/api/alarm-management/tasks/:id/stop',auth,roles('admin','master_admin'),(req,res)=>{
  const taskId=Number(req.params.id);
  if(!Number.isInteger(taskId)||taskId<1)return res.status(400).json({error:'Invalid alarm task ID'});
  const stoppedAt=new Date().toISOString();
  get(`SELECT staff_id FROM alarm_tasks WHERE id=? AND completed_at IS NULL
    AND status IN ('PENDING','TRIGGERED','MISSED')`,[taskId],(lookupError,task)=>{
    if(lookupError)return res.status(500).json({error:lookupError.message});
    if(!task)return res.status(404).json({error:'Active alarm task not found'});
    db.run(`UPDATE alarm_tasks SET status='STOPPED',updated_at=?
      WHERE id=? AND completed_at IS NULL AND status IN ('PENDING','TRIGGERED','MISSED')`,
    [stoppedAt,taskId],function(error){
      if(error)return res.status(500).json({error:error.message});
      if(!this.changes)return res.status(404).json({error:'Active alarm task not found'});
      sendScheduledAlarmCancellation(task.staff_id,taskId);
      audit(req.user,'ALARM_TASK_STOPPED',String(taskId),'Stopped by administrator');
      res.json({message:'Alarm stopped by administrator'});
    });
  });
});

app.post('/api/locations', adminOnly, (req, res) => {
  const { code, name, address = '', latitude, longitude, radius_meters = 200, duty_shift = '12_hour' } = req.body || {};
  const lat = Number(latitude), lng = Number(longitude), radius = Number(radius_meters);
  const duty = String(duty_shift) === '8_hour' ? 8 : (String(duty_shift) === '12_hour' ? 12 : 0);
  if (!code || !name || !duty || !Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(radius) || radius <= 0) {
    return res.status(400).json({ error: 'Code, name, latitude, longitude, valid radius and duty shift are required' });
  }
  db.run(
    `INSERT INTO locations (code,name,address,latitude,longitude,radius_meters,duty_shift,duty_hours)
     VALUES (?,?,?,?,?,?,?,?)`,
    [String(code).trim(), String(name).trim(), String(address).trim(), lat, lng, Math.round(radius), String(duty_shift), duty],
    function(err) {
      if (err) return res.status(400).json({ error: err.message });
      res.json({ ok: true, id: this.lastID });
    }
  );
});

app.put('/api/locations/:id', adminOnly, (req, res) => {
  const { code, name, address = '', latitude, longitude, radius_meters = 200, duty_shift = '12_hour', active = 1 } = req.body || {};
  const lat = Number(latitude), lng = Number(longitude), radius = Number(radius_meters);
  const duty = String(duty_shift) === '8_hour' ? 8 : (String(duty_shift) === '12_hour' ? 12 : 0);
  if (!code || !name || !duty || !Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(radius) || radius <= 0) {
    return res.status(400).json({ error: 'Code, name, latitude, longitude, valid radius and duty shift are required' });
  }
  db.run(
    `UPDATE locations SET code=?,name=?,address=?,latitude=?,longitude=?,radius_meters=?,duty_shift=?,duty_hours=?,active=?,updated_at=CURRENT_TIMESTAMP WHERE id=?`,
    [String(code).trim(), String(name).trim(), String(address).trim(), lat, lng, Math.round(radius), String(duty_shift), duty, active ? 1 : 0, req.params.id],
    function(err) {
      if (err) return res.status(400).json({ error: err.message });
      if (!this.changes) return res.status(404).json({ error: 'Location not found' });
      res.json({ ok: true });
    }
  );
});

app.delete('/api/locations/:id', adminOnly, (req, res) => {
  db.run('DELETE FROM locations WHERE id=?', [req.params.id], function(err) {
    if (err) return res.status(500).json({ error: err.message });
    if (!this.changes) return res.status(404).json({ error: 'Location not found' });
    res.json({ ok: true });
  });
});

function startPointMonitoringScheduler(){
  setInterval(scanPointPushDue,15000);
  setTimeout(scanPointPushDue,5000);
  setInterval(scanAttendanceAutoCheckout,10000);
  setTimeout(scanAttendanceAutoCheckout,5000);
  const expireRelievers=()=>expireRelieverAssignments(error=>{
    if(error)console.error('Reliever expiry failed:',error.message);
  });
  const syncGuardAssignments=()=>applyDueGuardAssignments(error=>{
    if(error)console.error('Guard assignment activation failed:',error.message);
  });
  expireRelievers();
  syncGuardAssignments();
  setInterval(expireRelievers,30000);
  setInterval(syncGuardAssignments,30000);
}

// Start HTTP only after the location-assignment migration has completed.
// This is important for Railway because its persistent SQLite database can
// come from an older deployment schema.
ensureMasterAdmin((masterError)=>{
  if(masterError){
    console.error('Master Admin initialization failed:', masterError.message);
    process.exit(1);
  }
  ensureLocationAssignmentSchema((migrationError)=>{
    if(migrationError){
      console.error('Location assignment schema migration failed:', migrationError.message);
      process.exit(1);
    }
    ensurePointMonitoringSchema((pointMigrationError)=>{
      if(pointMigrationError){
        console.error('Point monitoring schema migration failed:',pointMigrationError.message);
        process.exit(1);
      }
      ensureTableColumns('push_subscriptions',[['device_id','TEXT']],pushMigrationError=>{
        if(pushMigrationError){
          console.error('Push subscription device migration failed:',pushMigrationError.message);
          process.exit(1);
        }
      ensureTableColumns('night_duty_photo_reminders',[['enabled','INTEGER NOT NULL DEFAULT 1']],reminderMigrationError=>{
        if(reminderMigrationError){
          console.error('Night Duty reminder migration failed:',reminderMigrationError.message);
          process.exit(1);
        }
      ensureDutySchema(db,(dutyMigrationError)=>{
        if(dutyMigrationError){
          console.error('Duty scheduler schema migration failed:',dutyMigrationError.message);
          process.exit(1);
        }
        ensureAttendanceShiftKeySchema(attendanceSchemaError=>{
        if(attendanceSchemaError){
          console.error('Attendance shift protection migration failed:',attendanceSchemaError.message);
          process.exit(1);
        }
        app.listen(PORT,'0.0.0.0',()=>{
          console.log(`SNDF backend running on port ${PORT}`);
          startPointMonitoringScheduler();
        });
        });
        });
      });
      });
    });
  });
});
