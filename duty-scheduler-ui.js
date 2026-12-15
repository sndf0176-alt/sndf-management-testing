(() => {
  const API = '/api';
  const user = JSON.parse(sessionStorage.getItem('sndfUser') || 'null');
  const role = user?.role;
  const managers = ['master_admin', 'admin', 'field_officer'];
  const isManager = managers.includes(role);
  const isShiftAdmin = ['master_admin', 'admin'].includes(role);
  const $ = selector => document.querySelector(selector);
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const localDate = date => {
    const adjusted = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
    return adjusted.toISOString().slice(0, 10);
  };
  const today = localDate(new Date());
  let meta = { locations: [], staff: [], shifts: [] };
  let schedules = [];
  let calendarDate = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  let selectedReport = [];

  if (!user || !['master_admin', 'admin', 'field_officer', 'officer', 'supervisor', 'guard'].includes(role)) {
    location.replace('login.html');
    return;
  }
  const dashboardFile = {
    master_admin: 'admin.html', admin: 'admin.html', field_officer: 'field-officer.html',
    officer: 'officer.html', supervisor: 'supervisor.html', guard: 'guard.html'
  }[role];
  $('#backDashboard').href = dashboardFile;
  $('#dutyWelcome').textContent = `${user.name || role} • ${user.staff_id || ''}`;
  document.querySelectorAll('.manager-only').forEach(element => {
    if (!isManager) element.classList.add('hidden');
  });
  document.querySelectorAll('.shift-admin-only').forEach(element => {
    if (!isShiftAdmin) element.classList.add('hidden');
  });

  async function api(path, options = {}) {
    const response = await fetch(API + path, {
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
    try { data = text ? JSON.parse(text) : {}; } catch { throw new Error('Backend response error'); }
    if (!response.ok) throw new Error(data.error || 'Request failed');
    return data;
  }

  function showMessage(message, isError = false) {
    const box = $('#dutyMessage');
    box.textContent = message;
    box.classList.toggle('error', isError);
    box.style.display = 'block';
    window.clearTimeout(showMessage.timer);
    showMessage.timer = window.setTimeout(() => { box.style.display = 'none'; }, 6000);
  }

  function optionList(rows, placeholder, label) {
    return `<option value="">${escapeHtml(placeholder)}</option>` + rows.map(row =>
      `<option value="${escapeHtml(row.id ?? row.staff_id ?? row.code)}">${escapeHtml(label(row))}</option>`).join('');
  }

  function fillSelects() {
    const locationOptions = optionList(meta.locations, 'Select location', row => `${row.name} (${row.code})`);
    ['#scheduleForm [name="location_code"]', '#relieverForm [name="location_code"]'].forEach(selector => {
      $(selector).innerHTML = locationOptions;
    });
    $('#filterLocation').innerHTML = '<option value="">All permitted locations</option>' +
      meta.locations.map(row => `<option value="${escapeHtml(row.code)}">${escapeHtml(row.name)} (${escapeHtml(row.code)})</option>`).join('');

    const guards = meta.staff.filter(row => row.role === 'guard' && Number(row.is_reliever) !== 1);
    const relievers = meta.staff.filter(row => Number(row.is_reliever) === 1);
    $('#scheduleForm [name="guard_id"]').innerHTML = optionList(guards, 'Unassigned', row => `${row.name} (${row.staff_id})`);
    $('#relieverForm [name="reliever_id"]').innerHTML = optionList(relievers, 'Select reliever', row => `${row.name} (${row.staff_id})`);
    $('#relieverForm [name="replacement_guard_id"]').innerHTML = optionList(guards, 'No replacement Guard ID', row => `${row.name} (${row.staff_id})`);
    $('#filterGuard').innerHTML = '<option value="">All staff</option>' + meta.staff.map(row =>
      `<option value="${escapeHtml(row.staff_id)}">${escapeHtml(row.name)} (${escapeHtml(row.staff_id)})</option>`).join('');
    const activeShifts = meta.shifts.filter(row => Number(row.active) === 1);
    const shiftOptions = optionList(activeShifts, 'Select shift', row => `${row.name} (${row.start_time}-${row.end_time})`);
    $('#scheduleForm [name="shift_type_id"]').innerHTML = shiftOptions;
    $('#relieverForm [name="shift_type_id"]').innerHTML = shiftOptions;
    $('#filterShift').innerHTML = '<option value="">All shifts</option>' + meta.shifts.map(row =>
      `<option value="${row.id}">${escapeHtml(row.name)}</option>`).join('');
  }

  function currentFilters() {
    const params = new URLSearchParams();
    const values = {
      from: $('#filterFrom').value, to: $('#filterTo').value, location: $('#filterLocation').value,
      guard: $('#filterGuard').value, shift: $('#filterShift').value, status: $('#filterStatus').value
    };
    Object.keys(values).forEach(key => { if (values[key]) params.set(key, values[key]); });
    return params;
  }

  async function loadSchedules() {
    schedules = await api(`/duty/schedules?${currentFilters().toString()}`);
    renderSchedules();
    renderCalendar();
    await renderRelievers();
    return schedules;
  }

  function statusBadge(status) {
    return `<span class="duty-status ${escapeHtml(String(status).toLowerCase())}">${escapeHtml(status)}</span>`;
  }

  function scheduleActions(row) {
    const actions = [];
    if (isManager) {
      if (role === 'master_admin') actions.push(`<button class="action" data-action="approve" data-id="${row.id}">${row.approved_at ? 'Approved' : 'Approve'}</button>`);
      if (['Scheduled', 'Replaced'].includes(row.duty_status)) actions.push(`<button class="action success" data-action="open" data-id="${row.id}">Open</button>`);
      if (row.duty_status === 'Open') actions.push(`<button class="action success" data-action="close" data-id="${row.id}">Close</button>`);
      if (!['Closed', 'Cancelled'].includes(row.duty_status)) actions.push(`<button class="action" data-action="Absent" data-id="${row.id}">Absent</button>`);
      if (row.duty_status !== 'Cancelled') actions.push(`<button class="action danger" data-action="Cancelled" data-id="${row.id}">Cancel</button>`);
      if (!row.reliever_id && row.duty_status === 'Scheduled') actions.push(`<button class="action" data-action="edit" data-id="${row.id}">Edit</button>`);
      if (role === 'master_admin') actions.push(`<button class="action danger" data-action="delete" data-id="${row.id}">Delete</button>`);
    } else if (role === 'supervisor' && !['Cancelled', 'Closed'].includes(row.duty_status)) {
      actions.push(`<button class="action" data-action="Absent" data-id="${row.id}">Absent</button>`);
      actions.push(`<button class="action" data-action="Replaced" data-id="${row.id}">Replaced</button>`);
    }
    return actions.join(' ') || '—';
  }

  function renderSchedules() {
    const body = $('#scheduleRows');
    body.innerHTML = schedules.map(row => `<tr>
      <td>${escapeHtml(row.schedule_date)}<small>${escapeHtml(row.shift_name)}</small></td>
      <td>${escapeHtml(row.location_name)}<small>${escapeHtml(row.location_code)}</small></td>
      <td>${escapeHtml(row.guard_name || 'Unassigned')}<small>${escapeHtml(row.guard_id || '')}</small></td>
      <td>${escapeHtml(row.reliever_name || '—')}<small>${escapeHtml(row.reliever_id || '')}</small></td>
      <td>${escapeHtml(row.start_time)}–${escapeHtml(row.end_time)}
        ${row.actual_duty_start ? `<small>Actual start: ${escapeHtml(row.actual_duty_start)}</small>` : ''}
        ${row.actual_duty_end ? `<small>Actual end: ${escapeHtml(row.actual_duty_end)}</small>` : ''}
        ${row.opened_by ? `<small>Opened by ${escapeHtml(row.opened_by)}</small>` : ''}
        ${row.open_timestamp ? `<small>Opened ${escapeHtml(new Date(row.open_timestamp).toLocaleString())}</small>` : ''}
        ${row.closed_by ? `<small>Closed by ${escapeHtml(row.closed_by)}</small>` : ''}
        ${row.close_timestamp ? `<small>Closed ${escapeHtml(new Date(row.close_timestamp).toLocaleString())}</small>` : ''}</td>
      <td>${statusBadge(row.duty_status)}${row.approved_at ? '<small>Approved</small>' : ''}</td>
      <td>${escapeHtml(row.assigned_by_name || row.assigned_by || '—')}<small>${escapeHtml(row.assigned_by || '')}</small></td>
      <td>${scheduleActions(row)}</td>
    </tr>`).join('') || `<tr><td colspan="8">No duty schedules match these filters.</td></tr>`;
  }

  async function renderRelievers() {
    const relievers = meta.staff.filter(row => Number(row.is_reliever) === 1);
    const body = $('#relieverRows');
    if (!body) return;
    const rows = relievers.flatMap(person => {
      const availability = person.availability || 'Available';
      const assignments = schedules.filter(item => item.reliever_id === person.staff_id);
      const records = assignments.length ? assignments : [null];
      return records.map(item => `<tr><td>${escapeHtml(person.name)}</td>
        <td>${escapeHtml(person.staff_id)}<small>${escapeHtml(item?.reliever_mobile || person.contact_number || '—')}</small></td>
        <td>${statusBadge(availability)}</td>
        <td>${escapeHtml(item?.location_code || person.location_code || '—')}
          <small>${escapeHtml(item?.reliever_assigned_date || item?.schedule_date || '—')}${item?.reliever_end_date && item.reliever_end_date !== item.reliever_assigned_date ? ` to ${escapeHtml(item.reliever_end_date)}` : ''}</small></td>
        <td>${escapeHtml(item?.shift_name || '—')}<small>${item ? `${escapeHtml(item.start_time)}–${escapeHtml(item.end_time)}` : ''}</small></td>
        <td>${escapeHtml(item?.replacement_guard_id || '—')}<small>${escapeHtml(item?.replacement_reason || '')}</small></td>
        <td>        ${isManager ? `<button class="action" data-action="availability" data-id="${escapeHtml(person.staff_id)}" data-value="${availability === 'Available' ? 'Unavailable' : 'Available'}">Set ${availability === 'Available' ? 'Unavailable' : 'Available'}</button>` : '—'}</td></tr>`);
    });
    body.innerHTML = rows.join('') || '<tr><td colspan="7">No Relievers are assigned to your permitted locations.</td></tr>';
  }

  function renderShifts() {
    $('#shiftRows').innerHTML = meta.shifts.map(row => {
      const [startHour, startMinute] = row.start_time.split(':').map(Number);
      const [endHour, endMinute] = row.end_time.split(':').map(Number);
      let duration = (endHour * 60 + endMinute) - (startHour * 60 + startMinute);
      if (duration <= 0) duration += 1440;
      return `<tr><td>${escapeHtml(row.name)}</td><td>${escapeHtml(row.start_time)}</td><td>${escapeHtml(row.end_time)}</td>
        <td>${Math.floor(duration / 60)}h ${duration % 60}m</td><td>${Number(row.active) ? 'Active' : 'Inactive'}</td>
        <td>${isShiftAdmin ? `<button class="action" data-action="edit-shift" data-id="${row.id}">Edit</button>
          <button class="action" data-action="toggle-shift" data-id="${row.id}" data-active="${Number(row.active) ? 0 : 1}">${Number(row.active) ? 'Disable' : 'Enable'}</button>` : '—'}</td></tr>`;
    }).join('') || '<tr><td colspan="6">No shifts configured.</td></tr>';
  }

  function renderCalendar() {
    const year = calendarDate.getFullYear(), month = calendarDate.getMonth();
    $('#calendarMonth').textContent = calendarDate.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    const first = new Date(year, month, 1);
    const start = new Date(year, month, 1 - first.getDay());
    const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const cells = days.map(day => `<div class="calendar-cell heading">${day}</div>`);
    for (let index = 0; index < 42; index++) {
      const date = new Date(start); date.setDate(start.getDate() + index);
      const key = localDate(date);
      const rows = schedules.filter(row => row.schedule_date === key).slice(0, 3);
      cells.push(`<div class="calendar-cell ${date.getMonth() === month ? '' : 'outside'} ${key === today ? 'today' : ''}">
        <div class="calendar-day">${date.getDate()}</div>${rows.map(row =>
          `<span class="calendar-duty" title="${escapeHtml(row.location_code)} • ${escapeHtml(row.shift_name)}">${escapeHtml(row.location_code)} · ${escapeHtml(row.guard_name || row.reliever_name || 'Open')}</span>`).join('')}
      </div>`);
    }
    $('#calendarGrid').innerHTML = cells.join('');
  }

  function fillDates(from, to) {
    $('#filterFrom').value = from;
    $('#filterTo').value = to;
  }

  function resetScheduleForm() {
    const form = $('#scheduleForm');
    form.reset();
    form.elements.id.value = '';
    form.elements.schedule_date.value = today;
    $('#scheduleFormTitle').textContent = 'Assign a duty';
    $('#cancelEdit').classList.add('hidden');
  }

  function setShiftTimes(form, shiftId) {
    const shift = meta.shifts.find(row => String(row.id) === String(shiftId));
    if (!shift) return;
    form.elements.start_time.value = shift.start_time;
    form.elements.end_time.value = shift.end_time;
  }

  async function loadMeta() {
    meta = await api('/duty/meta');
    fillSelects();
    renderShifts();
    $('#scheduleForm [name="schedule_date"]').value = today;
    $('#relieverForm [name="start_date"]').value = today;
    $('#relieverForm [name="end_date"]').value = today;
    const firstActiveShift = meta.shifts.find(row => Number(row.active) === 1);
    if (firstActiveShift) {
      $('#scheduleForm [name="shift_type_id"]').value = firstActiveShift.id;
      $('#relieverForm [name="shift_type_id"]').value = firstActiveShift.id;
      setShiftTimes($('#scheduleForm'), firstActiveShift.id);
      setShiftTimes($('#relieverForm'), firstActiveShift.id);
    }
    await loadSchedules();
  }

  document.querySelectorAll('.duty-tabs button').forEach(button => {
    button.addEventListener('click', () => {
      document.querySelectorAll('.duty-tabs button').forEach(tab => tab.classList.toggle('active', tab === button));
      document.querySelectorAll('[id^="tab-"]').forEach(tab => tab.classList.toggle('hidden', tab.id !== `tab-${button.dataset.tab}`));
      if (button.dataset.tab === 'calendar') renderCalendar();
    });
  });

  $('#applyFilters').addEventListener('click', () => loadSchedules().catch(error => showMessage(error.message, true)));
  $('#todayButton').addEventListener('click', () => { fillDates(today, today); loadSchedules().catch(error => showMessage(error.message, true)); });
  $('#weekButton').addEventListener('click', () => {
    const date = new Date(); const day = date.getDay();
    const from = new Date(date); from.setDate(date.getDate() - ((day + 6) % 7));
    const to = new Date(from); to.setDate(from.getDate() + 6);
    fillDates(localDate(from), localDate(to)); loadSchedules().catch(error => showMessage(error.message, true));
  });
  $('#monthButton').addEventListener('click', () => {
    const date = new Date(); fillDates(localDate(new Date(date.getFullYear(), date.getMonth(), 1)), localDate(new Date(date.getFullYear(), date.getMonth() + 1, 0)));
    loadSchedules().catch(error => showMessage(error.message, true));
  });
  $('#previousMonth').addEventListener('click', () => { calendarDate.setMonth(calendarDate.getMonth() - 1); loadSchedules().catch(error => showMessage(error.message, true)); });
  $('#nextMonth').addEventListener('click', () => { calendarDate.setMonth(calendarDate.getMonth() + 1); loadSchedules().catch(error => showMessage(error.message, true)); });
  $('#scheduleForm [name="shift_type_id"]').addEventListener('change', event => setShiftTimes($('#scheduleForm'), event.target.value));
  $('#relieverForm [name="shift_type_id"]').addEventListener('change', event => setShiftTimes($('#relieverForm'), event.target.value));

  $('#scheduleForm').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = Object.fromEntries(new FormData(form));
    const id = data.id; delete data.id;
    if (!data.guard_id) delete data.guard_id;
    try {
      const result = await api(id ? `/duty/schedules/${id}` : '/duty/schedules', {
        method: id ? 'PUT' : 'POST', body: JSON.stringify(data)
      });
      resetScheduleForm();
      await loadSchedules();
      showMessage([result.message || 'Duty schedule saved.', ...(result.warnings || [])].join(' '));
    } catch (error) { showMessage(error.message, true); }
  });

  $('#cancelEdit').addEventListener('click', resetScheduleForm);
  $('#relieverForm').addEventListener('submit', async event => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    if (!data.replacement_guard_id) delete data.replacement_guard_id;
    try {
      const result = await api('/duty/reliever-assignments', { method: 'POST', body: JSON.stringify(data) });
      event.currentTarget.reset();
      await loadSchedules();
      showMessage([`Reliever assigned to ${result.schedule_ids.length} day(s).`, ...(result.warnings || [])].join(' '));
    } catch (error) { showMessage(error.message, true); }
  });

  $('#shiftForm').addEventListener('submit', async event => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    const id = data.id; delete data.id;
    try {
      await api(id ? `/duty/shifts/${id}` : '/duty/shifts', { method: id ? 'PUT' : 'POST', body: JSON.stringify(data) });
      event.currentTarget.reset();
      event.currentTarget.elements.id.value = '';
      $('#cancelShiftEdit').classList.add('hidden');
      meta.shifts = await api('/duty/shifts');
      fillSelects(); renderShifts();
      showMessage('Shift saved.');
    } catch (error) { showMessage(error.message, true); }
  });
  $('#cancelShiftEdit').addEventListener('click', () => {
    $('#shiftForm').reset(); $('#shiftForm').elements.id.value = ''; $('#cancelShiftEdit').classList.add('hidden');
  });

  $('#scheduleRows').addEventListener('click', async event => {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const id = Number(button.dataset.id), action = button.dataset.action;
    const row = schedules.find(item => Number(item.id) === id);
    try {
      if (action === 'edit' && row) {
        const form = $('#scheduleForm');
        form.elements.id.value = row.id;
        form.elements.schedule_date.value = row.schedule_date;
        form.elements.location_code.value = row.location_code;
        form.elements.guard_id.value = row.guard_id || '';
        form.elements.shift_type_id.value = row.shift_type_id;
        form.elements.start_time.value = row.start_time;
        form.elements.end_time.value = row.end_time;
        form.elements.remarks.value = row.remarks || '';
        $('#scheduleFormTitle').textContent = 'Edit duty schedule';
        $('#cancelEdit').classList.remove('hidden');
        form.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }
      if (action === 'delete' && !window.confirm('Delete this duty schedule? This cannot be undone.')) return;
      if (action === 'approve') await api(`/duty/schedules/${id}/approve`, { method: 'PUT', body: '{}' });
      else if (action === 'delete') await api(`/duty/schedules/${id}`, { method: 'DELETE' });
      else if (action === 'open' || action === 'close') {
        const actual = window.prompt(`Optional actual duty ${action === 'open' ? 'start' : 'end'} (ISO date/time); leave blank to use current time:`, '');
        if (actual === null) return;
        const payload = { status: action === 'open' ? 'Open' : 'Closed' };
        if (actual.trim()) payload[action === 'open' ? 'actual_duty_start' : 'actual_duty_end'] = actual.trim();
        await api(`/duty/schedules/${id}/status`, { method: 'PATCH', body: JSON.stringify(payload) });
      } else {
        if (action === 'Cancelled' && !window.confirm('Cancel this duty schedule?')) return;
        const note = action === 'Cancelled' ? window.prompt('Cancellation reason (optional):', '') : '';
        if (action === 'Cancelled' && note === null) return;
        await api(`/duty/schedules/${id}/status`, { method: 'PATCH', body: JSON.stringify({ status: action, note: note || '' }) });
      }
      await loadSchedules();
      showMessage('Duty schedule updated.');
    } catch (error) { showMessage(error.message, true); }
  });

  $('#relieverRows').addEventListener('click', async event => {
    const button = event.target.closest('[data-action="availability"]');
    if (!button) return;
    try {
      await api(`/duty/relievers/${encodeURIComponent(button.dataset.id)}/availability`, {
        method: 'PUT', body: JSON.stringify({ availability: button.dataset.value })
      });
      const staff = meta.staff.find(row => row.staff_id === button.dataset.id);
      if (staff) staff.availability = button.dataset.value;
      await renderRelievers();
      showMessage(`Reliever marked ${button.dataset.value.toLowerCase()}.`);
    } catch (error) { showMessage(error.message, true); }
  });

  $('#shiftRows').addEventListener('click', async event => {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const shift = meta.shifts.find(item => String(item.id) === button.dataset.id);
    if (!shift) return;
    if (button.dataset.action === 'edit-shift') {
      const form = $('#shiftForm');
      form.elements.id.value = shift.id; form.elements.name.value = shift.name;
      form.elements.start_time.value = shift.start_time; form.elements.end_time.value = shift.end_time;
      $('#cancelShiftEdit').classList.remove('hidden');
    } else {
      try {
        await api(`/duty/shifts/${shift.id}`, {
          method: 'PUT',
          body: JSON.stringify({ name: shift.name, start_time: shift.start_time, end_time: shift.end_time, active: button.dataset.active === '1' })
        });
        meta.shifts = await api('/duty/shifts'); fillSelects(); renderShifts();
        showMessage('Shift availability updated.');
      } catch (error) { showMessage(error.message, true); }
    }
  });

  function reportFilters() {
    const params = currentFilters();
    const type = $('#reportType').value;
    if (type === 'daily' && !params.has('from') && !params.has('to')) {
      params.set('from', today); params.set('to', today);
    } else if (type === 'monthly' && !params.has('from') && !params.has('to')) {
      const month = new Date();
      params.set('from', localDate(new Date(month.getFullYear(), month.getMonth(), 1)));
      params.set('to', localDate(new Date(month.getFullYear(), month.getMonth() + 1, 0)));
    }
    params.set('report', type);
    return params;
  }
  $('#loadReport').addEventListener('click', async () => {
    try {
      selectedReport = await api(`/duty/reports?${reportFilters().toString()}`);
      $('#reportRows').innerHTML = selectedReport.map(row => `<tr>
        <td>${escapeHtml(row.schedule_date || row.assigned_date || '—')}</td>
        <td>${escapeHtml(row.location_code || '—')}</td>
        <td>${escapeHtml(row.guard_name || row.reliever_name || row.guard_id || row.reliever_id || '—')}</td>
        <td>${escapeHtml(row.shift_name || '')} ${escapeHtml(row.start_time || '')}${row.end_time ? `–${escapeHtml(row.end_time)}` : ''}</td>
        <td>${escapeHtml(row.duty_status || row.replacement_reason || '—')}</td>
      </tr>`).join('') || '<tr><td colspan="5">No report data found.</td></tr>';
    } catch (error) { showMessage(error.message, true); }
  });

  async function exportReport(format) {
    try {
      const params = reportFilters();
      params.set('format', format);
      const response = await fetch(`${API}/duty/reports/export?${params.toString()}`, {
        headers: { Authorization: `Bearer ${user.auth_token || ''}`, 'x-staff-id': user.staff_id, 'x-role': role }
      });
      if (!response.ok) {
        const result = await response.json();
        throw new Error(result.error || 'Export failed');
      }
      const blob = await response.blob();
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = format === 'pdf' ? 'duty-report.pdf' : (format === 'xlsx' ? 'duty-report.xlsx' : 'duty-report.csv');
      link.click(); URL.revokeObjectURL(link.href);
    } catch (error) { showMessage(error.message, true); }
  }
  $('#exportExcel').addEventListener('click', () => exportReport('xlsx'));
  $('#exportPdf').addEventListener('click', () => exportReport('pdf'));

  const section = new URLSearchParams(location.search).get('section');
  if (section) document.querySelector(`.duty-tabs button[data-tab="${CSS.escape(section)}"]`)?.click();
  loadMeta().catch(error => showMessage(error.message, true));
})();
