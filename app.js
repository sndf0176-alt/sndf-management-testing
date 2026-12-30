// =====================================================
// SNDF MANAGEMENT | JAVASCRIPT SECTIONS
// File-level guide: keep each feature inside its marked section.
// ====================================================
const API_URL='/api';
let user=null;

try{
  user=window.SNDFSession
    ?window.SNDFSession.restore()
    :JSON.parse(sessionStorage.getItem('sndfUser')||localStorage.getItem('sndfUser')||'null');
}catch(error){
  console.error('Login session restore failed:',error);
}
const role=document.body.dataset.role;
if(!user||!role||!(user.role===role || (role==='admin'&&user.role==='master_admin'))) location.replace('login.html?role='+encodeURIComponent(role||'admin'));
const $=s=>document.querySelector(s), $$=s=>document.querySelectorAll(s);
const cameraManager=window.SNDFCameraManager;
const ACTIVE_ATTENDANCE_KEY='sndfActiveAttendanceId';
function getDeviceIdentifier(){
  const key='sndfDeviceId';
  try{
    let identifier=localStorage.getItem(key);
    if(!identifier){
      identifier=crypto.randomUUID?.()||`${Date.now().toString(36)}-${crypto.getRandomValues(new Uint32Array(4)).join('-')}`;
      localStorage.setItem(key,identifier);
    }
    return identifier;
  }catch(error){
    console.warn('Device identifier could not be persisted:',error.message);
    return `session-${crypto.randomUUID?.()||Date.now().toString(36)}`;
  }
}
const deviceId=getDeviceIdentifier();
let devicePreferences={alarm_enabled:false,camera_permission:'unknown',notification_permission:'unknown'};
// =====================================================
// SECTION: FUNCTION label
// =====================================================
function label(r){return {master_admin:'Master Admin',admin:'Admin',field_officer:'Field Officer',officer:'Officer',supervisor:'Supervisor',guard:'Guard'}[r]||r}
// END SECTION: FUNCTION label

const isAdminRole=['admin','master_admin'].includes(role);
let dashboardFrameResizeObserver=null;
if(!isAdminRole&&!$('#notifications')){
  document.querySelector('[data-view="notifications"]')?.remove();
  $('#notifications')?.remove();
}
// =====================================================
// SECTION: FUNCTION renderTopProfile
// =====================================================
function renderTopProfile(u=user){const r=u?.role||role;$$('.app-user').forEach(x=>{const dp=u?.dp||'assets-logo.png';x.innerHTML=`<img class="app-avatar" src="${escape(dp)}" alt="Profile"><div class="app-user-text"><b>${escape(u?.name||'')}</b><small>${escape(u?.staff_id||'')} • ${label(r)}</small></div>`});['welcomeName','welcomeProfileName'].forEach(id=>{const x=$('#'+id);if(x)x.textContent=u?.name||label(r)});['welcomeId','welcomeProfileId'].forEach(id=>{const x=$('#'+id);if(x)x.textContent=u?.staff_id||''});['welcomeRole','welcomeProfileRole'].forEach(id=>{const x=$('#'+id);if(x)x.textContent=label(r)});const wd=$('#welcomeDp');if(wd)wd.src=u?.dp||'assets-logo.png';}
// END SECTION: FUNCTION renderTopProfile


function openDashboardPage(path,trigger){
 cameraManager?.release();
 const frame=$('#dashboardPageFrame'),view=$('#dashboard-page-view');
 if(!frame||!view)return msg('Dashboard page panel is unavailable. Please refresh the page.');
 const target=new URL(path,location.href);
 if(target.origin!==location.origin)throw new Error('Dashboard pages must be opened from this site.');
 $$('.view').forEach(section=>section.classList.add('hidden'));
 view.classList.remove('hidden');
 $$('.sidebar [data-view],.sidebar [data-dashboard-page],.sidebar-nav-toggle').forEach(item=>item.classList.remove('active'));
 trigger?.classList.add('active');
 const group=trigger?.closest('.sidebar-nav-group');
 if(group){
  group.querySelector('.sidebar-nav-toggle')?.classList.add('active');
  group.classList.remove('open');
  group.querySelector('.sidebar-nav-toggle')?.setAttribute('aria-expanded','false');
 }
 setDashboardSidebarOpen(false);
 const source=target.pathname+target.search+target.hash;
 const currentSource=frame.dataset.source;
 if(currentSource===source)return;
 const section=target.pathname.endsWith('/duty-scheduler.html')
  ? (target.searchParams.get('section')||'schedules')
  : '';
 if(section&&currentSource&&new URL(currentSource,location.href).pathname===target.pathname){
  frame.dataset.source=source;
  if(frame.dataset.loadedPath===target.pathname){
   frame.contentWindow.postMessage({type:'sndf-duty-section',section},target.origin);
   frame.dataset.pendingSection='';
  }else{
   frame.dataset.pendingSection=section;
  }
  return;
 }
 frame.dataset.source=source;
 frame.dataset.pendingSection=section;
 frame.src=source;
}
window.openDashboardPage=openDashboardPage;
function setDashboardSidebarOpen(open){
 const sidebar=$('#dashboardSidebar')||$('.sidebar'),toggle=$('.mobile-toggle');
 if(!sidebar||!toggle)return;
 sidebar.classList.toggle('open',open);
 toggle.setAttribute('aria-expanded',String(open));
}
$$('[data-view]').forEach((b,i)=>{
 b.addEventListener('click',event=>{
  event.preventDefault();
  cameraManager?.release();
  const view=document.getElementById(b.dataset.view);
  if(!view)return;
  $$('.view').forEach(v=>v.classList.add('hidden'));
  view.classList.remove('hidden');
  $$('.sidebar [data-view],.sidebar [data-dashboard-page],.sidebar-nav-toggle').forEach(z=>z.classList.remove('active'));
  b.classList.add('active');
  setDashboardSidebarOpen(false);
 });
 if(i===0)b.classList.add('active');
});
$$('[data-dashboard-page]').forEach(link=>link.addEventListener('click',event=>{event.preventDefault();openDashboardPage(link.dataset.dashboardPage,link)}));
const shiftNavGroup=$('#shiftNavGroup'),shiftNavToggle=$('#shiftNavToggle');
shiftNavGroup?.addEventListener('mouseenter',()=>shiftNavToggle?.setAttribute('aria-expanded','true'));
shiftNavGroup?.addEventListener('mouseleave',()=>{if(!shiftNavGroup.classList.contains('open'))shiftNavToggle?.setAttribute('aria-expanded','false')});
shiftNavGroup?.addEventListener('focusin',()=>shiftNavToggle?.setAttribute('aria-expanded','true'));
shiftNavGroup?.addEventListener('focusout',event=>{if(!shiftNavGroup.contains(event.relatedTarget)&&!shiftNavGroup.classList.contains('open'))shiftNavToggle?.setAttribute('aria-expanded','false')});
shiftNavToggle?.addEventListener('click',()=>{
 const expanded=shiftNavGroup.classList.toggle('open');
 shiftNavToggle.setAttribute('aria-expanded',String(expanded));
});
$('#dashboardPageFrame')?.addEventListener('load',event=>{
 const frame=event.currentTarget,childDocument=frame.contentDocument;
 if(!childDocument)return;
 const loadedUrl=new URL(childDocument.location.href);
 if(['/admin.html','/field-officer.html','/officer.html','/supervisor.html','/guard.html'].includes(loadedUrl.pathname)){
  window.location.replace(loadedUrl.href);
  return;
 }
 frame.dataset.loadedPath=loadedUrl.pathname;
 const pendingSection=frame.dataset.pendingSection;
 if(pendingSection&&loadedUrl.pathname.endsWith('/duty-scheduler.html')){
  if(loadedUrl.searchParams.get('section')!==pendingSection){
   frame.contentWindow.postMessage({type:'sndf-duty-section',section:pendingSection},loadedUrl.origin);
  }
  frame.dataset.pendingSection='';
 }
 let style=childDocument.getElementById('dashboard-embedded-page-style');
 if(!style){style=childDocument.createElement('style');style.id='dashboard-embedded-page-style';childDocument.head.appendChild(style);}
 style.textContent='html,body{font-family:Inter,Segoe UI,Arial,sans-serif!important}body{margin:0!important}body *{font-family:inherit!important}.appbar{display:none!important}.layout>.sidebar{display:none!important}.main{width:100%!important}';
 dashboardFrameResizeObserver?.disconnect();
 const resizeFrame=()=>{
  const bodyHeight=childDocument.body?.scrollHeight||0;
  const documentHeight=childDocument.documentElement.scrollHeight;
  frame.style.height=`${Math.max(bodyHeight,documentHeight)}px`;
 };
 resizeFrame();
 const FrameResizeObserver=frame.contentWindow.ResizeObserver;
 if(FrameResizeObserver){
  dashboardFrameResizeObserver=new FrameResizeObserver(resizeFrame);
  dashboardFrameResizeObserver.observe(childDocument.body);
  dashboardFrameResizeObserver.observe(childDocument.documentElement);
 }
});
$('.mobile-toggle')?.addEventListener('click',()=>{
 setDashboardSidebarOpen(!($('#dashboardSidebar')||$('.sidebar'))?.classList.contains('open'));
});
document.addEventListener('click',event=>{
 const sidebar=$('#dashboardSidebar')||$('.sidebar'),toggle=$('.mobile-toggle');
 if(sidebar?.classList.contains('open')&&!sidebar.contains(event.target)&&!toggle?.contains(event.target))setDashboardSidebarOpen(false);
});
document.addEventListener('keydown',event=>{
 if(event.key==='Escape')setDashboardSidebarOpen(false);
});
const initialSection=location.hash.slice(1);
if(initialSection==='alarm-management'){
  document.querySelector(`[data-view="${isAdminRole?'point-updates':'point-update'}"]`)?.click();
}else if(initialSection==='point-update'){
  document.querySelector('[data-view="point-update"]')?.click();
}else if(initialSection==='point-updates'&&isAdminRole){
  document.querySelector('[data-view="point-updates"]')?.click();
}
// =====================================================
// SECTION: FUNCTION api
// =====================================================
let authRedirectStarted=false;
async function api(path,opt={}){
  const headers={
    'Content-Type':'application/json',
    'Authorization':`Bearer ${user.auth_token||user.token||''}`,
    'x-staff-id':user.staff_id,
    'x-role':user.role,
    'X-Device-Id':deviceId,
    ...(opt.headers||{})
  };
  let response;
  try{
    response=await fetch(API_URL+path,{...opt,headers});
  }catch(error){
    const requestError=new Error(`Could not connect to ${path}. Check your internet connection and try again.`);
    requestError.cause=error;
    msg(requestError.message,'error');
    throw requestError;
  }

  const raw=await response.text();
  let data;
  try{
    data=raw?JSON.parse(raw):{};
  }catch(error){
    const parseError=new Error(`${path} returned an invalid response (HTTP ${response.status}).`);
    parseError.status=response.status;
    parseError.cause=error;
    msg(parseError.message,'error');
    throw parseError;
  }

  if(!response.ok){
    const requestError=new Error(`${path} failed (HTTP ${response.status}): ${data?.error||response.statusText||'Request failed'}`);
    requestError.status=response.status;
    requestError.code=data?.code;
    if(response.status===401&&!authRedirectStarted){
      authRedirectStarted=true;
      if(window.SNDFSession)window.SNDFSession.expire();
      else{
        localStorage.removeItem('sndfUser');
        sessionStorage.removeItem('sndfUser');
        location.replace('login.html?expired=1');
      }
    }else{
      msg(requestError.message,'error');
    }
    throw requestError;
  }
  return data;
}
// =====================================================
// SECTION: FUNCTION msg
// =====================================================
let statusMessageTimer;
function msg(t,type='success'){
  const x=$('#status');
  if(!x){console.error('Dashboard status message could not be displayed:',t);return;}
  x.textContent=t;
  x.classList.toggle('status-error',type==='error');
  x.style.display='block';
  clearTimeout(statusMessageTimer);
  if(type!=='error')statusMessageTimer=setTimeout(()=>x.style.display='none',3500);
}
// END SECTION: FUNCTION msg

