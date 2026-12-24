// What the Conn server holds for one caller and in all, in both its forms: on
// a machine (server/index.js) and on Cloudflare (server/worker.mjs). One
// address can have so many sockets, there are so many rooms, and a server
// anyone may use says so when it starts.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { startWorker } from './lib/worker-runtime.mjs';

const require = createRequire(import.meta.url);
const { WebSocket } = require('ws');
const { startServer } = require('../server/index.js');
const wire = require('../server/wire.js');

const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
let passed = 0;
const pass = (what) => { passed += 1; console.log(`PASS ${what}`); };
const until = async (test, what) => {
  for (const end = Date.now() + 5000; Date.now() < end; await wait(5)) {
    const got = await test();
    if (got) return got;
  }
  throw new Error(`timed out waiting for ${what}`);
};
const computer = () => {
  const secret = randomBytes(32).toString('hex');
  return { secret, room: createHash('sha256').update(secret).digest('hex') };
};

// ---- On a machine ------------------------------------------------------------
const server = await startServer({ port: 0, host: '127.0.0.1', trustProxy: true, socketsPerAddress: 3, maxRooms: 2 });
try {
  const from = (address, { secret, room } = computer()) => new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${server.port}/v1/host/${room}`, { headers: { 'x-forwarded-for': address } });
    ws.on('error', () => resolve(429));
    ws.on('open', () => resolve(ws));
    ws.say = () => new Promise((done) => {
      ws.on('message', (data) => done(JSON.parse(data).op));
      ws.on('close', done);
      ws.send(JSON.stringify({ op: 'host', secret }));
    });
  });
  const home = [];
  for (const n of [1, 2, 3]) home.push(await from(`2001:db8:1:2::${n}`));
  assert.ok(home.every((ws) => ws !== 429));
  assert.equal(await from('2001:db8:1:2:aaaa::9'), 429, 'a new address of the same home had limits of its own');
  const others = await Promise.all(['2001:db8:1:3::1', '203.0.113.1', '203.0.113.2'].map((a) => from(a)));
  assert.ok(others.every((ws) => ws !== 429), 'another home still gets in');
  pass('machine: one home has so many sockets, whichever of its addresses it uses');

  assert.equal(await home[0].say(), 'ready');
  assert.equal(await home[1].say(), 'ready');
  assert.equal(await others[0].say(), 4429);
  pass('machine: there are only so many rooms');
} finally { await server.stop(); }

const freePort = () => new Promise((resolve) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});
const spoken = (key, port) => new Promise((resolve) => {
  const child = spawn(process.execPath, [fileURLToPath(new URL('../server/index.js', import.meta.url))], { env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', CONN_SERVER_KEY: key } });
  let said = '';
  const hear = (data) => { said += data; if (/on port/.test(said)) setTimeout(() => child.kill(), 100); };
  child.stdout.on('data', hear);
  child.stderr.on('data', hear);
  child.on('close', () => resolve(said));
});
for (const key of ['', '  ']) assert.match(await spoken(key, await freePort()), /CONN_SERVER_KEY is not set/, `with the key ${JSON.stringify(key)}`);
assert.doesNotMatch(await spoken('k', await freePort()), /not set/);
pass('machine: a server with no key says so when it starts');

// ---- On Cloudflare -------------------------------------------------------------
Object.assign(wire, { MAX_ROOMS: 3, SOCKETS_PER_ADDRESS: 4 });
const warned = [];
const warn = console.warn;
console.warn = (line) => warned.push(line);
const worker = await startWorker();
for (let i = 0; i < 3; i += 1) assert.equal(await worker.dial('/nowhere'), 404);
console.warn = warn;
assert.equal(warned.filter((line) => /CONN_SERVER_KEY is not set/.test(line)).length, 1);
pass('Cloudflare: a server with no key says so when it starts');

const host = async (address, { secret, room } = computer()) => {
  const ws = await worker.dial(`/v1/host/${room}`, address);
  if (ws === 429) return ws;
  ws.send(JSON.stringify({ op: 'host', secret }));
  return Promise.race([until(() => ws.heard.some((f) => f.op === 'ready') && ws, 'ready'), ws.gone]);
};

const crowd = [];
for (const n of [1, 2, 3, 4]) crowd.push(await worker.dial(`/v1/host/${computer().room}`, `2001:db8:1:2::${n}`));
assert.ok(crowd.every((ws) => ws !== 429));
assert.equal(await worker.dial(`/v1/host/${computer().room}`, '2001:db8:1:2:aaaa::9'), 429, 'one home opened more than its share');
worker.sleep();
assert.equal(await worker.dial(`/v1/host/${computer().room}`, '2001:db8:1:2::1'), 429, 'an object that slept forgot what it held');
assert.notEqual(await worker.dial(`/v1/host/${computer().room}`, '2001:db8:1:3::1'), 429, 'another home still gets in');
crowd[0].close(1000, '');
await until(() => worker.held('2001:db8:1:2::/64') === 3, 'the place to come back');
assert.notEqual(await worker.dial(`/v1/host/${computer().room}`, '2001:db8:1:2::1'), 429);
pass('Cloudflare: one home has so many sockets, and a closed one makes room');

crowd[1].cut();
const next = await worker.dial(`/v1/host/${computer().room}`, '2001:db8:1:2::1');
assert.notEqual(next, 429, 'a socket that was cut off held its place for good');
assert.equal(await worker.dial(`/v1/host/${computer().room}`, '2001:db8:1:2::1'), 429, 'the open ones still count');
pass('Cloudflare: a socket cut off without a goodbye does not hold its place');

const mine = computer();
const first = await host('203.0.113.1', mine);
const second = await host('203.0.113.2');
const third = await host('203.0.113.3');
assert.ok([first, second, third].every((ws) => ws.readyState === 1));
assert.equal(await host('203.0.113.4'), 4429, 'a room above the limit');
const back = await host('203.0.113.1', mine);
assert.equal(back.readyState, 1, 'a computer that comes back is not a new room');
assert.equal(await first.gone, 4000);
await wait(20);
assert.equal(worker.held('rooms'), 3, 'the socket it replaced does not give the room away');

const phone = await worker.dial(`/v1/phone/${mine.room}`, '192.0.2.7');
const { id } = await until(() => back.heard.find((f) => f.op === 'phone'), 'the phone to be announced');
const desk = await worker.dial(`/v1/accept/${mine.room}`, '203.0.113.1');
desk.send(JSON.stringify({ op: 'accept', secret: mine.secret, id }));
await until(() => desk.heard.some((f) => f.op === 'ok'), 'the link');
phone.send('{"op":"sealed","n":1}');
await until(() => desk.heard.some((f) => f.n === 1), 'a frame from the phone');
pass('Cloudflare: there are only so many rooms, and a phone still reaches its computer');

second.close(1000, '');
await until(() => worker.held('rooms') === 2, 'the room to come back');
assert.equal((await host('203.0.113.4')).readyState, 1);
third.cut();
assert.equal((await host('203.0.113.5')).readyState, 1, 'a computer that was cut off held its room for good');
assert.equal(await host('203.0.113.6'), 4429);
pass('Cloudflare: a room that ended makes room for another');

const forged = await worker.dial(`/v1/phone/${mine.room}`, '192.0.2.8', { 'x-conn-place': `${createHash('sha256').update('rooms').digest('hex')}/x` });
forged.close(1000, '');
await until(() => worker.held('192.0.2.8') === 0, 'the caller\'s own place');
assert.equal(worker.held('rooms'), 3);
pass('Cloudflare: a caller cannot name its own place');

console.log(`${passed} checks passed`);
process.exit(0);
