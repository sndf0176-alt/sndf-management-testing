(() => {
  const user = window.SNDFSession?.restore() || null;
  if (!user || !user.staff_id || !user.role) {
    location.replace('login.html');
    return;
  }

  const isAdmin = ['admin', 'master_admin'].includes(user.role);
  const $ = selector => document.querySelector(selector);
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[char]));
  const money = value => `₹${Number(value || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const currentPeriod = () => new Date().toISOString().slice(0, 7);
  let currentSlipStaffId = '';
  const labelRole = role => ({
    field_officer: 'Field Officer', officer: 'Officer', supervisor: 'Supervisor',
    guard: 'Guard', admin: 'Admin', master_admin: 'Master Admin'
  }[role] || role || '—');
  const dashboardPath = {
    admin: 'admin.html', master_admin: 'admin.html', field_officer: 'field-officer.html',
    officer: 'officer.html', supervisor: 'supervisor.html', guard: 'guard.html'
  }[user.role] || 'login.html';
  $('#payslipBackLink').href = dashboardPath;

  async function api(endpoint) {
    const response = await fetch(`/api${endpoint}`, {
      headers: { 'Authorization': `Bearer ${user.auth_token || ''}`, 'x-staff-id': user.staff_id, 'x-role': user.role }
    });
    const raw = await response.text();
    let data;
    try {
      data = raw ? JSON.parse(raw) : {};
    } catch (_) {
      throw new Error(`Unexpected server response (HTTP ${response.status})`);
    }
    if (!response.ok) {
      if (response.status === 401) window.SNDFSession?.expire();
      throw new Error(`${endpoint} failed (HTTP ${response.status}): ${data.error || response.statusText || 'Request failed'}`);
    }
    return data;
  }

  function showMessage(message, isError = false) {
    const element = $('#payslipMessage');
    element.textContent = message;
    element.classList.toggle('is-error', isError);
  }

  function selectedPeriod() {
    return isAdmin ? $('#payslipPeriod').value : $('#payslipSelfPeriod').value;
  }

  function periodQuery(period, staffId = '', locationCode = '') {
    const [year, month] = period.split('-');
    const params = new URLSearchParams({ month, year });
    if (staffId) params.set('staff_id', staffId);
    if (locationCode) params.set('location_code', locationCode);
    return params.toString();
  }

  function fillSlip(row, payments, period) {
    const [year, month] = period.split('-').map(Number);
    const set = (selector, value) => { $(selector).textContent = value; };
    const status = String(row.payment_status || 'PENDING').toUpperCase();
    set('#slipPeriodLabel', new Date(year, month - 1, 1).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }));
    set('#slipEmployeeName', row.name || '—');
    set('#slipStaffId', row.staff_id || '—');
    set('#slipDesignation', row.post || labelRole(row.role));
    set('#slipLocation', [row.location_code, row.location_name].filter(Boolean).join(' — ') || '—');
    set('#slipCalendarDays', new Date(year, month, 0).getDate());
    set('#slipMarkedDays', Number(row.attendance_marked_days || 0));
    set('#slipPresentDays', Number(row.present_days || 0));
    set('#slipDutyDays', Number(row.duty_days || 0).toLocaleString('en-IN', { maximumFractionDigits: 1 }));
    set('#slipBaseDays', Number(row.base_days || 0));
    set('#slipBonusEligibility', row.zero_leave_bonus_eligible ? 'Yes' : 'No');
    set('#slipZeroLeaveBonusDays', Number(row.zero_leave_bonus_days || 0));
    set('#slipHalfDays', Number(row.half_day_count || 0));
    set('#slipAbsentDays', Number(row.absent_days || 0));
    set('#slipLeaveDays', Number(row.leave_days || 0));
    set('#slipSalary', money(row.salary));
    set('#slipFullAttendanceBonus', money(row.zero_leave_bonus));
    set('#slipBasic', money(row.basic_salary));
    set('#slipDA', money(row.da_vda));
    set('#slipHRA', money(row.hra));
    set('#slipConveyance', money(row.conveyance_allowance));
    set('#slipWashing', money(row.washing_allowance));
    set('#slipBonusLeave', money(row.bonus_leave_wages));
    set('#slipDailyRate', money(row.daily_rate));
    set('#slipWeeklyOffDays', Number(row.weekly_off_worked_days||0));
    set('#slipWeeklyOffOT', money(row.weekly_off_ot));
    set('#slipGross', money(row.gross_with_ot));
    set('#slipPF', money(row.employee_pf));
    set('#slipESIC', money(row.employee_esic));
    set('#slipPT', money(row.professional_tax));
    set('#slipEmployerPF', money(row.employer_pf));
    set('#slipEmployerESIC', money(row.employer_esic));
    set('#slipFine', money(row.fine));
    set('#slipAdvance', money(row.advance));
    set('#slipOtherDeductions', money(row.other_deductions));
    set('#slipDeductions', money(row.total_deductions));
    set('#slipNetPayable', money(row.net_payable));
    set('#slipPaid', money(row.paid));
    set('#slipRemaining', money(row.remaining));
    const statusElement = $('#slipStatus');
    statusElement.textContent = status;
    statusElement.className = `payslip-status status-${status.toLowerCase()}`;
    currentSlipStaffId = row.staff_id;

    const paymentBody = $('#slipPaymentRows');
    $('#slipPaymentHistory').hidden = payments.length === 0;
    paymentBody.innerHTML = payments.length
      ? payments.map(payment => `<tr>
          <td>${escapeHtml(payment.paid_at ? new Date(payment.paid_at).toLocaleDateString('en-IN') : '—')}</td>
          <td>${money(payment.amount)}</td>
          <td>${escapeHtml(payment.paid_by || '—')}</td>
          <td>${escapeHtml(payment.note || '—')}</td>
        </tr>`).join('')
      : '<tr><td colspan="4" class="payslip-empty">No payments recorded for this month.</td></tr>';
    $('#payslipPanel').hidden = false;
    $('#printPayslipButton').hidden = false;
    $('#downloadPayslipPdfButton').hidden = false;
  }

  function renderResults(rows, period) {
    const panel = $('#payslipResultsPanel');
    const body = $('#payslipResultsRows');
    panel.hidden = false;
    body.innerHTML = rows.length
      ? rows.map(row => `<tr>
          <td>${escapeHtml(row.name || '—')}</td>
          <td><strong>${escapeHtml(row.staff_id || '—')}</strong></td>
          <td>${escapeHtml(row.post || labelRole(row.role))}</td>
          <td>${escapeHtml([row.location_code, row.location_name].filter(Boolean).join(' — ') || '—')}</td>
          <td>${money(row.net_payable)}</td>
          <td>${money(row.paid)}</td>
          <td>${money(row.remaining)}</td>
          <td><span class="account-status status-${String(row.payment_status || 'PENDING').toLowerCase()}">${escapeHtml(row.payment_status || 'PENDING')}</span></td>
          <td><button class="action primary-action" type="button" data-view-payslip="${escapeHtml(row.staff_id)}">View slip</button></td>
        </tr>`).join('')
      : '<tr><td colspan="9" class="payslip-empty">No active salary records match these filters.</td></tr>';
    body.querySelectorAll('[data-view-payslip]').forEach(button => {
      button.addEventListener('click', () => {
        loadSlip(button.dataset.viewPayslip, period).catch(error => showMessage(error.message, true));
      });
    });
  }

  async function loadSlip(staffId, period) {
    if (!/^\d{4}-\d{2}$/.test(period)) throw new Error('Select a valid salary month.');
    $('#payslipPanel').hidden = true;
    $('#printPayslipButton').hidden = true;
    $('#downloadPayslipPdfButton').hidden = true;
    showMessage(`Loading payslip for ${staffId}…`);
    const [year, month] = period.split('-');
    const rows = await api(`/account/payslip?${periodQuery(period, staffId)}`);
    const row = rows.find(item => item.staff_id === staffId);
    if (!row) throw new Error('No payslip found for this employee and month');
    const payments = await api(`/payments?${new URLSearchParams({ staff_id: staffId, month, year })}`);
    fillSlip(row, payments, period);
    $('#payslipPanel').scrollIntoView({ behavior: 'smooth', block: 'start' });
    showMessage(`Payslip loaded for ${row.staff_id} — ${period}.`);
  }

  async function loadMySlip() {
    const period = selectedPeriod();
    if (!/^\d{4}-\d{2}$/.test(period)) return showMessage('Select a valid salary month.', true);
    $('#payslipPanel').hidden = true;
    $('#printPayslipButton').hidden = true;
    $('#downloadPayslipPdfButton').hidden = true;
    showMessage('Loading your payslip…');
    try {
      const rows = await api(`/account/payslip?${periodQuery(period)}`);
      if (!rows.length) throw new Error('No payslip is available for this month.');
      const [year, month] = period.split('-');
      const payments = await api(`/payments?${new URLSearchParams({ month, year })}`);
      fillSlip(rows[0], payments, period);
      showMessage(`Your payslip is ready for ${period}.`);
    } catch (error) {
      showMessage(error.message, true);
    }
  }

  async function loadAdminFilters() {
    try {
      const [staff, locations] = await Promise.all([api('/staff'), api('/locations')]);
      $('#payslipStaffOptions').innerHTML = staff
        .filter(person => person.staff_id && !['admin', 'master_admin'].includes(person.role))
        .map(person => `<option value="${escapeHtml(person.staff_id)}">${escapeHtml(person.name || '')}</option>`).join('');
      $('#payslipLocation').innerHTML += locations
        .filter(location => location.active !== 0)
        .map(location => `<option value="${escapeHtml(location.code)}">${escapeHtml(location.code)} — ${escapeHtml(location.name || '')}</option>`).join('');
    } catch (error) {
      showMessage(error.message, true);
    }
  }

  async function searchAdminSlips() {
    const period = selectedPeriod();
    const staffId = $('#payslipStaffId').value.trim();
    const locationCode = $('#payslipLocation').value;
    if (!/^\d{4}-\d{2}$/.test(period)) return showMessage('Select a valid salary month.', true);
    if (!staffId && !locationCode) return showMessage('Enter a Staff ID or select a location.', true);
    $('#payslipPanel').hidden = true;
    $('#printPayslipButton').hidden = true;
    $('#downloadPayslipPdfButton').hidden = true;
    showMessage('Searching salary records…');
    try {
      const rows = await api(`/account/payslip?${periodQuery(period, staffId, locationCode)}`);
      renderResults(rows, period);
      showMessage(`${rows.length} salary record${rows.length === 1 ? '' : 's'} found for ${period}.`);
    } catch (error) {
      $('#payslipResultsPanel').hidden = true;
      showMessage(error.message, true);
    }
  }

  function openPrintDialog() {
    if (typeof window.AndroidPrint?.printPayslip === 'function') {
      window.AndroidPrint.printPayslip();
      showMessage('Print menu opened. Choose Save as PDF or a printer.');
      return;
    }
    window.print();
  }

  async function downloadPayslipPdf() {
    const period = selectedPeriod();
    if (!/^\d{4}-\d{2}$/.test(period) || !currentSlipStaffId) {
      return showMessage('Load a salary slip before downloading its PDF.', true);
    }
    const query = periodQuery(period, isAdmin ? currentSlipStaffId : '');
    try {
      const response = await fetch(`/api/account/payslip/pdf?${query}`, {
        headers: { 'Authorization': `Bearer ${user.auth_token || ''}`, 'x-staff-id': user.staff_id, 'x-role': user.role }
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        if (response.status === 401) window.SNDFSession?.expire();
        throw new Error(data.error || `PDF download failed (HTTP ${response.status})`);
      }
      const blob = await response.blob();
      if (!blob.size || blob.type !== 'application/pdf') throw new Error('The server returned an invalid salary slip PDF.');
      const filename = response.headers.get('Content-Disposition')?.match(/filename="([^"]+)"/i)?.[1]
        || `sndf-salary-slip-${currentSlipStaffId}-${period}.pdf`;
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      showMessage(`Salary slip PDF downloaded for ${currentSlipStaffId} — ${period}.`);
    } catch (error) {
      showMessage(error.message, true);
    }
  }

  function setup() {
    const params = new URLSearchParams(location.search);
    const period = params.get('period') || currentPeriod();
    if (isAdmin) {
      $('#payslipAdminFilters').hidden = false;
      $('#payslipPeriod').value = period;
      const staffId = params.get('staff_id') || '';
      if (staffId) $('#payslipStaffId').value = staffId;
      loadAdminFilters();
      $('#searchPayslipsButton').addEventListener('click', searchAdminSlips);
      $('#clearPayslipFilters').addEventListener('click', () => {
        $('#payslipPeriod').value = currentPeriod();
        $('#payslipStaffId').value = '';
        $('#payslipLocation').value = '';
        $('#payslipResultsPanel').hidden = true;
        $('#payslipPanel').hidden = true;
        $('#printPayslipButton').hidden = true;
        $('#downloadPayslipPdfButton').hidden = true;
        showMessage('Search by Staff ID or location to view salary slips.');
      });
      $('#payslipStaffId').addEventListener('keydown', event => {
        if (event.key === 'Enter') searchAdminSlips();
      });
      showMessage('Search by Staff ID or location to view salary slips.');
      if (staffId) {
        loadSlip(staffId, period).then(() => {
          if (params.get('print') === '1') window.setTimeout(openPrintDialog, 150);
          if (params.get('pdf') === '1') downloadPayslipPdf();
        }).catch(error => showMessage(error.message, true));
      }
    } else {
      $('#payslipSelfFilters').hidden = false;
      $('#payslipSelfPeriod').value = period;
      $('#loadMyPayslipButton').addEventListener('click', loadMySlip);
      loadMySlip();
    }
    $('#printPayslipButton').addEventListener('click', openPrintDialog);
    $('#downloadPayslipPdfButton').addEventListener('click', downloadPayslipPdf);
  }

  setup();
})();
