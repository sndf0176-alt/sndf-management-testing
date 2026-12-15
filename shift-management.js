
(()=>{
 const $=s=>document.querySelector(s), $$=s=>document.querySelectorAll(s);
 const api=async(path,opt={})=>{
   const u=JSON.parse(sessionStorage.getItem('sndfUser')||'{}');
   const r=await fetch('/api'+path,{
     ...opt,
     headers:{
       'Content-Type':'application/json',
       'Authorization':`Bearer ${u.auth_token||''}`,
       ...(opt.headers||{})
     }
   });
   const t=await r.text();
   let d={};
   try{d=t?JSON.parse(t):{}}catch{throw Error('Invalid server response')}
   if(!r.ok)throw Error(d.error||'Request failed');
   return d;
 };
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({
   '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
 }[c]));
 const today=new Date().toLocaleDateString('en-CA');
 let shifts=[],staff=[],locations=[],lastRows=[];

 function msg(t,bad=false){
   const x=$('#sdMessage');
   if(x){x.textContent=t;x.style.color=bad?'#b91c1c':'';}
 }

 function showTab(name){
   $$('[data-shift-tab]').forEach(b=>b.classList.toggle('active',b.dataset.shiftTab===name));
   $$('[data-shift-pane]').forEach(p=>p.classList.toggle('hidden',p.dataset.shiftPane!==name));
   if(name==='daily')loadSchedules();
   if(name==='timings')loadShifts();
   if(name==='calendar')loadCalendar();
   if(name==='reports')loadReport();
 }

 $$('[data-shift-tab]').forEach(b=>b.addEventListener('click',()=>showTab(b.dataset.shiftTab)));

 async function init(){
   try{
     if($('#sdDate'))$('#sdDate').value=today;
     if($('#sdFilterDate'))$('#sdFilterDate').value=today;
     if($('#sdMonth'))$('#sdMonth').value=today.slice(0,7);
     if($('#sdReportFrom'))$('#sdReportFrom').value=today.slice(0,8)+'01';
     if($('#sdReportTo'))$('#sdReportTo').value=today;

     [staff,locations,shifts]=await Promise.all([
       api('/staff'),
       api('/locations'),
       api('/shift-management/shifts')
     ]);

     const activeStaff=staff.filter(x=>
       x.status==='active'&&
       ['guard','supervisor','officer','field_officer'].includes(x.role)
     );

     $('#sdStaff').innerHTML='<option value="">Select Staff</option>'+
       activeStaff.map(x=>
         `<option value="${esc(x.staff_id)}">${esc(x.name)} — ${esc(x.staff_id)} (${esc(x.role)})</option>`
       ).join('');

     const locOpts=locations.map(x=>
       `<option value="${esc(x.code)}">${esc(x.name)} — ${esc(x.code)}</option>`
     ).join('');

     $('#sdLocation').innerHTML='<option value="">Select Location</option>'+locOpts;
     $('#sdFilterLocation').innerHTML='<option value="all">All Locations</option>'+locOpts;

     fillShiftSelect();
     loadSchedules();
   }catch(e){
     msg('Shift Management load error: '+e.message,true);
   }
 }

 function fillShiftSelect(){
   const el=$('#sdShift');
   if(el)el.innerHTML='<option value="">Select Shift</option>'+
     shifts.map(x=>
       `<option value="${esc(x.name)}" data-start="${esc(x.start_time)}" data-end="${esc(x.end_time)}">${esc(x.name)} (${esc(x.start_time)}–${esc(x.end_time)})</option>`
     ).join('');
 }

 $('#sdShift')?.addEventListener('change',e=>{
   const o=e.target.selectedOptions[0];
   if(o?.dataset.start){
     $('#sdStart').value=o.dataset.start;
     $('#sdEnd').value=o.dataset.end;
   }
 });

 $('#sdType')?.addEventListener('change',e=>{
   $('#sdReplaceGuard').required=e.target.value==='reliever';
 });

 $('#dailyDutyForm')?.addEventListener('submit',async e=>{
   e.preventDefault();
   try{
     const payload={
       duty_date:$('#sdDate').value,
       location_code:$('#sdLocation').value,
       staff_id:$('#sdStaff').value,
       shift_name:$('#sdShift').value,
       start_time:$('#sdStart').value,
       end_time:$('#sdEnd').value,
       assignment_type:$('#sdType').value,
       replaced_guard_id:$('#sdReplaceGuard').value.trim(),
       reason:$('#sdRemarks').value.trim()
     };

     await api('/shift-management/schedules',{
       method:'POST',
       body:JSON.stringify(payload)
     });

     msg('Duty schedule saved successfully.');
     e.target.reset();
     $('#sdDate').value=today;
     fillShiftSelect();
     loadSchedules();
   }catch(err){
     msg(err.message,true);
   }
 });

 async function loadSchedules(){
   try{
     const date=$('#sdFilterDate')?.value||'';
     const loc=$('#sdFilterLocation')?.value||'all';
     const q=new URLSearchParams();

     if(date){q.set('from',date);q.set('to',date);}
     if(loc!=='all')q.set('location',loc);

     lastRows=await api('/shift-management/schedules?'+q.toString());
     renderRows();
   }catch(e){
     if($('#sdRows'))$('#sdRows').innerHTML=
       `<tr><td colspan="9">${esc(e.message)}</td></tr>`;
   }
 }

 function renderRows(){
   const b=$('#sdRows');
   if(!b)return;

   b.innerHTML=lastRows.map(x=>`
     <tr>
       <td>${esc(x.duty_date)}</td>
       <td>${esc(x.location_name||x.location_code)}</td>
       <td>${esc(x.staff_name||'')}</td>
       <td>${esc(x.staff_id)}</td>
       <td>${esc(x.shift_name)}</td>
       <td>${esc(x.start_time)}–${esc(x.end_time)}</td>
       <td>${esc(x.assignment_type)}</td>
       <td>${esc(x.status)}</td>
       <td>
         <select data-status-id="${x.id}">
           <option value="">Update status</option>
           <option>Open</option>
           <option>Closed</option>
           <option>Absent</option>
           <option>Replaced</option>
           <option>Cancelled</option>
         </select>
       </td>
     </tr>
   `).join('')||'<tr><td colspan="9">No duty schedules found.</td></tr>';

   b.querySelectorAll('[data-status-id]').forEach(sel=>
     sel.addEventListener('change',async()=>{
       if(!sel.value)return;
       try{
         await api(`/shift-management/schedules/${sel.dataset.statusId}/status`,{
           method:'PATCH',
           body:JSON.stringify({status:sel.value})
         });
         loadSchedules();
       }catch(e){
         alert(e.message);
       }
     })
   );
 }

 $('#sdRefresh')?.addEventListener('click',loadSchedules);
 $('#sdFilterDate')?.addEventListener('change',loadSchedules);
 $('#sdFilterLocation')?.addEventListener('change',loadSchedules);

 async function loadShifts(){
   try{
     shifts=await api('/shift-management/shifts');
     fillShiftSelect();

     const b=$('#shiftTypeRows');
     if(b)b.innerHTML=shifts.map(x=>`
       <tr>
         <td>${esc(x.name)}</td>
         <td>${esc(x.start_time)}</td>
         <td>${esc(x.end_time)}</td>
         <td>${esc(x.description)}</td>
         <td>Active</td>
       </tr>
     `).join('')||'<tr><td colspan="5">No shifts configured</td></tr>';
   }catch(e){
     alert(e.message);
   }
 }

 $('#shiftTypeForm')?.addEventListener('submit',async e=>{
   e.preventDefault();
   try{
     await api('/shift-management/shifts',{
       method:'POST',
       body:JSON.stringify({
         name:$('#stName').value,
         start_time:$('#stStart').value,
         end_time:$('#stEnd').value,
         description:$('#stDescription').value
       })
     });
     e.target.reset();
     await loadShifts();
     alert('Shift saved');
   }catch(err){
     alert(err.message);
   }
 });

 async function loadCalendar(){
   const month=$('#sdMonth')?.value||today.slice(0,7);
   try{
     const rows=await api('/shift-management/schedules?from='+month+'-01&to='+month+'-31');
     const days={};

     rows.forEach(r=>{
       (days[r.duty_date]??=[]).push(r);
     });

     const b=$('#sdCalendarRows');
     if(b)b.innerHTML=Object.keys(days).sort().map(d=>{
       const a=days[d];
       return `<tr>
         <td>${d}</td>
         <td>${a.length}</td>
         <td>${a.filter(x=>x.status==='Open').length}</td>
         <td>${a.filter(x=>x.status==='Closed').length}</td>
         <td>${a.filter(x=>['Absent','Replaced'].includes(x.status)).length}</td>
       </tr>`;
     }).join('')||'<tr><td colspan="5">No schedules this month</td></tr>';
   }catch(e){
     alert(e.message);
   }
 }

 $('#sdMonth')?.addEventListener('change',loadCalendar);

 async function loadReport(){
   const from=$('#sdReportFrom')?.value||today;
   const to=$('#sdReportTo')?.value||today;

   try{
     const rows=await api('/shift-management/schedules?from='+from+'&to='+to);
     lastRows=rows;

     const b=$('#sdReportRows');
     if(b)b.innerHTML=rows.map(x=>`
       <tr>
         <td>${esc(x.duty_date)}</td>
         <td>${esc(x.location_name||x.location_code)}</td>
         <td>${esc(x.staff_name)}</td>
         <td>${esc(x.staff_id)}</td>
         <td>${esc(x.shift_name)}</td>
         <td>${esc(x.status)}</td>
         <td>${esc(x.assignment_type)}</td>
       </tr>
     `).join('')||'<tr><td colspan="7">No report data</td></tr>';
   }catch(e){
     alert(e.message);
   }
 }

 $('#sdReportLoad')?.addEventListener('click',loadReport);

 $('#sdExportCsv')?.addEventListener('click',()=>{
   const rows=lastRows;
   const cols=[
     'duty_date','location_code','location_name','staff_name',
     'staff_id','shift_name','start_time','end_time','status',
     'assignment_type','replaced_guard_id','reason'
   ];

   const csv=[
     cols.join(','),
     ...rows.map(r=>cols.map(k=>
       '"'+String(r[k]??'').replace(/"/g,'""')+'"'
     ).join(','))
   ].join('\r\n');

   const a=document.createElement('a');
   a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv'}));
   a.download='sndf-shift-report.csv';
   a.click();
   URL.revokeObjectURL(a.href);
 });

 if($('#dailyDutyForm'))init();
})();
