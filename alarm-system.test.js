const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sndf-retired-alarm-'));

function getAvailablePort() {
  return new Promise((resolve, reject) => {
    const listener = net.createServer();
    listener.once('error', reject);
    listener.listen(0, '127.0.0.1', () => {
      const port = listener.address().port;
      listener.close(error => error ? reject(error) : resolve(port));
    });
  });
}

async function startServer(port) {
  const child = spawn(process.execPath, ['server.js'], {
    cwd: __dirname,
    env: {
      ...process.env,
      DB_DIR: dataDir,
      PORT: String(port),
      NODE_ENV: 'development',
      ADMIN_PASSWORD: 'Alarm-Retirement-Test-123!'
    },
    stdio: 'ignore'
  });
  for (let attempt = 0; attempt < 80; attempt++) {
    try {
      if ((await fetch(`http://127.0.0.1:${port}/api/health`)).ok) return child;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  child.kill();
  throw new Error('Server did not start');
}

async function stopServer(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise(resolve => child.once('exit', resolve));
  child.kill();
  await exited;
}

async function main() {
  const port = await getAvailablePort();
  let server;
  try {
    server = await startServer(port);
    const login = await fetch(`http://127.0.0.1:${port}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        staff_id: 'adi123',
        role: 'master_admin',
        password: 'Alarm-Retirement-Test-123!'
      })
    });
    assert.equal(login.status, 200);
    const loginData = await login.json();
    assert.equal(loginData.user.staff_id, 'adi123');
    assert.equal(loginData.user.role, 'master_admin');
    assert.equal(loginData.redirect, 'admin.html');
    assert.match(loginData.token, /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    const token = loginData.token;

    for (const route of [
      '/api/point-alarm-management/overview',
      '/api/point-alarm-management/locations',
      '/api/point-alarm-management/tasks/mine',
      '/api/alarm-management/settings',
      '/api/alarm-tasks/mine'
    ]) {
      const response = await fetch(`http://127.0.0.1:${port}${route}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      assert.equal(response.status, 410, `${route} should be retired`);
    }
    console.log('Legacy scheduled alarm routes are retired.');
  } finally {
    if (server) await stopServer(server);
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
