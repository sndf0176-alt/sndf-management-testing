const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const sqlite3 = require('sqlite3').verbose();
const bcrypt = require('bcryptjs');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sndf-duty-access-'));
const dbPath = path.join(dataDir, 'sndf.db');
const dbRun = (db, sql, args = []) => new Promise((resolve, reject) => {
  db.run(sql, args, error => error ? reject(error) : resolve());
});
const getAvailablePort = () => new Promise((resolve, reject) => {
  const listener = net.createServer();
  listener.once('error', reject);
  listener.listen(0, '127.0.0.1', () => {
    const port = listener.address().port;
    listener.close(error => error ? reject(error) : resolve(port));
  });
});

async function main() {
  const port = await getAvailablePort();
  let server;
  try {
    server = spawn(process.execPath, ['server.js'], {
      cwd: __dirname,
      env: {
        ...process.env,
        DB_DIR: dataDir,
        PORT: String(port),
        NODE_ENV: 'development',
        ADMIN_PASSWORD: 'Test-Admin-Password-123!'
      },
      stdio: 'ignore'
    });

    let ready = false;
    for (let attempt = 0; attempt < 60; attempt++) {
      try {
        if ((await fetch(`http://127.0.0.1:${port}/api/health`)).ok) {
          ready = true;
          break;
        }
      } catch {}
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    assert.equal(ready, true, 'isolated backend starts');

    const db = new sqlite3.Database(dbPath);
    const password = await bcrypt.hash('test-password-123', 10);
    await dbRun(db, `INSERT INTO staff(role,name,staff_id,password,post,salary,location_code,parent_id,status)
      VALUES('supervisor','Supervisor','SUP-TEST',?,'Supervisor',0,'LOC-TEST','FO-TEST','active'),
      ('guard','Guard','G-TEST',?,'Guard',0,'LOC-TEST','SUP-TEST','active')`, [password, password]);
    await new Promise((resolve, reject) => db.close(error => error ? reject(error) : resolve()));

    async function request(route, token, method = 'GET', body) {
      const response = await fetch(`http://127.0.0.1:${port}${route}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        ...(body && !['GET', 'HEAD'].includes(method) ? { body: JSON.stringify(body) } : {})
      });
      return response.status;
    }

    async function login(staffId, role) {
      const response = await fetch(`http://127.0.0.1:${port}/api/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ staff_id: staffId, role, password: 'test-password-123' })
      });
      assert.equal(response.status, 200, `login for ${staffId}`);
      return (await response.json()).token;
    }

    const supervisor = await login('SUP-TEST', 'supervisor');
    const guard = await login('G-TEST', 'guard');
    const schedulerRoutes = [
      ['GET', '/api/duty/meta'],
      ['GET', '/api/duty/guard-assignments'],
      ['GET', '/api/duty/schedules'],
      ['POST', '/api/duty/schedules'],
      ['PUT', '/api/duty/schedules/1'],
      ['PATCH', '/api/duty/schedules/1/status'],
      ['GET', '/api/duty/shifts'],
      ['GET', '/api/duty/reports'],
      ['GET', '/api/duty/reports/export']
    ];

    for (const [method, route] of schedulerRoutes) {
      assert.equal(await request(route, supervisor, method, {}), 403,
        `Supervisor is denied ${method} ${route}`);
      assert.equal(await request(route, guard, method, {}), 403,
        `Guard is denied ${method} ${route}`);
    }
    console.log('Duty scheduler access tests passed');
  } finally {
    if (server && server.exitCode === null && server.signalCode === null) {
      await new Promise(resolve => {
        server.once('exit', resolve);
        server.kill();
      });
    }
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
