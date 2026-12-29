/* The music of the game at /play, listened to: headless Chrome under its usual autoplay
   rules, real mouse clicks, and the level of what reaches the speakers. Silent
   until asked, music that lasts, a button that shows which it is, quiet in a tab
   nobody sees, and the same without the 3D world. */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SITE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'site');
const pass = (name) => console.log(`PASS ${name}`);
if (spawnSync('google-chrome', ['--version']).error) { console.log('SKIP needs Google Chrome'); process.exit(0); }

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.png': 'image/png' };
const server = createServer((req, res) => {
  const { pathname } = new URL(req.url, 'http://x');
  let body;
  try { body = fs.readFileSync(path.join(SITE, path.normalize(pathname === '/' ? '/play.html' : pathname))); } catch { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': TYPES[path.extname(pathname) || '.html'] || 'application/octet-stream' });
  res.end(body);
});
await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
const origin = `http://127.0.0.1:${server.address().port}`;
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-site-music-'));
const chrome = spawn('google-chrome', ['--headless=new', '--no-first-run', `--user-data-dir=${home}`, '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio', '--window-size=1200,800', '--remote-debugging-port=0', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });

// Everything on its way to the speakers also goes through a meter.
const METER = `(() => {
  const connect = AudioNode.prototype.connect; const meters = new Map(); const wave = new Float32Array(2048);
  AudioNode.prototype.connect = function (to, ...rest) {
    if (to instanceof AudioDestinationNode) { if (!meters.has(this.context)) meters.set(this.context, { meter: this.context.createAnalyser(), at: 0 }); connect.call(this, meters.get(this.context).meter); }
    return connect.call(this, to, ...rest);
  };
  window.levels = [];
  setInterval(() => { let sum = 0; for (const [ctx, m] of meters) { if (ctx.currentTime === m.at) continue; m.at = ctx.currentTime; m.meter.getFloatTimeDomainData(wave); for (const v of wave) sum += v * v; } levels.push(Math.sqrt(sum / wave.length)); }, 50);
})()`;
try {
  const at = await new Promise((r) => { let s = ''; chrome.stderr.on('data', (d) => { s += d; const m = s.match(/ws:\/\/(\S+?)\//); if (m) r(m[1]); }); });
  const tab = (await (await fetch(`http://${at}/json`)).json()).find((t) => t.type === 'page');
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((r) => { ws.onopen = r; });
  let id = 0;
  const waiting = new Map();
  ws.onmessage = ({ data }) => { const m = JSON.parse(data); waiting.get(m.id)?.(m); };
  const send = (method, params = {}) => new Promise((r) => { id += 1; waiting.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
  // No userGesture here: only the real clicks below may unlock sound.
  const js = async (expression) => {
    const { result } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
  const click = async () => {
    const [x, y] = await js(`(() => { const r = document.querySelector('.loud').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
    for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
    await wait(300);
  };
  const hear = async (ms) => {
    await js('levels.length = 0'); await wait(ms);
    const heard = await js('levels'); assert.ok(heard.length, 'the meter did not run');
    return { db: 20 * Math.log10(Math.sqrt(heard.reduce((a, v) => a + v * v, 0) / heard.length) || 1e-9), audible: heard.filter((v) => v > 0.002).length / heard.length };
  };
  const button = () => js(`(() => { const b = document.querySelector('.loud'); const seen = (s) => getComputedStyle(b.querySelector(s)).display !== 'none'; return { on: b.getAttribute('aria-pressed'), waves: seen('.waves'), mute: seen('.mute') }; })()`);
  const ON = { on: 'true', waves: true, mute: false }; const OFF = { on: 'false', waves: false, mute: true };
  const plays = async (when) => {
    const { db, audible } = await hear(4000);
    assert.ok(audible > 0.8, `${when}: sound for only ${Math.round(audible * 100)}% of the time`);
    assert.ok(db > -32 && db < -18, `${when}: ${db.toFixed(1)} dBFS`);
    assert.deepEqual(await button(), ON, when);
    return `${db.toFixed(1)} dBFS`;
  };
  // A hidden tab's timers, the meter's too, run once a second.
  const silent = async (when) => { assert.equal((await hear(2500)).audible, 0, `${when}: there is sound`); };
  const open = async (query) => {
    await send('Page.navigate', { url: `${origin}/${query}` });
// The music does not wait for the world, which a busy machine can be slow to start.
    await js(`new Promise((done) => { const look = setInterval(() => { const c = document.documentElement.classList; if (c.contains('ready') || c.contains('flat')) { clearInterval(look); done(); } }, 100); setTimeout(done, 20000); })`);
    assert.ok(await js(`document.querySelector('.loud').checkVisibility()`), 'no music button');
  };
  await send('Page.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: METER });

  await open('');
  await silent('before a click'); assert.deepEqual(await button(), OFF);
  pass('silent until asked, and the button says so');
  await click(); await wait(1000);
  pass(`one click plays music that lasts (${await plays('after a click')})`);
  await click(); await silent('turned off'); assert.deepEqual(await button(), OFF);
  await click(); await plays('on again');
  pass('off is silent, and on again plays');
  const { result: { targetId } } = await send('Target.createTarget', { url: 'about:blank' });
  await send('Target.activateTarget', { targetId }); await wait(2500);
  assert.equal(await js('document.hidden'), true); await silent('in a hidden tab');
  await send('Page.bringToFront'); await wait(500); await plays('back in the tab');
  pass('a hidden tab is quiet, and coming back plays on');
  await open('?flat');
  await silent('a new visit'); assert.deepEqual(await button(), OFF);
  await click(); await plays('without the 3D world');
  pass('a new visit starts silent, and it plays without the 3D world');
  ws.close();
} finally {
  server.closeAllConnections();
  server.close();
  await new Promise((r) => { chrome.on('exit', r); chrome.kill(); });
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 });
}