function escape(v){return String(v??'').replace(/[&<>"']/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]))}
function renderDevicePermissionStatus(){
  const camera=$('#deviceCameraPermission');
  const notifications=$('#deviceNotificationPermission');
  const alarm=$('#deviceAlarmPermission');
  const cameraLabel=devicePreferences.camera_setup_complete?'Ready':devicePreferences.camera_permission;
  const notificationLabel=devicePreferences.notification_permission;
  if(camera)camera.textContent=`Camera: ${cameraLabel}`;
  if(notifications)notifications.textContent=`Notifications: ${notificationLabel}`;
  if(alarm)alarm.textContent=`Alarm: ${devicePreferences.alarm_enabled?'enabled':'not enabled'}`;
  ['#enableAlarmPushFromHome','#enablePointNotifications','#enableMonitorNotifications'].forEach(selector=>{
    const button=$(selector);
    if(button&&devicePreferences.alarm_enabled&&devicePreferences.notification_permission==='granted'){
      button.hidden=true;
    }
  });
  const home=$('#alarmHomePushStatus');
  if(home&&devicePreferences.alarm_enabled&&devicePreferences.notification_permission==='granted'){
    home.textContent='Alarm preferences restored on this device.';
  }
}

async function updateDevicePermissionState(overrides={}){
  const next={...devicePreferences,...overrides};
  const result=await api('/device-preferences/me',{method:'PUT',body:JSON.stringify({
    camera_permission:next.camera_permission,
    camera_setup_complete:next.camera_setup_complete?1:0,
    notification_permission:next.notification_permission,
    alarm_enabled:next.alarm_enabled?1:0,
    push_supported:'serviceWorker'in navigator&&'PushManager'in window?1:0
  })});
  devicePreferences={...next,...result};
  renderDevicePermissionStatus();
  return devicePreferences;
}

async function getCameraPermissionState(){
  if(!navigator.permissions?.query)return 'unsupported';
  try{
    const permission=await navigator.permissions.query({name:'camera'});
    return permission.state;
  }catch(error){
    console.warn('Browser camera permission status is unavailable:',error.message);
    return 'unsupported';
  }
}

function installDevicePermissionPanel(){
  const main=$('.dash-main');
  if(!main||$('#devicePermissionPanel'))return;
  const panel=document.createElement('section');
  panel.id='devicePermissionPanel';
  panel.className='panel device-permission-panel';
  panel.innerHTML='<b>Device permissions</b><span id="deviceCameraPermission">Camera: checking</span><span id="deviceNotificationPermission">Notifications: checking</span><span id="deviceAlarmPermission">Alarm: checking</span>';
  main.insertBefore(panel,main.firstChild);
}

function getNotificationPermissionState(){
  if(typeof window.AndroidAlarm?.getNotificationPermission==='function'){
    return window.AndroidAlarm.getNotificationPermission();
  }
  return 'Notification'in window?Notification.permission:'unsupported';
}

async function initDeviceManagement(){
  installDevicePermissionPanel();
  const cameraPermission=await getCameraPermissionState();
  const nativePermission=getNotificationPermissionState();
  const notificationPermission=nativePermission==='default'?'prompt':nativePermission;
  try{
    const saved=await api('/device-preferences/me',{method:'PUT',body:JSON.stringify({
      camera_permission:cameraPermission,
      camera_setup_complete:cameraPermission==='granted'?1:cameraPermission==='denied'?0:undefined,
      notification_permission:notificationPermission,
      push_supported:'serviceWorker'in navigator&&'PushManager'in window?1:0
    })});
    devicePreferences={...devicePreferences,...saved};
    renderDevicePermissionStatus();
    if(devicePreferences.alarm_enabled&&notificationPermission==='granted'){
      pointAlarmEnabled=true;
      window._scheduledAlarmAudioEnabled=true;
    }
    await initWebPush(devicePreferences);
    if(role==='admin'||role==='master_admin')loadRegisteredDevices();
  }catch(error){
    console.error('Device permission preferences could not be restored:',error.message);
    const camera=$('#deviceCameraPermission');
    if(camera)camera.textContent=`Camera: status unavailable (${error.message})`;
  }
}

async function loadRegisteredDevices(){
  const rows=$('#registeredDeviceRows');
  if(!rows||!isAdminRole)return;
  try{
    const devices=await api('/device-preferences');
    rows.innerHTML=devices.map(item=>`<tr>
      <td>${escape(item.staff_name||item.staff_id)}<small>${escape(item.staff_id)}</small></td>
      <td>${escape(label(item.staff_role||''))}</td>
      <td><code>${escape(item.device_id)}</code></td>
      <td>${Number(item.camera_setup_complete)?'Ready':escape(item.camera_permission)}</td>
      <td>${escape(item.notification_permission)}</td>
      <td>${Number(item.alarm_enabled)?'Enabled':'Off'}</td>
      <td>${Number(item.push_supported)?'Supported':'Unavailable'}</td>
      <td>${escape(item.updated_at?new Date(item.updated_at).toLocaleString():'—')}</td>
    </tr>`).join('')||'<tr><td colspan="8">No devices have registered permissions yet.</td></tr>';
  }catch(error){rows.innerHTML=`<tr><td colspan="8">${escape(error.message)}</td></tr>`;}
}

async function loadNightDutyMissed(){
  const rows=$('#nightDutyMissedRows');
  if(!rows||!isAdminRole)return;
  try{
    const reminders=await api('/night-duty/photo-reminders/missed');
    rows.innerHTML=reminders.map(item=>`<tr>
      <td>${escape(item.staff_name||'')}</td><td>${escape(item.staff_id)}</td>
      <td>${escape(item.location_code||'—')}</td><td>${escape(item.shift)}</td>
      <td>${formatPointTime(item.scheduled_at)}</td><td>${escape(item.notification_attempts||0)}</td>
      <td><span class="point-monitor-status status-missed">${escape(item.status)}</span></td>
    </tr>`).join('')||'<tr><td colspan="7">No missed Night Duty photos.</td></tr>';
  }catch(error){rows.innerHTML=`<tr><td colspan="7">${escape(error.message)}</td></tr>`;}
}

renderTopProfile();
const createRoleSelect=$('form[data-type="staff"] select[name="role"]');
if(createRoleSelect && user?.role!=='master_admin') [...createRoleSelect.options].filter(o=>o.value==='admin').forEach(o=>o.remove());
let staff=[];

// =====================================================

// SECTION: FUNCTION loadPremiumDashboard

// =====================================================

async function loadPremiumDashboard(stats){
  try{
    const set=(id,v)=>{const x=$('#'+id);if(x)x.textContent=v??0};
    const reportDate=stats.report_date||$('#dashboardDateFilter')?.value||localDateInputValue();
    const presentLabel=$('#dashboardPresentLabel');
    if(presentLabel)presentLabel.textContent=reportDate===localDateInputValue()?`Present Today (${reportDate})`:`Present on ${reportDate}`;
    set('premiumTotalGuards',stats.total_guards);
    set('premiumOnDuty',stats.on_duty);
    set('premiumAbsent',stats.absent_guards);
    set('premiumRelievers',stats.relievers);
    set('premiumActiveSites',stats.active_sites);
    const payroll=Number(stats.monthly_payroll||0);
    set('premiumPayroll','₹'+payroll.toLocaleString('en-IN'));
    const present=Number(stats.present||0), absent=Number(stats.absent_guards||0), total=Math.max(1,present+absent);
    set('chartPresentText',present); set('chartAbsentText',absent);
    const pb=$('#chartPresentBar'), ab=$('#chartAbsentBar');
    if(pb)pb.style.width=Math.min(100,present/total*100)+'%';
    if(ab)ab.style.width=Math.min(100,absent/total*100)+'%';

    const siteBox=$('#premiumSiteStatus');
    if(siteBox){
      const locs=await api('/locations');
      siteBox.innerHTML=(locs||[]).slice(0,8).map(l=>`<div class="site-item"><strong>📍 ${escape(l.code||'Site')}</strong><span>${escape(l.name||'')} • Active</span></div>`).join('')||'<p class="muted-note">No active sites.</p>';
    }
    const act=$('#premiumRecentActivities');
    if(act){
      if(role==='admin'){
        const logs=await api('/audit-logs?limit=6');
        act.innerHTML=(logs||[]).slice(0,6).map(x=>`<div class="activity-item"><b>${escape(x.action||'Activity')}</b><span>${escape(x.actor_id||'')} • ${escape(new Date(x.created_at).toLocaleString())}</span></div>`).join('')||'<p class="muted-note">No recent activities.</p>';
      }else{
        act.innerHTML=`<div class="activity-item"><b>Attendance</b><span>Present today: ${present}</span></div><div class="activity-item"><b>Duty Status</b><span>On duty now: ${Number(stats.on_duty||0)}</span></div>`;
      }
    }
    const notes=$('#premiumNotifications');
    if(notes){
      try{
        const ns=await api('/notices');
        notes.innerHTML=(ns||[]).slice(0,5).map(x=>`<div class="activity-item"><b>📢 Notice</b><span>${escape(x.message||'New notification')}</span></div>`).join('')||'<p class="muted-note">No new notifications.</p>';
      }catch(e){notes.innerHTML='<p class="muted-note">No new notifications.</p>';}
    }
  }catch(e){console.log('Premium dashboard:',e.message)}
}

// END SECTION: FUNCTION loadPremiumDashboard


// =====================================================

// SECTION: FUNCTION refresh

// =====================================================

async function refresh(){
  try{
    await loadLocationConfigs();
    populateLocationSelects();
    await loadCurrentShiftAssignment();
    fillAutoAttendance();

    const statsDate=$('#dashboardDateFilter')?.value||localDateInputValue();
    const paths=['/staff','/attendance','/fines','/account/me',`/stats?date=${encodeURIComponent(statsDate)}`];
    const results=await Promise.allSettled(paths.map(path=>api(path)));
    const values=results.map(result=>result.status==='fulfilled'?result.value:null);
    const failed=results.flatMap((result,index)=>result.status==='rejected'
      ?[`${paths[index]}: ${result.reason?.message||String(result.reason)}`]
      :[]);
    const [s,a,f,ac,stats]=values;

    if(s){
      staff=s;
      if(role==='field_officer'){
        const x=$('#createOfficerParent');if(x)x.value=user.staff_id;
        const l=$('#createOfficerLocation');if(l)l.value=user.location_code||'';
        const b=$('#myOfficerRows');
        if(b)b.innerHTML=staff.filter(x=>x.role==='officer'&&x.parent_id===user.staff_id)
          .map(x=>`<tr><td>${escape(x.name)}</td><td>${escape(x.staff_id)}</td><td>${escape(x.location_code||'—')}</td><td>${escape(x.status||'active')}</td></tr>`)
          .join('')||'<tr><td colspan=4>No Officers found.</td></tr>';
      }
      renderStaff(s);
      if(isAdminRole){fillGuardAssignmentOptions(s);loadGuardAssignmentHistory();loadAlarmManagement();}
      renderProfileRecords(s);
      fillCreateParent(s);
      fillSuspendMembers(s);
      fillTargets(s);
      fillAdvanceTargets(s);
    }
    if(a){
      window._attendanceRows=a;
      populateDailyAttendanceLocations(a);
      renderAttendance(a);
      renderPersonalAttendanceCalendar(a);
      renderDaily(a);
    }
    if(f)renderFines(f);
    if(ac)renderAccount(ac);
    if(stats){
      $$('[data-stat]').forEach(x=>x.textContent=stats[x.dataset.stat]??0);
      loadPremiumDashboard(stats);
    }

    loadNotices();
    loadHelp();
    loadPointTransfers();
    loadTaskTargets();
    loadTasks();
    if(!isAdminRole)loadTransferPoints();
    if(isAdminRole||role==='field_officer')loadRelievers();
    if(isAdminRole){loadPayroll();loadReports();loadDirectTransferPoints();loadAdvanceHistory();}
    if(['admin','master_admin','field_officer'].includes(role))loadShiftAssignments();
    if(['supervisor','officer','field_officer'].includes(role)){loadTeamAttendance();loadTeamPointMonitoring();}
    if(failed.length)msg(`Some dashboard data did not load: ${failed.join(' • ')}`,'error');
  }catch(error){
    console.error('Dashboard initialization failed:',error);
    msg(`Dashboard could not load: ${error.message}`,'error');
  }
}

// END SECTION: FUNCTION refresh


// =====================================================

// SECTION: FUNCTION loadPointTransfers

// =====================================================

async function loadPointTransfers(){
  const table=$('#pointTransferRows'), mine=$('#myTransferRows');
  try{
    const rows=await api('/point-transfers');
    if(table){
      table.innerHTML=rows.map(x=>`<tr><td>${escape(label(x.staff_role))}</td><td>${escape(x.staff_name)}</td><td>${escape(x.staff_id)}</td><td>${escape(x.from_location||'—')}</td><td>${escape(x.to_location)}</td><td>${escape(x.reason||'—')}</td><td><b>${escape(x.status)}</b></td><td>${escape(new Date(x.requested_at).toLocaleString())}</td><td>${x.status==='Pending'?`<button class="action success" onclick="approvePointTransfer(${x.id})">✓ Approve</button> <button class="action danger" onclick="rejectPointTransfer(${x.id})">✕ Reject</button>`:'—'}</td></tr>`).join('')||'<tr><td colspan="9">No point transfer requests.</td></tr>';
    }
    if(mine){
      mine.innerHTML=rows.map(x=>`<div class="notice-item"><b>${escape(x.from_location||'—')} → ${escape(x.to_location)}</b><p>${escape(x.reason||'')}</p><small>Status: ${escape(x.status)} • ${new Date(x.requested_at).toLocaleString()}</small></div>`).join('')||'<p>No transfer requests.</p>';
    }
  }catch(e){console.log(e.message)}
}

// END SECTION: FUNCTION loadPointTransfers

// =====================================================
// SECTION: FUNCTION loadDirectTransferPoints
// =====================================================
async function loadDirectTransferPoints(){
  const sel=$('#directTransferPoint');
  if(!sel || !isAdminRole)return;
  try{
    const rows=await api('/locations');
    const codes=[...new Set(rows.filter(x=>x.active!==0).map(x=>String(x.code||'').trim()).filter(Boolean))];
    sel.innerHTML='<option value="">Select Point</option>'+codes.map(c=>{const x=locationConfigs[c];return `<option value="${escape(c)}">${escape(c)}${x?.name?' — '+escape(x.name):''}</option>`}).join('');
  }catch(e){sel.innerHTML='<option value="">Unable to load points</option>';}
}
// END SECTION: FUNCTION loadDirectTransferPoints

// =====================================================
// SECTION: FUNCTION loadTransferPoints
// =====================================================
async function loadTransferPoints(){
  const sel=$('#transferPoint'); if(!sel)return;
  try{
    const rows=await fetch(API_URL+'/locations',{headers:{'Content-Type':'application/json','Authorization':`Bearer ${user.auth_token||''}`,'x-staff-id':user.staff_id,'x-role':user.role}}).then(r=>{if(!r.ok)throw new Error('Unable to load locations');return r.json();});
    const codes=[...new Set(rows.filter(x=>x.active!==0).map(x=>String(x.code||'').trim()).filter(Boolean))];
        const current=String(user?.location_code||'');
    sel.innerHTML='<option value="">Select Point</option>'+codes.filter(c=>c!==current).map(c=>{const x=locationConfigs[c];return `<option value="${escape(c)}">${escape(c)}${x?.name?' — '+escape(x.name):''}</option>`}).join('');
    const cp=$('#currentPoint');if(cp)cp.textContent=current||'—';
  }catch(e){sel.innerHTML='<option value="">Unable to load points</option>';}
}
// END SECTION: FUNCTION loadTransferPoints

// =====================================================
// SECTION: FUNCTION approvePointTransfer
// =====================================================
async function approvePointTransfer(id){if(!confirm('Approve this point transfer?'))return;try{await api('/point-transfers/'+id+'/approve',{method:'PUT'});msg('Point transfer approved');refresh();loadPointTransfers();}catch(e){alert(e.message)}}
// END SECTION: FUNCTION approvePointTransfer

// =====================================================
// SECTION: FUNCTION rejectPointTransfer
// =====================================================
async function rejectPointTransfer(id){if(!confirm('Reject this point transfer?'))return;try{await api('/point-transfers/'+id+'/reject',{method:'PUT'});msg('Point transfer rejected');loadPointTransfers();}catch(e){alert(e.message)}}
// END SECTION: FUNCTION rejectPointTransfer

window.approvePointTransfer=approvePointTransfer;window.rejectPointTransfer=rejectPointTransfer;

// =====================================================

// SECTION: FUNCTION renderAttendance

// =====================================================

let personalAttendanceMonth='';

function monthTitle(monthValue){
 const [year,month]=monthValue.split('-').map(Number);
 return new Date(year,month-1,1).toLocaleDateString(undefined,{month:'long',year:'numeric'});
}

function shiftPersonalAttendanceMonth(offset){
 if(!personalAttendanceMonth)personalAttendanceMonth=localDateInputValue().slice(0,7);
 const [year,month]=personalAttendanceMonth.split('-').map(Number);
 const date=new Date(year,month-1+offset,1);
 personalAttendanceMonth=`${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}`;
 renderPersonalAttendanceCalendar(window._attendanceRows||[]);
}

function renderPersonalAttendanceCalendar(rows){
 const rolePrefixes={guard:'guard',supervisor:'supervisor',officer:'officer',field_officer:'fieldOfficer'};
 const rolePrefix=rolePrefixes[role]||'';
 const calendar=$('#'+rolePrefix+'AttendanceCalendar');
 if(!calendar)return;
 if(!personalAttendanceMonth)personalAttendanceMonth=localDateInputValue().slice(0,7);

 const month=personalAttendanceMonth;
 const [year,monthNumber]=month.split('-').map(Number);
 const dayCount=new Date(year,monthNumber,0).getDate();
 const today=localDateInputValue();
 const monthRecords=new Map();

 (rows||[]).forEach(record=>{
   if(String(record.date||'').slice(0,7)!==month)return;
   if(record.staff_id && record.staff_id!==user.staff_id)return;
   const day=Number(String(record.date).slice(-2));
   if(!monthRecords.has(day))monthRecords.set(day,{records:[],status:'absent'});
   monthRecords.get(day).records.push(record);
 });

 let present=0,leave=0,weeklyOff=0,absent=0;
 const firstWeekday=new Date(year,monthNumber-1,1).getDay();
 let grid='<div class="attendance-calendar-heading">Sun</div><div class="attendance-calendar-heading">Mon</div><div class="attendance-calendar-heading">Tue</div><div class="attendance-calendar-heading">Wed</div><div class="attendance-calendar-heading">Thu</div><div class="attendance-calendar-heading">Fri</div><div class="attendance-calendar-heading">Sat</div>';
 for(let i=0;i<firstWeekday;i++)grid+='<div></div>';

 for(let day=1;day<=dayCount;day++){
   const date=`${month}-${String(day).padStart(2,'0')}`;
   const entry=monthRecords.get(day);
   const statusText=(entry?.records||[]).map(record=>String(record.attendance_status||'')).join(' ').toLowerCase();
   const hasCheckIn=!!(entry?.records||[]).some(record=>record.check_in||record.check_in_at);
   let kind='absent',label='A - Absent';

   const completed=(entry?.records||[]).filter(record=>record.check_out||record.check_out_at);
   const payableForDate=completed.reduce((sum,record)=>{
     const status=String(record.attendance_status||'').toLowerCase();
     if(status.startsWith('absent'))return sum;
     if(status.startsWith('half day'))return sum+0.5;
     const hours=Number(record.hours_worked||0);
     return sum+(hours>=12?1:hours>=6?0.5:0);
   },0);
   if(/weekly\s*off|weekoff|off\s*day/.test(statusText)){
     kind='weekly-off';label='WO - Weekly Off';weeklyOff++;
   }else if(/leave/.test(statusText)){
     kind='leave';label='L - Leave';leave++;
   }else if(completed.length && payableForDate>0){
     if(payableForDate>=1){kind='present';label=`P - Full Day${completed.some(r=>Number(r.hours_worked||0)>12)?' + OT':''}`;present++;}
     else {kind='half-day';label='H - Half Day (0.5)';present+=0.5;}
   }else if(date>today){
     kind='future';label='Upcoming';
   }else{
     absent++;
   }

   grid+=`<div class="attendance-calendar-date attendance-${kind}" title="${escape(label)}">
     <strong>${day}</strong><small>${escape(label)}</small>
   </div>`;
 }

 calendar.innerHTML=`<div class="attendance-calendar-grid">${grid}</div>`;
 $('#'+rolePrefix+'AttendanceMonthTitle').textContent=monthTitle(month);
 const summary=$('#'+rolePrefix+'AttendanceSummary');
 if(summary){
   summary.innerHTML=[
     ['Present',present,'#176b38'],
     ['Absent',absent,'#a72b2b'],
     ['Leave',leave,'#806000'],
     ['Weekly Off',weeklyOff,'#425ca1'],
     ['Working Days',present+leave+weeklyOff+absent,'#1764b5']
   ].map(([name,value,color])=>`<div class="attendance-summary-card"><span>${escape(name)}</span><b style="color:${color}">${value}</b></div>`).join('');
 }
}

function renderAttendance(rows){
 const head=$('#attendanceMatrixHead'), body=$('#attendanceMatrixRows');
 const detail=$('#attendanceDetailRows');
 const selectedRole=$('#attendanceRoleFilter')?.value||'all';
 const month=$('#attendanceMonth')?.value||new Date().toISOString().slice(0,7);
 const loc=$('#attendanceLocation')?.value||'all'; const duty=$('#attendanceDutyHours')?.value||'all'; const shift=$('#attendanceShift')?.value||'all'; const idSearch=($('#attendanceIdSearch')?.value||'').trim().toLowerCase();
 const [yy,mm]=month.split('-').map(Number); const days=new Date(yy,mm,0).getDate();
 const filtered=rows.filter(a=>(selectedRole==='all'||a.role===selectedRole)&&String(a.date||'').startsWith(month)&&(loc==='all'||String(a.staff_location_code||a.location_code||'').toLowerCase()===loc.toLowerCase())&&(duty==='all'||String(a.duty_hours)===duty)&&(shift==='all'||a.shift===shift)&&(!idSearch||String(a.staff_id||'').toLowerCase().includes(idSearch)));

 // Monthly P/H/A matrix with completed multiple shifts marked in each date cell.
 if(head&&body){
   const map=new Map();
   filtered.forEach(a=>{
     if(!map.has(a.staff_id))map.set(a.staff_id,{name:a.name,staff_id:a.staff_id,location:a.staff_location_code||a.location_code||a.location||'—',days:{},total:0});
     const x=map.get(a.staff_id);
     const day=Number(String(a.date).slice(-2));
     if(!x.days[day])x.days[day]=[];
     x.days[day].push(a);
   });
   const staffRows=[...map.values()].map(x=>{
     for(let d=1;d<=days;d++){
       const records=(x.days[d]||[]).filter(a=>a.check_out||a.check_out_at);
       const shiftsByName=new Map();
       records.forEach(a=>{
         const status=String(a.attendance_status||'').toLowerCase();
         const hours=Number(a.hours_worked||0);
         if(status.startsWith('absent')||hours<6) return;
         let shiftCredit=0;
         if(status.startsWith('half day')||(hours>=6&&hours<12)) shiftCredit=0.5;
         else if(hours>=12||status.startsWith('present')) shiftCredit=1;
         if(shiftCredit>0){
           const shiftName=String(a.shift||'Shift').trim().replace(/\s+/g,' ')||'Shift';
           const shiftKey=shiftName.toLowerCase();
           const existing=shiftsByName.get(shiftKey);
           if(!existing||shiftCredit>existing.credit)shiftsByName.set(shiftKey,{name:shiftName,credit:shiftCredit});
         }
       });
       const shifts=[...shiftsByName.values()];
       const credit=shifts.reduce((sum,shift)=>sum+shift.credit,0);
       const code=credit>=1?'P':credit>0?'H':'A';
       x.days[d]={code,shifts};
       x.total+=credit>1?1:credit;
     }
     return x;
   });
   head.innerHTML='<tr><th>Name</th><th>ID</th><th>Location</th>'+Array.from({length:days},(_,i)=>`<th>${i+1}</th>`).join('')+'<th>Total Working Days</th></tr>';
   body.innerHTML=staffRows.map(x=>'<tr><td>'+escape(x.name)+'</td><td>'+escape(x.staff_id)+'</td><td>'+escape(x.location)+'</td>'+Array.from({length:days},(_,i)=>{const day=x.days[i+1]||{code:'A',shifts:[]};const code=day.code;const cls=code==='P'?'present-cell':code==='H'?'half-day-cell':'absent-cell';const mark=day.shifts.length>1?`${code} × ${day.shifts.length}`:code;const title=day.shifts.length>1?` title="${escape(day.shifts.map(shift=>shift.name).join(' + '))}"`:'';return `<td class="${cls}" style="text-align:center"${title}>${mark}</td>`}).join('')+`<td><b>${x.total.toFixed(1).replace(/\.0$/,'')}</b></td></tr>`).join('')||`<tr><td colspan="${days+4}">No attendance found for selected month/role.</td></tr>`;
 }

 // Detailed saved attendance records, including submitted live photo.
 if(detail){
   detail.innerHTML=filtered.map(a=>{
     const photos=[['Check-in',a.photo],['Check-out',a.check_out_photo]].filter(([,src])=>src);
     const photoCell=photos.length
       ? photos.map(([label,src])=>`<img class="attendance-photo-thumb" src="${escape(src)}" alt="${label} attendance photo" title="Open ${label.toLowerCase()} photo" onclick="openAttendancePhoto('${escape(src)}')">`).join(' ')
       : '<span class="photo-missing">No photo</span>';
     return `<tr>
       <td>${photoCell}</td>
       <td><b>${escape(a.name)}</b></td>
       <td>${escape(a.staff_id)}</td>
       <td>${escape(label(a.role))}</td>
       <td>${escape(a.staff_location_code||a.location_code||'—')}</td>
       <td>${escape(a.location||'—')}</td>
       <td>${escape(a.shift||'—')}</td>
       <td>${escape((Number(a.duty_hours)===8?8:12)+' Hours')}</td>
       <td>${escape(a.check_in||'—')}</td>
       <td>${escape(a.check_out||'—')}</td>
       <td>${escape(a.hours_worked||0)}</td>
       <td>${escape(a.attendance_status||'—')}</td>
     </tr>`;
   }).join('')||'<tr><td colspan="12">No attendance details found for selected month/role.</td></tr>';
 }
}

// END SECTION: FUNCTION renderAttendance

// =====================================================
// SECTION: FUNCTION openAttendancePhoto
// =====================================================
function openAttendancePhoto(src){
 const w=window.open('','_blank','width=700,height=800');
 if(w)w.document.write(`<title>SNDF Live Attendance Photo</title><body style="margin:0;background:#111;display:flex;align-items:center;justify-content:center"><img src="${src}" style="max-width:100%;max-height:100vh;object-fit:contain"></body>`);
}
// END SECTION: FUNCTION openAttendancePhoto

window.openAttendancePhoto=openAttendancePhoto;
// =====================================================
// SECTION: FUNCTION renderFines
// =====================================================
function renderFines(rows){const b=$('#fineRows');if(!b)return;b.innerHTML=rows.map(x=>`<tr><td>${escape(x.guard_id)}</td><td>${escape(x.reason)}</td><td>₹${x.amount}</td><td>${escape(x.issued_by)}</td><td>${new Date(x.created_at).toLocaleDateString()}</td></tr>`).join('')||'<tr><td colspan="5">No fines.</td></tr>'}
// END SECTION: FUNCTION renderFines

// =====================================================
// SECTION: FUNCTION renderAccount
// =====================================================
function renderAccount(a){
 const b=$('#accountSummary');if(b&&a)b.textContent='Contact '+(a.staff?.contact_number||'—')+' • Salary ₹'+(a.staff?.salary||0)+' • Fine ₹'+(a.fine||0)+' • Advance ₹'+(a.advance||0)+' • Remaining ₹'+(a.total_remaining||0);
 const box=$('#accountBox');if(box&&a){box.innerHTML=`<div class="account-summary-card"><small>Monthly Salary</small><b>₹${Number(a.staff?.salary||0).toLocaleString('en-IN')}</b></div><div class="account-summary-card"><small>Fine</small><b>₹${Number(a.fine||0).toLocaleString('en-IN')}</b></div><div class="account-summary-card"><small>Advance</small><b>₹${Number(a.advance||0).toLocaleString('en-IN')}</b></div><div class="account-summary-card"><small>Paid</small><b>₹${Number(a.paid||0).toLocaleString('en-IN')}</b></div><div class="account-summary-card"><small>Remaining</small><b>₹${Number(a.total_remaining||0).toLocaleString('en-IN')}</b></div>`;}
}
// END SECTION: FUNCTION renderAccount

// =====================================================
// SECTION: FUNCTION renderDaily
// =====================================================
function renderDaily(rows){
 const b=$('#dailyRows');if(!b)return;
 const d=$('#dailyDate')?.value||new Date().toISOString().slice(0,10);
 const loc=($('#dailyLocation')?.value||'').trim().toLowerCase();
 const duty=$('#dailyDutyHours')?.value||'all'; const shift=$('#dailyShift')?.value||'all'; const idSearch=($('#dailyIdSearch')?.value||'').trim().toLowerCase();
 const filtered=rows.filter(x=>x.date===d).filter(x=>(!idSearch||String(x.staff_id||'').toLowerCase().includes(idSearch))).filter(x=>(!loc||String(x.staff_location_code||x.location_code||'').toLowerCase()===loc||String(x.location||'').toLowerCase().includes(loc))&&(duty==='all'||String(x.duty_hours)===duty)&&(shift==='all'||x.shift===shift));
 const uniqueByShift=new Map();
 filtered.forEach(row=>{
  const key=JSON.stringify([String(row.staff_id||'').trim().toLowerCase(),String(row.shift||'').trim().toLowerCase()]);
  const current=uniqueByShift.get(key);
  if(!current||(!current.check_out&&row.check_out))uniqueByShift.set(key,row);
 });
 const list=[...uniqueByShift.values()];
 const summary=$('#dailyLocationSummary');
 if(summary){
  const people=new Set(),byLocation=new Map();
  list.forEach(row=>{
   const staffId=String(row.staff_id||'').trim();
   if(!staffId)return;
   people.add(staffId);
   const location=String(row.staff_location_code||row.location_code||row.location||'—');
   if(!byLocation.has(location))byLocation.set(location,new Set());
   byLocation.get(location).add(staffId);
  });
  summary.innerHTML=`<div class="attendance-summary-card"><span>Matching Staff</span><b>${people.size}</b></div><div class="attendance-summary-card"><span>Attendance Entries</span><b>${list.length}</b></div>`+
   [...byLocation.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([location,staffIds])=>
    `<div class="attendance-summary-card"><span>${escape(location)}</span><b>${staffIds.size}</b></div>`
   ).join('');
 }
 b.innerHTML=list.map(x=>{
  const photos=[['Check-in',x.photo],['Check-out',x.check_out_photo]].filter(([,src])=>src);
  const photoCell=photos.length
    ?photos.map(([label,src])=>`<img class="attendance-photo-thumb" src="${escape(src)}" alt="${label} attendance photo" title="Open ${label.toLowerCase()} photo" onclick="openAttendancePhoto('${escape(src)}')">`).join(' ')
    :'<span class="photo-missing">No photo</span>';
  return `<tr><td>${photoCell}</td><td>${label(x.role)}</td><td>${escape(x.staff_id)}</td><td>${escape(x.name)}</td><td>${escape(x.staff_location_code||x.location_code||'—')}</td><td>${escape(x.shift||'')}</td><td>${escape((Number(x.duty_hours)===8?8:12)+' Hours')}</td><td>${escape(x.check_in||'')}</td><td>${escape(x.check_out||'')}</td><td>${x.hours_worked||0}</td><td>${escape(x.attendance_status||'')}</td></tr>`;
 }).join('')||'<tr><td colspan="11">No attendance for selected date/location.</td></tr>';
}
// END SECTION: FUNCTION renderDaily

// =====================================================
// SECTION: FUNCTION renderStaff
// =====================================================
function renderStaff(list){
 const groups={field_officer:'#fieldOfficerRows',officer:'#officerRows',supervisor:'#supervisorRows',guard:'#guardRows'};
 Object.entries(groups).forEach(([r,sel])=>{const b=$(sel);if(!b)return;let rows=list.filter(x=>x.role===r);if(!isAdminRole)rows=rows.filter(x=>x.staff_id===user.staff_id);b.innerHTML=rows.map(x=>`<tr><td>${escape(x.name)}</td><td>${escape(x.staff_id)}</td><td>${escape(x.post||label(x.role))}</td><td>${escape(x.department||'')}</td><td>₹${Number(x.salary||0)}</td><td>${escape(x.status||'active')}</td><td>${isAdminRole?`<button class="action danger" onclick="removeStaff(${x.id})">Delete</button>`:'View Only'}</td></tr>`).join('')||'<tr><td colspan="7">No members found.</td></tr>';});
 const adminBox=$('#adminRows');if(adminBox){const admins=list.filter(x=>x.role==='admin');adminBox.innerHTML=admins.map(x=>`<tr><td>${escape(x.name)}</td><td>${escape(x.staff_id)}</td><td>${escape(x.post||'Admin')}</td><td>${escape(x.status||'active')}</td><td><button class="action danger" onclick="removeStaff(${x.id})">Delete</button></td></tr>`).join('')||'<tr><td colspan="5">No Admin accounts found.</td></tr>';$('#adminMemberPanel')?.classList.toggle('hidden',user?.role!=='master_admin');}
 const legacy=$('#staffRows');if(legacy)legacy.innerHTML=list.map(x=>`<tr><td>${escape(label(x.role))}</td><td>${escape(x.name)}</td><td>${escape(x.staff_id)}</td><td>${escape(x.post||label(x.role))}</td><td>${escape(x.department||'')}</td><td>₹${Number(x.salary||0)}</td><td>${escape(x.status||'active')}</td><td>View Only</td></tr>`).join('')||'<tr><td colspan="8">No staff records are available for this role.</td></tr>';
}
// END SECTION: FUNCTION renderStaff

function fillGuardAssignmentOptions(list){
  window._guardAssignmentStaff=list;
  const guards=list.filter(person=>person.role==='guard'&&person.status==='active');
  const supervisors=list.filter(person=>person.role==='supervisor'&&person.status==='active');
  const guardOptions=guards.map(person=>`<option value="${escape(person.staff_id)}">${escape(person.name)} — ${escape(person.staff_id)} (${escape(person.location_code||'—')})</option>`).join('');
  const supervisorOptions=supervisors.map(person=>`<option value="${escape(person.staff_id)}">${escape(person.name)} — ${escape(person.staff_id)} (${escape(person.location_code||'—')})</option>`).join('');
  ['temporaryGuardId','permanentGuardId','pointGuardTransferGuardId'].forEach(id=>{
    const select=$('#'+id);if(!select)return;const selected=select.value;
    select.innerHTML='<option value="">Select Guard</option>'+guardOptions;
    if(guards.some(person=>person.staff_id===selected))select.value=selected;
  });
  ['temporarySupervisorId','permanentSupervisorId','pointGuardTransferSupervisorId'].forEach(id=>{
    const select=$('#'+id);if(!select)return;const selected=select.value;
    select.innerHTML='<option value="">Select Supervisor</option>'+supervisorOptions;
    if(supervisors.some(person=>person.staff_id===selected))select.value=selected;
  });
  const locationOptions=Object.values(locationConfigs||{}).filter(item=>item&&item.active!==0)
    .sort((a,b)=>String(a.code).localeCompare(String(b.code)))
    .map(item=>`<option value="${escape(item.code)}">${escape(item.code)} — ${escape(item.name||'')}</option>`).join('');
  ['temporaryLocationCode','permanentLocationCode','pointGuardTransferLocationCode'].forEach(id=>{
    const select=$('#'+id);if(!select)return;const selected=select.value;
    select.innerHTML='<option value="">Select Location</option>'+locationOptions;
    if(Object.prototype.hasOwnProperty.call(locationConfigs,selected))select.value=selected;
  });
  const today=localDateInputValue();
  ['temporaryTransferDate','temporaryEffectiveDate','permanentTransferDate','pointGuardTransferDate','pointGuardTransferEffectiveDate'].forEach(id=>{
    const input=$('#'+id);if(input&&!input.value)input.value=today;
  });
  const tomorrowDate=new Date();tomorrowDate.setDate(tomorrowDate.getDate()+1);
  const permanentEffectiveDate=$('#permanentEffectiveDate');
  if(permanentEffectiveDate){
    const tomorrow=localDateInputValue(tomorrowDate);
    permanentEffectiveDate.min=tomorrow;
    if(!permanentEffectiveDate.value||permanentEffectiveDate.value<tomorrow)permanentEffectiveDate.value=tomorrow;
  }
  updateTemporaryDutyShifts();
  updatePointGuardTransferSupervisors();
  updatePointGuardTransferShifts();
}
function updateTemporaryDutyShifts(){
  const location=$('#temporaryLocationCode')?.value;
  const hoursSelect=$('#temporaryDutyHours'),shiftSelect=$('#temporaryDutyShift');
  if(!hoursSelect||!shiftSelect)return;
  const currentShift=shiftSelect.value;
  const locationHours=Number(locationConfigs[location]?.duty_hours)===8?8:12;
  hoursSelect.value=String(locationHours);
  const shifts=locationHours===8
    ? [['Morning Shift','Morning Shift'],['Evening Shift','Evening Shift'],['Night Shift 8H','Night Shift 8H']]
    : [['Day Shift','Day Shift'],['Night Shift','Night Shift']];
  shiftSelect.innerHTML='<option value="">Select Duty Shift</option>'+shifts.map(([value,labelText])=>`<option value="${value}">${labelText}</option>`).join('');
  if(shifts.some(([value])=>value===currentShift))shiftSelect.value=currentShift;
}
[['temporarySupervisorId','temporaryLocationCode'],['permanentSupervisorId','permanentLocationCode']].forEach(([supervisorSelect,locationSelect])=>{
  $('#'+supervisorSelect)?.addEventListener('change',event=>{
    const supervisor=(window._guardAssignmentStaff||[]).find(person=>person.staff_id===event.target.value);
    const location=$('#'+locationSelect);
    if(supervisor&&location&&[...location.options].some(option=>option.value===supervisor.location_code)){
      location.value=supervisor.location_code;
      if(locationSelect==='temporaryLocationCode')updateTemporaryDutyShifts();
    }
  });
});
$('#temporaryLocationCode')?.addEventListener('change',updateTemporaryDutyShifts);
function updatePointGuardTransferSupervisors(){
  const select=$('#pointGuardTransferSupervisorId');
  if(!select)return;
  const location=$('#pointGuardTransferLocationCode')?.value||'';
  const selected=select.value;
  const supervisors=(window._guardAssignmentStaff||[]).filter(person=>
    person.role==='supervisor'&&person.status==='active'&&(!location||person.location_code===location));
  select.innerHTML='<option value="">Select Supervisor</option>'+supervisors.map(person=>
    `<option value="${escape(person.staff_id)}">${escape(person.name)} — ${escape(person.staff_id)}</option>`
  ).join('');
  if(supervisors.some(person=>person.staff_id===selected))select.value=selected;
  else if(supervisors.length===1)select.value=supervisors[0].staff_id;
}
function updatePointGuardTransferShifts(){
  const location=$('#pointGuardTransferLocationCode')?.value||'';
  const select=$('#pointGuardTransferShift');
  if(!select)return;
  const selected=select.value;
  const dutyHours=Number(locationConfigs[location]?.duty_hours)===8?8:12;
  const shifts=dutyHours===8
    ?['Morning Shift','Evening Shift','Night Shift 8H']
    :['Day Shift','Night Shift'];
  select.innerHTML='<option value="">Select Shift</option>'+shifts.map(shift=>
    `<option value="${escape(shift)}">${escape(shift)}</option>`
  ).join('');
  if(shifts.includes(selected))select.value=selected;
}
$('#pointGuardTransferLocationCode')?.addEventListener('change',()=>{
  updatePointGuardTransferSupervisors();
  updatePointGuardTransferShifts();
});
$('#pointGuardTransferSupervisorId')?.addEventListener('change',()=>{
  const supervisor=(window._guardAssignmentStaff||[]).find(person=>
    person.staff_id===$('#pointGuardTransferSupervisorId')?.value);
  const location=$('#pointGuardTransferLocationCode');
  if(supervisor&&location&&supervisor.location_code!==location.value){
    location.value=supervisor.location_code||'';
    updatePointGuardTransferSupervisors();
    updatePointGuardTransferShifts();
  }
});

async function loadGuardAssignmentHistory(){
  const body=$('#guardAssignmentHistoryRows');if(!body)return;
  try{
    const rows=await api('/guard-assignments');
    body.innerHTML=rows.map(item=>`<tr>
      <td>${escape(item.assignment_type)}</td><td>${escape(item.guard_name)}<small>${escape(item.guard_id)}</small></td>
      <td>${escape(item.from_supervisor_name)}<small>${escape(item.from_supervisor_id)} • ${escape(item.from_location_code)}</small></td>
      <td>${escape(item.to_supervisor_name)}<small>${escape(item.to_supervisor_id)} • ${escape(item.to_location_code)}</small></td>
      <td>${item.duty_shift?`${escape(item.duty_shift)} • ${Number(item.duty_hours)}h`:'—'}</td>
      <td>${escape(item.reason||'—')}</td>
      <td>${escape(item.transfer_date)}</td><td>${escape(item.effective_date)}</td><td>${escape(item.end_date||'—')}</td>
      <td>${escape(item.status)}</td><td>${escape(item.created_by_name||item.created_by)}</td>
    </tr>`).join('')||'<tr><td colspan="11">No transfer history recorded.</td></tr>';
  }catch(error){body.innerHTML=`<tr><td colspan="11">${escape(error.message)}</td></tr>`;}
}

function submitGuardAssignment(form,type){
  if(!form)return;
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    const data=Object.fromEntries(new FormData(form).entries());
    const message=form.querySelector('[data-assignment-message]');
    try{
      const result=await api('/guard-assignments',{method:'POST',body:JSON.stringify({...data,assignment_type:type})});
      if(message)message.textContent=`${result.message} (${result.status})`;
      form.reset();
      await Promise.all([loadGuardAssignmentHistory(),refresh()]);
    }catch(error){if(message)message.textContent=error.message;else alert(error.message);}
  });
}
submitGuardAssignment($('#temporaryGuardAssignmentForm'),'TEMPORARY');
submitGuardAssignment($('#permanentGuardTransferForm'),'PERMANENT');
$('#pointGuardTransferForm')?.addEventListener('submit',async event=>{
  event.preventDefault();
  const form=event.currentTarget;
  const message=$('#pointGuardTransferMessage');
  const button=form.querySelector('[type="submit"]');
  const data=Object.fromEntries(new FormData(form).entries());
  data.transfer_date=localDateInputValue();
  data.effective_date=data.transfer_date;
  if(!confirm(`Transfer Guard ${data.guard_id} to ${data.to_location_code} on ${data.duty_shift} shift?`))return;
  button.disabled=true;
  if(message)message.textContent='Guard transfer save ho raha hai…';
  try{
    const result=await api('/duty/guard-transfers',{method:'POST',body:JSON.stringify(data)});
    if(message)message.textContent=`✓ ${result.message}`;
    form.reset();
    await Promise.all([loadGuardAssignmentHistory(),refresh()]);
  }catch(error){
    if(message)message.textContent=`❌ ${error.message}`;
  }finally{
    button.disabled=false;
  }
});


// =====================================================

// SECTION: FUNCTION fillCreateParent

// =====================================================

function fillCreateParent(list){
  const roleSel=$('form[data-type="staff"] select[name="role"]'), locSel=$('#createLocation'), parentSel=$('#createParent');
  if(!roleSel||!parentSel)return;
  const roleVal=roleSel.value, loc=locSel?.value||'';
  let parents=[];
  // Field Officer and Officer are both directly under Admin.
  if(roleVal==='field_officer' || roleVal==='officer')parents=list.filter(s=>s.role==='admin');
  if(roleVal==='supervisor')parents=list.filter(s=>s.role==='field_officer');
  if(roleVal==='guard')parents=list.filter(s=>s.role==='supervisor' && (!loc||s.location_code===loc));
  parentSel.innerHTML='<option value="">Parent ID</option>'+parents.map(s=>`<option value="${escape(s.staff_id)}">${escape(s.name)} — ${escape(s.staff_id)}${s.location_code?' • '+escape(s.location_code):''}</option>`).join('');
}

// END SECTION: FUNCTION fillCreateParent

// =====================================================
// SECTION: FUNCTION fillAdvanceTargets
// =====================================================
function fillAdvanceTargets(list){const sel=$('#advanceTarget');if(sel)sel.innerHTML='<option value="">Select Staff</option>'+list.filter(s=>['field_officer','officer','supervisor','guard'].includes(s.role)).map(s=>`<option value="${s.staff_id}">${escape(s.name)} — ${s.staff_id} (${label(s.role)})</option>`).join('')}
// END SECTION: FUNCTION fillAdvanceTargets

// =====================================================
// SECTION: FUNCTION loadAdvanceHistory
// =====================================================
async function loadAdvanceHistory(){
  const body=$('#advanceHistoryRows');
  if(!body||!isAdminRole)return;
  body.innerHTML='<tr><td colspan="6">Loading advance history...</td></tr>';
  try{
    const rows=await api('/advances');
    body.innerHTML=(Array.isArray(rows)?rows:[]).map(item=>{
      const parsedDate=item.created_at?new Date(item.created_at):null;
      const dateText=parsedDate&&!Number.isNaN(parsedDate.getTime())
        ?parsedDate.toLocaleString('en-IN'):'—';
      const amount=Number(item.amount||0);
      return `<tr>
        <td>${escape(dateText)}</td>
        <td>${escape(item.staff_name||'—')}</td>
        <td>${escape(item.staff_id||'—')}</td>
        <td>₹${amount.toLocaleString('en-IN',{maximumFractionDigits:2})}</td>
        <td>${escape(item.note||'—')}</td>
        <td>${escape(item.given_by_name||item.given_by||'—')}</td>
      </tr>`;
    }).join('')||'<tr><td colspan="6">No advance history found.</td></tr>';
  }catch(error){
    body.innerHTML=`<tr><td colspan="6">${escape(error.message||'Unable to load advance history')}</td></tr>`;
  }
}
// END SECTION: FUNCTION loadAdvanceHistory

// =====================================================
// SECTION: FUNCTION loadPayroll
// =====================================================
function currentPayrollPeriod(){const now=new Date();return `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}`;}
async function loadPayroll(){
 try{
  const periodInput=$('#accountPeriod');if(periodInput&&!periodInput.value)periodInput.value=currentPayrollPeriod();
  const [year,month]=(periodInput?.value||currentPayrollPeriod()).split('-');
  window._payrollRows=await api(`/account/payroll?month=${encodeURIComponent(month)}&year=${encodeURIComponent(year)}`)||[];
  const locations=[...new Map(window._payrollRows.filter(x=>x.location_code).map(x=>[x.location_code,{code:x.location_code,name:x.location_name||''}])).values()];
  const locationOptions=$('#accountLocationOptions');
  if(locationOptions)locationOptions.innerHTML=locations.map(x=>`<option value="${escape(x.code+(x.name?' — '+x.name:''))}"></option>`).join('');
  const staffOptions=$('#salaryStaffOptions');
  if(staffOptions)staffOptions.innerHTML=[...new Set(window._payrollRows.flatMap(x=>[x.name,x.staff_id]).filter(Boolean))].map(x=>`<option value="${escape(x)}"></option>`).join('');
  if(window.selectedPayrollStaffId&&!window._payrollRows.some(x=>x.staff_id===window.selectedPayrollStaffId))window.selectedPayrollStaffId='';
  renderAccountPayroll();
  await loadPaymentRecords(window.selectedPayrollStaffId||'');
 }catch(e){console.error(e);const b=$('#accountPaymentRows');if(b)b.innerHTML=`<tr><td colspan="15">${escape(e.message||'Unable to load salary status')}</td></tr>`;}
}
function payrollBalanceRows(){
 return (window._payrollRows||[]).map(s=>{
  const salary=Number(s.salary||0),fine=Number(s.fine||0),advance=Number(s.advance||0),paid=Number(s.paid||0);
  const netPayable=Number(s.net_payable??Math.max(0,salary-fine-advance)),remaining=Number(s.remaining??Math.max(0,netPayable-paid));
  const status=s.payment_status||((remaining<=0&&salary>0)?'PAID':paid>0?'PARTIAL':'PENDING');
  return {...s,_salary:salary,_fine:fine,_advance:advance,_paid:paid,_netPayable:netPayable,_remaining:remaining,_status:status};
 });
}
function selectedLocationCode(){
 const query=($('#accountLocationSearch')?.value||'').trim().toLowerCase();if(!query)return '';
 const rows=payrollBalanceRows();
 const exact=rows.find(s=>[s.location_code,`${s.location_code}${s.location_name?' — '+s.location_name:''}`,s.location_name].some(v=>String(v||'').trim().toLowerCase()===query));
 if(exact)return String(exact.location_code||'');
 const matches=[...new Set(rows.filter(s=>String(s.location_code||'').toLowerCase().includes(query)||String(s.location_name||'').toLowerCase().includes(query)).map(s=>String(s.location_code||'')).filter(Boolean))];
 return matches.length===1?matches[0]:'';
}
function locationFilteredPayrollRows(){
 const rows=payrollBalanceRows(),query=($('#accountLocationSearch')?.value||'').trim().toLowerCase();
 if(!query)return rows;
 const exact=selectedLocationCode();
 if(exact)return rows.filter(s=>String(s.location_code||'')===exact);
 return rows.filter(s=>String(s.location_code||'').toLowerCase().includes(query)||String(s.location_name||'').toLowerCase().includes(query));
}
function filteredPayrollRows(){
 const rows=payrollBalanceRows(), q=($('#accountSearch')?.value||'').trim().toLowerCase();
 const locationQuery=($('#accountLocationSearch')?.value||'').trim().toLowerCase(),status=$('#accountStatusFilter')?.value||'all';
 const exactLocation=selectedLocationCode(),mode=$('#salaryStatusMode')?.value||'all',selectedId=window.selectedPayrollStaffId||'';
 return rows
 .filter(s=>!locationQuery||(exactLocation?String(s.location_code||'')===exactLocation:String(s.location_code||'').toLowerCase().includes(locationQuery)||String(s.location_name||'').toLowerCase().includes(locationQuery)))
 .filter(s=>status==='all'||s._status===status)
 .filter(s=>mode!=='single'||!selectedId||s.staff_id===selectedId)
 .filter(s=>!q||[s.name,s.staff_id,s.location_code,s.location_name].some(v=>String(v||'').toLowerCase().includes(q)));
}
function renderAccountPayroll(){
 const rows=filteredPayrollRows(), b=$('#accountPaymentRows');if(!b)return;
 const money=n=>'₹'+Number(n||0).toLocaleString('en-IN',{maximumFractionDigits:2}),period=$('#accountPeriod')?.value||currentPayrollPeriod();
 const mode=$('#salaryStatusMode')?.value||'all',selected=payrollBalanceRows().find(x=>x.staff_id===window.selectedPayrollStaffId);
 b.innerHTML=rows.map(s=>`<tr><td>${escape(s.name||'')}</td><td><b>${escape(s.staff_id||'')}</b></td><td>${escape(s.post||label(s.role))}</td><td>${escape(s.location_code||'—')}${s.location_name?`<small class="payroll-employee-id">${escape(s.location_name)}</small>`:''}</td><td>${escape(period)}</td><td>${money(s._salary)}</td><td>${s.zero_leave_bonus_eligible?'Yes':'No'}</td><td>${money(s.zero_leave_bonus)}</td><td>${money(s._fine)}</td><td>${money(s._advance)}</td><td>${money(s._netPayable)}</td><td>${money(s._paid)}</td><td>${money(s._remaining)}</td><td><span class="account-status status-${s._status.toLowerCase()}">${s._status}</span></td><td><button class="action" type="button" data-select-payroll-staff="${escape(s.staff_id)}">${mode==='single'?'Select':'History'}</button> <button class="action success" type="button" data-payroll-staff="${escape(s.staff_id)}" data-payroll-amount="${s._remaining}" ${s._remaining<=0?'disabled':''}>Pay full</button></td></tr>`).join('')||'<tr><td colspan="15">No matching active staff for this month.</td></tr>';
 const sum=k=>rows.reduce((t,s)=>t+Number(s[k]||0),0);
 const totals=$('#accountPaymentTotals');if(totals)totals.innerHTML=`<th colspan="5">TOTAL — ${rows.length} EMPLOYEES</th><th>${money(sum('_salary'))}</th><th></th><th>${money(rows.reduce((total,row)=>total+Number(row.zero_leave_bonus||0),0))}</th><th>${money(sum('_fine'))}</th><th>${money(sum('_advance'))}</th><th>${money(sum('_netPayable'))}</th><th>${money(sum('_paid'))}</th><th>${money(sum('_remaining'))}</th><th colspan="2"></th>`;
 const set=(id,v)=>{const el=$(id);if(el)el.textContent=v;};
 const allRows=payrollBalanceRows(),locationRows=locationFilteredPayrollRows(),total=k=>allRows.reduce((n,s)=>n+Number(s[k]||0),0),locationTotal=k=>locationRows.reduce((n,s)=>n+Number(s[k]||0),0);
 set('#accTotalEmployees',allRows.length);set('#accTotalSalary',money(total('_salary')));set('#accTotalPayable',money(total('_netPayable')));set('#accTotalPaid',money(total('_paid')));set('#accTotalRemaining',money(total('_remaining')));
 set('#locationStaffCount',locationRows.length);set('#locationGrossSalary',money(locationTotal('_salary')));set('#locationNetPayable',money(locationTotal('_netPayable')));set('#locationPaid',money(locationTotal('_paid')));set('#locationRemaining',money(locationTotal('_remaining')));
 const location=selectedLocationCode(),bulkButton=$('#payLocationPayment');
 if(bulkButton){
  const dueCount=location?allRows.filter(s=>String(s.location_code||'')===location&&s._remaining>0).length:0;
  bulkButton.disabled=!location||dueCount===0;
  bulkButton.textContent=!location?'Select one location to pay':dueCount?`Pay all due at ${location} (${dueCount})`:'No balance due at location';
 }
 const hint=$('#salaryStatusHint');
 if(hint)hint.textContent=mode==='single'?(selected?`Selected: ${selected.name} (${selected.staff_id}) — ${period}. Payment history is shown below.`:'Search by name, ID or location, then select an employee to view the full status.'):`Showing ${rows.length} active employees for ${period}.`;
 b.querySelectorAll('[data-select-payroll-staff]').forEach(button=>button.addEventListener('click',()=>selectPayrollStaff(button.dataset.selectPayrollStaff)));
 b.querySelectorAll('[data-payroll-staff]').forEach(button=>button.addEventListener('click',()=>makePayment(button.dataset.payrollStaff,Number(button.dataset.payrollAmount),button)));
}
function clearAccountFilters(){
 ['#accountSearch','#accountLocationSearch'].forEach(sel=>{const el=$(sel);if(el)el.value='';});
 const status=$('#accountStatusFilter');if(status)status.value='all';
 const mode=$('#salaryStatusMode');if(mode)mode.value='all';
 window.selectedPayrollStaffId='';
 renderAccountPayroll();loadPaymentRecords();
}
function selectPayrollStaff(staffId){
 const row=payrollBalanceRows().find(s=>s.staff_id===staffId);if(!row)return;
 window.selectedPayrollStaffId=staffId;
 const mode=$('#salaryStatusMode');if(mode)mode.value='single';
 const search=$('#accountSearch');if(search)search.value=staffId;
 renderAccountPayroll();loadPaymentRecords(staffId);
}
function clearSelectedPayrollStaff(){
 window.selectedPayrollStaffId='';
 const mode=$('#salaryStatusMode');if(mode)mode.value='all';
 const search=$('#accountSearch');if(search)search.value='';
 renderAccountPayroll();loadPaymentRecords();
}
async function loadPaymentRecords(staffId=''){
 const body=$('#paymentRecordRows');if(!body)return;
 const [year,month]=($('#accountPeriod')?.value||currentPayrollPeriod()).split('-'),query=new URLSearchParams({month,year});
 if(staffId)query.set('staff_id',staffId);
 const heading=$('#paymentRecordsHeading');
 if(heading)heading.textContent=staffId?`Payment history for ${staffId} in ${month}/${year}.`:`All recorded salary payments for ${month}/${year}.`;
 try{
  const rows=await api('/payments?'+query.toString());
  body.innerHTML=rows.map(row=>`<tr><td>${escape(row.name||'—')}</td><td>${escape(row.staff_id)}</td><td>${escape(row.location_code||'—')}${row.location_name?`<small class="payroll-employee-id">${escape(row.location_name)}</small>`:''}</td><td>${escape(row.payroll_period||`${new Date(row.paid_at).getFullYear()}-${String(new Date(row.paid_at).getMonth()+1).padStart(2,'0')}`)}</td><td>₹${Number(row.amount||0).toLocaleString('en-IN',{maximumFractionDigits:2})}</td><td>${escape(new Date(row.paid_at).toLocaleString())}</td><td>${escape(row.paid_by||'—')}</td><td>${escape(row.note||'—')}</td></tr>`).join('')||'<tr><td colspan="8">No payment records for this month.</td></tr>';
 }catch(e){body.innerHTML=`<tr><td colspan="8">${escape(e.message||'Unable to load payment records')}</td></tr>`;}
}
function downloadPayrollReport(){
 const type=$('#payrollReportType')?.value||'monthly',format=$('#payrollReportFormat')?.value||'xlsx';
 const [year,month]=($('#accountPeriod')?.value||currentPayrollPeriod()).split('-'),query=new URLSearchParams({type,format,month,year});
 if(type==='single_staff'){
  if(!window.selectedPayrollStaffId)return alert('Select a staff member in Single staff Salary Status first.');
  query.set('staff_id',window.selectedPayrollStaffId);
 }
 if(type==='location'){
  const location=selectedLocationCode();
  if(!location)return alert('Search and select one location first.');
  query.set('location_code',location);
 }
 downloadUrl('/account/payroll/report?'+query.toString(),`sndf-${type}-${year}-${month}.${format}`);
}
function downloadPaymentSheet(type){
 const rows=filteredPayrollRows(),cols=['Name','ID','Location ID','Contact No.','Post','Salary','Duty Days','Fine','Advance','Paid','Remaining','Status'];
 const data=rows.map(s=>[s.name,s.staff_id,s.location_code,s.contact_number,s.post||label(s.role),s._salary,s.duty_days,s._fine,s._advance,s._paid,s._remaining,s._status]);
 if(type==='pdf'){const w=window.open('','_blank');if(!w)return alert('Please allow pop-ups to download PDF.');w.document.write(`<html><head><title>SNDF Payment Sheet</title><style>body{font:12px Inter,Segoe UI,Arial,sans-serif;padding:20px}h2{color:#17466b}table{border-collapse:collapse;width:100%}th,td{border:1px solid #9aabb8;padding:6px;text-align:left}th{background:#e8f0f6}</style></head><body><h2>SNDF SECURITY SERVICES — PAYMENT SHEET</h2><p>Generated: ${new Date().toLocaleString()}</p><table><thead><tr>${cols.map(c=>`<th>${c}</th>`).join('')}</tr></thead><tbody>${data.map(r=>`<tr>${r.map(v=>`<td>${escape(v??'')}</td>`).join('')}</tr>`).join('')}</tbody></table></body></html>`);w.document.close();w.print();return;}
 let content,mime,filename;
 if(type==='excel'){
  const xmlEscape=v=>String(v??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  const allRows=[cols,...data];
  content='<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="SNDF Payments"><Table>'+allRows.map((row,ri)=>'<Row>'+row.map(v=>'<Cell><Data ss:Type="'+(typeof v==='number'?'Number':'String')+'">'+xmlEscape(v)+'</Data></Cell>').join('')+'</Row>').join('')+'</Table></Worksheet></Workbook>';
  mime='application/vnd.ms-excel';filename='SNDF_Payment_Sheet.xls';
 }else{
  content=[cols,...data].map(r=>r.map(v=>'"'+String(v??'').replace(/"/g,'""')+'"').join(',')).join('\r\n');
  mime='text/csv;charset=utf-8;';filename='SNDF_Payment_Sheet.csv';
 }
 const blob=new Blob(['\ufeff'+content],{type:mime}),url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download=filename;document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function openSalarySlipSearch(){const p=$('#salarySlipSearchPanel');if(p){p.hidden=false;p.scrollIntoView({behavior:'smooth',block:'start'});}renderSalarySlipSearch();}
function closeSalarySlipSearch(){const p=$('#salarySlipSearchPanel');if(p)p.hidden=true;}
function renderSalarySlipSearch(){
 const b=$('#salarySlipRows');if(!b)return;const q=($('#salarySlipSearch')?.value||'').trim().toLowerCase();
 const rows=(window._payrollRows||[]).filter(s=>!q||[s.name,s.staff_id].some(v=>String(v||'').toLowerCase().includes(q)));
 b.innerHTML=rows.map(s=>`<tr><td><b>${escape(s.name)}</b><small class="payroll-employee-id">${escape(s.staff_id)}</small></td><td>${escape(s.location_code||'—')}</td><td>₹${Number(s.salary||0).toLocaleString('en-IN')}</td><td><button type="button" class="action primary-action" onclick="printSalarySlip('${String(s.staff_id).replace(/'/g,"\\'")}')">PRINT</button> <button type="button" class="action success" onclick="saveSalarySlipPdf('${String(s.staff_id).replace(/'/g,"\\'")}')">SAVE PDF</button></td></tr>`).join('')||'<tr><td colspan="4">No matching employees.</td></tr>';
}
function openPayrollPayslip(staffId,mode='view'){
  const s=(window._payrollRows||[]).find(x=>x.staff_id===staffId);
  if(!s)return alert('Employee record not found.');
  const period=$('#accountPeriod')?.value||currentPayrollPeriod();
  const query=new URLSearchParams({period,staff_id:staffId});
  if(mode==='print'||mode==='pdf')query.set(mode,'1');
  location.href=`payslips.html?${query.toString()}`;
}

function saveSalarySlipPdf(staffId){openPayrollPayslip(staffId,'pdf');}
function printSalarySlip(staffId){openPayrollPayslip(staffId,'print');}
// END SECTION: FUNCTION loadPayroll


// =====================================================

// SECTION: FUNCTION makePayment

// =====================================================

async function makePayment(staffId,amount,button){
 const period=$('#accountPeriod')?.value||currentPayrollPeriod();
 if(!confirm(`Pay the full balance of ₹${amount.toLocaleString('en-IN')} to ${staffId} for ${period}?`))return;
 if(button)button.disabled=true;
 try{await api('/payments',{method:'POST',body:JSON.stringify({staff_id:staffId,amount,period,note:'Salary payment'})});msg('Payment completed ✓');await loadPayroll();}
 catch(e){alert(e.message);if(button)button.disabled=false;}
}

async function payLocationPayroll(){
 const location=selectedLocationCode(),period=$('#accountPeriod')?.value||currentPayrollPeriod();
 if(!location)return alert('Please search and select one location first.');
 const dueRows=payrollBalanceRows().filter(s=>String(s.location_code||'')===location&&s._remaining>0);
 const total=dueRows.reduce((sum,s)=>sum+s._remaining,0);
 if(!dueRows.length)return alert('There is no balance due at this location for the selected month.');
 const amount=total.toLocaleString('en-IN',{maximumFractionDigits:2});
 if(!confirm(`Record full remaining salary for all ${dueRows.length} due employees at location ${location} for ${period}?\nTotal: ₹${amount}\nThis includes all active employees assigned to the location for that salary month.`))return;
 const button=$('#payLocationPayment');if(button)button.disabled=true;
 try{
  const result=await api('/payments/location',{method:'POST',body:JSON.stringify({location_code:location,period})});
  msg(`Payment recorded for ${result.count} employees at ${location}`);
  await loadPayroll();
 }catch(e){alert(e.message);if(button)button.disabled=false;}
}

// END SECTION: FUNCTION makePayment

// =====================================================
// SECTION: FUNCTION fillTargets
// =====================================================
function fillTargets(list){const sel=$('#fineTarget');if(sel)sel.innerHTML='<option value="">Select Guard / Supervisor</option>'+list.filter(s=>['guard','supervisor'].includes(s.role)).map(s=>`<option value="${s.staff_id}">${escape(s.name)} — ${s.staff_id} (${label(s.role)})</option>`).join('')}
// END SECTION: FUNCTION fillTargets

// =====================================================
// SECTION: FUNCTION renderProfileRecords
// =====================================================
function renderProfileRecords(list){
  const b=$('#profileRecordRows'); if(!b||!isAdminRole)return;
  const rf=$('#profileRoleFilter')?.value||'all', lf=$('#profileLocationFilter')?.value||'all';
  const rows=list.filter(s=>['master_admin','admin','field_officer','officer','supervisor','guard'].includes(s.role))
    .filter(s=>rf==='all'||s.role===rf).filter(s=>lf==='all'||String(s.location_code||'')===lf);
  b.innerHTML=rows.map(s=>`<tr>
    <td><img class="profile-thumb" src="${escape(s.dp||s.photo_front||'assets-logo.png')}" alt="Profile"></td>
    <td>${label(s.role)}</td><td>${escape(s.name)}</td><td><b>${escape(s.staff_id)}</b></td>
    <td>${escape(s.location_code||'—')}</td><td>${escape(s.parent_id||'—')}</td>
    <td>${escape(s.post||'')}</td><td>${escape(s.contact_number||'—')}</td>
    <td><small>Age: ${escape(s.age||'—')} • H: ${escape(s.height||'—')} • W: ${escape(s.weight||'—')}<br>
      Blood: ${escape(s.blood_group||'—')} • Qual: ${escape(s.qualification||'—')}<br>
      Physical: ${escape(s.physical_level||'—')} • Medical: ${escape(s.medical_level||'—')}<br>
      Police: ${escape(s.police_verification||'—')} • License: ${escape(s.driving_license||'—')}<br>
      Training: ${escape(s.training_details||'—')}<br>Experience: ${escape(s.work_experience||'—')}<br>
      Photos: ${[s.photo_front,s.photo_back,s.photo_left,s.photo_right].filter(Boolean).length}/4</small></td>
    <td>${escape(s.status||'active')}</td>
    <td><button class="action primary-action" onclick="viewProfile(${s.id})">View</button> ${s.role==='master_admin'?'<button class="action" disabled>Protected</button>':'<button class="action success" onclick="editProfile('+s.id+')">Edit</button>'}</td>
  </tr>`).join('')||'<tr><td colspan="11">No profile records found.</td></tr>';
}
// END SECTION: FUNCTION renderProfileRecords

// =====================================================
// SECTION: FUNCTION viewProfile
// =====================================================
function viewProfile(id){openDashboardPage('profile-view.html?id='+encodeURIComponent(id));}
// END SECTION: FUNCTION viewProfile

window.viewProfile=viewProfile;
// =====================================================
// SECTION: FUNCTION editProfile
// =====================================================
function editProfile(id){openDashboardPage('edit-profile.html?id='+encodeURIComponent(id));}
// END SECTION: FUNCTION editProfile

window.editProfile=editProfile;
// =====================================================
// SECTION: FUNCTION loadProfile
// =====================================================
async function loadProfile(){
  try{
    const d=await api('/profile/me'); const s=d.user;
    ['name','post','salary','dob','department','location_code','contact_number','age','height','weight','blood_group','qualification','physical_level','medical_level','skills','police_verification','driving_license','training_details','work_experience','photo_front','photo_back','photo_left','photo_right','dp'].forEach(k=>{
      const x=$('#p_'+k); if(x)x.value=s[k]??'';
    });
    const dpImg=$('#p_dp_preview');if(dpImg)dpImg.src=s.dp||s.photo_front||'assets-logo.png';
    ['front','back','left','right'].forEach(k=>{const v=s['photo_'+k]||'assets-logo.png',img=$('#p_photo_'+k+'_preview');if(img)img.src=v;});
    const updatedUser={...s,auth_token:user.auth_token||user.token,token:user.auth_token||user.token};
    user=window.SNDFSession?window.SNDFSession.persist(updatedUser):updatedUser;
    renderTopProfile(s);
  }catch(error){
    console.error('Profile data could not be loaded:',error);
    if(error.status!==401)msg(`Profile data could not be loaded: ${error.message}`,'error');
  }
}
// END SECTION: FUNCTION loadProfile

// =====================================================
// SECTION: FUNCTION loadNotices
// =====================================================
async function loadNotices(){
  const b=$('#noticeRows');if(!b)return;
  try{
    const rows=await api('/notices');
    const mine=rows.filter(n=>n.to_role===role||n.to_role==='all'||n.from_role===role);
    b.innerHTML=mine.map(n=>`<div class="notice-item">
      <b>${escape(label(n.from_role))} → ${escape(n.to_role)}</b>
      <p>${escape(n.message)}</p>
      <small>${new Date(n.created_at).toLocaleString()}</small>
      ${isAdminRole?`<div class="notice-actions" style="display:flex;gap:8px;margin-top:10px">
        <button class="action" type="button" onclick="editNotice(${Number(n.id)})">Edit</button>
        <button class="action danger" type="button" onclick="deleteNotice(${Number(n.id)})">Delete</button>
      </div>`:''}
    </div>`).join('')||'<p>No notices.</p>';
  }catch(e){b.innerHTML=`<p class="muted-note">${escape(e.message)}</p>`}
}
async function editNotice(id){
  const current=$(`#noticeRows [onclick="editNotice(${Number(id)})"]`)?.closest('.notice-item')?.querySelector('p')?.textContent||'';
  const message=prompt('Edit notice message:',current);
  if(message===null)return;
  if(!message.trim())return alert('Notice message cannot be empty');
  try{const result=await api(`/notices/${Number(id)}`,{method:'PUT',body:JSON.stringify({message:message.trim()})});msg(result.message||'Notice updated');await loadNotices();}
  catch(e){alert(e.message)}
}
async function deleteNotice(id){
  if(!confirm('Are you sure you want to delete this notice?'))return;
  try{const result=await api(`/notices/${Number(id)}`,{method:'DELETE'});msg(result.message||'Notice deleted');await loadNotices();}
  catch(e){alert(e.message)}
}
window.editNotice=editNotice;
window.deleteNotice=deleteNotice;
// END SECTION: FUNCTION loadNotices

// =====================================================
// SECTION: FUNCTION loadHelp
// =====================================================
async function loadHelp(){const b=$('#helpRows');if(!b)return;try{const rows=await api('/help');b.innerHTML=rows.map(n=>`<div class="notice-item"><b>${escape(label(n.from_role))} • ID: ${escape(n.from_id||'—')}</b><p>${escape(n.message)}</p><small>${new Date(n.created_at).toLocaleString()}</small>${n.response?`<p class="help-response"><b>Admin reply:</b> ${escape(n.response)}</p>`:''}${isAdminRole?`<form class="help-reply-form" data-help-reply="${n.id}"><textarea name="response" placeholder="Reply to this message" required></textarea><button class="action success" type="submit">Reply</button></form>`:''}</div>`).join('')||'<p>No help records.</p>'}catch(e){b.innerHTML=`<p class="muted-note">${escape(e.message)}</p>`}}
// END SECTION: FUNCTION loadHelp

// =====================================================
// SECTION: FUNCTION downloadAttendance
// =====================================================
function downloadAttendance(r,date='',month='',location='',dutyHours='',shift='all',layout='records',staffId=''){
 const qs=new URLSearchParams();
 if(r&&r!=='all')qs.set('role',r);
 if(date)qs.set('date',date);
 if(month)qs.set('month',month);
 if(location&&location!=='all')qs.set('location',location);
 if(dutyHours&&dutyHours!=='all')qs.set('duty_hours',dutyHours);
 if(shift&&shift!=='all')qs.set('shift',shift);
 if(layout==='matrix'||layout==='daily')qs.set('layout',layout);
 if(layout!=='records'&&staffId)qs.set('staff_id',staffId);
 qs.set('format','xlsx');
 const url=API_URL+'/attendance/export?'+qs.toString();
 fetch(url,{headers:{'Authorization':`Bearer ${user.auth_token||''}`,'x-staff-id':user.staff_id,'x-role':user.role}})
  .then(async response=>{
   if(!response.ok){let data={};try{data=await response.json()}catch{}throw Error(data.error||'Download failed')}
   return response.blob();
  })
  .then(blob=>{
   const objectUrl=URL.createObjectURL(blob),link=document.createElement('a');
   link.href=objectUrl;
   link.download=layout==='matrix'
    ? `attendance-matrix-${month}.xlsx`
    : layout==='daily'
     ? `attendance-daily-${date}.xlsx`
     : `${r||'all'}-${date||month||'all'}-attendance.xlsx`;
   document.body.appendChild(link);
   link.click();
   link.remove();
   setTimeout(()=>URL.revokeObjectURL(objectUrl),1000);
  })
  .catch(error=>msg(error.message,'error'));
}
// END SECTION: FUNCTION downloadAttendance

// =====================================================
// SECTION: FUNCTION checkout
// =====================================================
async function checkout(id){try{const d=await api('/attendance/'+id+'/checkout',{method:'PUT'});msg(`${d.message}: ${d.hours_worked} hours`);refresh()}catch(e){msg(e.message,'error')}}
// END SECTION: FUNCTION checkout

// =====================================================
// SECTION: FUNCTION removeStaff
// =====================================================
async function removeStaff(id){if(!confirm('Delete this member?'))return;try{await api('/staff/'+id,{method:'DELETE'});refresh()}catch(e){alert(e.message)}}
// END SECTION: FUNCTION removeStaff

window.checkout=checkout;window.removeStaff=removeStaff;window.downloadAttendance=downloadAttendance;window.makePayment=makePayment;
let photo='',gpsCoords=null,gpsCoordsUpdatedAt=0,openAttendanceId=null;
let locationConfigs={};
let currentShiftAssignment=null;
// =====================================================
// SECTION: FUNCTION loadLocationConfigs
// =====================================================
async function loadLocationConfigs(){try{const rows=await api('/locations'); locationConfigs=Object.fromEntries((rows||[]).map(x=>[String(x.code),x]));}catch(e){locationConfigs={};}}
// END SECTION: FUNCTION loadLocationConfigs

// =====================================================
// SECTION: FUNCTION currentDutyHours
// =====================================================
function currentDutyHours(){const assignedHours=Number(currentShiftAssignment?.duty_hours);if(assignedHours===8||assignedHours===12)return assignedHours;const code=String(currentShiftAssignment?.location_code||user?.location_code||''); return Number(locationConfigs[code]?.duty_hours)===8?8:12;}
// END SECTION: FUNCTION currentDutyHours

// =====================================================
// SECTION: FUNCTION populateLocationSelects
// =====================================================
function populateLocationSelects(){
  const rows=Object.values(locationConfigs||{}).filter(x=>x && x.active!==0).sort((a,b)=>String(a.code).localeCompare(String(b.code)));
  const options=rows.map(x=>`<option value="${escape(x.code)}">${escape(x.code)} — ${escape(x.name)} (${Number(x.duty_hours)===8?8:12} Hours)</option>`).join('');
  const create=$('#createLocation'); if(create){const cur=create.value;create.innerHTML='<option value="">Select Location</option>'+options; if(rows.some(x=>x.code===cur))create.value=cur;}
  const rel=$('#relieverLocation'); if(rel){const cur=rel.value;rel.innerHTML='<option value="">Select Location</option>'+options; if(rows.some(x=>x.code===cur))rel.value=cur;}
  const returnLocation=$('#relieverReturnLocation'); if(returnLocation){const cur=returnLocation.value;returnLocation.innerHTML='<option value="">Select original location</option>'+options; if(rows.some(x=>x.code===cur))returnLocation.value=cur;}
  const point=$('#pointUpdateLocationFilter'); if(point){const cur=point.value;point.innerHTML='<option value="all">All Locations</option>'+options; if(rows.some(x=>x.code===cur))point.value=cur;}
  const profile=$('#profileLocationFilter'); if(profile){const cur=profile.value;profile.innerHTML='<option value="all">All Locations</option>'+options; if(rows.some(x=>x.code===cur))profile.value=cur;}
  const att=$('#attendanceLocation'); if(att){const cur=att.value;att.innerHTML='<option value="all">All Locations</option>'+options; if(rows.some(x=>x.code===cur))att.value=cur;}
  const daily=$('#dailyLocationList'); if(daily)daily.innerHTML=rows.map(x=>`<option value="${escape(x.code)}">${escape(x.name)}</option>`).join('');
}
// END SECTION: FUNCTION populateLocationSelects

function populateDailyAttendanceLocations(attendanceRows){
  const list=$('#dailyLocationList');
  if(!list)return;
  const locations=new Map(Object.values(locationConfigs||{}).map(location=>[String(location.code),String(location.name||'')]));
  (attendanceRows||[]).forEach(row=>{
    const code=String(row.staff_location_code||row.location_code||'').trim();
    if(code&&!locations.has(code))locations.set(code,'');
  });
  list.innerHTML=[...locations.entries()].sort(([a],[b])=>a.localeCompare(b))
    .map(([code,name])=>`<option value="${escape(code)}">${escape(name)}</option>`).join('');
}


// =====================================================

// SECTION: FUNCTION currentShift

// =====================================================

function currentShift(){
  return currentShiftAssignment?.assigned_shift||'';
}

// END SECTION: FUNCTION currentShift

async function loadCurrentShiftAssignment(){
  try{
    currentShiftAssignment=await api('/shift-assignment/me');
    fillAutoAttendance();
  }catch(error){
    console.error('Assigned shift could not be loaded:',error.message);
    currentShiftAssignment=null;
  }
}

// =====================================================
// SECTION: FUNCTION fillAutoAttendance
// =====================================================
function fillAutoAttendance(){
  const shift=currentShift();
  const map={autoName:user?.name,autoStaffId:user?.staff_id,autoRole:label(user?.role),autoLocationCode:currentShiftAssignment?.location_code||user?.location_code||'—',autoParentId:user?.parent_id||'—',autoShift:shift?`${shift} • ${currentDutyHours()} Hours Duty`:'Shift not assigned',autoDutyHours:currentDutyHours()+' Hours'};
  Object.entries(map).forEach(([id,v])=>{const x=$('#'+id);if(x)x.textContent=v||'—'});
}
// END SECTION: FUNCTION fillAutoAttendance

// =====================================================
// SECTION: FUNCTION startLiveCamera
// =====================================================
async function startLiveCamera(){
  const v=$('#camera');
  if(!v)throw new Error('Camera preview is not available on this page.');
  // Start the camera immediately. Do not wait for the Permissions API, which can be slow or unsupported in Android WebView.
  try{
    await cameraManager.open(v,{facingMode:{ideal:'user'},width:{ideal:1280},height:{ideal:960}});
  }catch(error){
    const message=String(error?.message||'');
    if(/denied|permission|notallowed/i.test(message)){
      throw new Error('Camera permission is blocked. Allow Camera permission for SNDF Management in Android Settings, then reopen the app.');
    }
    throw error;
  }
  // Save permission status in the background; it must not delay camera preview.
  updateDevicePermissionState({camera_permission:'granted',camera_setup_complete:true})
    .catch(error=>console.warn('Camera permission status could not be saved:',error.message));
  return v;
}
// END SECTION: FUNCTION startLiveCamera

// =====================================================
// SECTION: FUNCTION updateGpsStatus
// =====================================================
function updateGpsStatus(text){const x=$('#gpsStatus');if(x)x.textContent=text;}
// END SECTION: FUNCTION updateGpsStatus

// =====================================================
// SECTION: FUNCTION getLiveGPS
// =====================================================
function getLiveGPS(){
  if(!navigator.geolocation){updateGpsStatus('GPS not supported');return;}
  updateGpsStatus('Getting location…');
  navigator.geolocation.getCurrentPosition(p=>{
    gpsCoords={lat:p.coords.latitude,lng:p.coords.longitude,accuracy:p.coords.accuracy};
    gpsCoordsUpdatedAt=Date.now();
    updateGpsStatus(`${p.coords.latitude.toFixed(6)}, ${p.coords.longitude.toFixed(6)}`);
  },error=>{
    const status=error.code===1?'Allow location permission in Android settings':
      error.code===2?'Turn on Location/GPS and try again':
      error.code===3?'GPS is taking longer than expected':
      'Location could not be determined';
    updateGpsStatus(status);
  },{enableHighAccuracy:true,timeout:20000,maximumAge:0});
}
// END SECTION: FUNCTION getLiveGPS

function captureHorizontalFrame(video, maxWidth=1600, quality=.88, metadata={}){
  return cameraManager.capture(video,maxWidth,quality,metadata);
}

async function getAttendanceGPS(){
  if(!navigator.geolocation)throw Error('This device does not support live GPS.');
  if(gpsCoords&&gpsCoordsUpdatedAt&&Date.now()-gpsCoordsUpdatedAt<120000)return gpsCoords;
  return new Promise((resolve,reject)=>navigator.geolocation.getCurrentPosition(position=>{
    const coords={lat:position.coords.latitude,lng:position.coords.longitude,accuracy:position.coords.accuracy};
    gpsCoords=coords;
    gpsCoordsUpdatedAt=Date.now();
    updateGpsStatus(`${coords.lat.toFixed(6)}, ${coords.lng.toFixed(6)} (±${Math.round(coords.accuracy)}m)`);
    resolve(coords);
  },error=>{
    const message=error.code===1?'Location permission is blocked. Allow location access in Android settings.':
      error.code===2?'Current location is unavailable. Turn on Location/GPS and try again.':
      error.code===3?'GPS timed out. Turn on Location/GPS, move outdoors, and try again.':
      error.message||'Unable to get live GPS location';
    reject(Error(message));
  },{enableHighAccuracy:true,timeout:25000,maximumAge:60000}));
}

async function captureAttendanceFrame(video){
  const gps=gpsCoords&&gpsCoordsUpdatedAt&&Date.now()-gpsCoordsUpdatedAt<120000?gpsCoords:null;
  const now=new Date();
  const metadata={
    date:now.toLocaleDateString('en-IN',{day:'2-digit',month:'short',year:'numeric'}),
    time:now.toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:true})
  };
  if(gps)metadata.gps=`GPS ${gps.lat.toFixed(6)}, ${gps.lng.toFixed(6)} • ±${Math.round(gps.accuracy)}m`;
  return {photo:captureHorizontalFrame(video,1600,.9,metadata),gps};
}

async function waitForCameraFrame(video){
  const deadline=Date.now()+5000;
  while(!video?.videoWidth&&Date.now()<deadline){
    await new Promise(resolve=>requestAnimationFrame(resolve));
  }
  if(!video?.videoWidth){
    cameraManager.release();
    throw Error('Camera preview did not start. Try again.');
  }
}

$('#capturePhoto')?.addEventListener('click',async event=>{
  const button=event.currentTarget;
  if(button.dataset.busy==='1')return;
  button.dataset.busy='1';button.disabled=true;
  const oldText=button.textContent;button.textContent='Please wait…';
  try{
    const v=await startLiveCamera();
    await waitForCameraFrame(v);
    const captured=await captureAttendanceFrame(v);
    if(!captured.photo)throw new Error('Photo could not be captured. Please keep the camera preview open and try again.');
    photo=captured.photo;
    cameraManager.release();
    const img=$('#captured');if(img)img.src=photo;msg('Photo captured with date, time and GPS ✓');
  }catch(error){cameraManager.release();msg(error.message,'error');}
  finally{button.dataset.busy='0';button.disabled=false;button.textContent=oldText;}
});
$('#retakePhoto')?.addEventListener('click',async()=>{photo='';const img=$('#captured');if(img)img.removeAttribute('src');try{await startLiveCamera();}catch(error){msg(error.message,'error');}});
$('#checkIn')?.addEventListener('click', async () => {
  if (!currentShift()) {
    return msg('A shift has not been assigned to your Guard ID yet. Please contact your Admin.', 'error');
  }

  if (!photo) {
    return msg('Check In se pehle photo lena zaroori hai.', 'error');
  }

  try {
    const gps = await getAttendanceGPS();
    const location = `${gps.lat.toFixed(6)}, ${gps.lng.toFixed(6)} (±${Math.round(gps.accuracy)}m)`;

    const d = await api('/attendance', {
      method: 'POST',
      body: JSON.stringify({
        staff_id: user.staff_id,
        name: user.name,
        photo,
        location,
        shift: currentShift()
      })
    });

    openAttendanceId = d.id;
    localStorage.setItem(ACTIVE_ATTENDANCE_KEY,String(d.id));
    photo = '';
    $('#captured')?.removeAttribute('src');

    if (window.AndroidAlarm) {
      window.AndroidAlarm.startHourlyAlarm(d.checkout_deadline || '');
    }

    msg('Check In saved ✓ Take a fresh photo before Check Out.');
    refresh();

  } catch (e) {
    msg(e.message, 'error');
  }
});
$('#checkOut')?.addEventListener('click', async () => {
  if (!photo) {
    return msg('Take a fresh photo before Check Out.', 'error');
  }

  try {
    const gps = await getAttendanceGPS();
    const location = `${gps.lat.toFixed(6)}, ${gps.lng.toFixed(6)} (±${Math.round(gps.accuracy)}m)`;

    const d = await api('/attendance/current/checkout', {
      method: 'PUT',
      body: JSON.stringify({ photo, location })
    });

    openAttendanceId = null;
    photo = '';
    $('#captured')?.removeAttribute('src');

    msg(`${d.message}: ${d.hours_worked} hours`);
    logoutAfterShiftCompletion();

  } catch (e) {
    msg(e.message, 'error');
  }
});

let shiftLogoutInProgress=false;
function logoutAfterShiftCompletion(){
  if(shiftLogoutInProgress)return;
  shiftLogoutInProgress=true;
  cameraManager?.release();
  window.AndroidAlarm?.stopHourlyAlarm?.();
  localStorage.removeItem(ACTIVE_ATTENDANCE_KEY);
  if(window.SNDFSession)window.SNDFSession.clear();
  else{
    localStorage.removeItem('sndfUser');
    sessionStorage.removeItem('sndfUser');
  }
  location.replace('login.html?shift=completed');
}

async function monitorShiftSession(){
  if(!['field_officer','officer','supervisor','guard'].includes(role)||shiftLogoutInProgress)return;
  try{
    const activeId=localStorage.getItem(ACTIVE_ATTENDANCE_KEY);
    const query=activeId?`?attendance_id=${encodeURIComponent(activeId)}`:'';
    const status=await api(`/attendance/current/status${query}`);
    if(activeId&&status.checked_out){
      logoutAfterShiftCompletion();
      return;
    }
    if(!activeId&&status.attendance_id){
      localStorage.setItem(ACTIVE_ATTENDANCE_KEY,String(status.attendance_id));
    }
  }catch(error){
    console.warn('Shift completion status could not be checked:',error.message);
  }
}

// =====================================================

// SECTION: FUNCTION loadReports

// =====================================================

async function loadReports(){
  if(role!=='admin'||!$('#reports'))return;
  const month=$('#reportMonth')?.value||new Date().toISOString().slice(0,7);
  try{
    const [s,logs]=await Promise.all([api('/reports/summary?month='+encodeURIComponent(month)),api('/audit-logs?limit=200')]);
    const map={reportAttendance:s.attendance?.total||0,reportDutyDays:Number(s.attendance?.duty_days||0).toFixed(1),reportHours:Number(s.attendance?.hours||0).toFixed(1),reportFines:'₹'+Number(s.fines||0),reportPayments:'₹'+Number(s.payments||0)};
    Object.entries(map).forEach(([id,v])=>{const x=$('#'+id);if(x)x.textContent=v});
    const b=$('#auditRows'); if(b)b.innerHTML=logs.map(x=>`<tr><td>${escape(new Date(x.created_at).toLocaleString())}</td><td>${escape(x.actor_id)}</td><td>${escape(label(x.actor_role))}</td><td><b>${escape(x.action)}</b></td><td>${escape(x.target_id||'—')}</td><td>${escape(x.details||'')}</td></tr>`).join('')||'<tr><td colspan="6">No audit records.</td></tr>';
  }catch(e){console.log(e.message)}
}

// END SECTION: FUNCTION loadReports

// =====================================================
// SECTION: FUNCTION downloadUrl
// =====================================================
async function downloadUrl(path, filename) {
  try {
    const response = await fetch(API_URL + path, {
      method: 'GET',
      cache: 'no-store',
      headers: {
        'Authorization': `Bearer ${user.auth_token || ''}`,
        'x-auth-token': user.auth_token || '',
        'x-staff-id': user.staff_id || '',
        'x-role': user.role || ''
      }
    });

    if (!response.ok) {
      let message = `Download failed (${response.status})`;
      try {
        const data = await response.json();
        if (data?.error) message = data.error;
      } catch (_) {}
      throw new Error(message);
    }

    const blob = await response.blob();
    if (!blob || blob.size < 10) throw new Error('Server returned an empty file. Please check the selected salary month and employee.');

    const contentType = (response.headers.get('content-type') || blob.type || '').toLowerCase();
    if (contentType.includes('application/json') || contentType.includes('text/html')) {
      const text = await blob.text();
      throw new Error(text.slice(0, 250) || 'Server did not return a PDF file.');
    }

    const safeFilename = String(filename || 'SNDF_document.pdf').replace(/[\\/:*?"<>|]/g, '_');
    const androidDownload = window.AndroidDownload || window.AndroidDownloadBridge;

    if (androidDownload && typeof androidDownload.saveBase64 === 'function') {
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('Could not read the downloaded PDF on this device.'));
        reader.onload = () => resolve(String(reader.result || ''));
        reader.readAsDataURL(blob);
      });
      const comma = dataUrl.indexOf(',');
      if (comma < 0) throw new Error('PDF conversion failed. Please try again.');
      androidDownload.saveBase64(dataUrl.slice(comma + 1), safeFilename, 'application/pdf');
      msg('PDF received. Check Downloads / SNDF Management folder.');
      return;
    }

    // Browser fallback (Chrome/PWA). Use a longer URL lifetime for Android WebView downloads.
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = safeFilename;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 60000);
    msg('Download started.');
  } catch (error) {
    console.error('SNDF file download failed:', error);
    alert(error?.message || 'Download failed. Please try again.');
  }
}
// END SECTION: FUNCTION downloadUrl


fillAutoAttendance(); getLiveGPS();
$('#fineReason')?.addEventListener('change',e=>{const opt=e.target.selectedOptions[0];const amount=opt?.dataset?.amount||'';const x=$('#fineAmount');if(x && amount)x.value=amount;const custom=$('#fineCustomReason');if(custom && e.target.value)custom.value='';});

$('#startFineCamera')?.addEventListener('click',async()=>{try{await cameraManager.open($('#fineCamera'),{facingMode:{ideal:'environment'},width:{ideal:1280},height:{ideal:960}});}catch(e){alert('Camera unavailable: '+e.message)}});
$('#captureFinePhoto')?.addEventListener('click',()=>{const v=$('#fineCamera');if(!v?.videoWidth)return alert('Start camera first');const data=captureHorizontalFrame(v,1280,.86);$('#finePhoto').value=data;$('#finePreview').src=data;$('#finePreview').style.display='block';cameraManager.release();updateDevicePermissionState({camera_permission:'granted',camera_setup_complete:true}).catch(error=>console.error('Camera permission status could not be saved:',error.message));msg('Horizontal fine photo captured ✓')});
$$('form[data-type]').forEach(form=>form.addEventListener('submit',async e=>{
  e.preventDefault();
  const d=Object.fromEntries(new FormData(form));
  try{
    let result;
    if(form.dataset.type==='fine'){
      const selectedReason=d.reason_select||'';
      const customReason=(d.reason_custom||'').trim();
      d.reason=customReason||selectedReason;
      d.amount=Number(d.amount||0);
      if(!d.reason)throw Error('Select a Fine Reason or enter a custom reason');
      if(!Number.isFinite(d.amount)||d.amount<=0)throw Error('Enter a valid Fine Amount');
      delete d.reason_select; delete d.reason_custom;
    }
    if(form.dataset.type==='staff')result=await api('/staff',{method:'POST',body:JSON.stringify(d)});
    if(form.dataset.type==='fine')result=await api('/fines',{method:'POST',body:JSON.stringify(d)});
    if(form.dataset.type==='advance')result=await api('/advances',{method:'POST',body:JSON.stringify(d)});
    if(form.dataset.type==='notice')result=await api('/notices',{method:'POST',body:JSON.stringify(d)});
    if(form.dataset.type==='help')result=await api('/help',{method:'POST',body:JSON.stringify(d)});
    msg(result?.message||'Saved successfully ✓');form.reset();refresh()
  }catch(err){alert(err.message)}
}));
$('#helpRows')?.addEventListener('submit',async event=>{
  const form=event.target.closest('form[data-help-reply]');
  if(!form)return;
  event.preventDefault();
  const response=String(new FormData(form).get('response')||'').trim();
  try{
    const result=await api(`/help/${form.dataset.helpReply}/reply`,{method:'PUT',body:JSON.stringify({response})});
    msg(result.message||'Reply sent ✓');
    await loadHelp();
  }catch(error){msg(error.message,'error')}
});
$('#pointTransferForm')?.addEventListener('submit',async e=>{e.preventDefault();const d=Object.fromEntries(new FormData(e.target));try{await api('/point-transfers',{method:'POST',body:JSON.stringify(d)});msg('Point transfer request sent to Admin');e.target.reset();loadPointTransfers();}catch(err){alert(err.message)}});
$('#manualAttendanceForm')?.addEventListener('submit',async e=>{
  e.preventDefault();
  const form=e.currentTarget,button=form.querySelector('[type="submit"]');
  const status=$('#manualAttendanceMsg');
  const data={
    staff_id:$('#manualAttendanceId').value.trim(),
    date:$('#manualAttendanceDate').value,
    shift:$('#manualAttendanceShift').value
  };
  if(!status)return;
  button.disabled=true;
  status.textContent='Attendance save ho rahi hai…';
  status.classList.remove('status-error');
  status.style.display='block';
  try{
    const result=await api('/attendance/manual',{method:'POST',body:JSON.stringify(data)});
    status.textContent=`✓ ${result.message}`;
    form.reset();
    const dailyDate=$('#dailyDate');
    if(dailyDate)dailyDate.value=data.date;
    const dailyShift=$('#dailyShift');
    if(dailyShift&&[...dailyShift.options].some(option=>option.value===data.shift))dailyShift.value=data.shift;
    const attendanceMonth=$('#attendanceMonth');
    if(attendanceMonth)attendanceMonth.value=data.date.slice(0,7);
    await refresh();
  }catch(error){
    status.textContent=`❌ ${error.message}`;
    status.classList.add('status-error');
  }finally{
    button.disabled=false;
  }
});
$('#directPointTransferForm')?.addEventListener('submit',async e=>{e.preventDefault();const d=Object.fromEntries(new FormData(e.target));if(!confirm(`Change point for Staff ID ${d.staff_id} to ${d.to_location}?`))return;try{const r=await api('/point-transfers/direct',{method:'PUT',body:JSON.stringify(d)});msg(r.message||'Point changed successfully');e.target.reset();loadPointTransfers();refresh();}catch(err){alert(err.message)}});
['front','back','left','right'].forEach(k=>{
  $('#p_photo_'+k+'_file')?.addEventListener('change',e=>{
    const f=e.target.files?.[0]; if(!f)return;
    const rd=new FileReader(); rd.onload=()=>{
      $('#p_photo_'+k).value=rd.result;
      const img=$('#p_photo_'+k+'_preview'); if(img)img.src=rd.result;
      if(k==='front' && $('#p_dp'))$('#p_dp').value=rd.result;
    }; rd.readAsDataURL(f);
  });
});
$('#selfPasswordForm')?.addEventListener('submit',async e=>{
  e.preventDefault();
  const current=$('#selfCurrentPassword')?.value||'';
  const next=$('#selfNewPassword')?.value||'';
  const confirm=$('#selfConfirmPassword')?.value||'';
  const out=$('#selfPasswordMsg');
  if(next.length<6)return alert('New password must be at least 6 characters');
  if(next!==confirm)return alert('New password and confirmation do not match');
  try{
    const r=await api('/profile/me/password',{method:'PUT',body:JSON.stringify({current_password:current,new_password:next})});
    if(out){out.textContent='✓ '+r.message;out.style.display='block';}
    e.target.reset();
    msg('Password changed successfully ✓');
  }catch(err){
    if(out){out.textContent='❌ '+err.message;out.style.display='block';}
    else alert(err.message);
  }
});

$('#profileForm')?.addEventListener('submit',async e=>{
  e.preventDefault();
  const d=Object.fromEntries(new FormData(e.target));
  try{
    await api('/profile/me',{method:'PUT',body:JSON.stringify(d)});
    const fresh=await api('/profile/me');    sessionStorage.setItem('sndfUser',JSON.stringify({...fresh.user,auth_token:user.auth_token}));
    msg('Complete profile submitted to Admin Panel ✓');loadProfile();refresh();
  }catch(err){alert(err.message)}
});
$('#suspendForm')?.addEventListener('submit',async e=>{
  e.preventDefault();
  const typedId=String($('#suspendStaffId')?.value||'').trim();
  const selectedId=$('#suspendStaff')?.value||'';
  const target=typedId
    ? staff.find(person=>String(person.staff_id).toLowerCase()===typedId.toLowerCase())
    : staff.find(person=>String(person.id)===selectedId);
  if(!target)return alert('Enter a valid Staff ID from your managed member list, or select a member.');
  try{
    await api('/staff/'+target.id+'/suspend',{method:'PUT',body:JSON.stringify({hours:Number($('#suspendHours').value),reason:$('#suspendReason').value})});
    msg(`ID ${target.staff_id} suspended`);e.target.reset();refresh();
  }catch(err){alert(err.message)}
});
$('#previewDaily')?.addEventListener('click',()=>{
 const date=$('#dailyDate')?.value||new Date().toISOString().slice(0,10);
 const previewRows=$('#dailyPreviewRows'), sourceRows=$('#dailyRows');
 if(!previewRows||!sourceRows)return;
 previewRows.innerHTML=sourceRows.innerHTML;
 const rows=sourceRows.querySelectorAll('tr');
 const count=rows.length===1&&sourceRows.textContent.includes('No attendance')?0:rows.length;
 const info=$('#dailyPreviewInfo');if(info)info.textContent=`Date: ${date} · ${count} attendance record(s)`;
 $('#dailyAttendancePreview')?.showModal();
});
$('#searchDailyAttendance')?.addEventListener('click',()=>renderDaily(window._attendanceRows||[]));
$('#closeDailyPreview')?.addEventListener('click',()=>$('#dailyAttendancePreview')?.close());
$('#confirmDownloadDaily')?.addEventListener('click',()=>{const d=$('#dailyDate')?.value||new Date().toISOString().slice(0,10);const loc=($('#dailyLocation')?.value||'').trim();const duty=$('#dailyDutyHours')?.value||'all';const shift=$('#dailyShift')?.value||'all';const staffId=($('#dailyIdSearch')?.value||'').trim();downloadAttendance('',d,'',loc,duty,shift,'daily',staffId)});
$('#downloadAttendanceMatrix')?.addEventListener('click',()=>{const m=$('#attendanceMonth')?.value||new Date().toISOString().slice(0,7);const selectedRole=$('#attendanceRoleFilter')?.value||'all';const loc=$('#attendanceLocation')?.value||'all';const duty=$('#attendanceDutyHours')?.value||'all';const shift=$('#attendanceShift')?.value||'all';const staffId=($('#attendanceIdSearch')?.value||'').trim();downloadAttendance(selectedRole,'',m,loc,duty,shift,'matrix',staffId)});
$('#attendanceMonth')?.addEventListener('change',()=>{if(isAdminRole)refresh()});$('#dailyDate')?.setAttribute('value',localDateInputValue());$('#attendanceMonth')?.setAttribute('value',localDateInputValue().slice(0,7));$('#dashboardDateFilter')?.setAttribute('value',localDateInputValue());$('#dailyDate')?.addEventListener('change',()=>renderDaily(window._attendanceRows||[]));$('#dailyLocation')?.addEventListener('input',()=>renderDaily(window._attendanceRows||[]));$('#dailyIdSearch')?.addEventListener('input',()=>renderDaily(window._attendanceRows||[]));$('#attendanceIdSearch')?.addEventListener('input',()=>renderAttendance(window._attendanceRows||[]));$('#dashboardDateFilter')?.addEventListener('change',async event=>{try{const stats=await api('/stats?date='+encodeURIComponent(event.target.value));$$('[data-stat]').forEach(x=>x.textContent=stats[x.dataset.stat]??0);await loadPremiumDashboard(stats)}catch(error){msg(error.message,'error')}});window.downloadAttendanceMonth=(r)=>{const m=$('#attendanceMonth')?.value;if(!m)return alert('Select a month first');downloadAttendance(r,'',m)};
$('form[data-type="staff"] select[name="role"]')?.addEventListener('change',()=>fillCreateParent(staff));
$('#createLocation')?.addEventListener('change',()=>fillCreateParent(staff));
$('#profileRoleFilter')?.addEventListener('change',()=>renderProfileRecords(staff));
$('#profileLocationFilter')?.addEventListener('change',()=>renderProfileRecords(staff));
$('#downloadProfileUpdateSheet')?.addEventListener('click',()=>{
  const qs=new URLSearchParams();
  const r=$('#profileRoleFilter')?.value||'all';
  const l=$('#profileLocationFilter')?.value||'all';
  if(r!=='all')qs.set('role',r); if(l!=='all')qs.set('location',l);
  fetch(API_URL+'/profile-update-sheet?'+qs.toString(),{headers:{'Authorization':`Bearer ${user.auth_token||''}`,'x-staff-id':user.staff_id,'x-role':user.role}})
    .then(async x=>{if(!x.ok){let d={};try{d=await x.json()}catch{}throw Error(d.error||'Download failed')}return x.blob()})
    .then(blob=>{const z=URL.createObjectURL(blob),a=document.createElement('a');a.href=z;a.download='profile-update-sheet-'+new Date().toISOString().slice(0,10)+'.csv';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(z),1000);msg('Profile Update Sheet downloaded ✓')})
    .catch(e=>alert(e.message));
});

filterMemberLists();
// =====================================================
// SECTION: FUNCTION updateShiftDropdown
// =====================================================
function updateShiftDropdown(id,dutyId){const sel=$(id), duty=$(dutyId)?.value||'all';if(!sel)return;const current=sel.value||'all';let opts=[['all','All Shifts']];if(duty==='8'||duty==='all'){opts.push(['Morning Shift','Morning Shift (8H)'],['Evening Shift','Evening Shift (8H)'],['Night Shift 8H','Night Shift (8H)']);}if(duty==='12'||duty==='all'){opts.push(['Day Shift','Day Shift (12H)'],['Night Shift','Night Shift (12H)']);}sel.innerHTML=opts.map(([v,t])=>`<option value="${v}">${t}</option>`).join('');if(opts.some(x=>x[0]===current))sel.value=current;}
// END SECTION: FUNCTION updateShiftDropdown

// =====================================================
// SECTION: FUNCTION setupAttendanceFilters
// =====================================================
function setupAttendanceFilters(){
  updateShiftDropdown('#attendanceShift','#attendanceDutyHours');
  updateShiftDropdown('#dailyShift','#dailyDutyHours');
  $('#attendanceDutyHours')?.addEventListener('change',()=>updateShiftDropdown('#attendanceShift','#attendanceDutyHours'));
  $('#dailyDutyHours')?.addEventListener('change',()=>{
    updateShiftDropdown('#dailyShift','#dailyDutyHours');
    renderDaily(window._attendanceRows||[]);
  });
  $('#attendanceLocation')?.addEventListener('change',()=>renderAttendance(window._attendanceRows||[]));
  $('#attendanceDutyHours')?.addEventListener('change',()=>renderAttendance(window._attendanceRows||[]));
  $('#attendanceShift')?.addEventListener('change',()=>renderAttendance(window._attendanceRows||[]));
  $('#dailyShift')?.addEventListener('change',()=>renderDaily(window._attendanceRows||[]));
}
// END SECTION: FUNCTION setupAttendanceFilters

setupAttendanceFilters();

if(!personalAttendanceMonth)personalAttendanceMonth=localDateInputValue().slice(0,7);
$('#guardAttendancePrevMonth')?.addEventListener('click',()=>shiftPersonalAttendanceMonth(-1));
$('#guardAttendanceNextMonth')?.addEventListener('click',()=>shiftPersonalAttendanceMonth(1));
$('#supervisorAttendancePrevMonth')?.addEventListener('click',()=>shiftPersonalAttendanceMonth(-1));
$('#supervisorAttendanceNextMonth')?.addEventListener('click',()=>shiftPersonalAttendanceMonth(1));
$('#officerAttendancePrevMonth')?.addEventListener('click',()=>shiftPersonalAttendanceMonth(-1));
$('#officerAttendanceNextMonth')?.addEventListener('click',()=>shiftPersonalAttendanceMonth(1));
$('#fieldOfficerAttendancePrevMonth')?.addEventListener('click',()=>shiftPersonalAttendanceMonth(-1));
$('#fieldOfficerAttendanceNextMonth')?.addEventListener('click',()=>shiftPersonalAttendanceMonth(1));

$('#accountLocationSearch')?.addEventListener('input',renderAccountPayroll);
$('#accountLocationSearch')?.addEventListener('change',renderAccountPayroll);
$('#accountSearch')?.addEventListener('input',()=>{
 if(window.selectedPayrollStaffId&&$('#accountSearch').value!==window.selectedPayrollStaffId){window.selectedPayrollStaffId='';loadPaymentRecords();}
 renderAccountPayroll();
});
$('#accountStatusFilter')?.addEventListener('change',renderAccountPayroll);
$('#salaryStatusMode')?.addEventListener('change',()=>{
 if($('#salaryStatusMode').value==='all')window.selectedPayrollStaffId='';
 renderAccountPayroll();loadPaymentRecords(window.selectedPayrollStaffId||'');
});
$('#accountPeriod')?.addEventListener('change',loadPayroll);

$('#attendanceRoleFilter')?.addEventListener('change',()=>renderAttendance(window._attendanceRows||[]));

$('#memberRoleFilter')?.addEventListener('change',()=>filterMemberLists());$('#createRole')?.addEventListener('change',()=>{ if(!isAdminRole)return; });
if(user?.role!=='master_admin'){ $('#createRole')?.querySelector('.master-only-option')?.remove(); }
if(user?.role==='master_admin'){ const x=$('#dashboardRoleLabel'); if(x)x.textContent='SNDF MASTER ADMIN'; const note=document.querySelector('#staff .muted-note'); if(note)note.textContent='Master Admin can create Admin, Field Officer, Supervisor and Guard. Normal Admin cannot create another Admin.'; }

// =====================================================

// SECTION: FUNCTION filterMemberLists

// =====================================================

function filterMemberLists(){const role=$('#memberRoleFilter')?.value||'field_officer';document.querySelectorAll('[data-role-list]').forEach(panel=>panel.classList.toggle('hidden',panel.dataset.roleList!==role));}

// END SECTION: FUNCTION filterMemberLists

$('#attendanceMonth')?.addEventListener('change',()=>renderAttendance(window._attendanceRows||[]));


// =====================================================
// TASK MANAGEMENT UI
// =====================================================
// =====================================================
// SECTION: FUNCTION taskCreateAllowed
// =====================================================
function taskCreateAllowed(){return ['master_admin','admin'].includes(role)}
// END SECTION: FUNCTION taskCreateAllowed

// =====================================================
// SECTION: FUNCTION loadTaskTargets
// =====================================================
async function loadTaskTargets(){
  const sel=$('#taskAssignee'); if(!sel)return;
  if(!taskCreateAllowed()){ $('#taskCreateForm')?.closest('.task-create-panel')?.classList.add('hidden'); return; }
  try{
    window._taskTargetRows=await api('/task-targets');
    const posts=[...new Set(window._taskTargetRows.map(member=>member.role))];
    const postFilter=$('#taskPostFilter');
    if(postFilter)postFilter.innerHTML='<option value="all">All eligible posts</option>'+posts.map(post=>`<option value="${escape(post)}">${escape(label(post))}</option>`).join('');
    renderTaskTargetOptions();
  }catch(e){sel.innerHTML='<option value="">Unable to load members</option>';msg(e.message,'error')}
}
function renderTaskTargetOptions(){
  const sel=$('#taskAssignee');if(!sel)return;
  const selectedPost=$('#taskPostFilter')?.value||'all';
  const rows=(window._taskTargetRows||[]).filter(member=>selectedPost==='all'||member.role===selectedPost);
  sel.innerHTML=rows.map(member=>`<option value="${escape(member.staff_id)}">${escape(member.name)} — ${escape(member.staff_id)}${member.location_code?' • '+escape(member.location_code):''}</option>`).join('')||'<option value="">No eligible members for this post</option>';
}
$('#taskPostFilter')?.addEventListener('change',renderTaskTargetOptions);
// END SECTION: FUNCTION loadTaskTargets

// =====================================================
// SECTION: FUNCTION loadTasks
// =====================================================
async function loadTasks(){
  if(!$('#taskRows'))return;
  try{
    const rows=await api('/tasks'); window._tasks=rows;
    $('#taskRows').innerHTML=rows.map(t=>{
      const canAct=t.assigned_to===user.staff_id && t.status!=='Completed';
      const actions=[
        canAct&&t.status==='Pending'?`<button class="action success" onclick="startTask(${t.id})">▶ Start</button>`:'',
        canAct?`<button class="action" onclick="updateTask(${t.id})">✎ Update</button>`:'',
        canAct?`<button class="action success" onclick="openTaskReport(${t.id})">✓ Complete</button>`:'',
        `<button class="action" onclick="viewTaskUpdates(${t.id})">View Updates</button>`
      ].filter(Boolean).join(' ');
      return `<tr><td>${t.id}</td><td><b>${escape(t.title)}</b><br><small>${escape(t.description||'')}</small></td><td>${escape(t.assignee_name||t.assigned_to)}<br><small>${escape(label(t.assigned_role))} • ${escape(t.assigned_to)}</small></td><td>${escape(t.creator_name||t.created_by)}<br><small>${escape(label(t.created_by_role))}</small></td><td>${escape(t.priority)}</td><td>${t.due_at?escape(new Date(t.due_at).toLocaleString()):'—'}</td><td><b>${escape(t.status)}</b></td><td>${escape(t.last_update||'—')}<br><small>${t.completed_at?'Completed: '+escape(new Date(t.completed_at).toLocaleString()):t.started_at?'Started: '+escape(new Date(t.started_at).toLocaleString()):''}</small></td><td>${actions}</td></tr>`
    }).join('')||'<tr><td colspan="9">No tasks found.</td></tr>';
  }catch(e){console.log(e.message)}
}
// END SECTION: FUNCTION loadTasks

// =====================================================
// SECTION: FUNCTION startTask
// =====================================================
async function startTask(id){
  try{await api('/tasks/'+id+'/start',{method:'PUT'});msg('Task started ✓');loadTasks();}catch(e){alert(e.message)}
}
// END SECTION: FUNCTION startTask

// =====================================================
// SECTION: FUNCTION updateTask
// =====================================================
async function updateTask(id){
  const text=prompt('Enter task progress update:');
  if(!text?.trim())return;
  try{await api('/tasks/'+id+'/update',{method:'POST',body:JSON.stringify({update_text:text.trim(),status:'Started'})});msg('Task update saved ✓');loadTasks();}catch(e){alert(e.message)}
}
// END SECTION: FUNCTION updateTask

// =====================================================
// SECTION: FUNCTION openTaskReport
// =====================================================
function openTaskReport(id){
  const p=$('#taskReportPanel'); if(!p)return;
  $('#reportTaskId').value=id; p.classList.remove('hidden'); p.scrollIntoView({behavior:'smooth',block:'start'});
}
// END SECTION: FUNCTION openTaskReport

// =====================================================
// SECTION: FUNCTION viewTaskUpdates
// =====================================================
async function viewTaskUpdates(id){
  try{
    const rows=await api('/tasks/'+id+'/updates');
    if(!rows.length)return alert('No task updates yet.');
    alert(rows.map(x=>`${new Date(x.created_at).toLocaleString()} — ${x.staff_name||x.staff_id} — ${x.status||''}\n${x.update_text}`).join('\n\n'));
  }catch(e){alert(e.message)}
}
// END SECTION: FUNCTION viewTaskUpdates

window.startTask=startTask;window.updateTask=updateTask;window.openTaskReport=openTaskReport;window.viewTaskUpdates=viewTaskUpdates;
$('#taskCreateForm')?.addEventListener('submit',async e=>{
  e.preventDefault();
  const form=e.currentTarget;
  const fd=new FormData(form);
  const body=Object.fromEntries(fd.entries());
  const selected=[...($('#taskAssignee')?.selectedOptions||[])].map(o=>o.value).filter(Boolean);
  body.assigned_to=[...new Map(selected.map(x=>[x.toLowerCase(),x])).values()];
  if(!body.assigned_to.length){msg('कम से कम एक eligible member चुनें।','error');return;}
  try{
    const result=await api('/tasks',{method:'POST',body:JSON.stringify(body)});
    msg(result.message||'Task assigned ✓');
    form.reset();
    loadTaskTargets();
    loadTasks();
  }catch(err){alert(err.message)}
});
$('#taskReportForm')?.addEventListener('submit',async e=>{
  e.preventDefault();
  const form=e.currentTarget;
  const id=$('#reportTaskId')?.value;
  const body={report_summary:$('#reportSummary')?.value,report_time_summary:$('#reportTimeSummary')?.value,report_result:$('#reportResult')?.value,report_issues:$('#reportIssues')?.value,report_next_action:$('#reportNextAction')?.value};
  try{await api('/tasks/'+id+'/complete',{method:'POST',body:JSON.stringify(body)});msg('Task completed and report submitted ✓');form.reset();$('#taskReportPanel')?.classList.add('hidden');loadTasks();}catch(err){alert(err.message)}
});
$('#cancelTaskReport')?.addEventListener('click',()=>$('#taskReportPanel')?.classList.add('hidden'));

// =====================================================

// SECTION: FUNCTION loadRelievers

// =====================================================

async function loadRelievers(){
  if(!(isAdminRole||role==='field_officer')||!$('#relieverStaff'))return;
  try{
    const rows=await api('/relievers'); window._relievers=rows;
    const sel=$('#relieverStaff');
    sel.innerHTML='<option value="">Select Guard / Supervisor</option>'+rows.filter(x=>x.status==='active').map(x=>`<option value="${escape(x.staff_id)}">${escape(x.name)} — ${escape(x.staff_id)} (${label(x.role)})${x.is_reliever?' • Reliever':''}</option>`).join('');
    const b=$('#relieverRows');
    const active=rows.filter(x=>x.status==='active');
    const selected=active.filter(x=>Number(x.is_reliever)===1).length;
    if($('#relieverTotal'))$('#relieverTotal').textContent=active.length; if($('#relieverSelected'))$('#relieverSelected').textContent=selected; if($('#relieverUnselected'))$('#relieverUnselected').textContent=Math.max(0,active.length-selected);
    if(b)b.innerHTML=rows.map(x=>`<tr><td>${label(x.role)}</td><td>${escape(x.name)}</td><td>${escape(x.staff_id)}</td><td>${escape(x.location_code||'—')}</td><td>${escape(x.parent_id||'—')}</td><td>${x.is_reliever?'Yes':'No'}</td><td>${x.is_reliever?escape((Number(x.reliever_duty_hours)===8?8:12)+' Hours'):'—'}</td><td>${x.is_reliever?escape(x.reliever_shift||'—'):'—'}</td><td>${x.is_reliever?escape(x.reliever_until||'No end date'):'—'}</td><td>${escape(x.status||'active')}</td></tr>`).join('');
    const selectedBox=$('#selectedRelieverRows'), unselectedBox=$('#unselectedRelieverRows');
    const rowMini=x=>`<tr><td>${escape(label(x.role))}</td><td>${escape(x.name)}</td><td>${escape(x.staff_id)}</td><td>${escape(x.location_code||'—')}</td></tr>`;
    if(selectedBox)selectedBox.innerHTML=active.filter(x=>Number(x.is_reliever)===1).map(rowMini).join('')||'<tr><td colspan="4">No selected relievers.</td></tr>';
    if(unselectedBox)unselectedBox.innerHTML=active.filter(x=>Number(x.is_reliever)!==1).map(rowMini).join('')||'<tr><td colspan="4">No unselected members.</td></tr>';
  }catch(e){
    const body=$('#relieverRows');
    if(body)body.innerHTML=`<tr><td colspan="10">${escape(e.message)}</td></tr>`;
    console.error('Reliever list could not be loaded:',e.message);
  }
}

// END SECTION: FUNCTION loadRelievers

function fillSuspendMembers(list){
  const select=$('#suspendStaff');
  if(!select)return;
  const selected=select.value;
  const allowed=role==='field_officer'?['supervisor','guard']:['field_officer','officer','supervisor','guard'];
  const options=list.filter(person=>allowed.includes(person.role)&&person.status==='active');
  select.innerHTML='<option value="">Select member</option>'+options.map(person=>
    `<option value="${person.id}">${escape(person.name)} — ${escape(person.staff_id)} (${label(person.role)})</option>`
  ).join('');
  if(options.some(person=>String(person.id)===selected))select.value=selected;
}

function renderShiftMember(member){
  const dutyHours=Number(member.duty_hours)===8?8:12;
  const choices=dutyHours===8
    ? [['Morning Shift','Morning Shift — 06:00–14:00'],['Evening Shift','Evening Shift — 14:00–22:00'],['Night Shift 8H','Night Shift — 22:00–06:00']]
    : [['Day Shift','Day Shift — 08:00–20:00'],['Night Shift','Night Shift — 20:00–08:00']];
  const select=$('#shiftAssignmentShift');
  if(select){
    select.innerHTML='<option value="">Select shift</option>'+choices.map(([value,text])=>`<option value="${value}">${text}</option>`).join('');
    if(choices.some(([value])=>value===member.assigned_shift))select.value=member.assigned_shift;
  }
  const info=$('#shiftAssignmentMemberInfo');
  if(info)info.textContent=`${member.name} • ${label(member.role)} • ${member.location_code||'No location'} • ${dutyHours}-hour duty`;
}

async function loadShiftAssignments(){
  if(!$('#shiftAssignmentForm'))return;
  const message=$('#shiftAssignmentMessage');
  try{
    const data=await api('/shift-assignments');
    const members=data.members||[],history=data.history||[];
    window._shiftMembers=members;
    const rows=$('#shiftAssignmentRows');
    if(rows)rows.innerHTML=members.map(member=>`<tr>
      <td>${escape(member.name)}</td><td>${escape(member.staff_id)}</td><td>${escape(label(member.role))}</td>
      <td>${escape(member.location_code||'—')}</td><td>${Number(member.duty_hours)===8?8:12} Hours</td>
      <td>${escape(member.assigned_shift||'Not assigned')}</td><td>${escape(member.assigned_by_name||member.assigned_by||'—')}</td>
      <td>${member.assigned_at?escape(new Date(member.assigned_at).toLocaleString()):'—'}</td>
    </tr>`).join('')||'<tr><td colspan="8">No active members in your managed locations.</td></tr>';
    const historyRows=$('#shiftAssignmentHistoryRows');
    if(historyRows)historyRows.innerHTML=history.map(item=>`<tr>
      <td>${escape(item.staff_name)}</td><td>${escape(item.staff_id)}</td><td>${escape(item.location_code)}</td>
      <td>${Number(item.duty_hours)} Hours</td><td>${escape(item.shift)}</td>
      <td>${escape(item.assigned_by_name)} (${escape(label(item.assigned_by_role))})</td>
      <td>${escape(new Date(item.assigned_at).toLocaleString())}</td>
    </tr>`).join('')||'<tr><td colspan="7">No shift assignment history.</td></tr>';
    if(message)message.textContent='';
  }catch(error){
    if(message)message.textContent=`Could not load shift assignments: ${error.message}`;
    const rows=$('#shiftAssignmentRows');if(rows)rows.innerHTML=`<tr><td colspan="8">${escape(error.message)}</td></tr>`;
    const historyRows=$('#shiftAssignmentHistoryRows');if(historyRows)historyRows.innerHTML=`<tr><td colspan="7">${escape(error.message)}</td></tr>`;
  }
}

$('#shiftAssignmentStaffId')?.addEventListener('input',event=>{
  const entered=String(event.target.value||'').trim().toLowerCase();
  const member=(window._shiftMembers||[]).find(item=>String(item.staff_id).toLowerCase()===entered);
  if(member)return renderShiftMember(member);
  const select=$('#shiftAssignmentShift');
  if(select)select.innerHTML='<option value="">Select a valid member ID first</option>';
  const info=$('#shiftAssignmentMemberInfo');
  if(info)info.textContent=entered?'Member not found in your active assigned locations.':'Enter a Staff ID to see the member and available shifts.';
});

$('#shiftAssignmentForm')?.addEventListener('submit',async event=>{
  event.preventDefault();
  const entered=String($('#shiftAssignmentStaffId')?.value||'').trim();
  const member=(window._shiftMembers||[]).find(item=>String(item.staff_id).toLowerCase()===entered.toLowerCase());
  if(!member)return alert('Enter a valid active Staff ID from your managed locations.');
  const shift=$('#shiftAssignmentShift')?.value||'';
  const message=$('#shiftAssignmentMessage');
  try{
    const result=await api('/shift-assignments',{method:'POST',body:JSON.stringify({staff_id:member.id,shift})});
    if(message)message.textContent=`${result.message}: ${result.staff_id} • ${result.shift} • ${result.duty_hours} hours`;
    event.target.reset();
    const select=$('#shiftAssignmentShift');if(select)select.innerHTML='<option value="">Select a member first</option>';
    const info=$('#shiftAssignmentMemberInfo');if(info)info.textContent='Enter a Staff ID to see the member and available shifts.';
    await loadShiftAssignments();
  }catch(error){if(message)message.textContent=error.message;else alert(error.message);}
});

// =====================================================
// SECTION: FUNCTION loadNotifications
// =====================================================
let notificationToastTimer;
function showNewNotificationToast(rows){
  if(!$('#guardNotificationRows'))return;
  const unread=rows.filter(item=>Number(item.is_read)===0);
  if(!unread.length)return;
  const storageKey=`sndfLastPopupNotification:${user?.staff_id||'unknown'}`;
  let lastPopupId=0;
  try{lastPopupId=Number(localStorage.getItem(storageKey)||0);}
  catch(error){console.warn('Last notification popup could not be read:',error.message);}
  const fresh=unread.filter(item=>Number(item.id)>lastPopupId);
  if(!fresh.length)return;
  const newest=fresh[0];
  try{localStorage.setItem(storageKey,String(Math.max(...fresh.map(item=>Number(item.id)||0))));}
  catch(error){console.warn('Last notification popup could not be saved:',error.message);}
  const toast=document.createElement('section');
  toast.className='notification-toast';
  toast.setAttribute('role','status');
  toast.setAttribute('aria-live','polite');
  toast.innerHTML=`<div class="notification-toast-heading"><b>🔔 New notification</b><button type="button" class="notification-toast-dismiss" aria-label="Dismiss notification">×</button></div><strong>${escape(newest.title)}</strong><p>${escape(newest.message)}</p>${fresh.length>1?`<small>${fresh.length} new notifications in total</small>`:''}<button type="button" class="notification-toast-view">View notifications</button>`;
  clearTimeout(notificationToastTimer);
  document.querySelector('.notification-toast')?.remove();
  toast.querySelector('.notification-toast-dismiss')?.addEventListener('click',()=>toast.remove());
  toast.querySelector('.notification-toast-view')?.addEventListener('click',()=>{
    document.querySelector('[data-view="notifications"]')?.click();
    toast.remove();
  });
  document.body.appendChild(toast);
  notificationToastTimer=setTimeout(()=>toast.remove(),5000);
}
async function loadNotifications(){
  const box=$('#notificationRows')||$('#guardNotificationRows'); if(!box)return;
  try{const rows=await api('/notifications'); box.innerHTML=rows.length?`<div class="notification-list">${rows.map(n=>`<article class="notification-item"><div class="notification-item-heading"><b>${escape(n.title)}</b>${Number(n.is_read)===0?'<span class="notification-new-label">New</span>':''}</div><p>${escape(n.message)}</p><small>${escape(n.created_at||'')}</small></article>`).join('')}</div>`:'<p class="muted-note">No notifications.</p>';showNewNotificationToast(rows);
  }catch(e){box.innerHTML='<p class="muted-note">'+escape(e.message)+'</p>'}
}
if(isAdminRole||$('#guardNotificationRows'))loadNotifications();
// END SECTION: FUNCTION loadNotifications


function updateRelieverReturnLocation(s){
  const field=$('#relieverReturnLocationField'),select=$('#relieverReturnLocation');
  const needsReturnLocation=!!s&&Number(s.is_reliever)===1&&s.reliever_original_location_code==null;
  field?.classList.toggle('hidden',!needsReturnLocation);
  if(select){select.required=needsReturnLocation;if(needsReturnLocation&&s.location_code)select.value=s.location_code;else if(!needsReturnLocation)select.value='';}
}
$('#changeRelieverLocationBtn')?.addEventListener('click',async()=>{const id=$('#relieverStaff')?.value;if(!id)return alert('Select Guard/Supervisor first');const s=(window._relievers||[]).find(x=>x.staff_id===id);const loc=$('#relieverLocation')?.value;if(!s||!loc)return alert('Select Reliever and Location');try{await api('/staff/'+s.id+'/location',{method:'PUT',body:JSON.stringify({location_code:loc})});msg('Reliever location changed ✓');loadRelievers();refresh()}catch(e){alert(e.message)}});
$('#relieverDutyHours')?.addEventListener('change',()=>{
  const hours=Number($('#relieverDutyHours')?.value)===8?8:12;
  const sel=$('#relieverShift'); if(!sel)return;
  const options=hours===8
    ? [['Morning Shift','Morning Shift — 06:00–14:00'],['Evening Shift','Evening Shift — 14:00–22:00'],['Night Shift 8H','Night Shift — 22:00–06:00']]
    : [['Day Shift','Day Shift — 08:00–20:00'],['Night Shift','Night Shift — 20:00–08:00']];
  sel.innerHTML=options.map(([v,t])=>`<option value="${v}">${t}</option>`).join('');
});

$('#relieverStaffIdInput')?.addEventListener('input',()=>{
 const input=$('#relieverStaffIdInput'),msgBox=$('#relieverIdLookupMessage'),select=$('#relieverStaff');
 const value=(input.value||'').trim();
 if(!value){if(msgBox)msgBox.textContent='Select from dropdown or enter a valid ID.';updateRelieverReturnLocation(null);return;}
 const found=(window._relievers||[]).find(x=>String(x.staff_id).toLowerCase()===value.toLowerCase());
 if(found){if(select)select.value=found.staff_id;if(msgBox)msgBox.textContent=`Verified: ${found.name} • ${label(found.role)} • ${found.location_code||'No location'}`;updateRelieverReturnLocation(found);}
 else {if(msgBox)msgBox.textContent='ID not found in selectable staff. Check the Employee ID.';updateRelieverReturnLocation(null);}
});
$('#relieverStaff')?.addEventListener('change',()=>{
 const s=(window._relievers||[]).find(x=>x.staff_id===$('#relieverStaff').value);
 if(s){const input=$('#relieverStaffIdInput');if(input)input.value='';const m=$('#relieverIdLookupMessage');if(m)m.textContent=`Selected: ${s.name} • ${s.staff_id}`;}
 updateRelieverReturnLocation(s||null);
});
$('#relieverForm')?.addEventListener('submit',async e=>{
  e.preventDefault();
  const typedId=($('#relieverStaffIdInput')?.value||'').trim();
  const id=typedId||$('#relieverStaff')?.value, loc=$('#relieverLocation')?.value;
 const endDate=$('#relieverEndDate')?.value,returnLocation=$('#relieverReturnLocation')?.value;
 if(!id||!loc||!endDate)return alert('Select Reliever, Location, and Assignment End Date');
  const s=(window._relievers||[]).find(x=>String(x.staff_id).toLowerCase()===String(id).toLowerCase());
  if(!s)return alert('Employee ID not found. Enter a valid active Guard/Supervisor ID.');
  if(!['guard','supervisor'].includes(s.role)||s.status!=='active')return alert('Only active Guard/Supervisor can be assigned as reliever.');
 if(Number(s.is_reliever)===1&&s.reliever_original_location_code==null&&!returnLocation)return alert('Select the location to restore after this existing reliever assignment.');
  try{
   const r=await api('/relievers/assign',{method:'POST',body:JSON.stringify({staff_id:s.staff_id,location_code:loc,end_date:endDate,return_location_code:returnLocation,duty_hours:Number($('#relieverDutyHours')?.value||12),shift:$('#relieverShift')?.value||'Day Shift'})});
    msg(r.whatsapp_sent?'Reliever assigned ✓ WhatsApp message sent':'Reliever assigned ✓ WhatsApp link ready');
    if(r.whatsapp_url && !r.whatsapp_sent){
      const open=confirm('Reliever assigned. WhatsApp Cloud API is not configured on the server. Open WhatsApp message now?');
      if(open) window.open(r.whatsapp_url,'_blank');
    }
   e.target.reset();updateRelieverReturnLocation(null);
    refresh();loadRelievers();
  }catch(e){alert(e.message)}
});
// =====================================================
// SECTION: FUNCTION loadTeamAttendance
// =====================================================
async function loadTeamAttendance(){
  if(!['supervisor','officer','field_officer'].includes(role)||!$('#teamDailyRows'))return;
  try{
    if(role==='supervisor'&&$('#teamGuardRows')){
      const guards=await api('/my-guards');
      $('#teamGuardRows').innerHTML=guards.map(guard=>`<tr>
        <td>${escape(guard.name)}</td><td>${escape(guard.staff_id)}</td>
        <td>${escape(guard.location_code||'—')}</td><td>${escape(guard.duty_location_code||guard.location_code||'—')}</td>
        <td>${guard.assignment_tag==='RELIEVER'?'<b>RELIEVER</b>':'Permanent'}</td><td>${escape(guard.status||'active')}</td>
      </tr>`).join('')||'<tr><td colspan="6">No active Guards or temporary RELIEVERS assigned.</td></tr>';
    }
    const rows=await api('/team-attendance'); window._teamAttendance=rows;
    const date=$('#teamAttendanceDate')?.value||new Date().toISOString().slice(0,10);
    const month=$('#teamAttendanceMonth')?.value||date.slice(0,7);
    const daily=rows.filter(x=>x.date===date);
    $('#teamDailyRows').innerHTML=daily.map(x=>`<tr><td>${x.photo?`<img class="attendance-photo-thumb" src="${escape(x.photo)}" alt="Photo">`:'—'}</td><td>${escape(x.name)}</td><td>${escape(x.staff_id)}</td><td>${escape(x.staff_location_code||x.location||'—')}</td><td>${escape(x.shift||'')}</td><td>${escape(x.check_in||'—')}</td><td>${escape(x.check_out||'—')}</td><td>${escape(x.hours_worked||0)}</td><td>${escape(x.attendance_status||'')}</td></tr>`).join('')||'<tr><td colspan="9">No guard attendance for selected date.</td></tr>';
    const [teamYear,teamMonth]=month.split('-').map(Number);
    const teamDayCount=new Date(teamYear,teamMonth,0).getDate();
    const filtered=rows.filter(x=>String(x.date||'').startsWith(month)), map=new Map();
    filtered.forEach(x=>{
      if(!map.has(x.staff_id))map.set(x.staff_id,{name:x.name,staff_id:x.staff_id,days:{},hoursByDay:{},full:0,half:0,total:0});
      const g=map.get(x.staff_id);
      const day=Number(String(x.date).slice(-2));
      const status=String(x.attendance_status||'').toLowerCase();
      const hours=Number(x.hours_worked ?? x.total_hours ?? 0) || 0;
      g.hoursByDay[day]=(g.hoursByDay[day]||0)+hours;
      // One calendar cell per date: 6-<12 hours = H; 12+ hours = P; below 6 = A.
      // When the API supplies multiple shift rows for a date, their hours are combined.
      const dayHours=g.hoursByDay[day];
      let code=dayHours>=12?'P':dayHours>=6?'H':'A';
      if(/absent|missed|incomplete/.test(status)&&dayHours<6)code='A';
      if(!g.days[day] || (code==='P') || (code==='H' && g.days[day]!=='P'))g.days[day]=code;
    });
    [...map.values()].forEach(g=>{
      for(let day=1;day<=teamDayCount;day++){
        const code=g.days[day]||'A';
        g.days[day]=code;
        if(code==='P')g.full+=1;
        else if(code==='H')g.half+=1;
      }
      g.total=g.full+(g.half*0.5);
    });
    const cellStyle=code=>code==='P'?'background:#d9f2df;color:#176b38;font-weight:700':code==='H'?'background:#fff0a8;color:#765600;font-weight:700':'background:#ffe1e1;color:#a72b2b;font-weight:700';
    $('#teamMonthlyRows').innerHTML=[...map.values()].map(g=>`<tr><td>${escape(g.name)}</td><td>${escape(g.staff_id)}</td>${Array.from({length:teamDayCount},(_,i)=>{const code=g.days[i+1]||'A';return `<td style="${cellStyle(code)};text-align:center">${code}</td>`;}).join('')}<td><b>${g.total.toFixed(1).replace(/\.0$/,'')}</b></td></tr>`).join('')||`<tr><td colspan="${teamDayCount+3}">No monthly attendance.</td></tr>`;
  }catch(e){console.log(e.message)}
}
// END SECTION: FUNCTION loadTeamAttendance

$('#teamAttendanceDate')?.addEventListener('change',loadTeamAttendance);
$('#teamAttendanceMonth')?.addEventListener('change',loadTeamAttendance);
// =====================================================
// HOURLY POINT UPDATE UI
// =====================================================
let pointPhoto='', pointGPS='', pointPhotoUploadId='';
function createPointPhotoUploadId(){
  return globalThis.crypto?.randomUUID
    ?globalThis.crypto.randomUUID()
    :`point-${Date.now()}-${Math.random().toString(36).slice(2,12)}`;
}
// =====================================================
// SECTION: FUNCTION getPointGPS
// =====================================================
async function getPointGPS(){
  if(!navigator.geolocation)throw Error('This device does not support live GPS.');
  return new Promise((resolve,reject)=>{
    navigator.geolocation.getCurrentPosition(pos=>{
      pointGPS=`${pos.coords.latitude.toFixed(6)}, ${pos.coords.longitude.toFixed(6)}`;
      const x=$('#pointLiveLocation');if(x)x.textContent=pointGPS;
      resolve(pointGPS);
    },error=>reject(Error(error.message||'Unable to get live GPS location')), {enableHighAccuracy:true,timeout:10000,maximumAge:0});
  });
}
// END SECTION: FUNCTION getPointGPS

// =====================================================
// SECTION: FUNCTION openPointCamera
// =====================================================
async function openPointCamera(){
  const video=$('#pointCamera');
  if(!video)return;
  try{
    await cameraManager.open(video,{facingMode:{ideal:'environment'}});
    return video;
  }catch(error){
    alert(error.message||'Could not open the Point Update camera.');
    return null;
  }
}
// END SECTION: FUNCTION openPointCamera

// =====================================================
// SECTION: FUNCTION capturePointPhoto
// =====================================================
function capturePointPhoto(){const v=$('#pointCamera');if(!v)return;if(!v.videoWidth)return alert('Open the camera first and wait for the live preview.');pointPhoto=captureHorizontalFrame(v,1280,.84);if(!pointPhoto)return alert('Camera photo could not be captured. Reopen the camera and try again.');pointPhotoUploadId=createPointPhotoUploadId();cameraManager.release();const img=$('#pointCaptured');if(img)img.src=pointPhoto;updateDevicePermissionState({camera_permission:'granted',camera_setup_complete:true}).catch(error=>console.error('Camera permission status could not be saved:',error.message));return pointPhoto;}

async function captureLivePointPhoto(){
  const video=await openPointCamera();
  if(!video)throw Error('Camera could not be opened.');
  await waitForCameraFrame(video);
  const captured=captureHorizontalFrame(video,1280,.84);
  if(!captured)throw Error('Camera photo could not be captured.');
  cameraManager.release();
  pointPhoto=captured;
  pointPhotoUploadId=createPointPhotoUploadId();
  const preview=$('#pointCaptured');
  if(preview)preview.src=pointPhoto;
  await updateDevicePermissionState({camera_permission:'granted',camera_setup_complete:true});
  return pointPhoto;
}
// END SECTION: FUNCTION capturePointPhoto

// =====================================================
// SECTION: FUNCTION submitPointUpdate
// =====================================================
async function submitPointUpdate(){
  const button=$('#submitPointUpdateButton');
  if(button)button.disabled=true;
  try{
    if(!pointPhoto)throw Error('Capture a live photo before submitting.');
    const gps=await getPointGPS();
    if(!gps)throw Error('Live GPS location is required.');
    const result=await api('/point-updates',{
      method:'POST',
      body:JSON.stringify({
        photo:pointPhoto,
        upload_id:pointPhotoUploadId,
        location:gps,
        status:$('#pointUpdateStatusInput')?.value.trim()||'ALL OK'
      })
    });
    if(!result.id||!result.captured_at)throw Error('The server did not confirm the Point Update upload.');
    pointPhoto='';
    pointPhotoUploadId='';
    cameraManager.release();
    $('#pointCaptured')?.removeAttribute('src');
    if($('#pointUpdateStatusInput'))$('#pointUpdateStatusInput').value='ALL OK';
    stopPointAlarm();
    msg('POINT UPDATE SUCCESSFULLY SUBMITTED');
    await Promise.all([loadPointStatus(),loadPointUpdateHistory()]);
  }catch(error){
    alert(error.message);
  }finally{
    if(button)button.disabled=false;
  }
}
// END SECTION: FUNCTION submitPointUpdate

let scheduledAlarmAudio=null;
let lastVibratedAlarmKey='';
function openAlarmSyncDatabase(){
  return new Promise((resolve,reject)=>{
    if(!('indexedDB'in window))return reject(Error('Offline alarm sync is not supported in this browser.'));
    const request=indexedDB.open('sndf-point-alarm-sync',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('pending',{keyPath:'task_id'});
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error||Error('Could not open offline alarm storage.'));
  });
}

async function getQueuedAlarmTasks(){
  const db=await openAlarmSyncDatabase();
  return new Promise((resolve,reject)=>{
    const transaction=db.transaction('pending','readonly');
    const request=transaction.objectStore('pending').getAll();
    request.onsuccess=()=>resolve(request.result||[]);
    request.onerror=()=>reject(request.error||Error('Could not read offline alarm submissions.'));
    transaction.oncomplete=()=>db.close();
    transaction.onerror=()=>{db.close();reject(transaction.error||Error('Could not read offline alarm submissions.'));};
  });
}

async function saveQueuedAlarmTask(payload){
  const db=await openAlarmSyncDatabase();
  return new Promise((resolve,reject)=>{
    const transaction=db.transaction('pending','readwrite');
    transaction.objectStore('pending').put({...payload,task_id:Number(payload.task_id),queued_at:new Date().toISOString()});
    transaction.oncomplete=()=>{db.close();resolve();};
    transaction.onerror=()=>{db.close();reject(transaction.error||Error('Could not save this alarm for offline sync.'));};
  });
}

async function removeQueuedAlarmTask(taskId){
  const db=await openAlarmSyncDatabase();
  return new Promise((resolve,reject)=>{
    const transaction=db.transaction('pending','readwrite');
    transaction.objectStore('pending').delete(Number(taskId));
    transaction.oncomplete=()=>{db.close();resolve();};
    transaction.onerror=()=>{db.close();reject(transaction.error||Error('Could not clear the synced alarm submission.'));};
  });
}

async function syncQueuedAlarmTasks(){
  if(!navigator.onLine||!['guard','supervisor'].includes(role))return;
  try{
    const queued=await getQueuedAlarmTasks();
    for(const item of queued){
      await api(`/point-alarm-management/tasks/${item.task_id}/complete`,{method:'POST',body:JSON.stringify(item.payload)});
      await removeQueuedAlarmTask(item.task_id);
      msg(`Offline alarm task ${item.task_id} synced ✓`);
    }
    if(queued.length)await loadMyAlarmTasks();
  }catch(error){
    console.warn('Pending alarm submission sync will retry:',error.message);
    const warning=$('#alarmPushPermissionWarning');
    if(warning)warning.textContent=`A saved alarm submission is still waiting to sync: ${error.message}`;
  }
}

function updatePushPermissionWarning(){
  const warning=$('#alarmPushPermissionWarning');
  const homeStatus=$('#alarmHomePushStatus');
  let message='';
  if(!('serviceWorker'in navigator)||!('PushManager'in window)){
    message='This browser cannot receive background Web Push. Keep the dashboard open or use a supported Android browser/PWA.';
  }else if('Notification'in window&&Notification.permission==='denied'){
    message='Notifications are blocked for this site. Allow them in browser settings, then enable alarm notifications here.';
  }else if(!window._pushEnabled){
    message='Enable notifications to receive alarms while the dashboard is in the background.';
  }else{
    message='Alarm notifications are enabled on this device.';
  }
  if(warning)warning.textContent=message;
  if(homeStatus)homeStatus.textContent=message;
}

async function loadMyAlarmTasks(){
  const panel=$('#myAlarmTasks');
  if(!panel||!['guard','supervisor'].includes(role))return;
  try{
    const [tasks,queued]=await Promise.all([api('/point-alarm-management/tasks/mine'),getQueuedAlarmTasks().catch(()=>[])]);
    const queuedIds=new Set(queued.map(item=>Number(item.task_id)));
    const active=tasks.filter(task=>['PENDING','TRIGGERED','MISSED'].includes(task.status));
    panel.innerHTML=active.map(task=>`<div class="alarm-task-card ${task.status==='MISSED'?'alarm-task-missed':''}">
      <b>${task.status==='MISSED'?'MISSED ALARM':'ALARM TASK'} — ${escape(task.location_code)} • ${escape(task.shift)}</b>
      <p>Scheduled: ${formatPointTime(task.scheduled_at)}. ${queuedIds.has(Number(task.id))?'Saved on this device; waiting for internet sync.':'Submit a live photo, GPS location, and point update to complete.'}</p>
      <label>Point update<textarea maxlength="1000" data-alarm-note="${task.id}" placeholder="Describe the current point status"></textarea></label>
      <button type="button" class="action success" data-alarm-complete="${task.id}" ${queuedIds.has(Number(task.id))?'disabled':''}>${queuedIds.has(Number(task.id))?'Waiting for internet':'📷 Submit Photo & Point Update'}</button>
    </div>`).join('')||'<p class="muted-note">No pending alarm tasks.</p>';
    const activeKey=active.map(task=>task.id).join(',');
    if(active.length&&window._scheduledAlarmAudioEnabled){
      if(!scheduledAlarmAudio){scheduledAlarmAudio=new Audio('/purge_siren.mp3');scheduledAlarmAudio.loop=true;scheduledAlarmAudio.volume=1;}
      if(scheduledAlarmAudio.paused)scheduledAlarmAudio.play().catch(error=>console.warn('Scheduled alarm audio is unavailable:',error.message));
      if(activeKey!==lastVibratedAlarmKey&&navigator.vibrate)navigator.vibrate([500,250,500,250,1000]);
    }else if(scheduledAlarmAudio&&!active.length){
      scheduledAlarmAudio.pause();scheduledAlarmAudio.currentTime=0;
    }
    lastVibratedAlarmKey=activeKey;
    updatePushPermissionWarning();
  }catch(error){
    panel.innerHTML=`<p class="muted-note">${escape(error.message)}</p>`;
  }
}

let nightDutyAudio=null;
async function loadNightDutyPhotoReminders(){
  const rows=$('#nightDutyReminderRows');
  if(!rows||!['guard','supervisor'].includes(role))return;
  try{
    const data=await api('/night-duty/photo-reminders/mine');
    const reminders=data.reminders||[];
    const now=Date.now();
    rows.innerHTML=data.active_shift
      ?reminders.map(reminder=>{
        const due=Date.parse(reminder.scheduled_at)<=now;
        const pending=reminder.status==='PENDING'&&!due;
        const label=pending?'NEXT PHOTO DUE':reminder.status==='MISSED'?'MISSED PHOTO':'PHOTO DUE';
        return `<div class="alarm-task-card ${reminder.status==='MISSED'?'alarm-task-missed':''}">
          <b>${label} — ${escape(reminder.location_code||data.location_code||'Assigned location')} • ${escape(reminder.shift)}</b>
          <p>Scheduled: ${formatPointTime(reminder.scheduled_at)}${reminder.last_reminded_at?` • Last reminder: ${formatPointTime(reminder.last_reminded_at)}`:''}</p>
          ${pending?'<p class="muted-note">The photo reminder will appear at the scheduled time.</p>':
            `<button type="button" class="action primary-action" data-night-photo-upload="${Number(reminder.id)}">📷 Upload Photo</button>`}
        </div>`;
      }).join('')||(data.photo_reminders_enabled===false
        ?'<p class="muted-note">Photo Update &amp; Alarm is OFF for this location and shift.</p>'
        :'<p class="muted-note">Night Duty reminders will be scheduled from your check-in.</p>')
      :'<p class="muted-note">No active Night Duty check-in. Hourly photo reminders are stopped.</p>';

    const due=reminders.some(reminder=>
      ['TRIGGERED','MISSED'].includes(reminder.status)||Date.parse(reminder.scheduled_at)<=now);
    if(due&&devicePreferences.alarm_enabled){
      if(!nightDutyAudio){nightDutyAudio=new Audio('/purge_siren.mp3');nightDutyAudio.loop=true;nightDutyAudio.volume=1;}
      if(nightDutyAudio.paused)nightDutyAudio.play().catch(error=>
        console.warn('Night Duty audible reminder is blocked by browser audio policy:',error.message));
    }else if(nightDutyAudio){
      nightDutyAudio.pause();
      nightDutyAudio.currentTime=0;
    }
    if(!data.active_shift)cameraManager.release();
  }catch(error){
    rows.textContent=`Unable to load Night Duty photo reminders: ${error.message}`;
  }
}

async function completeNightDutyPhotoReminder(reminderId,button){
  try{
    button.disabled=true;
    const photo=await captureLivePointPhoto();
    const result=await api(`/night-duty/photo-reminders/${reminderId}/complete`,{
      method:'POST',body:JSON.stringify({photo,client_captured_at:new Date().toISOString()})
    });
    pointPhoto='';
    const preview=$('#pointCaptured');if(preview)preview.removeAttribute('src');
    msg(result.message);
    await loadNightDutyPhotoReminders();
  }catch(error){
    alert(error.message);
    button.disabled=false;
  }
}

$('#nightDutyReminderRows')?.addEventListener('click',event=>{
  const button=event.target.closest('[data-night-photo-upload]');
  if(button)completeNightDutyPhotoReminder(Number(button.dataset.nightPhotoUpload),button);
});

async function completeAlarmTask(taskId,button){
  const card=button.closest('.alarm-task-card');
  const note=card?.querySelector(`[data-alarm-note="${taskId}"]`)?.value.trim()||'';
  try{
    if(!note)throw Error('Enter the point update before submitting.');
    if(!pointPhoto)capturePointPhoto();
    if(!pointPhoto)throw Error('Capture a live photo first.');
    const gps=await getPointGPS();
    button.disabled=true;
    const payload={photo:pointPhoto,gps_coordinates:gps,point_update_text:note,client_captured_at:new Date().toISOString()};
    try{
      const result=await api(`/point-alarm-management/tasks/${taskId}/complete`,{method:'POST',body:JSON.stringify(payload)});
      msg(result.message);
    }catch(error){
      if(navigator.onLine&&!(error instanceof TypeError))throw error;
      await saveQueuedAlarmTask({task_id:taskId,payload});
      msg('Internet unavailable. Alarm submission is saved on this device and will sync when connection returns.');
    }
    pointPhoto='';
    const preview=$('#pointCaptured');if(preview)preview.src='';
    await loadMyAlarmTasks();
  }catch(error){alert(error.message);button.disabled=false;}
}

// =====================================================
// SECTION: FUNCTION loadPointStatus
// =====================================================
async function loadPointStatus(){
  if(!['guard','supervisor'].includes(role)||!$('#pointStatus'))return;
  try{
    const st=await api('/point-updates/status');
    const disabledByLocation=st.photo_update_enabled===false||st.night_requirement_enabled===false;
    const active=!!st.required&&!!st.shift_active;
    const due=active&&!!st.due;
    const submitButton=$('#submitPointUpdateButton');
    if(submitButton)submitButton.disabled=!active||disabledByLocation;
    const statusText=disabledByLocation
      ? `Point Update Alarm is OFF for ${st.location_name||st.location_code||'this Point'} • ${st.shift||'current shift'}.`
      : !st.required?st.reason||'Point Update monitoring starts after check-in to a selected shift.':
      !st.shift_active?`No active attendance shift. ${st.last_at?`Last successful update: ${new Date(st.last_at).toLocaleString()}.`:''}`:
      due?`${st.shift} • ${st.location_name||st.location_code||'Assigned Point'} — overdue by ${st.overdue_minutes} minute(s).`:
      `${st.shift} • ${st.location_name||st.location_code||'Assigned Point'} — next Point Update due ${new Date(st.due_at).toLocaleTimeString()}.`;
    $('#pointStatus').textContent=statusText;
    $('#pointStatus').className=due?'point-due':'point-ok';
    const banner=$('#pointAlertBanner');
    const overlay=$('#pointAlertOverlay');
    const pointSection=$('#point-update');
    const onPointSection=!!pointSection&&!pointSection.classList.contains('hidden');
    if(st.attendance_id&&st.shift_end_at&&!st.shift_active&&onPointSection)cameraManager.release();
    const alertText=`${st.location_name||st.location_code||'Assigned Point'} • ${st.shift||'Selected shift'}: last successful photo ${st.last_at?new Date(st.last_at).toLocaleTimeString():'not yet submitted'}.`;
    if($('#pointAlertMessage'))$('#pointAlertMessage').textContent=alertText;
    if($('#pointAlertOverlayMessage'))$('#pointAlertOverlayMessage').textContent=alertText;
    banner?.classList.toggle('hidden',!due);
    const alertKey=`${st.attendance_id||''}:${st.due_at||''}`;
    overlay?.classList.toggle('hidden',!due||dismissedPointAlertKey===alertKey||(onPointSection&&pointAlarmPromptDismissed));
    if(due)showPointAlarmPopup(st);
    else stopPointAlarm();
  }catch(error){
    $('#pointStatus').textContent=`Unable to check Point Update status: ${error.message}`;
    $('#pointStatus').className='point-ok';
  }
}
// END SECTION: FUNCTION loadPointStatus

let lastPointNotification=0;
let pointAlarmTimer=null;
let pointAlarmContext=null;
let pointAlarmEnabled=false;
let pointAlarmAudio=null;
let pointAlarmPromptDismissed=false;
let pointAudioPlaybackBlocked=false;
let dismissedPointAlertKey='';
let pointAlertDismissTimer=null;


// =====================================================

// SECTION: FUNCTION enablePointAlarm

// =====================================================


async function enablePointAlarm(){
  const isNativeAndroid=typeof window.AndroidAlarm?.getNotificationPermission==='function';
  const nativePermission=isNativeAndroid?window.AndroidAlarm.getNotificationPermission():'';
  if(isNativeAndroid&&nativePermission!=='granted'){
    const warning=$('#alarmPushPermissionWarning');
    if(nativePermission==='denied'){
      if(warning)warning.textContent='Notifications are blocked. Allow notifications for SNDF Management in Android App settings.';
    }else{
      window.AndroidAlarm.requestNotificationPermission();
      if(warning)warning.textContent='Allow notifications in Android, then tap Enable Alarm once.';
    }
    return;
  }

  pointAlarmEnabled=true;
  window._scheduledAlarmAudioEnabled=true;
  const permissionRequest=isNativeAndroid
    ?Promise.resolve('granted')
    :'Notification'in window
      ?Notification.permission==='default'?Notification.requestPermission():Promise.resolve(Notification.permission)
      :Promise.resolve('unsupported');

  try{
    if(!pointAlarmAudio){
      pointAlarmAudio=new Audio('/purge_siren.mp3');
      pointAlarmAudio.loop=true;
      pointAlarmAudio.volume=1.0;
    }

    await pointAlarmAudio.play();
    pointAlarmAudio.pause();
    pointAlarmAudio.currentTime=0;
    if(!scheduledAlarmAudio){
      scheduledAlarmAudio=new Audio('/purge_siren.mp3');
      scheduledAlarmAudio.loop=true;
      scheduledAlarmAudio.volume=1;
    }
    await scheduledAlarmAudio.play();
    scheduledAlarmAudio.pause();
    scheduledAlarmAudio.currentTime=0;

  }catch(e){
    console.log('Siren permission error:',e);
  }

  let permission=await permissionRequest;
  if(permission==='default')permission='prompt';
  devicePreferences.notification_permission=permission;
  let pushError=null;
  if(permission==='granted'&&!isNativeAndroid){
    try{await enableWebPush();}
    catch(error){pushError=error;console.error('Web Push could not be enabled:',error.message);}
  }
  try{
    await updateDevicePermissionState({notification_permission:permission,alarm_enabled:true});
  }catch(error){
    console.error('Alarm preference could not be saved:',error.message);
    const warning=$('#alarmPushPermissionWarning');
    if(warning)warning.textContent=`Alarm preference could not be saved: ${error.message}`;
  }
  if(permission==='denied'){
    const warning=$('#alarmPushPermissionWarning');
    if(warning)warning.textContent='Notifications are blocked. Allow notifications in browser settings; the browser will not show the permission prompt again.';
  }else if(pushError){
    const warning=$('#alarmPushPermissionWarning');
    if(warning)warning.textContent=`Push notifications are unavailable: ${pushError.message}`;
  }
  updatePushPermissionWarning();

  const b=$('#enablePointNotifications');

  if(b){
    b.textContent=window._pushEnabled?
      '🔔 Push + Alarm Enabled':'🔔 Alarm Enabled';
    b.classList.add('alarm-enabled');
  }

  msg(isNativeAndroid?'Android alarm reminders enabled':window._pushEnabled?'Alarm sound and push notifications enabled':'Alarm preference saved; background notifications are unavailable or not permitted on this device');
}


// END SECTION: FUNCTION enablePointAlarm


// =====================================================

// SECTION: FUNCTION urlBase64ToUint8Array

// =====================================================

function urlBase64ToUint8Array(base64String){
  const padding='='.repeat((4-base64String.length%4)%4);
  const base64=(base64String+padding).replace(/-/g,'+').replace(/_/g,'/');
  const raw=atob(base64);const out=new Uint8Array(raw.length);
  for(let i=0;i<raw.length;i++)out[i]=raw.charCodeAt(i);return out;
}

// END SECTION: FUNCTION urlBase64ToUint8Array


// =====================================================

// SECTION: FUNCTION enableWebPush

// =====================================================

async function enableWebPush(){
  if(!('serviceWorker' in navigator) || !('PushManager' in window)) throw Error('This browser does not support Web Push.');
  if(!window.isSecureContext) throw Error('Web Push requires HTTPS in production.');
  const permission=Notification.permission==='granted'? 'granted' : await Notification.requestPermission();
  if(permission!=='granted') throw Error('Notification permission was not granted.');
  const reg=await navigator.serviceWorker.register('/sw.js',{scope:'/'});
  await navigator.serviceWorker.ready;
  const keyData=await api('/push/public-key');
  let subscription=await reg.pushManager.getSubscription();
  if(!subscription){
    subscription=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:urlBase64ToUint8Array(keyData.publicKey)});
  }
  await api('/push/subscribe',{method:'POST',body:JSON.stringify({subscription:subscription.toJSON()})});
  window._pushEnabled=true;
  return subscription;
}

