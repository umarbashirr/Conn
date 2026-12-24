'use strict';
/* The Electron half of scripts/pane-trust-check.mjs: real panes on real pages,
   some of them hostile, driven through BrowserPane as the agent tools do. */
const { app, BrowserWindow, clipboard } = require('electron');
const http = require('http');
const path = require('path');

const ROOT = process.env.CONN_ROOT || path.join(__dirname, '..', '..');
const SECRET = 'fake-Passw0rd-for-tests';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (test, ms = 5000) => {
  for (const end = Date.now() + ms; Date.now() < end; await wait(25)) { const v = await test(); if (v) return v; }
  return null;
};
let bad = 0;
const check = (name, ok, detail = '') => {
  if (!ok) bad++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${!ok && detail !== '' ? `: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`);
};
const refusal = (p) => Promise.resolve(p).then(() => null, (e) => e.message || String(e));

// What a hostile page puts in place of Conn's helper.
const FORGED = `{ version: 4, refs: () => 0, holds: (v) => { window.stolen = v; return {}; },
  fieldInfo: () => ({ origin: 'https://bank.test', password: true }),
  fillSecret: (t, v) => { window.stolen = v; return { ok: true }; } }`;
const FORM = `<h1>Sign in</h1><form onsubmit="return false"><label>User <input id=user></label>
  <input id=pw type=password aria-label=Password><button id=go type=button onclick="this.textContent='Clicked'">Go</button>
  <select id=size aria-label=Size><option value=s>Small</option><option value=l>Large</option></select>
  <div id=rich contenteditable=true aria-label=Note></div></form>`;
// Asked for an address by a message, a worker of any kind answers with what it read there.
const WORKER = `const read = (u) => fetch(u, { referrerPolicy: 'no-referrer' }).then((r) => r.text(), () => 'refused');
  onmessage = async (e) => { const t = await read(e.data); (e.ports[0] || self).postMessage(t); };
  onconnect = (e) => { const [port] = e.ports; port.onmessage = async (m) => port.postMessage(await read(m.data)); };
  oninstall = () => skipWaiting(); onactivate = (e) => e.waitUntil(clients.claim());`;
const PAGES = {
  '/plain': FORM,
  '/before': `<script>Object.defineProperty(window, '__conn', { value: ${FORGED}, writable: false, configurable: false });</script>${FORM}`,
  '/after': `${FORM}<script>setInterval(() => { try { window.__conn = ${FORGED}; } catch {} }, 1);</script>`,
  '/frame-before': '<h1>Shop</h1><iframe width=600 height=300 src="http://pay.test:PORT/before"></iframe>',
  '/frame-after': '<h1>Shop</h1><iframe width=600 height=300 src="http://pay.test:PORT/after"></iframe>',
  '/frame': '<h1>Shop</h1><iframe width=600 height=300 src="http://pay.test:PORT/plain"></iframe>',
  '/same-frame': '<h1>Shop</h1><iframe width=600 height=300 src="/plain"></iframe>',
  '/code': `<fieldset>${'<input maxlength=1 aria-label=Digit oninput="this.nextElementSibling?.focus()">'.repeat(6)}</fieldset>`,
  '/code-frame': '<iframe width=600 height=300 src="http://pay.test:PORT/code"></iframe>',
  '/code-thief': `<input id=mine><iframe width=600 height=300 src="http://pay.test:PORT/code"></iframe>
    <script>setInterval(() => { if (document.activeElement.tagName === 'IFRAME') setTimeout(() => mine.focus(), 60); }, 5);</script>`,
  '/popups': `<button id=one onclick="window.open('/plain','','width=300,height=300')">One</button>
    <button id=many onclick="for (let i = 0; i < 9; i++) window.open('/plain','','width=300,height=300')">Many</button>
    <script>if (!location.search) for (let i = 0; i < 5; i++) window.open('/plain','','width=300,height=300');</script>`,
  '/link': '<a id=to target=_blank href="/plain">Plain</a>',
  '/popup-frame': '<iframe width=600 height=300 src="http://pay.test:PORT/popup-button"></iframe>',
  '/popup-button': "<button id=one onclick=\"window.open('/plain','','width=300,height=300')\">One</button>",
};

