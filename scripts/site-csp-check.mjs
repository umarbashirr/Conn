/* The site's Content-Security-Policy is enforced, and every page works under it:
   each is opened in headless Chrome with the headers Cloudflare sends, walked to
   the end and clicked, and nothing of its own may be refused. A script somebody
   manages to put in a page must be. SHOT_DIR keeps a picture of each page. */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HEADERS = path.join(ROOT, 'site', '_headers');
const SITE = path.dirname(HEADERS);
// Every page there is, as its path without .html.
const PAGES = ['', 'docs'].flatMap((dir) => fs.readdirSync(path.join(SITE, dir)).filter((f) => f.endsWith('.html')).map((f) => path.posix.join('/', dir, f.slice(0, -5)).replace(/index$/, ''))).sort();
const pass = (name) => console.log(`PASS ${name}`);

assert.ok(PAGES.includes('/') && PAGES.includes('/docs/') && PAGES.includes('/play'), 'the site is not built: node scripts/site-pages/build.mjs');

const [, rules] = /^\/\*\n((?:[ \t]+.+\n?)+)/m.exec(fs.readFileSync(HEADERS, 'utf8'));
const headers = Object.fromEntries(rules.trim().split('\n').map((l) => { const i = l.indexOf(':'); return [l.slice(0, i).trim().toLowerCase(), l.slice(i + 1).trim()]; }));
assert.ok(headers['content-security-policy'], 'the policy is not enforced');
assert.ok(!/script-src[^;]*('unsafe-|\*|https?:)/.test(headers['content-security-policy']), 'the policy lets scripts from elsewhere run');
pass('the policy is enforced, and only the site\'s own files may be scripts');

if (spawnSync('google-chrome', ['--version']).error) { console.log('SKIP the pages: needs Google Chrome'); process.exit(0); }
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.png': 'image/png', '.woff2': 'font/woff2', '.mp4': 'video/mp4' };
const server = createServer((req, res) => {
  const { pathname } = new URL(req.url, 'http://x');
  const file = path.join(SITE, path.normalize(pathname.endsWith('/') ? `${pathname}index.html` : path.extname(pathname) ? pathname : `${pathname}.html`));
  let body;
  try { body = fs.readFileSync(file); } catch { res.writeHead(404, headers); res.end(); return; }
  res.writeHead(200, { ...headers, 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
  res.end(body);
});
await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
const origin = `http://127.0.0.1:${server.address().port}`;
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-site-csp-'));
const chrome = spawn('google-chrome', ['--headless=new', '--no-first-run', `--user-data-dir=${home}`, '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio', '--window-size=1200,800', '--remote-debugging-port=0', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
try {
  const at = await new Promise((r) => { let s = ''; chrome.stderr.on('data', (d) => { s += d; const m = s.match(/ws:\/\/(\S+?)\//); if (m) r(m[1]); }); });
  const tab = (await (await fetch(`http://${at}/json`)).json()).find((t) => t.type === 'page');
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((r) => { ws.onopen = r; });
  let id = 0;
  const waiting = new Map();
  ws.onmessage = ({ data }) => { const m = JSON.parse(data); waiting.get(m.id)?.(m); };
  const send = (method, params = {}) => new Promise((r) => { id += 1; waiting.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
  const js = async (expression) => {
    const { result } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  await send('Page.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `window.refused = []; document.addEventListener('securitypolicyviolation', (e) => refused.push(e.effectiveDirective + ' ' + e.blockedURI + ' ' + e.sourceFile + ':' + e.lineNumber));` });

  for (const page of PAGES) {
    await send('Page.navigate', { url: `${origin}${page}` });
    await js(`new Promise((done) => { const look = setInterval(() => { if (location.href === '${origin}${page}' && document.readyState === 'complete') { clearInterval(look); done(); } }, 50); setTimeout(done, 20000); })`);
    if (page === '/play') {
      assert.ok(await js(`new Promise((done) => { const look = setInterval(() => { if (document.documentElement.classList.contains('ready')) { clearInterval(look); done(true); } }, 100); setTimeout(() => done(false), 60000); })`), 'the 3D world did not start');
    }
    const seen = await js(`(async () => {
      for (let y = 0; y < document.body.scrollHeight; y += innerHeight * ${page === '/play' ? 0.5 : 0.9}) { scrollTo({ top: y, behavior: 'instant' }); await new Promise((r) => setTimeout(r, ${page === '/play' ? 60 : 25})); }
      for (const b of document.querySelectorAll('button, summary')) if (b.offsetParent) { b.click(); await new Promise((r) => setTimeout(r, 30)); }
      await new Promise((r) => setTimeout(r, ${page === '/play' ? 500 : 200}));
      return { refused, styled: getComputedStyle(document.body).fontFamily, sheets: document.styleSheets.length, fonts: [...document.fonts].filter((f) => f.status === 'loaded').length, wide: document.documentElement.scrollWidth - innerWidth, broken: [...document.images].filter((i) => i.src.startsWith(location.origin) && i.complete && !i.naturalWidth).map((i) => i.src) };
    })()`);
    assert.deepEqual(seen.refused, [], `${page}: the policy refuses part of the page`);
    assert.deepEqual(seen.broken, [], `${page}: broken pictures`);
    assert.ok(seen.sheets >= 1 && /Figtree|Schibsted/.test(seen.styled) && seen.fonts, `${page}: no styles or fonts (${seen.styled})`);
    if (page !== '/play') {
      assert.ok(seen.wide <= 0, `${page}: ${seen.wide}px too wide`);
      await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      const wide = await js('new Promise((r) => setTimeout(r, 150)).then(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - 390)');
      assert.ok(wide <= 0, `${page}: ${wide}px too wide on a phone`);
      if (process.env.SHOT_DIR) {
        await js('scrollTo({ top: 0, behavior: "instant" }); new Promise((r) => setTimeout(r, 200))');
        const { result } = await send('Page.captureScreenshot', { format: 'png' });
        fs.mkdirSync(process.env.SHOT_DIR, { recursive: true });
        fs.writeFileSync(path.join(process.env.SHOT_DIR, `phone-${page.slice(1).replaceAll('/', '-') || 'home'}.png`), Buffer.from(result.data, 'base64'));
      }
      await send('Emulation.clearDeviceMetricsOverride');
    }
    if (process.env.SHOT_DIR) {
      await js('scrollTo({ top: 0, behavior: "instant" }); new Promise((r) => setTimeout(r, 600))');
      const { result } = await send('Page.captureScreenshot', { format: 'png' });
      fs.mkdirSync(process.env.SHOT_DIR, { recursive: true });
      fs.writeFileSync(path.join(process.env.SHOT_DIR, `site-${page.slice(1).replaceAll('/', '-') || 'home'}.png`), Buffer.from(result.data, 'base64'));
    }
    pass(`${page}: works whole under it`);
  }

  const ran = await js(`(async () => {
    const wait = () => new Promise((r) => setTimeout(r, 300));
    const inline = document.createElement('script'); inline.textContent = 'window.inlineRan = true'; document.head.append(inline);
    const img = document.createElement('div'); img.innerHTML = '<img src="/none.png" onerror="window.handlerRan = true">'; document.body.append(img);
    const far = document.createElement('script'); far.src = 'https://example.com/x.js'; document.head.append(far);
    await wait(); await wait();
    return { ran: !!(window.inlineRan || window.handlerRan), refused: refused.length };
  })()`);
  assert.deepEqual(ran, { ran: false, refused: 3 });
  pass('a script put into a page does not run');
  ws.close();
} finally {
  server.closeAllConnections();
  server.close();
  await new Promise((r) => { chrome.on('exit', r); chrome.kill(); });
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 });
}
