// SNDF MANAGEMENT | Login handler
// Handles JSON and non-JSON responses safely, with a useful deployment error.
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

if (togglePassword && passwordInput) togglePassword.addEventListener('click', () => {
  const isVisible = passwordInput.type === 'text';
  passwordInput.type = isVisible ? 'password' : 'text';
  togglePassword.textContent = isVisible ? 'Show' : 'Hide';
  togglePassword.setAttribute('aria-label', isVisible ? 'Show password' : 'Hide password');
  togglePassword.setAttribute('aria-pressed', String(!isVisible));
});

const loginForm = document.getElementById('loginForm');
if (new URLSearchParams(location.search).get('shift') === 'completed') {
  const notice = document.getElementById('loginMsg');
  if (notice) {
    notice.textContent = 'Your shift has ended. You have been logged out.';
    notice.className = 'login-msg';
  }
}
if (loginForm) {
  loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const msg = document.getElementById('loginMsg');
    const button = loginForm.querySelector('button[type="submit"]');
    const staffInput = document.getElementById('staff_id');

    if (!msg || !staffInput || !passwordInput) {
      if (msg) {
        msg.textContent = 'Login form is incomplete. Refresh the page or update login.html and login.js together.';
        msg.className = 'login-msg error';
      }
      return;
    }

    msg.textContent = 'Checking login...';
    msg.className = 'login-msg';
    if (button) button.disabled = true;

    try {
      const response = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify({
          staff_id: staffInput.value.trim(),
          password: passwordInput.value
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

      // Accept the token field names used by different SNDF backend builds.
      // Do not require JWT dots: a valid backend token may be an opaque string.
      const userData = data.user || data.staff || data.data?.user;
      const authToken = data.token || data.auth_token || data.access_token ||
        data.accessToken || userData?.auth_token || userData?.token;

      if (!userData || typeof userData !== 'object') {
        throw new Error(data.error || 'Login response did not contain employee details.');
      }
      if (typeof authToken !== 'string' || !authToken.trim()) {
        throw new Error('Login response did not contain an authentication token. Backend /api/login response needs checking.');
      }

      const userRole = String(userData.role || '').toLowerCase();
      const roleRedirects = {
        master_admin: 'admin.html',
        admin: 'admin.html',
        field_officer: 'field-officer.html',
        officer: 'officer.html',
        supervisor: 'supervisor.html',
        guard: 'guard.html'
      };
      const redirect = data.redirect || roleRedirects[userRole];
      if (!redirect) throw new Error(`Unknown employee role in login response: ${userRole || 'missing'}.`);

      // Only allow same-site dashboard paths returned by the backend / role map.
      const target = new URL(redirect, window.location.origin);
      if (target.origin !== window.location.origin) {
        throw new Error('Invalid login redirect received from server.');
      }

      userData.auth_token = authToken;
      userData.token = authToken; // compatibility for pages using the older token property
      const serializedUser = JSON.stringify(userData);
      localStorage.setItem('sndfUser', serializedUser);
      sessionStorage.setItem('sndfUser', serializedUser);
      location.href = target.href;
    } catch (error) {
      msg.textContent = error.message || 'Unable to connect to the SNDF server.';
      msg.className = 'login-msg error';
    } finally {
      if (button) button.disabled = false;
    }
  });
}
