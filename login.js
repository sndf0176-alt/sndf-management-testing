// SNDF MANAGEMENT | Login handler
// Handles JSON and non-JSON responses safely, with a useful deployment error.
const roleSelect = document.getElementById('loginRole');
const roleParam = new URLSearchParams(location.search).get('role');
const mobileNavToggle = document.querySelector('.mobile-toggle');
const siteNav = document.querySelector('.site-nav');
const passwordInput = document.getElementById('password');
const togglePassword = document.getElementById('togglePassword');

mobileNavToggle?.addEventListener('click', () => {
  const expanded = siteNav.classList.toggle('open');
  mobileNavToggle.setAttribute('aria-expanded', String(expanded));
});

siteNav?.querySelectorAll('.site-links a').forEach(link => {
  link.addEventListener('click', () => {
    siteNav.classList.remove('open');
    mobileNavToggle?.setAttribute('aria-expanded', 'false');
  });
});

togglePassword?.addEventListener('click', () => {
  const isVisible = passwordInput.type === 'text';
  passwordInput.type = isVisible ? 'password' : 'text';
  togglePassword.textContent = isVisible ? 'Show' : 'Hide';
  togglePassword.setAttribute('aria-label', isVisible ? 'Show password' : 'Hide password');
  togglePassword.setAttribute('aria-pressed', String(!isVisible));
});

if (roleSelect && ['master_admin','admin','field_officer','officer','supervisor','guard'].includes(roleParam)) {
  roleSelect.value = roleParam;
}

const loginForm = document.getElementById('loginForm');
if (loginForm) {
  loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const msg = document.getElementById('loginMsg');
    const button = loginForm.querySelector('button[type="submit"]');
    const staffInput = document.getElementById('staff_id');

    msg.textContent = 'Checking login...';
    msg.className = 'login-msg';
    if (button) button.disabled = true;

    try {
      const response = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify({
          staff_id: staffInput.value.trim(),
          password: passwordInput.value,
          role: roleSelect.value
        })
      });

      const raw = await response.text();
      let data;
      try {
        data = raw ? JSON.parse(raw) : null;
      } catch (_) {
        throw new Error(
          `Server returned a non-JSON response (HTTP ${response.status}). ` +
          'The Node.js backend may not be running. On Render, deploy this project as a Web Service, not a Static Site.'
        );
      }

      if (!data) {
        throw new Error(
          `The server returned an empty response (HTTP ${response.status}). ` +
          'Check that the Render Node.js Web Service is running.'
        );
      }

      if (!response.ok) throw new Error(data.error || `Login failed (HTTP ${response.status}).`);
      if (!data.user || !data.redirect || typeof data.token !== 'string' || !data.token.includes('.')) {
        throw new Error('Login response is incomplete: signed token missing. Please check the backend deployment.');
      }

      data.user.auth_token = data.token;
      data.user.token = data.token; // compatibility for pages using the older token property
      sessionStorage.setItem('sndfUser', JSON.stringify(data.user));
      location.href = data.redirect;
    } catch (error) {
      msg.textContent = error.message || 'Unable to connect to the SNDF server.';
      msg.className = 'login-msg error';
    } finally {
      if (button) button.disabled = false;
    }
  });
}
