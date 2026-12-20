
(() => {
  let user;

  try {
    user = JSON.parse(sessionStorage.getItem('sndfUser') || 'null');
  } catch (_) {
    user = null;
  }

  if (!user || !user.staff_id || !user.role) {
    location.replace('login.html');
    return;
  }

  const isAdmin = ['admin', 'master_admin'].includes(user.role);
  const $ = selector => document.querySelector(selector);

  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[char]));

  const money = value =>
    `₹${Number(value || 0).toLocaleString('en-IN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    })}`;

  const currentPeriod = () => new Date().toISOString().slice(0, 7);

  const labelRole = role => ({
    field_officer: 'Field Officer',
    officer: 'Officer',
    supervisor: 'Supervisor',
    guard: 'Guard',
    admin: 'Admin',
    master_admin: 'Master Admin'
  }[role] || role || '—');

  const dashboardPath = {
    admin: 'admin.html',
    master_admin: 'admin.html',
    field_officer: 'field-officer.html',
    officer: 'officer.html',
    supervisor: 'supervisor.html',
    guard: 'guard.html'
  }[user.role] || 'login.html';

  $('#payslipBackLink').href = dashboardPath;

  async function api(endpoint) {
    const response = await fetch(`/api${endpoint}`, {
      headers: {
        'Authorization': `Bearer ${user.auth_token || ''}`,
        'x-staff-id': user.staff_id,
        'x-role': user.role
      }
    });

    const raw = await response.text();
    let data;

    try {
      data = raw ? JSON.parse(raw) : {};
    } catch (_) {
      throw new Error(`Unexpected server response (HTTP ${response.status})`);
    }

    if (!response.ok) {
      throw new Error(data.error || `Request failed (HTTP ${response.status})`);
    }

    return data;
  }

  function showMessage(message, isError = false) {
    const element = $('#payslipMessage');
    if (!element) return;

    element.textContent = message;
    element.classList.toggle('is-error', isError);
  }

  function selectedPeriod() {
    return isAdmin
      ? $('#payslipPeriod').value
      : $('#payslipSelfPeriod').value;
  }

  function periodQuery(period, staffId = '', locationCode = '') {
    const [year, month] = period.split('-');
    const params = new URLSearchParams({ month, year });

    if (staffId) params.set('staff_id', staffId);
    if (locationCode) params.set('location_code', locationCode);

    return params.toString();
  }

  /* Show or hide all salary slip export buttons. */
  function setExportButtons(visible) {
    [
      '#downloadPayslipButton',
      '#savePayslipButton',
      '#printPayslipButton'
    ].forEach(selector => {
      const button = $(selector);
      if (button) button.hidden = !visible;
    });
  }

  /* Generate a clean PDF filename. */
  function getPdfFilename() {
    const staffId = ($('#slipStaffId')?.textContent || 'Employee').trim();
    const period = ($('#slipPeriodLabel')?.textContent || 'Salary').trim();

    const safe = value => value.replace(/[^a-zA-Z0-9_-]/g, '_');

    return `SNDF-Salary-Slip-${safe(staffId)}-${safe(period)}.pdf`;
  }

  /* Check whether the salary slip is ready for export. */
  function getSlipCard() {
    const panel = $('#payslipPanel');
    const card = $('#payslipCard');

    if (!panel || panel.hidden || !card) {
      throw new Error('Please load a salary slip first.');
    }

    return card;
  }

  /* Create PDF using html2pdf library. */
  async function createPdfBlob() {
    const card = getSlipCard();

    if (typeof window.html2pdf !== 'function') {
      throw new Error('PDF library not loaded. Please refresh the page and try again.');
    }

    const options = {
      margin: [8, 8, 8, 8],
      filename: getPdfFilename(),
      image: {
        type: 'jpeg',
        quality: 0.98
      },
      html2canvas: {
        scale: 2,
        useCORS: true,
        backgroundColor: '#ffffff',
        scrollY: 0
      },
      jsPDF: {
        unit: 'mm',
        format: 'a4',
        orientation: 'portrait'
      },
      pagebreak: {
        mode: ['css', 'legacy']
      }
    };

    const blob = await window.html2pdf()
      .set(options)
      .from(card)
      .outputPdf('blob');

    return blob;
  }

  /* Download salary slip directly as a PDF file. */
  async function downloadPayslip() {
    try {
      const button = $('#downloadPayslipButton');
      if (button) button.disabled = true;

      showMessage('Creating salary slip PDF...');

      const blob = await createPdfBlob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');

      link.href = url;
      link.download = getPdfFilename();

      document.body.appendChild(link);
      link.click();
      link.remove();

      setTimeout(() => URL.revokeObjectURL(url), 30000);

      showMessage('Salary slip PDF download started.');
    } catch (error) {
      showMessage(error.message, true);
    } finally {
      const button = $('#downloadPayslipButton');
      if (button) button.disabled = false;
    }
  }

  /* Save or share the generated PDF on supported devices. */
  async function savePayslip() {
    try {
      const button = $('#savePayslipButton');
      if (button) button.disabled = true;

      showMessage('Preparing salary slip PDF...');

      const blob = await createPdfBlob();
      const file = new File([blob], getPdfFilename(), {
        type: 'application/pdf'
      });

      if (
        navigator.share &&
        navigator.canShare &&
        navigator.canShare({ files: [file] })
      ) {
        await navigator.share({
          files: [file],
          title: 'SNDF Salary Slip',
          text: 'Salary slip PDF'
        });

        showMessage('Salary slip sharing opened.');
      } else {
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');

        link.href = url;
        link.download = getPdfFilename();

        document.body.appendChild(link);
        link.click();
        link.remove();

        setTimeout(() => URL.revokeObjectURL(url), 30000);

        showMessage('PDF save/download started.');
      }
    } catch (error) {
      if (error.name === 'AbortError') {
        showMessage('PDF sharing cancelled.');
      } else {
        showMessage(error.message, true);
      }
    } finally {
      const button = $('#savePayslipButton');
      if (button) button.disabled = false;
    }
  }

  /* Open the browser print dialog separately. */
  function printPayslip() {
    try {
      getSlipCard();
      window.print();
    } catch (error) {
      showMessage(error.message, true);
    }
  }

  function fillSlip(row, payments, period) {
    const [year, month] = period.split('-').map(Number);

    const set = (selector, value) => {
      const element = $(selector);
      if (element) element.textContent = value;
    };

    const status = String(row.payment_status || 'PENDING').toUpperCase();

    set(
      '#slipPeriodLabel',
      new Date(year, month - 1, 1).toLocaleDateString('en-IN', {
        month: 'long',
        year: 'numeric'
      })
    );

    set('#slipEmployeeName', row.name || '—');
    set('#slipStaffId', row.staff_id || '—');
    set('#slipDesignation', row.post || labelRole(row.role));

    set(
      '#slipLocation',
      [row.location_code, row.location_name].filter(Boolean).join(' — ') || '—'
    );

    set('#slipCalendarDays', new Date(year, month, 0).getDate());
    set('#slipMarkedDays', Number(row.attendance_marked_days || 0));

    set(
      '#slipDutyDays',
      Number(row.duty_days || 0).toLocaleString('en-IN', {
        maximumFractionDigits: 1
      })
    );

    set('#slipHalfDays', Number(row.half_day_count || 0));
    set('#slipAbsentDays', Number(row.absent_days || 0));
    set('#slipLeaveDays', Number(row.leave_days || 0));

    set('#slipSalary', money(row.salary));
    set('#slipBasic', money(row.basic_salary));
    set('#slipDA', money(row.da_vda));
    set('#slipHRA', money(row.hra));
    set('#slipConveyance', money(row.conveyance_allowance));
    set('#slipWashing', money(row.washing_allowance));
    set('#slipBonusLeave', money(row.bonus_leave_wages));
    set('#slipDailyRate', money(row.daily_rate));
    set('#slipWeeklyOffDays', Number(row.weekly_off_worked_days || 0));
    set('#slipWeeklyOffOT', money(row.weekly_off_ot));
    set('#slipGross', money(row.gross_with_ot));

    set('#slipPF', money(row.employee_pf));
    set('#slipESIC', money(row.employee_esic));
    set('#slipPT', money(row.professional_tax));
    set('#slipEmployerPF', money(row.employer_pf));
    set('#slipEmployerESIC', money(row.employer_esic));
    set('#slipFine', money(row.fine));
    set('#slipAdvance', money(row.advance));
    set('#slipDeductions', money(row.total_deductions));

    set('#slipNetPayable', money(row.net_payable));
    set('#slipPaid', money(row.paid));
    set('#slipRemaining', money(row.remaining));

    const statusElement = $('#slipStatus');

    if (statusElement) {
      statusElement.textContent = status;
      statusElement.className = `payslip-status status-${status.toLowerCase()}`;
    }

    const paymentBody = $('#slipPaymentRows');

    if (paymentBody) {
      paymentBody.innerHTML = payments.length
        ? payments.map(payment => `<tr>
            <td>${escapeHtml(
              payment.paid_at
                ? new Date(payment.paid_at).toLocaleDateString('en-IN')
                : '—'
            )}</td>
            <td>${money(payment.amount)}</td>
            <td>${escapeHtml(payment.paid_by || '—')}</td>
            <td>${escapeHtml(payment.note || '—')}</td>
          </tr>`).join('')
        : '<tr><td colspan="4" class="payslip-empty">No payments recorded for this month.</td></tr>';
    }

    $('#payslipPanel').hidden = false;
    setExportButtons(true);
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
          <td>${escapeHtml(
            [row.location_code, row.location_name].filter(Boolean).join(' — ') || '—'
          )}</td>
          <td>${money(row.net_payable)}</td>
          <td>${money(row.paid)}</td>
          <td>${money(row.remaining)}</td>
          <td>
            <span class="account-status status-${String(row.payment_status || 'PENDING').toLowerCase()}">
              ${escapeHtml(row.payment_status || 'PENDING')}
            </span>
          </td>
          <td>
            <button class="action primary-action" type="button"
              data-view-payslip="${escapeHtml(row.staff_id)}">
              View slip
            </button>
          </td>
        </tr>`).join('')
      : '<tr><td colspan="9" class="payslip-empty">No active salary records match these filters.</td></tr>';

    body.querySelectorAll('[data-view-payslip]').forEach(button => {
      button.addEventListener('click', () => {
        loadSlip(button.dataset.viewPayslip, period)
          .catch(error => showMessage(error.message, true));
      });
    });
  }

  async function loadSlip(staffId, period) {
    $('#payslipPanel').hidden = true;
    setExportButtons(false);

    showMessage(`Loading payslip for ${staffId}…`);

    const [year, month] = period.split('-');

    const rows = await api(
      `/account/payslip?${periodQuery(period, staffId)}`
    );

    const row = rows.find(item => item.staff_id === staffId);

    if (!row) {
      throw new Error('No payslip found for this employee and month');
    }

    const payments = await api(
      `/payments?${new URLSearchParams({ staff_id: staffId, month, year })}`
    );

    fillSlip(row, payments, period);

    $('#payslipPanel').scrollIntoView({
      behavior: 'smooth',
      block: 'start'
    });

    showMessage(`Payslip loaded for ${row.staff_id} — ${period}.`);
  }

  async function loadMySlip() {
    const period = selectedPeriod();

    if (!/^\d{4}-\d{2}$/.test(period)) {
      return showMessage('Select a valid salary month.', true);
    }

    $('#payslipPanel').hidden = true;
    setExportButtons(false);

    showMessage('Loading your payslip…');

    try {
      const rows = await api(
        `/account/payslip?${periodQuery(period)}`
      );

      if (!rows.length) {
        throw new Error('No payslip is available for this month.');
      }

      const [year, month] = period.split('-');

      const payments = await api(
        `/payments?${new URLSearchParams({ month, year })}`
      );

      fillSlip(rows[0], payments, period);

      showMessage(`Your payslip is ready for ${period}.`);
    } catch (error) {
      showMessage(error.message, true);
    }
  }

  async function loadAdminFilters() {
    try {
      const [staff, locations] = await Promise.all([
        api('/staff'),
        api('/locations')
      ]);

      $('#payslipStaffOptions').innerHTML = staff
        .filter(person =>
          person.staff_id &&
          !['admin', 'master_admin'].includes(person.role)
        )
        .map(person => `
          <option value="${escapeHtml(person.staff_id)}">
            ${escapeHtml(person.name || '')}
          </option>
        `).join('');

      $('#payslipLocation').innerHTML += locations
        .filter(location => location.active !== 0)
        .map(location => `
          <option value="${escapeHtml(location.code)}">
            ${escapeHtml(location.code)} — ${escapeHtml(location.name || '')}
          </option>
        `).join('');
    } catch (error) {
      showMessage(error.message, true);
    }
  }

  async function searchAdminSlips() {
    const period = selectedPeriod();
    const staffId = $('#payslipStaffId').value.trim();
    const locationCode = $('#payslipLocation').value;

    if (!/^\d{4}-\d{2}$/.test(period)) {
      return showMessage('Select a valid salary month.', true);
    }

    if (!staffId && !locationCode) {
      return showMessage('Enter a Staff ID or select a location.', true);
    }

    $('#payslipPanel').hidden = true;
    setExportButtons(false);

    showMessage('Searching salary records…');

    try {
      const rows = await api(
        `/account/payslip?${periodQuery(period, staffId, locationCode)}`
      );

      renderResults(rows, period);

      showMessage(
        `${rows.length} salary record${rows.length === 1 ? '' : 's'} found for ${period}.`
      );
    } catch (error) {
      $('#payslipResultsPanel').hidden = true;
      showMessage(error.message, true);
    }
  }

  function setup() {
    const period =
      new URLSearchParams(location.search).get('period') || currentPeriod();

    setExportButtons(false);

    /* Connect the three separate export buttons. */
    $('#downloadPayslipButton')?.addEventListener('click', downloadPayslip);
    $('#savePayslipButton')?.addEventListener('click', savePayslip);
    $('#printPayslipButton')?.addEventListener('click', printPayslip);

    if (isAdmin) {
      $('#payslipAdminFilters').hidden = false;
      $('#payslipPeriod').value = period;

      loadAdminFilters();

      $('#searchPayslipsButton').addEventListener(
        'click',
        searchAdminSlips
      );

      $('#clearPayslipFilters').addEventListener('click', () => {
        $('#payslipPeriod').value = currentPeriod();
        $('#payslipStaffId').value = '';
        $('#payslipLocation').value = '';

        $('#payslipResultsPanel').hidden = true;
        $('#payslipPanel').hidden = true;

        setExportButtons(false);

        showMessage('Search by Staff ID or location to view salary slips.');
      });

      $('#payslipStaffId').addEventListener('keydown', event => {
        if (event.key === 'Enter') {
          searchAdminSlips();
        }
      });

      showMessage('Search by Staff ID or location to view salary slips.');
    } else {
      $('#payslipSelfFilters').hidden = false;
      $('#payslipSelfPeriod').value = period;

      $('#loadMyPayslipButton').addEventListener('click', loadMySlip);

      loadMySlip();
    }
  }

  setup();
})();