// END SECTION: FUNCTION enableWebPush


// =====================================================

// SECTION: FUNCTION initWebPush

// =====================================================

async function initWebPush(preferences=devicePreferences){
  if(!['guard','supervisor','field_officer','officer','admin','master_admin'].includes(role))return;
  if(!('serviceWorker' in navigator))return;
  try{
    const reg=await navigator.serviceWorker.register('/sw.js',{scope:'/'});
    await navigator.serviceWorker.ready;
    if(!('PushManager' in window)||!('Notification'in window)||Notification.permission!=='granted')return;
    let subscription=await reg.pushManager.getSubscription();
    if(!subscription&&preferences.alarm_enabled){
      const keyData=await api('/push/public-key');
      subscription=await reg.pushManager.subscribe({
        userVisibleOnly:true,applicationServerKey:urlBase64ToUint8Array(keyData.publicKey)
      });
    }
    if(!subscription)return;
    await api('/push/subscribe',{method:'POST',body:JSON.stringify({subscription:subscription.toJSON()})});
    window._pushEnabled=true;
    devicePreferences.alarm_enabled=true;
    await updateDevicePermissionState({notification_permission:Notification.permission,alarm_enabled:true});
    const b=$('#enablePointNotifications');if(b)b.textContent='🔔 Push + Alarm Available';
    updatePushPermissionWarning();
  }catch(e){
    console.error('Web Push subscription could not be restored:',e.message);
    const warning=$('#alarmPushPermissionWarning');
    if(warning)warning.textContent=`Push notifications are not ready on this device: ${e.message}`;
  }
}

