const path = require('path');

if (process.env.NODE_ENV === 'production' || process.env.HOSTINGER_DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH) {
  console.error('Refusing to start the payroll demo in a production/hosted environment.');
  process.exit(1);
}

process.env.DB_DIR = path.join(__dirname, 'data', 'payroll-demo');
require('./server.js');
