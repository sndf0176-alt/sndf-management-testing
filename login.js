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
      if (!data.user || !data.redirect || typeof data.token !== 'string' || !data.token.includes('.')) {
        throw new Error('Login response is incomplete: signed token missing. Please check the backend deployment.');
      }

      data.user.auth_token = data.token;
      data.user.token = data.token; // compatibility for pages using the older token property
      const serializedUser = JSON.stringify(data.user);
      localStorage.setItem('sndfUser', serializedUser);
      sessionStorage.setItem('sndfUser', serializedUser);
      location.href = data.redirect;
    } catch (error) {
      msg.textContent = error.message || 'Unable to connect to the SNDF server.';
      msg.className = 'login-msg error';
    } finally {
      if (button) button.disabled = false;
    }
  });
}