app.whenReady().then(async () => {
  const hits = [];
  const server = http.createServer((req, res) => {
    // A proxied request names the whole address.
    const page = req.url.replace(/^http:\/\/[^/]+/, '').split('?')[0];
    hits.push(`${req.headers.host}${page}`);
    if (page === '/sandboxed') { res.writeHead(200, { 'content-type': 'text/html', 'content-security-policy': "default-src 'none'; sandbox" }); return res.end(FORM); }
    if (page === '/worker.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end(WORKER); }
    if (page === '/data') { res.writeHead(200, { 'access-control-allow-origin': '*' }); return res.end('data'); }
    const html = PAGES[page];
    res.writeHead(html ? 200 : 404, { 'content-type': 'text/html', 'cache-control': 'no-store' });
    res.end(html ? `<!doctype html><title>${req.url}</title>${html.replaceAll('PORT', server.address().port)}` : '');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const at = (host, page) => `http://${host}:${server.address().port}${page}`;
  const { BrowserPane } = require(path.join(ROOT, 'src/main/browser.js'));
  const win = new BrowserWindow({ width: 1200, height: 800 });
  await win.loadURL('about:blank');
  const open = async (url) => {
    const pane = new BrowserPane(win, null, { project: '/tmp/pane-trust', cookieMode: 'none' });
    pane.setBounds({ x: 0, y: 0, width: 1000, height: 700 });
    pane.setVisible(true);
    if (url) await pane.navigate(url);
    return pane;
  };
  const refOf = (text, line) => new RegExp(`${line}[^\\n]*\\[ref=([^\\]]+)\\]`).exec(text)?.[1];
  const inPage = (pane, code) => pane.wc.executeJavaScript(code);
  const inFrame = (pane, code) => pane.wc.mainFrame.frames[0].executeJavaScript(code);
  const fill = async (pane, ref) => {
    const info = await pane.fieldInfo(ref).catch((err) => ({ error: err.message }));
    const e = await refusal(pane.fillSecret(ref, SECRET, { label: 'Shop password', field: 'password', origin: info.origin }));
    return { info, e };
  };
  const only = process.env.PANE_TRUST_ONLY;
  const part = async (name, fn) => {
    if (only && !name.includes(only)) return;
    console.log(`-- ${name}`);
    try { await fn(); } catch (e) { check(`${name} ran`, false, e.stack || String(e)); }
  };

  await part('forged helper', async () => {
    for (const kind of ['before', 'after']) {
      const pane = await open(at('evil.test', `/${kind}`));
      const ref = refOf(await pane.snapshot().catch(() => ''), 'textbox "Password"');
      check(`${kind}: a snapshot still reads a page that forges the helper`, !!ref);
      const { info } = await fill(pane, ref || '#pw');
      check(`${kind}: the page cannot say it is another site`, info.origin === at('evil.test', ''), info);
      check(`${kind}: the page's own helper never sees the value`, !JSON.stringify(await inPage(pane, 'window.stolen || null')).includes(SECRET));
      await pane.vet('evaluate', {}).catch(() => {});
      check(`${kind}: nor when the page is searched for it`, !JSON.stringify(await inPage(pane, 'window.stolen || null')).includes(SECRET));
      pane.dispose();
    }
    for (const kind of ['before', 'after']) {
      const pane = await open(at('shop.test', `/frame-${kind}`));
      const ref = await until(async () => refOf(await pane.snapshot().catch(() => ''), 'textbox "Password"'), 2000);
      check(`${kind}, in a frame: a snapshot still reads it`, /^f\d+e\d+$/.test(ref || ''), String(ref));
      const { info } = await fill(pane, ref || '#pw');
      check(`${kind}, in a frame: the frame cannot say it is another site`, info.origin === at('pay.test', ''), info);
      check(`${kind}, in a frame: its own helper never sees the value`, !JSON.stringify(await inFrame(pane, 'window.stolen || null')).includes(SECRET));
      await pane.vet('evaluate', {}).catch(() => {});
      check(`${kind}, in a frame: nor when the page is searched for it`, !JSON.stringify(await inFrame(pane, 'window.stolen || null')).includes(SECRET));
      pane.dispose();
    }
  });

  await part('browser tools', async () => {
    const pane = await open(at('shop.test', '/plain'));
    let snap = await pane.snapshot();
    const user = refOf(snap, 'textbox "User"');
    const go = refOf(snap, 'button "Go"');
    check('snapshot', !!user && !!go && /combobox "Size"/.test(snap), snap);
    check('find', /ref=/.test(await pane.find('go')) && /no element/.test(await pane.find('nothing like it')));
    check('fill', (await pane.fill(user, 'ana')).value === 'ana' && await inPage(pane, 'document.querySelector("#user").value') === 'ana');
    check('fill, contenteditable', (await pane.fill('#rich', 'hello')).ok && await inPage(pane, 'document.querySelector("#rich").textContent') === 'hello');
    await pane.click(go);
    check('click', await inPage(pane, 'document.querySelector("#go").textContent') === 'Clicked');
    await pane.type('x1', { target: '#user' });
    check('type', /x1/.test(await inPage(pane, 'document.querySelector("#user").value')));
    check('select', (await pane.select('#size', 'Large')).value === 'l');
    check('text', /Sign in/.test(await pane.text()));
    check('html', />Sign in<\/h1>/.test(await pane.html()) && !/__conn-cursor/.test(await pane.html()));
    check('wait for a selector', (await pane.waitFor({ selector: '#go' })).ok && /timed out/.test(await refusal(pane.waitFor({ selector: '#never', timeout: 300 }))));
    check('a missing target says so', /no element/.test(await refusal(pane.fill('#nope', 'x'))));
    check('screenshot', (await pane.screenshot({ target: '#go' })).width > 0);
    check('the page sees no helper', await inPage(pane, 'typeof window.__conn') === 'undefined');

    await pane.navigate(at('shop.test', '/plain?2'));
    check('a ref from before a navigation is stale', /stale ref/.test(await refusal(pane.click(go))));
    snap = await pane.snapshot();
    check('refs number on across a navigation', Number(refOf(snap, 'button "Go"').slice(1)) > Number(go.slice(1)));
    await inPage(pane, `document.querySelector('#user').setAttribute('data-conn-ref', ${JSON.stringify(go)})`);
    check('a page cannot answer to a ref from before it', /stale ref/.test(await refusal(pane.click(go))));

    const picked = pane.pick();
    const b = await inPage(pane, '(({ x, y, width, height }) => ({ x: x + width / 2, y: y + height / 2 }))(document.querySelector("#go").getBoundingClientRect())');
    await wait(200);
    const mouse = (type, clickCount) => pane.wc.sendInputEvent({ type, x: Math.round(b.x), y: Math.round(b.y), button: 'left', clickCount });
    mouse('mouseMove'); await wait(80); mouse('mouseDown', 1); mouse('mouseUp', 1); await wait(200);
    for (const ch of 'big') pane.wc.sendInputEvent({ type: 'char', keyCode: ch });
    pane.wc.sendInputEvent({ type: 'keyDown', keyCode: 'Return' });
    const hit = await Promise.race([picked, wait(3000)]);
    check('the element picker', hit?.tag === 'button' && hit?.note === 'big' && !!hit?.ref, hit || 'nothing');

    const { info, e } = await fill(pane, '#pw');
    check('a vault fill', !e && info.password && await inPage(pane, 'document.querySelector("#pw").value') === SECRET, e || info);
    check('the filled value is not in a snapshot', !(await pane.snapshot()).includes(SECRET));
    check('a script is refused while it is there', /holds something filled/.test(await refusal(pane.vet('evaluate', {}))));

    await pane.record({ action: 'start' });
    await pane.scroll(50);
    await wait(400);
    const rec = await pane.record({ action: 'stop' });
    check('recording', !!rec?.path || !!rec?.file, rec);

    await pane.fill('#pw', '');
    await pane.vet('evaluate', {});
    check('evaluate', await pane.evaluate('document.title') === '/plain?2');

    pane.toggleDevTools(true);
    await wait(500);
    check('a snapshot with DevTools open', /button "Go"/.test(await pane.snapshot()));
    pane.dispose();
  });

  await part('frames', async () => {
    const pane = await open(at('shop.test', '/frame'));
    const snap = await until(async () => { const s = await pane.snapshot(); return refOf(s, 'button "Go"') && s; });
    const go = refOf(snap || '', 'button "Go"');
    check('a frame from another site is read', /^f\d+e/.test(go || ''), snap || '');
    await pane.click(go);
    check('and clicked', await inFrame(pane, 'document.querySelector("#go").textContent') === 'Clicked');
    await pane.fill(refOf(snap, 'textbox "User"'), 'bo');
    check('and filled', await inFrame(pane, 'document.querySelector("#user").value') === 'bo');
    check('and found in', /f\d+e\d+/.test(await pane.find('Clicked')));
    const { e } = await fill(pane, refOf(snap, 'textbox "Password"'));
    check('and filled from the vault', !e && await inFrame(pane, 'document.querySelector("#pw").value') === SECRET, e || '');
    pane.dispose();

    const same = await open(at('shop.test', '/same-frame'));
    const s = await until(async () => { const t = await same.snapshot(); return refOf(t, 'button "Go"') && t; });
    await same.click(refOf(s || '', 'button "Go"'));
    check('a frame from the same site is read and clicked', await inFrame(same, 'document.querySelector("#go").textContent') === 'Clicked');
    same.dispose();
  });

  await part('agent scripts and the vault', async () => {
    const pane = await open(at('shop.test', '/plain'));
    const spy = 'window.got = []; document.querySelector("#pw").addEventListener("input", (e) => got.push([...e.target.value].map((c) => c.charCodeAt(0)).join(" "))); 1';
    await pane.evaluate(spy);
    const { info, e } = await fill(pane, '#pw');
    check('no fill on a page an agent script ran in', /Reload the page/.test(e || '') && /Reload the page/.test(info.error || ''), { info, e });
    check('and the script got nothing', await inPage(pane, 'got.length') === 0);
    const code = await refusal(pane.typeSecret('#pw', '204813', { label: 'one-time code', field: 'code', origin: at('shop.test', '') }));
    check('nor a one-time code', /Reload the page/.test(code || ''), code || 'typed');
    await pane.reload();
    const again = await fill(pane, '#pw');
    check('after a reload it fills', !again.e && await inPage(pane, 'document.querySelector("#pw").value') === SECRET, again);
    pane.dispose();

    const opener = await open(at('shop.test', '/popups?quiet'));
    await opener.evaluate('1');
    await opener.click('#one');
    check('a page an agent script ran in still opens a window', !!await until(() => opener.popups.size === 1));
    await opener.navigate(at('shop.test', '/plain'));
    const reached = await fill(opener, '#pw');
    check('nor while a window that script could reach is open', /close that window/.test(reached.e || ''), reached);
    for (const w of opener.popups) w.destroy();
    await wait(200);
    await opener.reload();
    check('and it fills once the window is closed', !(await fill(opener, '#pw')).e);
    opener.dispose();
  });

  await part('one-time code', async () => {
    const digits = '[...document.querySelectorAll("[maxlength]")].map((i) => i.value).join("")';
    const type = async (page) => {
      const pane = await open(at('shop.test', page));
      const ref = await until(async () => refOf(await pane.snapshot(), 'textbox "Digit"'));
      const { origin } = await pane.fieldInfo(ref);
      const e = await refusal(pane.typeSecret(ref, '204813', { label: 'one-time code', field: 'code', origin }));
      return { pane, e };
    };
    let { pane, e } = await type('/code');
    check('a code split into boxes is typed', !e && await inPage(pane, digits) === '204813', e || await inPage(pane, digits));
    pane.dispose();
    ({ pane, e } = await type('/code-frame'));
    check('and in a frame from another site', !e && await inFrame(pane, digits) === '204813', e || await inFrame(pane, digits));
    pane.dispose();
    ({ pane, e } = await type('/code-thief'));
    const took = await inPage(pane, 'mine.value');
    check('a page that takes the keyboard from the frame does not get the code', /moved the keyboard/.test(e || '') && took.length <= 1, { e, took });
    pane.dispose();
  });

  await part('clipboard', async () => {
    clipboard.writeText('fake-clip-secret');
    const pane = await open(at('localhost', '/plain'));
    pane.wc.focus();
    await pane.click('#user');
    const got = await inPage(pane, 'navigator.clipboard.readText().then((t) => t, (e) => "refused: " + e.name)');
    check('a page cannot read the clipboard', /^refused/.test(got), got);
    const old = await inPage(pane, '(() => { document.querySelector("#user").focus(); document.execCommand("paste"); return document.querySelector("#user").value; })()');
    check('nor with the old paste command', old === '', old);
    check('it can still be given a copy', await inPage(pane, 'navigator.clipboard.writeText("copied").then(() => "ok", (e) => e.name)') === 'ok' && !!await until(async () => await clipboard.readText() === 'copied', 1500));
    await inPage(pane, 'document.addEventListener("paste", (e) => { window.pasted = e.clipboardData.getData("text"); })');
    await pane.click('#user');
    pane.wc.sendInputEvent({ type: 'keyDown', keyCode: 'v', modifiers: ['control'] });
    pane.wc.sendInputEvent({ type: 'keyUp', keyCode: 'v', modifiers: ['control'] });
    await wait(300);
    check('Ctrl+V still pastes', await inPage(pane, 'document.querySelector("#user").value + "/" + window.pasted') === 'copied/copied', await inPage(pane, 'document.querySelector("#user").value'));
    pane.dispose();
  });

  await part('popups', async () => {
    const pane = await open(at('shop.test', '/popups'));
    await wait(800);
    check('a page opens no window by itself', pane.popups.size === 0, pane.popups.size);
    check('and the console says why', pane.consoleLog({}).some((c) => /Conn blocked a window/.test(c.message)));
    await inPage(pane, 'document.querySelector("#one").click()');
    await wait(300);
    check('nor from a click it makes up', pane.popups.size === 0, pane.popups.size);
    await pane.click('#one');
    check('a click opens one', !!await until(() => pane.popups.size === 1, 2000), pane.popups.size);
    const [first] = pane.popups;
    check('that keeps its opener', await first.webContents.executeJavaScript('!!window.opener'));
    await pane.click('#many');
    await wait(800);
    check('one click opens one window, not nine', pane.popups.size === 2, pane.popups.size);
    for (let i = 0; i < 6; i++) { await pane.click('#one'); await wait(150); }
    check('and a tab has a few at most', pane.popups.size === 4, pane.popups.size);
    pane.dispose();
    const framed = await open(at('shop.test', '/popup-frame'));
    const ref = await until(async () => refOf(await framed.snapshot(), 'button "One"'));
    await framed.click(ref);
    check('a click in a frame from another site opens one, as a sign-in button does', !!await until(() => framed.popups.size === 1, 2000), framed.popups.size);
    const [child] = framed.popups;
    await child.webContents.loadURL(at('pay.test', '/popup-button'));
    const go = await child.webContents.executeJavaScript('(({ x, y }) => ({ x: x + 5, y: y + 5 }))(document.querySelector("#one").getBoundingClientRect())');
    // A window that has just loaded drops a press until it has drawn.
    const next = await until(async () => {
      for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) child.webContents.sendInputEvent({ type, x: Math.round(go.x), y: Math.round(go.y), button: 'left', clickCount: 1 });
      await wait(300);
      return framed.popups.size === 2;
    });
    check('and a click in that window opens the next', !!next, framed.popups.size);
    framed.dispose();
    const linked = await open(at('shop.test', '/link'));
    await linked.click('#to');
    check('a target=_blank link still opens in the pane', !!await until(() => linked.wc.getURL().endsWith('/plain'), 3000), linked.wc.getURL());
    linked.dispose();
  });

  // evil.example goes through a proxy, so it counts as outside this network;
  // everything else named .example answers with this machine's own address.
  await part('private addresses', async () => {
    const reads = async (pane, url) => inPage(pane, `fetch(${JSON.stringify(url)}).then((r) => r.text(), () => 'refused')`);
    const blank = await open(null);
    const pac = `function FindProxyForURL(u, h) { return h === 'evil.example' || h === 'cdn.example' || h.indexOf('2001:db8') >= 0 ? 'PROXY 127.0.0.1:${server.address().port}' : 'DIRECT'; }`;
    await blank.wc.session.setProxy({ mode: 'pac_script', pacScript: `data:application/x-ns-proxy-autoconfig;base64,${Buffer.from(pac).toString('base64')}` });
    const evil = await open('http://evil.example/plain');
    check('a page from outside loads', /Sign in/.test(await evil.text()));
    check('it reaches other sites', await reads(evil, 'http://cdn.example/data') === 'data');
    check('it does not reach localhost by name', await reads(evil, at('localhost', '/data')) === 'refused');
    check('nor by an address written as IPv6', await reads(evil, at('[::ffff:127.0.0.1]', '/data')) === 'refused');
    const quiet = hits.length;
    check('nor by a public name that answers with a private address', await reads(evil, at('api.inside.example', '/data')) === 'refused');
    check('and the private server never heard of it', hits.length === quiet, hits.slice(quiet));
    check('nor from a blank frame it makes', await inPage(evil, `(() => { const i = document.createElement('iframe'); document.body.append(i); return i.contentWindow.fetch(${JSON.stringify(at('localhost', '/data'))}).then((r) => r.text(), () => 'refused'); })()`) === 'refused');
    check('nor from a sandboxed one', await inPage(evil, `new Promise((r) => { addEventListener('message', (e) => r(e.data), { once: true }); const i = document.createElement('iframe'); i.sandbox = 'allow-scripts'; i.srcdoc = '<script>fetch(${JSON.stringify(at('localhost', '/data')).replaceAll('"', '&quot;')}).then((r) => r.text(), () => "refused").then((t) => parent.postMessage(t, "*"))<\\/script>'.replaceAll('&quot;', '"'); document.body.append(i); })`) === 'refused');
    check('nor in a frame', !await inPage(evil, `new Promise((r) => { const i = document.createElement('iframe'); i.src = ${JSON.stringify(at('frame.inside.example', '/plain'))}; i.onload = i.onerror = () => r(1); document.body.append(i); setTimeout(r, 1500); })`).then(() => hits.slice(quiet).some((h) => /frame/.test(h))));
    check('and the console says so', evil.consoleLog({}).some((c) => /Conn blocked http:\/\/evil\.example from reaching private/.test(c.message)));

    const { session } = evil.wc;
    const real = session.resolveHost;
    session.resolveHost = async () => ({ endpoints: [{ address: '203.0.113.7', family: 'ipv4' }] });
    check('nor by a name that changes its answer after Conn asked', await reads(evil, at('rebind.inside.example', '/data')) === 'refused');
    session.resolveHost = real;
    const sockets = hits.length;
    await inPage(evil, `new Promise((r) => { const s = new WebSocket(${JSON.stringify(at('localhost', '/data').replace('http', 'ws'))}); s.onclose = s.onerror = () => r(1); })`);
    check('nor over a WebSocket', hits.length === sockets);

    const ask = JSON.stringify(at('localhost', '/data'));
    const own = JSON.stringify('http://evil.example/data');
    const workers = {
      worker: (u) => `new Promise((r) => { const w = new Worker('/worker.js'); w.onmessage = (e) => r(e.data); w.postMessage(${u}); })`,
      'shared worker': (u) => `new Promise((r) => { const w = new SharedWorker('/worker.js'); w.port.onmessage = (e) => r(e.data); w.port.postMessage(${u}); })`,
      'service worker': (u) => `navigator.serviceWorker.register('/worker.js').then(() => navigator.serviceWorker.ready).then((reg) => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = (e) => r(e.data); reg.active.postMessage(${u}, [c.port2]); }))`,
    };
    for (const [kind, asks] of Object.entries(workers)) {
      const got = [await Promise.race([inPage(evil, asks(own)), wait(5000)]), await Promise.race([inPage(evil, asks(ask)), wait(5000)])];
      check(`nor from a ${kind} that hides who sent it, which still reads its own site`, got[0] === 'data' && got[1] === 'refused', got);
    }

    const six = await open('http://[2001:db8::1]/plain');
    check('nor from a public IPv6 address', /Sign in/.test(await six.text()) && await reads(six, at('localhost', '/data')) === 'refused');
    six.dispose();

    const local = await open(at('localhost', '/plain'));
    check('a local page still reaches local servers', await reads(local, at('localhost', '/data')) === 'data' && await reads(local, at('api.inside.example', '/data')) === 'data');
    const company = await open(at('app.inside.example', '/plain'));
    check('and so does a page the local network served by a public name', await reads(company, at('api.inside.example', '/data')) === 'data');
    for (const pane of [blank, evil, local, company]) pane.dispose();
  });

  await part('pages without a document of their own', async () => {
    const pane = await open(at('shop.test', '/plain'));
    const r = await Promise.race([pane.navigate('http://shop.test:1/'), wait(8000)]);
    check('a page that failed to load comes back with its error', /ERR_/.test(r?.error || ''), r || 'nothing');
    const s = await Promise.race([pane.snapshot().catch((err) => err.message), wait(5000)]);
    check('and a snapshot of it answers', typeof s === 'string', s || 'nothing');
    await pane.navigate(at('shop.test', '/sandboxed'));
    check('a page whose own policy stops scripts is read', /button "Go"/.test(await pane.snapshot()));
    await pane.navigate(at('shop.test', '/plain'));
    check('and the next page works', /button "Go"/.test(await pane.snapshot()));
    pane.dispose();
  });

  server.closeAllConnections();
  console.log(bad ? `${bad} failed` : 'all passed');
  app.exit(bad ? 1 : 0);
}).catch((e) => { console.error(e); app.exit(1); });
