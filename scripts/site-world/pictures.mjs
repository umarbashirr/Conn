/* npm run pictures: draws the pictures the page needs, from the page itself.
     site/bots/<role>.webp  the twelve faces, shown before (or without) the 3D
     site/og.png            the card shown when the site is shared (?og)
   Needs Google Chrome, and the network for the fonts. */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROLES } from './src/data.js';

const site = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../site');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp' };
const server = createServer(async (req, res) => {
  let file = path.join(site, path.normalize(new URL(req.url, 'http://x').pathname));
  if (file.endsWith(path.sep)) file += 'index.html';
  try { const body = await readFile(file); res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' }); res.end(body); } catch { res.writeHead(404); res.end(); }
});
await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
const home = await mkdtemp(path.join(os.tmpdir(), 'conn-pictures-'));
const chrome = spawn('google-chrome', ['--headless=new', '--no-first-run', `--user-data-dir=${home}`, '--use-angle=gl-egl', '--ignore-gpu-blocklist', '--hide-scrollbars', '--window-size=1200,630', '--remote-debugging-port=0', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
try {
  const at = await new Promise((r) => { let s = ''; chrome.stderr.on('data', (d) => { s += d; const m = s.match(/ws:\/\/(\S+?)\//); if (m) r(m[1]); }); });
  const page = (await (await fetch(`http://${at}/json`)).json()).find((t) => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise((r) => { ws.onopen = r; });
  let id = 0; const waiting = new Map();
  ws.onmessage = ({ data }) => { const m = JSON.parse(data); waiting.get(m.id)?.(m); };
  const send = (method, params = {}) => new Promise((r) => { waiting.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  const js = async (expression) => { const m = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (m.result.exceptionDetails) throw new Error(m.result.exceptionDetails.exception.description); return m.result.result.value; };
  await send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 630, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/?og&debug` });
  await js('new Promise((done) => { const look = setInterval(() => { if (window.play && document.documentElement.classList.contains("ready")) { clearInterval(look); setTimeout(done, 900); } }, 50); setTimeout(done, 30000); })');
  await mkdir(path.join(site, 'bots'), { recursive: true });
  for (const r of ROLES) {
    const url = await js(`play.world.portrait(${JSON.stringify(r.mark)}, ${JSON.stringify(r.color)}, ${JSON.stringify(r.wears)}, 232).toDataURL('image/webp', 0.86)`);
    await writeFile(path.join(site, 'bots', `${r.id}.webp`), Buffer.from(url.split(',')[1], 'base64'));
  }
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  await writeFile(path.join(site, 'og.png'), Buffer.from(shot.result.data, 'base64'));
  console.log(`site/og.png and ${ROLES.length} faces in site/bots/`);
  ws.close();
} finally {
  server.close();
  await new Promise((r) => { chrome.on('exit', r); chrome.kill(); });
  await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
