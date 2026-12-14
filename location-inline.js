
      // =====================================================
      // LOCATION MANAGEMENT - SAVE / UPDATE / DELETE
      // =====================================================
      const currentUser = JSON.parse(sessionStorage.getItem('sndfUser') || 'null');

      if (!currentUser || !['admin', 'master_admin'].includes(currentUser.role) || !(currentUser.auth_token || currentUser.token)) {
        sessionStorage.removeItem('sndfUser');
        location.replace('login.html?role=admin');
      }

      const $ = id => document.getElementById(id);

      const locationForm = $('locationForm');
      const locationId = $('locationId');
      const codeInput = $('code');
      const nameInput = $('name');
      const addressInput = $('address');
      const latitudeInput = $('latitude');
      const longitudeInput = $('longitude');
      const radiusInput = $('radius');
      const dutyShiftInput = $('dutyShift');
      const dutyHoursInput = $('dutyHours');
      const formTitle = $('formTitle');
      const msg = $('msg');
      const saveButton = locationForm.querySelector('button[type="submit"]');

      // Every protected API requires the signed Bearer token issued by /api/login.
      // x-staff-id and x-role are informational only; they are not authentication.
      const headers = {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'Authorization': `Bearer ${currentUser.auth_token || currentUser.token}`,
        'x-auth-token': currentUser.auth_token || currentUser.token,
        'x-staff-id': currentUser.staff_id,
        'x-role': currentUser.role
      };

      // -----------------------------------------------------
      // SECTION: MESSAGE
      // -----------------------------------------------------
      function showMessage(text, ok = true) {
        msg.textContent = text;
        msg.style.color = ok ? '#087443' : '#b42318';
      }

      // -----------------------------------------------------
      // SECTION: API HELPER
      // -----------------------------------------------------
      async function apiJson(url, options = {}) {
        // Read the latest session for every request (not only once at page load),
        // then attach the signed token to every protected API call.
        const savedUser = JSON.parse(sessionStorage.getItem('sndfUser') || 'null');
        const token = savedUser?.auth_token || savedUser?.token || currentUser?.auth_token || currentUser?.token;
        if (!token) {
          sessionStorage.removeItem('sndfUser');
          location.replace('login.html?role=admin');
          throw new Error('Login token missing. Please login again.');
        }
        const requestHeaders = new Headers(options.headers || {});
        requestHeaders.set('Authorization', `Bearer ${token}`);
        requestHeaders.set('x-auth-token', token);
        requestHeaders.set('Accept', 'application/json');
        const response = await fetch(url, {
          ...options,
          headers: requestHeaders,
          cache: 'no-store'
        });
        let data = {};

        try {
          data = await response.json();
        } catch (_) {
          // Server returned a non-JSON response.
        }

        if (!response.ok) {
          if (response.status === 401) {
            sessionStorage.removeItem('sndfUser');
            throw new Error('Login session invalid or expired. Please login again.');
          }
          throw new Error(data.error || `Server error (${response.status})`);
        }

        return data;
      }

      // -----------------------------------------------------
      // SECTION: LOAD SAVED LOCATIONS
      // -----------------------------------------------------
      async function loadLocations() {
        const body = $('locationRows');

        body.innerHTML = `
          <tr>
            <td colspan="9">Loading...</td>
          </tr>
        `;

        try {
          const rows = await apiJson('/api/locations', { headers });

          if (!Array.isArray(rows) || !rows.length) {
            body.innerHTML = `
              <tr>
                <td colspan="9">अभी कोई Location नहीं है।</td>
              </tr>
            `;
            return;
          }

          body.innerHTML = rows.map(x => `
            <tr>
              <td>${esc(x.code)}</td>
              <td>${esc(x.name)}</td>
              <td>${esc(x.address || '')}</td>
              <td>${Number(x.latitude).toFixed(6)}, ${Number(x.longitude).toFixed(6)}</td>
              <td>${Number(x.radius_meters)} m</td>
              <td>${x.duty_shift === '8_hour' ? '8 Hours Duty' : '12 Hours Duty'}</td>
              <td><b>${Number(x.duty_hours) === 8 ? 8 : 12} Hours</b></td>
              <td>${x.active ? 'Active' : 'Inactive'}</td>
              <td>
                <button type="button" onclick='editLocation(${JSON.stringify(x)})'>Edit</button>
                <button type="button" class="danger" onclick="deleteLocation(${Number(x.id)})">Delete</button>
              </td>
            </tr>
          `).join('');
        } catch (err) {
          body.innerHTML = `
            <tr>
              <td colspan="9">${esc(err.message)}</td>
            </tr>
          `;
        }
      }

      // -----------------------------------------------------
      // SECTION: SAVE / UPDATE LOCATION
      // -----------------------------------------------------
      locationForm.addEventListener('submit', async (e) => {
        e.preventDefault();

        const code = codeInput.value.trim();
        const name = nameInput.value.trim();
        const address = addressInput.value.trim();
        const latitude = Number(latitudeInput.value);
        const longitude = Number(longitudeInput.value);
        const radius_meters = Number(radiusInput.value);
        const duty_shift = dutyShiftInput.value;
        const id = locationId.value.trim();

        // Validate all required values before sending them to the server.
        if (
          !code ||
          !name ||
          !Number.isFinite(latitude) ||
          latitude < -90 ||
          latitude > 90 ||
          !Number.isFinite(longitude) ||
          longitude < -180 ||
          longitude > 180 ||
          !Number.isFinite(radius_meters) ||
          radius_meters <= 0
        ) {
          showMessage('Code, name, valid GPS coordinates और radius भरना जरूरी है।', false);
          return;
        }

        const data = {
          code,
          name,
          address,
          latitude,
          longitude,
          radius_meters,
          duty_shift,
          active: 1
        };

        const url = id
          ? `/api/locations/${encodeURIComponent(id)}`
          : '/api/locations';

        const method = id ? 'PUT' : 'POST';

        saveButton.disabled = true;
        saveButton.textContent = id ? '⏳ Updating...' : '⏳ Saving...';
        showMessage('Location save हो रही है...', true);

        try {
          const out = await apiJson(url, {
            method,
            headers,
            body: JSON.stringify(data)
          });

          showMessage(
            id
              ? '✅ Location successfully update हो गई।'
              : `✅ Location save हो गई। ID: ${out.id || ''}`
          );

          resetForm();
          await loadLocations();
        } catch (err) {
          showMessage(`❌ ${err.message}`, false);
        } finally {
          saveButton.disabled = false;
          saveButton.textContent = '💾 Save Location';
        }
      });

      // -----------------------------------------------------
      // SECTION: EDIT LOCATION
      // -----------------------------------------------------
      function editLocation(x) {
        locationId.value = x.id;
        codeInput.value = x.code || '';
        nameInput.value = x.name || '';
        addressInput.value = x.address || '';
        latitudeInput.value = x.latitude ?? '';
        longitudeInput.value = x.longitude ?? '';
        radiusInput.value = x.radius_meters || 200;
        dutyShiftInput.value = x.duty_shift === '8_hour' ? '8_hour' : '12_hour';
        dutyHoursInput.value = (Number(x.duty_hours) === 8 ? 8 : 12) + ' Hours';

        formTitle.textContent = '✏️ Edit Location';
        saveButton.textContent = '💾 Update Location';

        showMessage('Edit mode: changes करने के बाद Update Location दबाएँ।');
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }

      // -----------------------------------------------------
      // SECTION: DELETE LOCATION
      // -----------------------------------------------------
      async function deleteLocation(id) {
        if (!confirm('क्या आप इस Location को delete करना चाहते हैं?')) {
          return;
        }

        try {
          await apiJson(`/api/locations/${encodeURIComponent(id)}`, {
            method: 'DELETE',
            headers
          });

          showMessage('✅ Location delete हो गई।');
          await loadLocations();
        } catch (err) {
          showMessage(`❌ ${err.message}`, false);
        }
      }

      // -----------------------------------------------------
      // SECTION: CURRENT GPS
      // -----------------------------------------------------
      function useMyLocation() {
        if (!navigator.geolocation) {
          showMessage('इस device में GPS उपलब्ध नहीं है।', false);
          return;
        }

        showMessage('📍 GPS location प्राप्त की जा रही है...');

        navigator.geolocation.getCurrentPosition(
          (p) => {
            latitudeInput.value = p.coords.latitude.toFixed(7);
            longitudeInput.value = p.coords.longitude.toFixed(7);
            const accuracy = Math.round(Number(p.coords.accuracy || 0));

            showMessage(
              `✅ GPS coordinates भर दिए गए। अनुमानित accuracy: ${accuracy} मीटर। ` +
              (accuracy > 50
                ? 'बेहतर accuracy के लिए खुले स्थान पर GPS दोबारा लें।'
                : 'अब Save Location दबाएँ।')
            );
          },
          (err) => {
            showMessage(
              `GPS नहीं मिला: ${err.message || 'permission allow करें।'}`,
              false
            );
          },
          {
            enableHighAccuracy: true,
            timeout: 30000,
            maximumAge: 0
          }
        );
      }

      // -----------------------------------------------------
      // SECTION: RESET FORM
      // -----------------------------------------------------
      function resetForm() {
        locationForm.reset();
        locationId.value = '';
        radiusInput.value = 200;
        dutyShiftInput.value = '12_hour';
        dutyHoursInput.value = '12 Hours';
        formTitle.textContent = '📍 Add New Location';
        saveButton.textContent = '💾 Save Location';
        msg.textContent = '';
      }

      // -----------------------------------------------------
      // SECTION: HTML ESCAPE
      // -----------------------------------------------------
      function esc(v) {
        return String(v ?? '').replace(/[&<>"']/g, (m) => ({
          '&': '&amp;',
          '<': '&lt;',
          '>': '&gt;',
          '"': '&quot;',
          "'": '&#39;'
        }[m]));
      }

      // -----------------------------------------------------
      // SECTION: DUTY SHIFT
      // -----------------------------------------------------
      dutyShiftInput.addEventListener('change', () => {
        dutyHoursInput.value =
          (dutyShiftInput.value === '8_hour' ? 8 : 12) + ' Hours';
      });

      dutyHoursInput.value =
        (dutyShiftInput.value === '8_hour' ? 8 : 12) + ' Hours';


      async function loadAssignments(){
        const list=$('assignLocationList'), staff=$('assignStaff'), rows=$('assignmentRows');
        list.innerHTML='<div class="check-row"><span>…</span><span>Loading locations</span></div>';
        rows.innerHTML='<tr><td colspan="4">Loading…</td></tr>';
        try {
          // Load locations independently so an old assignment-table schema cannot
          // prevent the actual locations from appearing in the assignment UI.
          const [locs, staffRows] = await Promise.all([
            apiJson('/api/locations',{headers}),
            apiJson('/api/staff',{headers})
          ]);
          const eligible=(staffRows||[]).filter(x=>['field_officer','officer'].includes(x.role)&&x.status==='active');
          staff.innerHTML='<option value="">Select Field Officer / Officer</option>'+eligible.map(x=>`<option value="${esc(x.staff_id)}">${esc(x.staff_id)} — ${esc(x.name)} (${esc(x.role)})</option>`).join('');

          let assignments=[];
          try {
            assignments=await apiJson('/api/location-assignments',{headers});
          } catch (assignmentError) {
            console.warn('Location assignments could not be loaded:', assignmentError.message);
          }

          const assignable=(locs||[]).filter(x=>x.active && String(x.name||'').trim().toLowerCase()!=='main office' && String(x.code||'').trim().toLowerCase()!=='main office');
          list.innerHTML=assignable.map(x=>{
            const ids=(assignments||[]).filter(a=>Number(a.location_id)===Number(x.id)).map(a=>esc(a.staff_id)).join(', ')||'Unassigned';
            return `<label class="check-row"><input type="checkbox" value="${Number(x.id)}"><span><b>${esc(x.code)}</b> — ${esc(x.name)}<br><small>${esc(x.address||'')}</small><br><span class="badge">Field/Officer ID: ${ids}</span></span><span class="badge">${Number(x.duty_hours)===8?8:12}H</span></label>`;
          }).join('')||'<div class="check-row">No assignable active locations</div>';
          rows.innerHTML=(assignments||[]).map(x=>`<tr><td>${esc(x.location_name)}</td><td><b>${esc(x.location_code)}</b></td><td>${esc(x.staff_name)}<br><small>${esc(x.staff_id)}</small></td><td>${esc(x.staff_role)}</td></tr>`).join('')||'<tr><td colspan="4">No assignments yet.</td></tr>';
        } catch(e) {
          list.innerHTML='<div class="check-row">❌ '+esc(e.message)+'</div>';
          rows.innerHTML='<tr><td colspan="4">❌ '+esc(e.message)+'</td></tr>';
        }
      }
      $('assignLocationsBtn').addEventListener('click',async()=>{
        const staff=$('assignStaff').value, ids=[...document.querySelectorAll('#assignLocationList input:checked')].map(x=>Number(x.value));
        if(!staff)return alert('Select Field Officer / Officer'); if(!ids.length)return alert('Tick at least one location');
        try{const r=await apiJson('/api/location-assignments',{method:'POST',headers,body:JSON.stringify({staff_id:staff,location_ids:ids})});$('assignMsg').textContent='✅ '+r.message;loadAssignments();}catch(e){$('assignMsg').textContent='❌ '+e.message}
      });
      $('clearLocationTicks').addEventListener('click',()=>document.querySelectorAll('#assignLocationList input').forEach(x=>x.checked=false));

      // -----------------------------------------------------
      // SECTION: INITIAL LOAD
      // -----------------------------------------------------
      loadLocations();
      loadAssignments();

      // =====================================================
      // END LOCATION MANAGEMENT JAVASCRIPT
      // =====================================================
    