// END SECTION: FUNCTION initWebPush


// =====================================================

// SECTION: FUNCTION playPointAlarmBeep

// =====================================================


function playPointAlarmBeep(){
  if(pointAudioPlaybackBlocked)return;
  try{
    if(!pointAlarmAudio){
      pointAlarmAudio=new Audio('/purge_siren.mp3');
      pointAlarmAudio.loop=true;
      pointAlarmAudio.volume=1.0;
    }

    if(pointAlarmAudio.paused){
      pointAlarmAudio.currentTime=0;
      pointAlarmAudio.play().catch(error=>{
        pointAudioPlaybackBlocked=true;
        const warning=$('#alarmPushPermissionWarning');
        if(warning)warning.textContent='Browser audio is blocked until you interact with the page. Tap POINT UPDATE to enable the audible alarm.';
        console.info('Point Update audio requires a user gesture:',error.message);
      });
    }
  }catch(error){
    console.error('Point Update audio could not be started:',error.message);
  }
}


// END SECTION: FUNCTION playPointAlarmBeep


// =====================================================

// SECTION: FUNCTION showPointAlarmPopup

// =====================================================

function showPointAlarmPopup(status){
  const alertKey=`${status?.attendance_id||''}:${status?.due_at||''}`;
  const modal=$('#pointAlarmModal');
  if(modal&&!pointAlarmPromptDismissed){
    modal.classList.add('show');
    const message=$('#pointAlarmMessage');
    if(message)message.textContent=`${status?.location_name||status?.location_code||'Location'} • ${status?.shift||'Shift'}: photo update is due. Submit a live photo and GPS; the alarm continues until submission.`;
  }
  const onPointSection=!$('#point-update')?.classList.contains('hidden');
  const overlay=$('#pointAlertOverlay');
  if(overlay&&dismissedPointAlertKey!==alertKey&&!(onPointSection&&pointAlarmPromptDismissed)){
    overlay.dataset.alertKey=alertKey;
    overlay.classList.remove('hidden');
    clearTimeout(pointAlertDismissTimer);
    pointAlertDismissTimer=setTimeout(dismissPointAlertNotification,15000);
  }
  if(pointAlarmContext===alertKey)return;
  pointAlarmContext=alertKey;
  playPointAlarmBeep();
  clearInterval(pointAlarmTimer);
  pointAlarmTimer=setInterval(()=>playPointAlarmBeep(),5000);
}

