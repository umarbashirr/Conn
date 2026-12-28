/* Conn's own requests where something between it and the internet signs them
   with a certificate only the computer trusts (src/main/system-ca.js): an
   antivirus, or a company's network. Runs Electron as Node, since it is that
   Node's list that is added to. Needs openssl, and no network. */
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import https from 'node:https';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const electron = require('electron');
const dir = mkdtempSync(path.join(os.tmpdir(), 'conn-ca-'));
const at = (f) => path.join(dir, f);
const openssl = (...a) => execFileSync('openssl', a, { cwd: dir, stdio: 'ignore' });

openssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'ca.key', '-out', 'ca.pem', '-days', '2', '-subj', '/CN=Test Antivirus Root', '-addext', 'basicConstraints=critical,CA:TRUE');
openssl('req', '-newkey', 'rsa:2048', '-nodes', '-keyout', 's.key', '-out', 's.csr', '-subj', '/CN=localhost');
writeFileSync(at('ext'), 'subjectAltName=DNS:localhost\n');
openssl('x509', '-req', '-in', 's.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-days', '2', '-extfile', 'ext', '-out', 's.pem');
writeFileSync(at('none.pem'), '');
mkdirSync(at('empty'));

const server = https.createServer({ key: readFileSync(at('s.key')), cert: readFileSync(at('s.pem'), 'utf8') + readFileSync(at('ca.pem'), 'utf8') }, (_, res) => res.end('hi'));
await new Promise((r) => { server.listen(0, r); });
const url = `https://localhost:${server.address().port}`;

// SSL_CERT_FILE is where OpenSSL, and so Node on Linux, finds the computer's list.
const run = (code, store = 'ca.pem', env = {}) => new Promise((resolve) => {
  const child = spawn(electron, ['-e', `
    const ca = require(${JSON.stringify(path.join(root, 'src/main/system-ca.js'))});
    const get = () => new Promise((r) => require('https').get('${url}', (res) => { res.resume(); r('ok'); }).on('error', (e) => r(ca.notTrusted(e) ? 'untrusted' : e.message)));
    const load = () => fetch('${url}').then(() => 'ok', (e) => (ca.notTrusted(e) ? 'untrusted' : e.message));
    (async () => { ${code} })().then((v) => console.log(JSON.stringify(v)));`], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', SSL_CERT_FILE: at(store), SSL_CERT_DIR: at('empty'), ...env },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.on('close', () => resolve(JSON.parse(out || 'null')));
});

try {
  const [before, now, soon, stranger, child, kept] = await Promise.all([
    run('return [await get(), await load()]'),
    run('ca.trustSystem(); return [await get(), await load()]'),
    // The app has asked for something before the list is in, and must not stay refused.
    run('const first = await get(); await ca.trustSystemSoon(); return [first, await get(), await load()]'),
    run('ca.trustSystem(); await ca.trustSystemSoon(); return [await get(), await load()]', 'none.pem'),
    run('return [await get(), await load()]', 'ca.pem', { NODE_USE_SYSTEM_CA: '1' }),
    run("const { X509Certificate } = require('crypto'); const list = () => require('tls').getCACertificates('default').map((c) => new X509Certificate(c).fingerprint256); const had = list(); ca.trustSystem(); const has = new Set(list()); return [had.length > 50, had.every((c) => has.has(c)), has.size - had.length]"),
  ]);
  assert.deepEqual(before, ['untrusted', 'untrusted'], 'the network is not the one people reported');
  assert.deepEqual(now, ['ok', 'ok']);
  assert.deepEqual(soon, ['untrusted', 'ok', 'ok']);
  assert.deepEqual(stranger, ['untrusted', 'untrusted'], 'a certificate the computer does not trust must be refused');
  assert.deepEqual(child, ['ok', 'ok'], 'mcp-remote is told through its environment');
  assert.deepEqual(kept, [true, true, 1], "Node's own list must stay");
  console.log('PASS Conn trusts the certificates the computer trusts, and no others');
} finally {
  server.close();
  rmSync(dir, { recursive: true, force: true });
}
