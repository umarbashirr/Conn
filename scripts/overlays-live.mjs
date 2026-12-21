/* Live proof of the desktop overlay foundation (docs/plans/desktop/plan.md
   D1). Boots Conn on a hidden X display with the test overlay
   (CONN_DESKTOP_PROBE=1), then, with real X input:

   - the overlay is on top of Conn's window, takes no focus, and its window
     shape is only the pill it draws;
   - a click beside the pill reaches Conn's window, a click on it the overlay;
   - it stays up with Conn's window hidden, comes back after its page
     crashes, and the global shortcut hides and shows it;
   - a permission card reaches it through the team view, and Deny from it
     reaches the agent through the action table.

     npx vite build && node scripts/overlays-live.mjs [--keep]

   Needs Xvfb, python3 with Pillow, libXtst and libXext. Screenshots land in
   $CONN_VERIFY_SHOTS (default /tmp/verify-evidence). */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { boot, stop, evaluate, perm, decided } from '../.claude/skills/verify/drive.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = process.env.CONN_VERIFY_SHOTS || path.join(os.tmpdir(), 'verify-evidence');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

process.env.CONN_DESKTOP_PROBE = '1';
const s = await boot({ xvfb: true });
console.log(`session ${s.dir}`);

const inMain = (expr) => evaluate(s, expr, { main: true, awaitPromise: true });
const inApp = (expr) => evaluate(s, expr, { awaitPromise: true });
const OVERLAY = 'electron.BrowserWindow.getAllWindows().find((w) => /desktop\\.html\\?overlay=probe/.test(w.webContents.getURL()))';
const APP = 'electron.BrowserWindow.getAllWindows().find((w) => /index\\.html/.test(w.webContents.getURL()))';
const inOverlay = (js) => inMain(`${OVERLAY}.webContents.executeJavaScript(${JSON.stringify(js)})`);
const display = await inMain('globalThis.__display()');
const x = (...args) => JSON.parse(execFileSync('python3', ['-I', path.join(root, 'scripts/lib/xprobe.py'), ...args], { env: { ...process.env, ...display }, encoding: 'utf8' }) || 'null');
const xclick = (px, py) => execFileSync('python3', ['-I', path.join(root, '.claude/skills/verify/xinput.py'), String(Math.round(px)), String(Math.round(py))], { env: { ...process.env, ...display } });
const xid = (w) => inMain(`'0x' + ${w}.getNativeWindowHandle().readUInt32LE(0).toString(16)`);
let passed = 0;
const pass = (what) => { passed++; console.log(`PASS ${what}`); };

async function until(label, test, ms = 5000) {
  const end = Date.now() + ms;
  for (;;) {
    const hit = await test();
    if (hit) return hit;
    if (Date.now() > end) throw new Error(`timed out: ${label}`);
    await sleep(150);
  }
}