// END SECTION: FUNCTION showPointAlarmPopup

function dismissPointAlertNotification(){
  const overlay=$('#pointAlertOverlay');
  if(overlay){
    overlay.classList.add('hidden');
    dismissedPointAlertKey=overlay.dataset.alertKey||dismissedPointAlertKey;
  }
  clearTimeout(pointAlertDismissTimer);
  pointAlertDismissTimer=null;
}

async function openPointUpdateFromAlarm(){
  pointAlarmPromptDismissed=true;
  $('#pointAlarmModal')?.classList.remove('show');
  $('#pointAlertOverlay')?.classList.add('hidden');
  pointAudioPlaybackBlocked=false;
  playPointAlarmBeep();
  const navigation=$('[data-view="point-update"]');
  if(navigation)navigation.click();
  else $('#point-update')?.classList.remove('hidden');
  $('#point-update')?.scrollIntoView({behavior:'smooth'});
  await openPointCamera();
}

// =====================================================

// SECTION: FUNCTION stopPointAlarm

// =====================================================


function stopPointAlarm(){

  clearInterval(pointAlarmTimer);
  pointAlarmTimer=null;

  if(pointAlarmAudio){
    pointAlarmAudio.pause();
    pointAlarmAudio.currentTime=0;
  }

  const modal=$('#pointAlarmModal');

  if(modal){
    modal.classList.remove('show');
  }
  $('#pointAlertBanner')?.classList.add('hidden');
  $('#pointAlertOverlay')?.classList.add('hidden');
  pointAlarmContext=null;
  pointAlarmPromptDismissed=false;
  dismissedPointAlertKey='';
  clearTimeout(pointAlertDismissTimer);
  pointAlertDismissTimer=null;
}

