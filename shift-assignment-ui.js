(() => {
  const user = window.SNDFSession?.restore() || null;
  const managers = ['master_admin', 'admin', 'field_officer'];
  const $ = selector => document.querySelector(selector);
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const localDate = date => {
    const adjusted = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
    return adjusted.toISOString().slice(0, 10);
  };
  const today = localDate(new Date());
  let meta = { locations: [], staff: [] };
  let assignments = [];

  if (!user || !managers.includes(user.role)) {
    location.replace('login.html');
    return;
  }

  const dashboardFile = user.role === 'field_officer' ? 'field-officer.html' : 'admin.html';
  $('#backDashboard').href = dashboardFile;
  $('#shiftWelcome').textContent = `${user.name || user.role} • ${user.staff_id || ''}`;

  async function api(path, options = {}) {
    const response = await fetch(`/api${path}`, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.auth_token || ''}`,
        'x-staff-id': user.staff_id,
        'x-role': user.role,
        ...(options.headers || {})
      }
    });
    const text = await response.text();
    let data = {};
    try { data = text ? JSON.parse(text) : {}; }
    catch { throw new Error(`${path} returned an invalid response (HTTP ${response.status}).`); }
    if (!response.ok) {
      if (response.status === 401) window.SNDFSession?.expire();
      const error = new Error(`${path} failed (HTTP ${response.status}): ${data.error || response.statusText || 'Request failed'}`);
      error.replaceable = data.replaceable === true;
      throw error;
    }
    return data;
  }

  function showMessage(message, isError = false) {
    const box = $('#shiftMessage');
    box.textContent = message;
    box.classList.toggle('error', isError);
    box.style.display = 'block';
    window.clearTimeout(showMessage.timer);
    showMessage.timer = window.setTimeout(() => { box.style.display = 'none'; }, 7000);
  }

  function guardsAt(locationCode) {
    return meta.staff.filter(person => person.role === 'guard' &&
      Number(person.is_reliever) !== 1 && person.location_code === locationCode);
  }

  function fillGuardIds(locationCode) {
    const guards = guardsAt(locationCode);
    $('#locationGuards').innerHTML = guards.map(person =>
      `<option value="${escapeHtml(person.staff_id)}" label="${escapeHtml(person.name)}"></option>`).join('');
  }

  function shiftDuration(start, end) {
    const minutes = value => {
      const [hour, minute] = value.split(':').map(Number);
      return hour * 60 + minute;
    };
    let duration = minutes(end) - minutes(start);
    if (duration <= 0) duration += 1440;
    return duration;
  }

  function compatibleShifts(locationCode, rows) {
    const location = meta.locations.find(item => item.code === locationCode);
    const hours = Number(location?.duty_hours) === 8 ? 8 : 12;
    const names = hours === 8
      ? ['Morning Shift', 'Evening Shift', 'Night Shift 8H']
      : ['Day Shift', 'Night Shift'];
    return rows.filter(row => Number(row.active) === 1 && names.includes(row.name) &&
      shiftDuration(row.start_time, row.end_time) === hours * 60);
  }

  async function loadShifts(locationCode) {
    const select = $('#assignmentShift');
    if (!locationCode) {
      select.innerHTML = '<option value="">Select location first</option>';
      $('#locationDutyNote').textContent = 'Shift duration and times come from the selected location.';
      return;
    }
    const location = meta.locations.find(item => item.code === locationCode);
    const hours = Number(location?.duty_hours) === 8 ? 8 : 12;
    const rows = await api(`/duty/shifts?location_code=${encodeURIComponent(locationCode)}`);
    const available = compatibleShifts(locationCode, rows);
    select.innerHTML = `<option value="">${available.length ? 'Select shift' : 'No compatible shifts configured'}</option>` +
      available.map(row => `<option value="${row.shift_type_id}">${escapeHtml(row.name)} (${escapeHtml(row.start_time)}–${escapeHtml(row.end_time)})</option>`).join('');
    $('#locationDutyNote').textContent = `${hours}-hour duty. Shift time is fixed by this location's configuration.`;
  }

  function renderAssignments() {
    const active = assignments.filter(row => Number(row.active) === 1);
    $('#activeAssignments').innerHTML = active.map(row => `<article class="shift-assignment-card">
      <div><strong>${escapeHtml(row.guard_name || 'Guard')}</strong><small>Guard ID: ${escapeHtml(row.guard_id)}</small></div>
      <div><strong>${escapeHtml(row.location_name || row.location_code)}</strong><small>${escapeHtml(row.location_code)}</small></div>
      <div><strong>${escapeHtml(row.shift_name)}</strong><small>${escapeHtml(row.start_time)}–${escapeHtml(row.end_time)} · from ${escapeHtml(row.start_date)}</small></div>
      <button type="button" class="action danger" data-stop="${row.id}">Stop shift</button>
    </article>`).join('') || '<div class="shift-assignment-empty">No active shift assignments.</div>';
  }

  function isNightShiftName(name) {
    return /night|evening/i.test(String(name || ''));
  }

  function renderLocationOverview(locationCode) {
    const location = meta.locations.find(item => item.code === locationCode);
    const guards = guardsAt(locationCode);
    const relievers = meta.staff.filter(person => person.location_code === locationCode && Number(person.is_reliever) === 1);
    const locationAssignments = assignments.filter(row =>
      row.location_code === locationCode && Number(row.active) === 1);
    const assignmentByGuard = new Map(locationAssignments.map(row => [row.guard_id, row]));

    if (!locationCode) {
      $('#selectedLocationTitle').textContent = 'Location Overview';
      $('#selectedLocationSubtitle').textContent = 'Select a location to view the current deployment.';
      $('#selectedLocationCode').textContent = 'No location selected';
    } else {
      $('#selectedLocationTitle').textContent = location?.name || locationCode;
      $('#selectedLocationSubtitle').textContent = `${guards.length} regular Guards working at this location`;
      $('#selectedLocationCode').textContent = locationCode;
    }

    let dayCount = 0;
    let nightCount = 0;
    const rows = guards.map(person => {
      const assignment = assignmentByGuard.get(person.staff_id);
      if (assignment) {
        if (isNightShiftName(assignment.shift_name)) nightCount += 1;
        else dayCount += 1;
      }
      return `<tr>
        <td>${escapeHtml(person.name)}</td>
        <td>${escapeHtml(person.staff_id)}</td>
        <td>${assignment ? escapeHtml(assignment.shift_name) : '—'}</td>
        <td>${assignment ? `${escapeHtml(assignment.start_time)}–${escapeHtml(assignment.end_time)}` : '—'}</td>
        <td><span class="shift-status ${assignment ? 'assigned' : 'unassigned'}">${assignment ? 'Assigned' : 'Unassigned'}</span></td>
      </tr>`;
    });

    $('#workingGuardCount').textContent = guards.length;
    $('#dayShiftCount').textContent = dayCount;
    $('#nightShiftCount').textContent = nightCount;
    $('#locationRelieverCount').textContent = relievers.length;
    $('#locationGuardRows').innerHTML = locationCode
      ? (rows.join('') || '<tr><td colspan="5">No active Guards at this location</td></tr>')
      : '<tr><td colspan="5">Select a location</td></tr>';
  }

  async function loadAssignments() {
    assignments = await api('/duty/guard-assignments');
    renderAssignments();
    renderLocationOverview($('#assignmentLocation').value);
  }

  $('#assignmentLocation').addEventListener('change', async event => {
    const locationCode = event.target.value;
    fillGuardIds(locationCode);
    $('#assignmentGuardId').value = '';
    renderLocationOverview(locationCode);
    try { await loadShifts(locationCode); }
    catch (error) { showMessage(error.message, true); }
  });

  $('#shiftAssignForm').addEventListener('submit', async event => {
    event.preventDefault();
    const locationCode = $('#assignmentLocation').value;
    const typedId = $('#assignmentGuardId').value.trim();
    const guard = guardsAt(locationCode).find(person => person.staff_id.toLowerCase() === typedId.toLowerCase());
    const shiftTypeId = $('#assignmentShift').value;
    if (!locationCode || !guard || !shiftTypeId) {
      showMessage('Select a location, enter a Guard ID assigned to that location, and choose a shift.', true);
      return;
    }
    if (assignments.some(row => Number(row.active) === 1 && row.guard_id === guard.staff_id)) {
      showMessage('This Guard already has an active shift. Stop it below before assigning a different shift.', true);
      return;
    }
    try {
      const createAssignment = replaceScheduled => api('/duty/guard-assignments', {
        method: 'POST',
        body: JSON.stringify({
          location_code: locationCode,
          guard_id: guard.staff_id,
          start_date: today,
          shift_type_id: Number(shiftTypeId),
          replace_scheduled: replaceScheduled
        })
      });
      let result;
      try {
        result = await createAssignment(false);
      } catch (error) {
        if (!error.replaceable || !window.confirm(error.message)) throw error;
        result = await createAssignment(true);
      }
      $('#assignmentGuardId').value = '';
      $('#assignmentShift').value = '';
      await loadAssignments();
      showMessage(result.message || 'Shift assigned.');
    } catch (error) { showMessage(error.message, true); }
  });

  $('#activeAssignments').addEventListener('click', async event => {
    const button = event.target.closest('[data-stop]');
    if (!button || !window.confirm('Stop this Guard shift? Future scheduled duties will be cancelled.')) return;
    try {
      const result = await api(`/duty/guard-assignments/${button.dataset.stop}/stop`, {
        method: 'PATCH',
        body: '{}'
      });
      await loadAssignments();
      showMessage(result.message || 'Shift stopped.');
    } catch (error) { showMessage(error.message, true); }
  });

  function csvCell(value) {
    const text = String(value ?? '');
    return `"${text.replace(/"/g, '""')}"`;
  }

  $('#downloadLocationSheet').addEventListener('click', () => {
    const locationCode = $('#assignmentLocation').value;
    if (!locationCode) {
      showMessage('Select a location before downloading the sheet.', true);
      return;
    }
    const location = meta.locations.find(item => item.code === locationCode);
    const guards = guardsAt(locationCode);
    const locationAssignments = assignments.filter(row =>
      row.location_code === locationCode && Number(row.active) === 1);
    const assignmentByGuard = new Map(locationAssignments.map(row => [row.guard_id, row]));
    const rows = [['Location', 'Location Code', 'Guard Name', 'Guard ID', 'Shift', 'Duty Time', 'Status']];
    guards.forEach(person => {
      const assignment = assignmentByGuard.get(person.staff_id);
      rows.push([
        location?.name || locationCode,
        locationCode,
        person.name,
        person.staff_id,
        assignment?.shift_name || '',
        assignment ? `${assignment.start_time}-${assignment.end_time}` : '',
        assignment ? 'Assigned' : 'Unassigned'
      ]);
    });
    const csv = '\ufeff' + rows.map(row => row.map(csvCell).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const link = document.createElement('a');
    const objectUrl = URL.createObjectURL(blob);
    link.href = objectUrl;
    link.download = `SNDF-${locationCode}-shift-sheet.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    showMessage('Location shift sheet downloaded.');
  });

  async function initialize() {
    meta = await api('/duty/meta');
    $('#assignmentLocation').innerHTML = '<option value="">Select location</option>' +
      meta.locations.map(row => `<option value="${escapeHtml(row.code)}">${escapeHtml(row.name)} (${escapeHtml(row.code)})</option>`).join('');
    await loadAssignments();
  }

  initialize().catch(error => showMessage(error.message, true));
})();
