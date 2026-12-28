/* The Store copy's data folder, worked out from where the package is installed.
     node scripts/store-data-check.mjs */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { storeDataDir } = createRequire(import.meta.url)('../src/main/store-data.js');
const local = 'C:\\Users\\ann\\AppData\\Local';
assert.equal(
  storeDataDir('C:\\Program Files\\WindowsApps\\Conn.Test_0.33.0.0_x64__py4txh3vktpn6\\app\\conn.exe', local),
  'C:\\Users\\ann\\AppData\\Local\\Packages\\Conn.Test_py4txh3vktpn6\\LocalCache\\Roaming\\conn',
);
assert.equal(storeDataDir('C:\\Users\\ann\\AppData\\Local\\Programs\\conn\\conn.exe', local), null, 'an ordinary install');
assert.equal(storeDataDir('C:\\Program Files\\WindowsApps\\Conn.Test_0.33.0.0_x64__py4txh3vktpn6\\app\\conn.exe', ''), null);
console.log('ok store data folder');