try {
  await until('the overlay shows', () => inMain(`!!${OVERLAY}?.isVisible()`));
  const pill = JSON.parse(await until('the pill is drawn', () => inOverlay('JSON.stringify(document.querySelector("[data-slot=desktop-probe]")?.getBoundingClientRect() || null)').then((r) => (r !== 'null' ? r : null))));
  const o = await inMain(`(() => { const w = ${OVERLAY}; return { bounds: w.getBounds(), top: w.isAlwaysOnTop(), focusable: w.isFocusable(), focused: w.isFocused() }; })()`);
  const ids = { overlay: await xid(OVERLAY), app: await xid(APP) };
  assert.equal(o.top, true);
  assert.equal(o.focusable, false);
  assert.equal(o.focused, false);
  assert.equal(await inMain(`${APP}.isFocused()`), true);
  assert.deepEqual(x('stack', ids.app, ids.overlay), [ids.app, ids.overlay], 'the overlay is above Conn\'s window');
  assert.equal(x('focus'), ids.app, 'the keyboard stays with Conn\'s window');
  pass(`the overlay opens on top, unfocused, at ${JSON.stringify(o.bounds)}`);
  // Before anything moves the focus: with no window manager on this display,
  // Chromium raising Conn's window later is not held below the overlay.
  console.log(`screen ${x('shot', path.join(SHOTS, 'desktop-overlay-probe.png'))}`);

  const shape = x('shape', ids.overlay);
  const want = { x: Math.floor(pill.x), y: Math.floor(pill.y), width: Math.ceil(pill.x + pill.width) - Math.floor(pill.x), height: Math.ceil(pill.y + pill.height) - Math.floor(pill.y) };
  assert.deepEqual(shape, [want], 'the window is cut to the pill');
  pass(`the window's X shape is the pill alone: ${JSON.stringify(shape)} of a ${o.bounds.width}x${o.bounds.height} canvas`);


  await inApp('(window.__hits = [], addEventListener("mousedown", (e) => __hits.push([e.screenX, e.screenY]), true), 1)');
  // Low in the canvas: Conn's title bar is a drag region, where a page sees no mousedown.
  const beside = { x: o.bounds.x + 20, y: o.bounds.y + o.bounds.height - 20 };
  xclick(beside.x, beside.y);
  await sleep(400);
  assert.deepEqual(await inApp('__hits'), [[beside.x, beside.y]], 'Conn\'s window got the click beside the pill');
  assert.equal(await inOverlay('document.querySelector("[data-slot=desktop-probe]").dataset.clicks'), '0');
  pass(`a click beside the pill, inside the overlay's canvas, reached Conn's window at ${beside.x},${beside.y}`);

  // On the pill, at a point Conn's window also covers.
  const appRight = await inMain(`(() => { const b = ${APP}.getBounds(); return b.x + b.width; })()`);
  const on = { x: Math.min(o.bounds.x + pill.x + 10, appRight - 5), y: o.bounds.y + Math.round(pill.y + pill.height / 2) };
  assert.ok(on.x > o.bounds.x + pill.x, 'the test point is on the pill and over Conn\'s window');
  xclick(on.x, on.y);
  await until('the pill counts the click', async () => (await inOverlay('document.querySelector("[data-slot=desktop-probe]").dataset.clicks')) === '1');
  assert.equal((await inApp('__hits')).length, 1, 'Conn\'s window did not get it');
  assert.equal(await inMain(`${OVERLAY}.isFocused()`), false);
  assert.equal(x('focus'), ids.app);
  pass('a click on the pill reached the overlay only, and the keyboard stayed with Conn\'s window');

  await inMain(`${APP}.hide()`);
  await sleep(300);
  assert.equal(await inMain(`${APP}.isVisible()`), false);
  assert.equal(await inMain(`${OVERLAY}.isVisible()`), true);
  await inMain(`${APP}.show()`);
  pass('the overlay stays up while Conn\'s window is hidden');

  const pid = await inMain(`${OVERLAY}.webContents.getOSProcessId()`);
  await inMain(`${OVERLAY}.webContents.forcefullyCrashRenderer()`);
  await until('a new page', async () => (await inMain(`${OVERLAY}.webContents.getOSProcessId()`)) !== pid);
  await until('the reloaded overlay shows again', () => inMain(`${OVERLAY}.isVisible()`));
  pass('a crashed overlay page is reloaded and shows again');

  // What a window manager is asked for when the overlay shows: the above
  // layer, which is what keeps it on top of other apps under GNOME.
  const watcher = spawn('python3', ['-I', path.join(root, 'scripts/lib/xprobe.py'), 'watch', '4'], { env: { ...process.env, ...display } });
  let asked = '';
  watcher.stdout.on('data', (b) => { asked += b; });
  await until('the watcher is up', () => asked.includes('watching'));
  x('key', 'Control_L', 'Alt_L', 'o');
  await until('hidden by the shortcut', async () => !(await inMain(`${OVERLAY}.isVisible()`)));
  x('key', 'Control_L', 'Alt_L', 'o');
  await until('shown by the shortcut', () => inMain(`${OVERLAY}.isVisible()`));
  pass('Ctrl+Alt+O, a real key press, hides and shows the overlay');
  await until('the above request', () => asked.split('\n').some((l) => l.includes(ids.overlay) && l.includes('"add"') && l.includes('_NET_WM_STATE_ABOVE')));
  watcher.kill();
  pass('showing it asks the window manager to keep it above other windows (_NET_WM_STATE_ABOVE)');

  // The harness's agent does not hold the card itself; a real one does.
  await perm(s, { tool: 'Bash', input: { command: 'rm -rf build' } }).then(async (id) => {
    await inMain(`(globalThis.__agent.pending.set(${JSON.stringify(id)}, { resolve() {}, tool: 'Bash', input: {} }), 1)`);
    await perm(s, { id, tool: 'Bash', input: { command: 'rm -rf build' }, announce: false });
    const need = JSON.parse(await until('the card reaches the overlay', () => inOverlay(`connDesktop.state().then((st) => JSON.stringify(st.team.needs.find((n) => n.decide?.id === ${JSON.stringify(id)}) || ''))`).then((v) => (v !== '""' ? v : null))));
    assert.equal(need.kind, 'permission');
    assert.equal(need.command, 'rm -rf build');
    // Pushed, not only pulled: the pill redraws from the debounced push.
    await until('the pill shows it', async () => /1 waiting/.test(await inOverlay('document.querySelector("[data-slot=desktop-probe]").textContent')));
    const res = JSON.parse(await inOverlay(`connDesktop.act('decide', ${JSON.stringify({ ...need.decide, decision: 'deny' })}).then(JSON.stringify)`));
    assert.ok(!res.error, JSON.stringify(res));
    assert.equal(await decided(s, id), 'deny');
    pass(`a permission card reached the overlay's team view, and Deny from it reached the agent (${id})`);
  });

  // Xvfb has one fixed screen, so the display is made to report a smaller
  // work area and the change event is sent the way Electron sends it.
  await inMain(`(() => { const sc = electron.screen; const real = sc.getPrimaryDisplay.bind(sc); globalThis.__realPrimary = real; sc.getPrimaryDisplay = () => ({ ...real(), workArea: { x: 0, y: 100, width: 1200, height: 800 } }); sc.emit('display-metrics-changed', {}, sc.getPrimaryDisplay(), ['workArea']); return 1; })()`);
  const moved = await until('refit', async () => { const b = await inMain(`${OVERLAY}.getBounds()`); return b.x === 1200 - 360 - 12 && b.y === 112 ? b : null; });
  await inMain(`(() => { electron.screen.getPrimaryDisplay = globalThis.__realPrimary; electron.screen.emit('display-metrics-changed', {}, electron.screen.getPrimaryDisplay(), ['workArea']); return 1; })()`);
  await until('back', async () => (await inMain(`${OVERLAY}.getBounds()`)).x === o.bounds.x);
  pass(`a display change refits the overlay (${JSON.stringify(moved)}) and back`);

  await inApp('window.conn.settings.set({ desktop: { hideShortcut: "Ctrl+Shift+F12" } }).then(() => 1)');
  assert.deepEqual(await inMain('[electron.globalShortcut.isRegistered("CommandOrControl+Alt+O"), electron.globalShortcut.isRegistered("Ctrl+Shift+F12")]'), [false, true]);
  pass('a settings change rebinds the hide shortcut');

  const refused = JSON.parse(await inOverlay('Promise.all([connDesktop.act("rm", {}), connDesktop.act("decide", { chat: "c", id: "p", decision: "maybe" })]).then(JSON.stringify)'));
  assert.deepEqual(refused, [{ error: 'unknown action' }, { error: 'bad decide' }]);
  pass('over real IPC, an unknown action and a malformed one are refused');

  console.log(`\n${passed} live checks passed`);
} finally {
  if (!process.argv.includes('--keep')) await stop(s);
}