// END SECTION: FUNCTION stopPointAlarm


// =====================================================

// SECTION: FUNCTION notifyPointDue

// =====================================================

function notifyPointDue(status){
  showPointAlarmPopup(status);
}

// END SECTION: FUNCTION notifyPointDue

// =====================================================
// SECTION: FUNCTION loadPointUpdates
// =====================================================
async function loadPointUpdates(){
  if(!isAdminRole||!$('#pointUpdateRows'))return;
  try{
    const q=new URLSearchParams();
    const roleFilter=$('#pointUpdateRoleFilter')?.value||'all';
    const locationFilter=$('#pointUpdateLocationFilter')?.value||'all';
    const date=$('#pointUpdateDate')?.value||'';
    if(roleFilter!=='all')q.set('role',roleFilter);
    if(locationFilter!=='all')q.set('location',locationFilter);
    if(date)q.set('date',date);
    const result=await api('/point-updates/history?'+q.toString());
    $('#pointUpdateRows').innerHTML=(result.history||[]).map(item=>{
      const eventAt=new Date(item.event_at||item.captured_at);
      const photo=item.photo
        ?`<img class="attendance-photo-thumb" src="${escape(item.photo)}" alt="Point photo">`
        :'<span>—</span>';
      const state=item.event_type==='MISSED'
        ?`MISSED${item.alert_status?` • ${escape(item.alert_status)}`:''}`
        :escape(item.status||'All OK');
      return `<tr><td>${photo}</td><td>${escape(eventAt.toLocaleTimeString())}</td>
        <td>${escape(eventAt.toLocaleDateString())}</td><td>${escape(label(item.role))}</td>
        <td>${escape(item.name)}</td><td>${escape(item.staff_id)}</td>
        <td>${escape(item.location_name||item.location_code||'—')}<small>${escape(item.location_code||'')}</small></td>
        <td>${escape(item.location||'—')}</td><td>${escape(item.shift||'—')}</td><td>${state}</td></tr>`;
    }).join('')||'<tr><td colspan="10">No Point Update history found.</td></tr>';
  }catch(error){
    $('#pointUpdateRows').innerHTML=`<tr><td colspan="10">${escape(error.message)}</td></tr>`;
  }
}
// END SECTION: FUNCTION loadPointUpdates

