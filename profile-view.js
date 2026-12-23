const API_URL='/api';
const user=window.SNDFSession?.restore()||null;
if(!user||!['admin','master_admin'].includes(user.role))location.replace('login.html?role=admin');
const qs=new URLSearchParams(location.search),id=qs.get('id');
const $=selector=>document.querySelector(selector);
const esc=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const label=role=>({master_admin:'Master Admin',admin:'Admin',field_officer:'Field Officer',supervisor:'Supervisor',guard:'Guard'}[role]||role);
let profile=null;

async function api(path){
  const response=await fetch(API_URL+path,{headers:{
    'Content-Type':'application/json',
    'Authorization':`Bearer ${user?.auth_token||''}`,
    'x-staff-id':user?.staff_id||'',
    'x-role':user?.role||''
  }});
  const text=await response.text();
  let data;
  try{data=text?JSON.parse(text):{};}
  catch(error){throw new Error(`${path} returned an invalid response (HTTP ${response.status}).`);}
  if(!response.ok){
    if(response.status===401)window.SNDFSession?.expire();
    throw new Error(`${path} failed (HTTP ${response.status}): ${data.error||response.statusText||'Request failed'}`);
  }
  return data;
}

function showError(message){
  const status=$('#profileViewStatus');
  if(status){
    status.textContent=message;
    status.classList.add('status-error');
    status.style.display='block';
  }else{
    console.error('Profile view could not display an error:',message);
  }
}

async function load(){
  if(!id)throw new Error('Profile ID is missing from this page URL.');
  profile=await api('/staff/'+encodeURIComponent(id)+'/profile-view');
  render();
}

function render(){
  const p=profile;
  $('#profileViewContent').innerHTML=`<div class="panel"><div class="profile-view-summary"><img class="profile-view-avatar" src="${esc(p.dp||p.photo_front||'assets-logo.png')}" alt="Profile"><div><h2>${esc(p.name)}</h2><p><b>${esc(label(p.role))}</b> • ID: <b>${esc(p.staff_id)}</b></p><p>Post: ${esc(p.post||'—')} • Location: ${esc(p.location_code||'—')} • Parent: ${esc(p.parent_id||'—')}</p><p>Status: ${esc(p.status||'active')} • Reliever: ${p.is_reliever?'Yes':'No'}</p></div></div></div><div class="panel"><h3>Personal & Professional Details</h3><div class="profile-detail-grid">${[['Age',p.age],['Height',p.height?`${p.height} cm`:'' ],['Weight',p.weight?`${p.weight} kg`:'' ],['Blood Group',p.blood_group],['Qualification',p.qualification],['Physical Level',p.physical_level],['Medical Level',p.medical_level],['Skills',p.skills],['Police Verification',p.police_verification],['Driving License',p.driving_license],['Training Details',p.training_details],['Work Experience',p.work_experience],['Contact Number',p.contact_number],['Department',p.department],['DOB',p.dob],['Salary',p.salary],['Suspension Reason',p.suspension_reason]].map(([key,value])=>`<div class="detail-card"><small>${esc(key)}</small><b>${esc(value||'—')}</b></div>`).join('')}</div></div><div class="panel"><h3>4 Full-Body Photos</h3><div class="profile-photo-grid view-four-photos">${[['Front Full',p.photo_front],['Back Full',p.photo_back],['Left Full',p.photo_left],['Right Full',p.photo_right]].map(([key,value])=>`<div class="photo-upload-card"><b>${esc(key)}</b><img class="profile-photo-preview" src="${esc(value||'assets-logo.png')}" alt="${esc(key)}"></div>`).join('')}</div></div>`;
}

async function download(){
  if(!profile)return;
  try{
    const response=await fetch(API_URL+'/staff/'+encodeURIComponent(profile.id)+'/profile-pdf',{headers:{
      'Authorization':`Bearer ${user.auth_token||''}`,
      'x-staff-id':user.staff_id,
      'x-role':user.role
    }});
    if(!response.ok){
      const text=await response.text();
      let data={};
      try{data=text?JSON.parse(text):{};}
      catch(error){throw new Error(`Profile PDF request failed (HTTP ${response.status}).`);}
      if(response.status===401)window.SNDFSession?.expire();
      throw new Error(`${data.error||response.statusText||'Profile PDF request failed'} (HTTP ${response.status})`);
    }
    const blob=await response.blob();
    const url=URL.createObjectURL(blob),anchor=document.createElement('a');
    anchor.href=url;
    anchor.download='SNDF-profile-'+profile.staff_id+'.pdf';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
    $('#profileViewStatus').textContent='✓ PDF downloaded with profile photos';
  }catch(error){
    showError(error.message);
  }
}

$('#downloadProfile')?.addEventListener('click',download);
load().catch(error=>{
  if(error.status!==401)showError(error.message);
});