async function loadPointUpdateHistory(){
  const rows=$('#pointUpdateHistoryRows');
  if(!rows)return;
  try{
    const data=await api('/point-updates/history');
    rows.innerHTML=(data.history||[]).map(item=>{
      const time=new Date(item.event_at||item.captured_at).toLocaleString();
      const photo=item.photo
        ?`<img class="point-history-thumb" src="${escape(item.photo)}" alt="Point Update photo">`
        :'<span>—</span>';
      const status=item.event_type==='MISSED'
        ?`MISSED${item.alert_status?` • ${escape(item.alert_status)}`:''}`
        :escape(item.status||'All OK');
      return `<tr><td>${photo}</td><td>${escape(time)}</td>
        <td>${escape(item.location_name||item.location_code||'—')}<small>${escape(item.location_code||'')}</small></td>
        <td>${escape(item.shift||'—')}</td>
        <td>${escape(item.name)}<small>${escape(item.staff_id)} • ${escape(label(item.role))}</small></td>
        <td>${status}</td></tr>`;
    }).join('')||'<tr><td colspan="6">No Point Update history found.</td></tr>';
  }catch(error){
    rows.innerHTML=`<tr><td colspan="6">${escape(error.message)}</td></tr>`;
  }
}

async function loadPointUpdateTeamStatus(){
  const rows=$('#pointUpdateTeamRows');
  if(!rows||role!=='supervisor')return;
  try{
    const data=await api('/point-updates/team-status');
    rows.innerHTML=(data.rows||[]).map(item=>{
      const status=item.monitoring_status==='MISSED'
        ?'MISSED'
        :item.monitoring_status==='OVERDUE'?'OVERDUE':'PENDING';
      return `<tr><td>${escape(item.name)}</td><td>${escape(item.staff_id)}</td>
        <td>${escape(item.location_name||item.location_code||'—')}</td><td>${escape(item.shift)}</td>
        <td>${escape(item.last_at?new Date(item.last_at).toLocaleString():'No photo yet')}</td>
        <td>${escape(new Date(item.due_at).toLocaleString())}</td><td><b>${status}</b></td></tr>`;
    }).join('')||'<tr><td colspan="7">No active staff are currently assigned to monitored shifts.</td></tr>';
  }catch(error){
    rows.innerHTML=`<tr><td colspan="7">${escape(error.message)}</td></tr>`;
  }
}

function populatePointMonitorFilters(){
  const fill=(selector,roles,placeholder)=>{
    const select=$(selector);if(!select)return;
    const current=select.value;
    const rows=staff.filter(person=>roles.includes(person.role)&&person.status==='active')
      .sort((a,b)=>String(a.name).localeCompare(String(b.name)));
    select.innerHTML=`<option value="all">${placeholder}</option>`+rows.map(person=>
      `<option value="${escape(person.staff_id)}">${escape(person.name)} — ${escape(person.staff_id)}</option>`).join('');
    if(rows.some(person=>person.staff_id===current))select.value=current;
  };
  fill('#pointMonitorOfficerFilter',['field_officer','officer'],'All Field Officers');
  fill('#pointMonitorSupervisorFilter',['supervisor'],'All Supervisors');
}

let pointAlarmSetupPoints=[];
let pointAlarmSelectedCodes=[];
let pointAlarmChosenShifts=new Map();

function renderPointAlarmSuggestions(query=''){
  const box=$('#pointAlarmSuggestions');
  if(!box)return;
  const value=String(query||'').trim().toLowerCase();
  const selected=new Set(pointAlarmSelectedCodes);
  const matches=pointAlarmSetupPoints.filter(point=>!selected.has(point.point_id)&&
    (!value||point.point_id.toLowerCase().includes(value)||point.point_name.toLowerCase().includes(value))).slice(0,12);
  box.innerHTML=matches.map(point=>`<button type="button" class="point-alarm-suggestion" role="option"
    data-point-alarm-add="${escape(point.point_id)}"><b>${escape(point.point_name)}</b>
    <span>Point ID: ${escape(point.point_id)} • ${Number(point.duty_hours)} hours</span></button>`).join('')||
    (value?'<p class="muted-note">No matching Points.</p>':'');
}

function renderPointAlarmSelectedPoints(){
  const box=$('#pointAlarmSelectedPoints');
  if(!box)return;
  const selected=pointAlarmSetupPoints.filter(point=>pointAlarmSelectedCodes.includes(point.point_id));
  box.innerHTML=selected.map(point=>{
    const enabled=pointAlarmChosenShifts.get(point.point_id)||new Set();
    const shiftOptions=point.shifts.map(shift=>`<label class="point-alarm-shift-option">
      <input type="checkbox" data-point-alarm-shift="${escape(shift)}"
        data-point-alarm-id="${escape(point.point_id)}" ${enabled.has(shift)?'checked':''}>
      <span>${escape(shift)}</span></label>`).join('');
    return `<article class="point-alarm-selected-point"><div class="point-alarm-point-heading">
      <div><b>${escape(point.point_name)}</b><span>Point ID: ${escape(point.point_id)} • ${Number(point.duty_hours)} hours</span></div>
      <button type="button" class="action" data-point-alarm-remove="${escape(point.point_id)}" aria-label="Remove ${escape(point.point_name)}">Remove</button>
      </div><fieldset><legend>Select shifts to monitor</legend>
      <div class="point-alarm-shift-list">${shiftOptions||'<span class="muted-note">No active shifts configured for this Point.</span>'}</div>
      </fieldset></article>`;
  }).join('')||'<p class="muted-note">Search and add one or more points to choose their shifts.</p>';
}

async function loadPointUpdateAlarmSetup(preserveSelection=false){
  const form=$('#pointUpdateAlarmSetupForm');
  if(!isAdminRole||!form)return;
  const previous=preserveSelection?pointAlarmSelectedCodes.slice():[];
  const message=$('#pointAlarmSetupMessage');
  try{
    const data=await api('/point-update-alarm/setup');
    pointAlarmSetupPoints=data.points||[];
    pointAlarmChosenShifts=new Map(pointAlarmSetupPoints.map(point=>[
      point.point_id,new Set(point.enabled_shifts||[])
    ]));
    pointAlarmSelectedCodes=preserveSelection
      ?previous.filter(code=>pointAlarmSetupPoints.some(point=>point.point_id===code))
      :pointAlarmSetupPoints.filter(point=>point.enabled_shifts.length).map(point=>point.point_id);
    const locationFilter=$('#pointUpdateLocationFilter');
    if(locationFilter){
      const current=locationFilter.value;
      locationFilter.innerHTML='<option value="all">All Points</option>'+pointAlarmSetupPoints.map(point=>
        `<option value="${escape(point.point_id)}">${escape(point.point_name)} — ${escape(point.point_id)}</option>`).join('');
      if([...locationFilter.options].some(option=>option.value===current))locationFilter.value=current;
    }
    renderPointAlarmSelectedPoints();
    renderPointAlarmSuggestions($('#pointAlarmSearch')?.value||'');
    if(message)message.textContent=`${pointAlarmSelectedCodes.length} point(s) currently selected.`;
  }catch(error){
    if(message)message.textContent=error.message;
  }
}

$('#pointAlarmSearch')?.addEventListener('input',event=>renderPointAlarmSuggestions(event.target.value));
$('#pointAlarmSearch')?.addEventListener('focus',event=>renderPointAlarmSuggestions(event.target.value));
$('#pointAlarmSuggestions')?.addEventListener('click',event=>{
  const button=event.target.closest('[data-point-alarm-add]');
  if(!button)return;
  const code=button.dataset.pointAlarmAdd;
  if(!pointAlarmSelectedCodes.includes(code))pointAlarmSelectedCodes.push(code);
  $('#pointAlarmSearch').value='';
  renderPointAlarmSelectedPoints();
  renderPointAlarmSuggestions();
});
$('#pointAlarmSelectedPoints')?.addEventListener('click',event=>{
  const button=event.target.closest('[data-point-alarm-remove]');
  if(!button)return;
  pointAlarmSelectedCodes=pointAlarmSelectedCodes.filter(code=>code!==button.dataset.pointAlarmRemove);
  renderPointAlarmSelectedPoints();
  renderPointAlarmSuggestions($('#pointAlarmSearch')?.value||'');
});
$('#pointAlarmSelectedPoints')?.addEventListener('change',event=>{
  const checkbox=event.target.closest('[data-point-alarm-shift]');
  if(!checkbox)return;
  const shifts=pointAlarmChosenShifts.get(checkbox.dataset.pointAlarmId)||new Set();
  if(checkbox.checked)shifts.add(checkbox.dataset.pointAlarmShift);
  else shifts.delete(checkbox.dataset.pointAlarmShift);
  pointAlarmChosenShifts.set(checkbox.dataset.pointAlarmId,shifts);
});
$('#pointUpdateAlarmSetupForm')?.addEventListener('submit',async event=>{
  event.preventDefault();
  const message=$('#pointAlarmSetupMessage');
  const points=pointAlarmSelectedCodes.map(location_code=>({
    location_code,
    shifts:[...(pointAlarmChosenShifts.get(location_code)||new Set())]
  }));
  const selectedCount=points.reduce((count,point)=>count+point.shifts.length,0);
  if(!selectedCount&&!confirm('No point/shift combination is selected. This will turn off all Point Update alarms. Continue?'))return;
  try{
    const result=await api('/point-update-alarm/setup',{method:'PUT',body:JSON.stringify({points})});
    if(message)message.textContent=result.message;
    await Promise.all([loadPointUpdateAlarmSetup(true),loadPointUpdates()]);
  }catch(error){
    if(message)message.textContent=error.message;
  }
});

function localDateInputValue(date=new Date()){
  return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
}

function formatPointTime(value){
  return value?escape(new Date(value).toLocaleString()):'—';
}

async function loadNightHourlyPhotoSettings(){
  const form=$('#nightHourlyPhotoSettingsForm');
  if(!isAdminRole||!form)return;
  const locationSelect=$('#nightHourlyPhotoLocation');
  const shiftSelect=$('#nightHourlyPhotoShift');
  try{
    const [settings,history]=await Promise.all([
      api('/point-monitoring/shift-photo/settings'),
      api('/point-monitoring/shift-photo/history')
    ]);
    const selectedLocation=locationSelect?.value||'';
    const selectedShift=shiftSelect?.value||'';
    if(locationSelect){
      const locations=[...new Map(settings.map(item=>[item.location_code,item])).values()];
      locationSelect.innerHTML=locations.map(item=>
        `<option value="${escape(item.location_code)}">${escape(item.location_name||item.location_code)} — ${escape(item.location_code)}${Number(item.active)===0?' (Inactive)':''}</option>`
      ).join('')||'<option value="">No Locations</option>';
      if(locations.some(item=>item.location_code===selectedLocation))locationSelect.value=selectedLocation;
    }
    const locationRows=settings.filter(item=>item.location_code===locationSelect?.value);
    if(shiftSelect){
      shiftSelect.innerHTML=locationRows.map(item=>
        `<option value="${escape(item.shift)}">${escape(item.shift)}</option>`
      ).join('')||'<option value="">No shifts available</option>';
      if(locationRows.some(item=>item.shift===selectedShift))shiftSelect.value=selectedShift;
    }
    const chosen=settings.find(item=>item.location_code===locationSelect?.value&&item.shift===shiftSelect?.value);
    if(chosen){
      $('#nightHourlyPhotoEnabled').checked=Number(chosen.enabled)===1;
      $('#nightHourlyPhotoUpdated').textContent=chosen.updated_at
        ? `Last changed ${new Date(chosen.updated_at).toLocaleString()} by ${chosen.updated_by_name||chosen.updated_by||'—'}`
        : 'Default: ON';
    }
    const historyBody=$('#nightHourlyPhotoHistoryRows');
    if(historyBody)historyBody.innerHTML=history.map(item=>`<tr>
      <td>${escape(new Date(item.changed_at).toLocaleString())}</td>
      <td>${escape(item.location_name||item.location_code)}<small>${escape(item.location_code)}</small></td>
      <td>${escape(item.shift)}</td>
      <td>${Number(item.previous_enabled)===1?'ON':'OFF'}</td>
      <td><b>${Number(item.enabled)===1?'ON':'OFF'}</b></td>
      <td>${escape(item.changed_by_name||item.changed_by)}</td>
    </tr>`).join('')||'<tr><td colspan="6">No ON/OFF changes recorded.</td></tr>';
  }catch(error){
    const historyBody=$('#nightHourlyPhotoHistoryRows');
    if(historyBody)historyBody.innerHTML=`<tr><td colspan="6">${escape(error.message)}</td></tr>`;
  }
}

$('#nightHourlyPhotoSettingsForm')?.addEventListener('submit',async event=>{
  event.preventDefault();
  const locationCode=$('#nightHourlyPhotoLocation')?.value||'';
  const shift=$('#nightHourlyPhotoShift')?.value||'';
  const status=$('#nightHourlyPhotoUpdated');
  if(!locationCode||!shift)return;
  try{
    const saved=await api('/point-monitoring/shift-photo/settings/'+encodeURIComponent(locationCode)+'/'+encodeURIComponent(shift),{
      method:'PUT',body:JSON.stringify({enabled:$('#nightHourlyPhotoEnabled').checked})
    });
    status.textContent=saved.changed
      ? `Saved ${saved.enabled?'ON':'OFF'} for ${saved.location_code} • ${saved.shift}.`
      : `No change: ${saved.enabled?'ON':'OFF'} for ${saved.location_code} • ${saved.shift}.`;
    await Promise.all([loadNightHourlyPhotoSettings(),loadPointMonitoringDashboard()]);
  }catch(error){if(status)status.textContent=error.message;}
});

$('#nightHourlyPhotoLocation')?.addEventListener('change',loadNightHourlyPhotoSettings);
$('#nightHourlyPhotoShift')?.addEventListener('change',loadNightHourlyPhotoSettings);

let alarmManagementOverview={configs:[],tasks:[]};
let alarmLocationLookup=null;
let alarmLocationOptions=[];
function renderAlarmLocationSuggestions(query=''){
  const box=$('#alarmLocationSuggestionList');
  if(!box)return;
  const value=String(query||'').trim().toLowerCase();
  const matches=alarmLocationOptions.filter(item=>!value||
    item.code.toLowerCase().includes(value)||item.name.toLowerCase().includes(value)).slice(0,12);
  box.innerHTML=matches.map(item=>`<button type="button" class="location-suggestion" role="option" data-alarm-location-code="${escape(item.code)}">
    <b>${escape(item.code)}</b><span>${escape(item.name)}</span></button>`).join('');
  box.classList.toggle('hidden',!matches.length);
}

function updateAlarmShiftPickerSummary(){
  const selected=$$('#alarmScheduleShiftOptions input[data-alarm-shift]:checked');
  const summary=$('#alarmShiftPickerSummary');
  if(summary)summary.textContent=selected.length?`${selected.length} shift${selected.length===1?'':'s'} selected`:'Select shift(s)';
}

async function lookupAlarmLocation(){
  const input=$('#alarmScheduleLocationId');
  const message=$('#alarmScheduleMessage');
  let code=input?.value.trim();
  if(!code)return;
  try{
    const suggested=alarmLocationOptions.find(item=>item.code.toLowerCase()===code.toLowerCase())||
      alarmLocationOptions.find(item=>item.name.toLowerCase()===code.toLowerCase());
    if(suggested)code=suggested.code;
    const result=await api(`/point-alarm-management/locations/${encodeURIComponent(code)}`);
    alarmLocationLookup=result;
    input.value=result.location.code;
    $('#alarmScheduleLocationName').value=result.location.name;
    const saved=alarmManagementOverview.configs.filter(item=>item.location_code===result.location.code);
    $('#alarmScheduleShiftOptions').innerHTML=result.shifts.map(shift=>{
      const config=saved.find(item=>Number(item.shift_type_id)===Number(shift.shift_type_id));
      return `<div class="alarm-shift-option">
        <label><input type="checkbox" data-alarm-shift="${shift.shift_type_id}" ${config?'checked':''}>
          <span><b>${escape(shift.name)}</b><small>${escape(shift.start_time)}–${escape(shift.end_time)}</small></span>
        </label>
        <label class="alarm-first-time">First alarm
          <input type="time" data-alarm-first="${shift.shift_type_id}" value="${escape(config?.first_alarm_time||shift.start_time)}" ${config?'':'disabled'}>
        </label>
      </div>`;
    }).join('')||'<p class="muted-note">No active shifts are configured for this location.</p>';
    $('#alarmScheduleShiftOptions')?.classList.add('hidden');
    $('#alarmShiftPickerToggle')?.setAttribute('aria-expanded','false');
    updateAlarmShiftPickerSummary();
    if(saved.length){
      $('#alarmScheduleReminder').value=String(saved[0].reminder_minutes||15);
      const interval=Number(saved[0].repeat_minutes||60);
      const preset=[30,60,120].includes(interval)?String(interval):'custom';
      $('#alarmScheduleRepeat').value=preset;
      $('#alarmScheduleCustom').value=String(interval);
      $('#alarmScheduleCustomWrap')?.classList.toggle('hidden',preset!=='custom');
    }
    $('#alarmLocationSuggestionList')?.classList.add('hidden');
    if(message)message.textContent=result.shifts.length?'Location and configured shifts loaded.':'No active shifts are configured for this location.';
  }catch(error){
    alarmLocationLookup=null;
    $('#alarmScheduleLocationName').value='';
    $('#alarmScheduleShiftOptions').innerHTML='<p class="muted-note">Find a valid location to load configured shifts.</p>';
    $('#alarmScheduleShiftOptions')?.classList.add('hidden');
    $('#alarmShiftPickerToggle')?.setAttribute('aria-expanded','false');
    updateAlarmShiftPickerSummary();
    if(message)message.textContent=error.message;
  }
}

function renderPointAlarmManagement(overview){
  alarmManagementOverview=overview;
  const configs=overview.configs||[];
  const summary=overview.summary||{};
  const summaryBox=$('#scheduledAlarmSummary');
  if(summaryBox)summaryBox.innerHTML=[
    ['Scheduled Alarms',summary.total||0],['Completed',summary.completed||0],
    ['Pending',summary.pending||0],['Missed',summary.missed||0],
    ['Next Alarm',formatPointTime(summary.next_alarm_at)]
  ].map(([title,value])=>`<div class="point-monitor-stat"><small>${escape(title)}</small><b>${escape(value)}</b></div>`).join('');
  const statusText=row=>{
    const status=String(row.point_update_status||'SCHEDULED').toUpperCase();
    return Number(row.enabled)===1?(status==='COMPLETED'?'COMPLETED':status==='MISSED'?'MISSED':status==='TRIGGERED'?'PENDING':'SCHEDULED'):'OFF';
  };
  const renderRow=row=>`<tr>
    <td>${escape(row.location_code)}</td><td>${escape(row.location_name)}</td>
    <td>${escape(row.shift_name)}<small>${escape(row.current_start_time||row.alarm_start_time)}–${escape(row.current_end_time||row.alarm_end_time)}</small></td>
    <td><span class="point-monitor-status status-${escape(statusText(row).toLowerCase())}">${escape(statusText(row))}</span></td>
    <td><span class="point-monitor-status status-${Number(row.enabled)===1?'active':'disabled'}">${Number(row.enabled)===1?'ON':'OFF'}</span></td>
    <td><button type="button" class="action ${Number(row.enabled)===1?'danger':'success'}" data-point-alarm-toggle="${escape(row.location_code)}" data-shift-type="${row.shift_type_id}" data-enabled="${Number(row.enabled)===1?'0':'1'}">${Number(row.enabled)===1?'Turn OFF':'Turn ON'}</button></td>
  </tr>`;
  const desktop=$('#alarmScheduleRows');
  if(desktop)desktop.innerHTML=configs.map(renderRow).join('')||'<tr><td colspan="6">No location settings saved yet.</td></tr>';
  const cards=$('#alarmScheduleCards');
  if(cards)cards.innerHTML=configs.map(row=>`<article class="panel point-alarm-card">
    <h3>${escape(row.location_code)} — ${escape(row.location_name)}</h3>
    <p><b>Shift:</b> ${escape(row.shift_name)} (${escape(row.current_start_time||row.alarm_start_time)}–${escape(row.current_end_time||row.alarm_end_time)})</p>
    <p><b>Point Update:</b> ${escape(statusText(row))} &nbsp; <b>Alarm:</b> ${Number(row.enabled)===1?'ON':'OFF'}</p>
    <button type="button" class="action ${Number(row.enabled)===1?'danger':'success'}" data-point-alarm-toggle="${escape(row.location_code)}" data-shift-type="${row.shift_type_id}" data-enabled="${Number(row.enabled)===1?'0':'1'}">${Number(row.enabled)===1?'Turn OFF':'Turn ON'}</button>
  </article>`).join('')||'<div class="panel">No location settings saved yet.</div>';
  const taskBody=$('#scheduledAlarmTaskRows');
  if(taskBody)taskBody.innerHTML=(overview.tasks||[]).map(task=>`<tr>
    <td>${escape(task.staff_name)}</td><td>${escape(task.staff_id)}</td>
    <td>${escape(task.location_name||task.location_code)}<small>${escape(task.location_code)}</small></td>
    <td>${escape(task.shift)}</td><td>${formatPointTime(task.scheduled_at)}</td>
    <td>${task.captured_at?formatPointTime(task.captured_at):'—'}</td>
    <td><span class="point-monitor-status status-${escape(String(task.status).toLowerCase())}">${escape(task.status)}</span></td>
  </tr>`).join('')||'<tr><td colspan="7">No point update tasks have been generated yet.</td></tr>';
}

async function loadAlarmManagement(){
  if(!isAdminRole||!$('#alarmScheduleForm'))return;
  try{
    const [overview,locations]=await Promise.all([
      api('/point-alarm-management/overview'),api('/point-alarm-management/locations')
    ]);
    alarmLocationOptions=locations;
    renderPointAlarmManagement(overview);
  }catch(error){
    const message=$('#alarmScheduleMessage');
    if(message)message.textContent=error.message;
  }
}

$('#lookupAlarmLocation')?.addEventListener('click',lookupAlarmLocation);
$('#alarmScheduleLocationId')?.addEventListener('input',event=>renderAlarmLocationSuggestions(event.target.value));
$('#alarmScheduleLocationId')?.addEventListener('focus',event=>renderAlarmLocationSuggestions(event.target.value));
$('#alarmScheduleLocationId')?.addEventListener('keydown',event=>{
  if(event.key==='Enter'){
    event.preventDefault();
    const exact=alarmLocationOptions.find(item=>item.code.toLowerCase()===event.target.value.trim().toLowerCase()||
      item.name.toLowerCase()===event.target.value.trim().toLowerCase());
    if(exact)lookupAlarmLocation();
    else renderAlarmLocationSuggestions(event.target.value);
  }
});
$('#alarmLocationSuggestionList')?.addEventListener('click',event=>{
  const option=event.target.closest('[data-alarm-location-code]');
  if(!option)return;
  $('#alarmScheduleLocationId').value=option.dataset.alarmLocationCode;
  lookupAlarmLocation();
});
$('#alarmShiftPickerToggle')?.addEventListener('click',()=>{
  const dropdown=$('#alarmScheduleShiftOptions');
  if(!dropdown)return;
  const opening=dropdown.classList.contains('hidden');
  dropdown.classList.toggle('hidden',!opening);
  $('#alarmShiftPickerToggle').setAttribute('aria-expanded',String(opening));
});
$('#alarmScheduleShiftOptions')?.addEventListener('change',event=>{
  const checkbox=event.target.closest('input[data-alarm-shift]');
  if(!checkbox)return;
  const first=$(`#alarmScheduleShiftOptions input[data-alarm-first="${checkbox.dataset.alarmShift}"]`);
  if(first)first.disabled=!checkbox.checked;
  updateAlarmShiftPickerSummary();
});
document.addEventListener('click',event=>{
  if(event.target.closest('.alarm-shift-picker'))return;
  $('#alarmScheduleShiftOptions')?.classList.add('hidden');
  $('#alarmShiftPickerToggle')?.setAttribute('aria-expanded','false');
});
$('#alarmScheduleRepeat')?.addEventListener('change',event=>{
  $('#alarmScheduleCustomWrap')?.classList.toggle('hidden',event.target.value!=='custom');
});
$('#alarmScheduleForm')?.addEventListener('submit',async event=>{
  event.preventDefault();
  const message=$('#alarmScheduleMessage');
  const repeatSelect=$('#alarmScheduleRepeat').value;
  const repeatMinutes=repeatSelect==='custom'?Number($('#alarmScheduleCustom').value):Number(repeatSelect);
  const shiftSettings=[...$('#alarmScheduleShiftOptions').querySelectorAll('input[data-alarm-shift]:checked')]
    .map(checkbox=>({
      shift_type_id:Number(checkbox.dataset.alarmShift),
      first_alarm_time:$(`#alarmScheduleShiftOptions input[data-alarm-first="${checkbox.dataset.alarmShift}"]`)?.value||''
    }));
  if(!alarmLocationLookup||alarmLocationLookup.location.code!==$('#alarmScheduleLocationId').value.trim()){
    if(message)message.textContent='Select a suggested location and load its configured shifts first.';
    return;
  }
  if(!shiftSettings.length){
    if(message)message.textContent='Select at least one configured shift.';
    return;
  }
  const payload={
    location_code:$('#alarmScheduleLocationId').value.trim(),
    shift_settings:shiftSettings,
    repeat_minutes:repeatMinutes,
    reminder_minutes:Number($('#alarmScheduleReminder').value)
  };
  try{
    const result=await api('/point-alarm-management/settings',{method:'PUT',body:JSON.stringify(payload)});
    if(message)message.textContent=result.message;
    await loadAlarmManagement();
  }catch(error){if(message)message.textContent=error.message;}
});
$('#refreshScheduledAlarms')?.addEventListener('click',loadAlarmManagement);

async function controlPointAlarms(action,locationCode,shiftTypeId,enabled){
  try{
    await api('/point-alarm-management/control',{method:'POST',body:JSON.stringify({
      action,location_code:locationCode,shift_type_id:shiftTypeId,enabled:enabled===undefined?undefined:Number(enabled)
    })});
    await loadAlarmManagement();
  }catch(error){alert(error.message);}
}

document.addEventListener('click',event=>{
  const button=event.target.closest('[data-point-alarm-toggle]');
  if(!button)return;
  button.disabled=true;
  controlPointAlarms('toggle',button.dataset.pointAlarmToggle,button.dataset.shiftType,button.dataset.enabled)
    .finally(()=>{button.disabled=false;});
});
$('#startAllPointAlarms')?.addEventListener('click',()=>controlPointAlarms('start_all'));
$('#stopAllPointAlarms')?.addEventListener('click',()=>{
  if(confirm('Stop all saved point update and alarm schedules?'))controlPointAlarms('stop_all');
});
if(isAdminRole&&$('#alarmScheduleForm'))setInterval(loadAlarmManagement,30000);

function loadPointMonitorSettings(settings){
  const form=$('#pointMonitoringSettingsForm');
  if(!form||form.dataset.loaded==='true')return;
  if($('#monitorInterval'))$('#monitorInterval').value=settings.interval_minutes||60;
  if($('#monitorGrace'))$('#monitorGrace').value=settings.grace_minutes??10;
  if($('#monitorReminder'))$('#monitorReminder').value=settings.reminder_minutes||15;
  if($('#monitorEscalation'))$('#monitorEscalation').value=settings.escalation_minutes||30;
  form.dataset.loaded='true';
}

let pointMonitorAlarmMuted=localStorage.getItem('sndfPointMonitorMuted')==='true';
let pointMonitorAlarmTimer=null;

function updatePointMonitorAlarm(alerts){
  const active=alerts.filter(alert=>['ACTIVE','ACKNOWLEDGED'].includes(alert.status));
  const banner=$('#pointMonitorAlarmBanner');
  const text=$('#pointMonitorAlarmText');
  const button=$('#muteMonitorAlarm');
  if(button)button.textContent=pointMonitorAlarmMuted?'🔇 Unmute Alarm':'🔊 Mute Alarm';
  if(!active.length){
    banner?.classList.add('hidden');
    clearInterval(pointMonitorAlarmTimer);pointMonitorAlarmTimer=null;
    if(pointAlarmAudio){pointAlarmAudio.pause();pointAlarmAudio.currentTime=0;}
    return;
  }
  const first=active[0];
  if(banner)banner.classList.remove('hidden');
  if(text)text.textContent=`${first.staff_name||first.staff_id} (${first.staff_id}) — ${first.location_name||first.location_code||'Location'} • ${first.shift||'Shift'}; last update ${first.last_update_at?new Date(first.last_update_at).toLocaleString():'none recorded'}.`;
  if(pointMonitorAlarmMuted)return;
  pointAlarmEnabled=true;
  if(!pointMonitorAlarmTimer){
    playPointAlarmBeep();
    pointMonitorAlarmTimer=setInterval(playPointAlarmBeep,5000);
  }
}

async function loadPointMonitoringDashboard(){
  if(!isAdminRole||!$('#pointMonitorGuardRows'))return;
  const dateInput=$('#pointUpdateDate');
  if(dateInput&&!dateInput.value)dateInput.value=localDateInputValue();
  const query=new URLSearchParams();
  const filters=[
    ['location',$('#pointUpdateLocationFilter')?.value||'all'],
    ['date',dateInput?.value||localDateInputValue()],
    ['staff_id',$('#pointMonitorStaffFilter')?.value||''],
    ['field_officer',$('#pointMonitorOfficerFilter')?.value||'all'],
    ['supervisor',$('#pointMonitorSupervisorFilter')?.value||'all']
  ];
  filters.forEach(([key,value])=>{if(value&&value!=='all')query.set(key,value);});
  try{
    const data=await api('/point-monitoring/dashboard?'+query.toString());
    loadPointMonitorSettings(data.settings);
    const summary=data.summary||{};
    const summaryBox=$('#pointMonitoringSummary');
    if(summaryBox)summaryBox.innerHTML=[
      ['Active Guards',summary.active_guards],['Assigned Locations',summary.assigned_locations],
      ['Updates Completed',summary.updates_completed],['Updates Pending',summary.updates_pending],
      ['Overdue Updates',summary.overdue_updates],['Missed Updates',summary.missed_updates],
      ['Active Alarms',(data.alerts||[]).filter(alert=>['ACTIVE','ACKNOWLEDGED'].includes(alert.status)).length],
      ['Last Update',data.last_update_at?new Date(data.last_update_at).toLocaleTimeString():'—'],
      ['Next Due',data.next_update_due_at?new Date(data.next_update_due_at).toLocaleTimeString():'—']
    ].map(([title,value])=>`<div class="point-monitor-stat"><small>${escape(title)}</small><b>${escape(value??0)}</b></div>`).join('');
    const guardRows=$('#pointMonitorGuardRows');
    if(guardRows)guardRows.innerHTML=data.rows.map(row=>{
      const officer=staff.find(person=>person.staff_id===row.field_officer_id);
      const supervisor=staff.find(person=>person.staff_id===row.supervisor_id);
      return `<tr><td>${escape(row.name)}</td><td>${escape(row.staff_id)}</td><td>${escape(row.location_name||row.location_code||'—')}<small>${escape(row.location_code||'')}</small></td><td>${escape(row.shift||'—')}</td><td>${escape(officer?.name||row.field_officer_id||'—')}</td><td>${escape(supervisor?.name||row.supervisor_id||'—')}</td><td>${formatPointTime(row.last_at)}</td><td>${formatPointTime(row.due_at)}</td><td><span class="point-monitor-status status-${escape(String(row.monitoring_status).toLowerCase())}">${escape(row.monitoring_status)}</span></td></tr>`;
    }).join('')||'<tr><td colspan="9">No Guards are currently inside their assigned shift.</td></tr>';
    const alertRows=$('#pointMonitorAlertRows');
    if(alertRows)alertRows.innerHTML=data.alerts.map(alert=>{
      const active=['ACTIVE','ACKNOWLEDGED'].includes(alert.status);
      return `<tr class="${alert.priority==='HIGH'?'point-alert-high':''}"><td>${escape(alert.staff_name||'')}</td><td>${escape(alert.staff_id)}</td><td>${escape(alert.location_name||alert.location_code||'—')}</td><td>${escape(alert.shift||'—')}</td><td>${formatPointTime(alert.due_at)}</td><td>${formatPointTime(alert.missed_at)}</td><td><b>${escape(alert.priority)}</b></td><td>${escape(alert.status)}${alert.acknowledged_by?`<small class="payroll-employee-id">By ${escape(alert.acknowledged_by)}</small>`:''}</td><td>${alert.status==='ACTIVE'?`<button class="action" type="button" data-point-ack="${Number(alert.id)}">Acknowledge</button>`:active?'Acknowledged':'—'}</td></tr>`;
    }).join('')||'<tr><td colspan="9">No missed updates for this date and filter.</td></tr>';
    updatePointMonitorAlarm(data.alerts);
  }catch(error){
    const guardRows=$('#pointMonitorGuardRows');
    if(guardRows)guardRows.innerHTML=`<tr><td colspan="9">${escape(error.message)}</td></tr>`;
  }
}

$('#pointMonitoringSettingsForm')?.addEventListener('submit',async event=>{
  event.preventDefault();
  try{
    const settings={
      interval_minutes:Number($('#monitorInterval').value),grace_minutes:Number($('#monitorGrace').value),
      reminder_minutes:Number($('#monitorReminder').value),escalation_minutes:Number($('#monitorEscalation').value)
    };
    const saved=await api('/point-monitoring/settings',{method:'PUT',body:JSON.stringify(settings)});
    $('#pointMonitoringSettingsForm').dataset.loaded='false';
    loadPointMonitorSettings(saved);
    msg('Production monitoring settings saved.');
    loadPointMonitoringDashboard();
  }catch(error){alert(error.message)}
});

function selectedAlarmHistoryFilters(){
  const filters=new URLSearchParams();
  [
    ['from','#alarmHistoryFrom'],['to','#alarmHistoryTo'],['location','#alarmHistoryLocation'],
    ['guard','#alarmHistoryGuard'],['field_officer','#alarmHistoryOfficer'],['status','#alarmHistoryStatus']
  ].forEach(([key,selector])=>{const value=$(selector)?.value||'';if(value)filters.set(key,value);});
  return filters;
}

async function loadAlarmHistory(){
  const body=$('#alarmHistoryRows');
  if(!isAdminRole||!body)return;
  try{
    const rows=await api('/point-monitoring/history?'+selectedAlarmHistoryFilters().toString());
    body.innerHTML=rows.map(row=>`<tr>
      <td>${escape(row.mode)}</td><td>${escape(row.staff_name)}</td><td>${escape(row.staff_id)}</td>
      <td>${escape(row.location_name||row.location_code||'—')}</td>
      <td>${formatPointTime(row.scheduled_update_time)}</td><td>${formatPointTime(row.actual_update_time)}</td>
      <td>${formatPointTime(row.alarm_trigger_time)}</td><td>${escape(row.alert_recipient||'—')}</td>
      <td><span class="point-monitor-status status-${escape(String(row.alarm_status||'').toLowerCase())}">${escape(row.alarm_status)}</span></td>
      <td>${formatPointTime(row.resolution_time)}</td></tr>`).join('')||
      '<tr><td colspan="10">No alarms match these filters.</td></tr>';
  }catch(error){body.innerHTML=`<tr><td colspan="10">${escape(error.message)}</td></tr>`;}
}

function populateAlarmHistoryFilters(locations){
  if(!isAdminRole)return;
  const fill=(selector,placeholder,items,render)=>{
    const select=$(selector);if(!select)return;
    const selected=select.value;
    select.innerHTML=`<option value="">${placeholder}</option>`+items.map(render).join('');
    if([...select.options].some(option=>option.value===selected))select.value=selected;
  };
  fill('#alarmHistoryLocation','All Locations',locations.filter(item=>item.active!==0),
    item=>`<option value="${escape(item.code)}">${escape(item.name||item.code)} — ${escape(item.code)}</option>`);
  const guards=staff.filter(person=>person.role==='guard'&&person.status==='active');
  fill('#alarmHistoryGuard','All Guards',guards,
    person=>`<option value="${escape(person.staff_id)}">${escape(person.name)} — ${escape(person.staff_id)}</option>`);
  const officers=staff.filter(person=>['field_officer','officer'].includes(person.role)&&person.status==='active');
  fill('#alarmHistoryOfficer','All Field Officers',officers,
    person=>`<option value="${escape(person.staff_id)}">${escape(person.name)} — ${escape(person.staff_id)}</option>`);
}

async function loadPointDemoSettings(){
  const form=$('#pointDemoSettingsForm');
  if(!isAdminRole||!form)return;
  try{
    const [settings,locations]=await Promise.all([api('/point-monitoring/demo/settings'),api('/locations')]);
    const locationSelect=$('#pointDemoLocation'),staffSelect=$('#pointDemoStaff');
    const currentLocation=locationSelect.value||settings.location_code||'';
    const currentStaff=staffSelect.value||settings.staff_id||'';
    if(locationSelect)locationSelect.innerHTML='<option value="">Select Location</option>'+
      locations.filter(item=>item.active!==0).map(item=>`<option value="${escape(item.code)}">${escape(item.name||item.code)} — ${escape(item.code)}</option>`).join('');
    if(staffSelect)staffSelect.innerHTML='<option value="">Select Guard</option>'+
      staff.filter(person=>person.role==='guard'&&person.status==='active').map(person=>
        `<option value="${escape(person.staff_id)}">${escape(person.name)} — ${escape(person.staff_id)}</option>`).join('');
    if(locationSelect)locationSelect.value=currentLocation;
    if(staffSelect)staffSelect.value=currentStaff;
    $('#pointDemoEnabled').checked=!!Number(settings.enabled);
    $('#pointDemoInterval').value=settings.test_interval_minutes||2;
    $('#pointDemoReminder').value=settings.reminder_interval_minutes||1;
    $('#pointDemoDuration').value=settings.alarm_duration_minutes||10;
    $('#pointDemoCamera').checked=!!Number(settings.camera_enabled);
    populateAlarmHistoryFilters(locations);
    await loadPointDemoStatus();
  }catch(error){
    const rows=$('#pointDemoCycleRows');
    if(rows)rows.innerHTML=`<tr><td colspan="6">${escape(error.message)}</td></tr>`;
  }
}

let pointDemoAlarmTimer=null;
let pointDemoLastNotification='';
async function loadPointDemoStatus(){
  const cycleRows=$('#pointDemoCycleRows');
  const guardStatus=$('#pointDemoGuardStatus');
  if(!cycleRows&&!guardStatus)return;
  try{
    const data=await api('/point-monitoring/demo/status');
    const settings=data.settings||{};
    if(guardStatus){
      if(data.access!=='guard'||!settings.enabled){
        guardStatus.textContent='Demo test is not enabled for your staff account.';
        $('#submitPointDemoUpdate')?.setAttribute('disabled','disabled');
      }else if(!data.cycle){
        guardStatus.textContent=`Demo Mode enabled for ${settings.location_name||settings.location_code}. Next cycle starts according to the Admin test interval.`;
        $('#submitPointDemoUpdate')?.setAttribute('disabled','disabled');
      }else{
        const due=data.cycle.status==='MISSED'?'MISSED — submit now':`Test cycle: ${new Date(data.cycle.scheduled_at).toLocaleString()}`;
        guardStatus.textContent=`${due} • ${settings.location_name||settings.location_code} • this is a DEMO record only.`;
        $('#submitPointDemoUpdate')?.removeAttribute('disabled');
      }
    }
    if(cycleRows){
      cycleRows.innerHTML=(data.history||[]).map(cycle=>`<tr>
        <td>${escape(cycle.staff_name)}</td><td>${escape(cycle.staff_id)}</td>
        <td>${escape(cycle.location_name||cycle.location_code)}</td>
        <td>${formatPointTime(cycle.scheduled_at)}</td><td>${escape(cycle.status)}</td>
        <td>${escape(cycle.reminder_count||0)}</td></tr>`).join('')||
        '<tr><td colspan="6">No Demo cycles recorded.</td></tr>';
    }
    const active=data.cycle&&['MISSED','PENDING'].includes(data.cycle.status);
    const banner=$('#pointDemoAlarmBanner');
    if(banner){
      if(active&&data.cycle.status==='MISSED'){
        const text=$('#pointDemoAlarmText');
        if(text)text.textContent=` ${data.cycle.staff_name} (${data.cycle.staff_id}) — ${data.cycle.location_name||data.cycle.location_code}`;
        banner.classList.remove('hidden');
      }else banner.classList.add('hidden');
    }
    if(pointDemoAlarmTimer){clearInterval(pointDemoAlarmTimer);pointDemoAlarmTimer=null;}
    if(active&&data.cycle.status==='MISSED'&&Number(settings.enabled)){
      const triggeredAt=new Date(data.cycle.triggered_at||data.cycle.scheduled_at).getTime();
      const duration=Number(settings.alarm_duration_minutes||10)*60000;
      if(pointAlarmEnabled&&Date.now()-triggeredAt<duration){
        playPointAlarmBeep();
        pointDemoAlarmTimer=setInterval(()=>{
          if(Date.now()-triggeredAt>=duration){clearInterval(pointDemoAlarmTimer);pointDemoAlarmTimer=null;return;}
          playPointAlarmBeep();
        },5000);
      }
      const notifyKey=`${data.cycle.id}:${data.cycle.reminder_count||0}`;
      if('Notification'in window&&Notification.permission==='granted'&&pointDemoLastNotification!==notifyKey){
        pointDemoLastNotification=notifyKey;
        try{new Notification('SNDF Demo Update Missed',{body:`${data.cycle.staff_name} — ${data.cycle.location_name||data.cycle.location_code}`});}
        catch(error){console.warn('Demo browser notification failed:',error.message);}
      }
    }
    const notificationStatus=$('#pointDemoNotificationStatus');
    if(notificationStatus&&'Notification'in window)notificationStatus.textContent=`Browser notifications: ${Notification.permission}`;
  }catch(error){
    if(guardStatus)guardStatus.textContent=`Unable to load Demo status: ${error.message}`;
  }
}

async function loadTeamPointMonitoring(){
  const body=$('#teamPointRows');
  if(!body||!['supervisor','field_officer','officer'].includes(role))return;
  try{
    const overview=await api('/point-alarm-management/overview');
    const rows=overview.tasks||[];
    const alerts=rows.filter(row=>row.status==='MISSED');
    body.innerHTML=rows.map(row=>`<tr><td>${escape(row.staff_name)}</td><td>${escape(row.staff_id)}</td>
      <td>${escape(row.location_name||row.location_code||'—')}<small>${escape(row.location_code||'')}</small></td>
      <td>${escape(row.shift||'—')}</td><td>${formatPointTime(row.captured_at)}</td>
      <td>${formatPointTime(row.scheduled_at)}</td>
      <td><span class="point-monitor-status status-${escape(String(row.status).toLowerCase())}">${escape(row.status)}</span></td></tr>`).join('')||
      '<tr><td colspan="7">No point update tasks are recorded for your assigned locations.</td></tr>';
    const summary=$('#teamPointSummary');
    if(summary)summary.innerHTML=[
      ['Configured Locations',(overview.configs||[]).length],
      ['Updates Completed',rows.filter(row=>row.status==='COMPLETED').length],
      ['Updates Pending',rows.filter(row=>['PENDING','TRIGGERED'].includes(row.status)).length],
      ['Missed Updates',alerts.length],
      ['Active Alarms',(overview.configs||[]).filter(row=>Number(row.enabled)===1).length]
    ].map(([title,value])=>`<div class="point-monitor-stat"><small>${escape(title)}</small><b>${escape(value)}</b></div>`).join('');
    const banner=$('#teamPointAlarmBanner');
    if(banner){
      if(alerts.length){
        banner.textContent=`MISSED UPDATE: ${alerts.slice(0,10).map(item=>`${item.staff_name} (${item.staff_id}) — ${item.location_name||item.location_code} • ${item.shift||'Shift'}`).join('; ')}`;
        banner.classList.remove('hidden');
      }else banner.classList.add('hidden');
    }
  }catch(error){body.innerHTML=`<tr><td colspan="7">${escape(error.message)}</td></tr>`;}
}

async function submitPointDemoUpdate(){
  try{
    const status=await api('/point-monitoring/demo/status');
    if(status.access!=='guard'||!status.cycle)throw Error('No active Demo cycle is available');
    const gps=await getPointGPS();
    let photo='';
    if(status.settings?.camera_enabled){
      if(!pointPhoto)capturePointPhoto();
      photo=pointPhoto;
      if(!photo)throw Error('Capture a camera photo first');
    }
    const result=await api('/point-monitoring/demo/update',{method:'POST',body:JSON.stringify({
      gps_coordinates:gps,photo,point_status:$('#pointDemoGuardPointStatus')?.value||'SAFE',
      remarks:$('#pointDemoGuardRemarks')?.value||''
    })});
    msg(result.message);
    await loadPointDemoStatus();
    if(isAdminRole)await loadAlarmHistory();
  }catch(error){alert(error.message);}
}

$('#pointDemoSettingsForm')?.addEventListener('submit',async event=>{
  event.preventDefault();
  try{
    const result=await api('/point-monitoring/demo/settings',{method:'PUT',body:JSON.stringify({
      enabled:$('#pointDemoEnabled').checked?1:0,
      test_interval_minutes:Number($('#pointDemoInterval').value),
      reminder_interval_minutes:Number($('#pointDemoReminder').value),
      alarm_duration_minutes:Number($('#pointDemoDuration').value),
      camera_enabled:$('#pointDemoCamera').checked?1:0,
      location_code:$('#pointDemoLocation').value,staff_id:$('#pointDemoStaff').value
    })});
    $('#pointDemoEnabled').checked=!!Number(result.enabled);
    msg(result.enabled?'Demo Mode enabled; first test cycle starts in the configured interval.':'Demo Mode disabled; active Demo alarms resolved.');
    await loadPointDemoSettings();
    await loadAlarmHistory();
  }catch(error){alert(error.message);}
});

$('#testPointDemoSound')?.addEventListener('click',async()=>{
  await enablePointAlarm();
  pointAlarmEnabled=true;
  playPointAlarmBeep();
  const status=$('#pointDemoNotificationStatus');
  if(status&&'Notification'in window)status.textContent=`Browser notifications: ${Notification.permission}`;
});
$('#submitPointDemoUpdate')?.addEventListener('click',submitPointDemoUpdate);
$('#refreshAlarmHistory')?.addEventListener('click',loadAlarmHistory);
['#alarmHistoryFrom','#alarmHistoryTo','#alarmHistoryLocation','#alarmHistoryGuard','#alarmHistoryOfficer','#alarmHistoryStatus']
  .forEach(selector=>$(selector)?.addEventListener('change',loadAlarmHistory));
$('#downloadAlarmHistoryExcel')?.addEventListener('click',()=>{
  downloadUrl('/point-monitoring/history/export?'+selectedAlarmHistoryFilters().toString()+'&format=xls',
    `sndf-alarm-history-${localDateInputValue()}.xls`);
});
$('#downloadAlarmHistoryPdf')?.addEventListener('click',()=>{
  downloadUrl('/point-monitoring/history/export?'+selectedAlarmHistoryFilters().toString()+'&format=pdf',
    `sndf-alarm-history-${localDateInputValue()}.pdf`);
});
if(['guard','supervisor','field_officer','officer'].includes(role)){
  setInterval(loadTeamPointMonitoring,15000);
  loadTeamPointMonitoring();
}

$('#pointMonitorAlertRows')?.addEventListener('click',async event=>{
  const button=event.target.closest('[data-point-ack]');
  if(!button)return;
  button.disabled=true;
  try{
    await api(`/point-monitoring/alerts/${button.dataset.pointAck}/acknowledge`,{method:'POST',body:'{}'});
    msg('Alert acknowledged. The Point Update is still pending until submitted.');
    await loadPointMonitoringDashboard();
  }catch(error){alert(error.message);button.disabled=false}
});

$('#enableMonitorNotifications')?.addEventListener('click',enablePointAlarm);
$('#muteMonitorAlarm')?.addEventListener('click',()=>{
  pointMonitorAlarmMuted=!pointMonitorAlarmMuted;
  localStorage.setItem('sndfPointMonitorMuted',String(pointMonitorAlarmMuted));
  if(pointMonitorAlarmMuted){
    clearInterval(pointMonitorAlarmTimer);pointMonitorAlarmTimer=null;
    if(pointAlarmAudio){pointAlarmAudio.pause();pointAlarmAudio.currentTime=0;}
  }
  loadPointMonitoringDashboard();
});

$('#refreshPointUpdates')?.addEventListener('click',()=>{loadPointUpdates();loadPointMonitoringDashboard()});
$('#pointUpdateRoleFilter')?.addEventListener('change',loadPointUpdates);
$('#pointUpdateLocationFilter')?.addEventListener('change',()=>{loadPointUpdates();loadPointMonitoringDashboard()});
$('#pointUpdateDate')?.addEventListener('change',()=>{loadPointUpdates();loadPointMonitoringDashboard()});
['#pointMonitorStaffFilter','#pointMonitorOfficerFilter','#pointMonitorSupervisorFilter']
  .forEach(selector=>$(selector)?.addEventListener('input',loadPointMonitoringDashboard));
['#pointMonitorOfficerFilter','#pointMonitorSupervisorFilter']
  .forEach(selector=>$(selector)?.addEventListener('change',loadPointMonitoringDashboard));
if(['guard','supervisor'].includes(role)){
  $('#enablePointNotifications')?.addEventListener('click',enablePointAlarm);
  $('#enableAlarmPushFromHome')?.addEventListener('click',enablePointAlarm);
  $('#submitPointUpdateButton')?.addEventListener('click',submitPointUpdate);
  document.querySelectorAll('[data-open-point-update]').forEach(button=>
    button.addEventListener('click',openPointUpdateFromAlarm));
  document.querySelectorAll('[data-dismiss-point-alert]').forEach(button=>
    button.addEventListener('click',dismissPointAlertNotification));
  loadPointStatus();
  setInterval(loadPointStatus,15000);
  loadPointUpdateHistory();
  setInterval(loadPointUpdateHistory,60000);
  if(role==='supervisor'){
    loadPointUpdateTeamStatus();
    setInterval(loadPointUpdateTeamStatus,30000);
  }
  updatePushPermissionWarning();
}
if(isAdminRole){
  loadPointUpdateAlarmSetup();
  loadPointUpdates();
  setInterval(loadPointUpdates,60000);
}
if(role==='officer'){
  $('#enablePointNotifications')?.addEventListener('click',enablePointAlarm);
}
initDeviceManagement();
$('#refreshRegisteredDevices')?.addEventListener('click',loadRegisteredDevices);
$('#refreshNightDutyMissed')?.addEventListener('click',loadNightDutyMissed);
if(isAdminRole){
  loadNightDutyMissed();
  setInterval(loadNightDutyMissed,60000);
}
window.addEventListener('pagehide',()=>cameraManager?.release());
window.addEventListener('beforeunload',()=>cameraManager?.release());
loadProfile();refresh();
monitorShiftSession();
setInterval(monitorShiftSession,30000);
if($('#p_staff_id')) $('#p_staff_id').value=user.staff_id;
if(!isAdminRole){ $('#staff')?.remove(); $('#advance')?.remove(); $('#profile-records')?.remove(); }
if(!['admin','master_admin','field_officer'].includes(role))$('#suspend')?.remove();
if(!isAdminRole&&role!=='field_officer') $$('[onclick^="downloadAttendance"]').forEach(b=>b.remove());
if(!['admin','field_officer','officer'].includes(role)) $('#fine')?.querySelector('.fine-form')?.remove();
if(isAdminRole) $('#fine')?.querySelector('.fine-form')?.insertAdjacentHTML('afterend','<p>Admin may fine Guard or Supervisor.</p>');
// Admin controls admin profile; Field Officer, Supervisor and Guard can submit their complete profile.
if(role==='admin') ['name','post','salary','dob','department','location_code'].forEach(k=>$('#p_'+k)?.removeAttribute('disabled'));
$('#p_dp_file')?.addEventListener('change',e=>{const f=e.target.files?.[0];if(!f)return;const rd=new FileReader();rd.onload=()=>{const v=rd.result;$('#p_dp').value=v;const img=$('#p_dp_preview');if(img)img.src=v;};rd.readAsDataURL(f)});

$('#profileRoleFilter')?.addEventListener('change',()=>renderProfileRecords(staff));$('#profileLocationFilter')?.addEventListener('change',()=>renderProfileRecords(staff));
$('#reportMonth')?.setAttribute('value',new Date().toISOString().slice(0,7));
$('#reportMonth')?.addEventListener('change',loadReports);
$('#downloadAuditReport')?.addEventListener('click',()=>downloadUrl('/audit-logs/export','sndf-audit-log.csv'));
$('#downloadPayrollReport')?.addEventListener('click',()=>{const m=$('#reportMonth')?.value||new Date().toISOString().slice(0,7);downloadUrl('/reports/payroll/export?month='+encodeURIComponent(m),'sndf-payroll-'+m+'.csv')});

$('#logout')?.addEventListener('click',()=>{
  cameraManager?.release();
  if(window.SNDFSession)window.SNDFSession.clear();
  else{
    localStorage.removeItem('sndfUser');
    sessionStorage.removeItem('sndfUser');
  }
  location.replace('login.html');
});


async function loadMyAssignedLocations(){const box=$('#myLocationCards');if(!box)return;try{const locs=await api('/my-locations');box.innerHTML=locs.length?locs.map(l=>`<div class="panel"><h3>📍 ${escape(l.code)} — ${escape(l.name)}</h3><p>${escape(l.address||'')}</p><b>${Number(l.duty_hours)===8?8:12} Hours Duty</b></div>`).join(''):'<p class="muted-note">No locations assigned yet.</p>'}catch(e){box.innerHTML='<p>'+escape(e.message)+'</p>'}}
loadMyAssignedLocations();

