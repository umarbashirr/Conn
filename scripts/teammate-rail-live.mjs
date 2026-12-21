/* Live proof of the teammate rail (docs/plans/desktop/plan.md D3). Boots
   Conn on a hidden X display with the real claude CLI against the local
   stand-in (drive.mjs --claude), adds two teammates, then, with real X input
   where it matters:

   - the rail shows the throwaway HOME's teammates, in the app's order, on
     the right edge, cut to what it draws;
   - hovering a face says its name and line;
   - clicking a face opens its floating chat, which takes the keyboard;
     a message typed there with X keys is sent, the teammate works (a dot),
     and its reply lands in the floating chat;
   - the same message and reply are in the app's chat for that teammate;
   - a permission card makes the face read "needs you";
   - Esc closes the chat and gives the keyboard back; the keyboard going to
     another window closes it too;
   - the face's menu hides it from the rail, and Settings > Desktop puts it
     back;
   - the left edge setting moves the rail;
   - + opens Conn, hidden in the tray, on the bot designer;
   - the rail and its chat follow the light theme.

     npx vite build && node scripts/teammate-rail-live.mjs [--keep]

   Needs Xvfb, python3 with Pillow, libXtst and libXext, and the claude CLI.
   Screenshots land in $CONN_VERIFY_SHOTS (default /tmp/verify-evidence). */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { boot, stop, evaluate, shot, click, key } from '../.claude/skills/verify/drive.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = process.env.CONN_VERIFY_SHOTS || path.join(os.tmpdir(), 'verify-evidence');
fs.mkdirSync(SHOTS, { recursive: true });
const J = JSON.stringify;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const s = await boot({ xvfb: true, claude: true });
console.log(`session ${s.dir}`);

const inMain = (expr) => evaluate(s, expr, { main: true, awaitPromise: true });
const inApp = (expr) => evaluate(s, expr, { awaitPromise: true });
const RAIL = 'electron.BrowserWindow.getAllWindows().find((w) => /desktop\\.html\\?overlay=rail/.test(w.webContents.getURL()))';
const APP = 'electron.BrowserWindow.getAllWindows().find((w) => /index\\.html/.test(w.webContents.getURL()))';
const inRail = (js) => inMain(`${RAIL}.webContents.executeJavaScript(${J(js)})`);
const display = await inMain('globalThis.__display()');
const xenv = { ...process.env, ...display };
const x = (...args) => JSON.parse(execFileSync('python3', ['-I', path.join(root, 'scripts/lib/xprobe.py'), ...args], { env: xenv, encoding: 'utf8' }) || 'null');
const xclick = (px, py) => execFileSync('python3', ['-I', path.join(root, '.claude/skills/verify/xinput.py'), String(Math.round(px)), String(Math.round(py))], { env: xenv });
const xid = (w) => inMain(`'0x' + ${w}.getNativeWindowHandle().readUInt32LE(0).toString(16)`);
// Text typed through X, one key (and Shift) at a time, into whatever has the X focus.
const KEYS = { ' ': ['space'], ':': ['Shift_L', 'colon'], '.': ['period'], ';': ['semicolon'] };
const xtype = (text) => { for (const ch of text) x('key', ...(KEYS[ch] || [ch])); };
let passed = 0;
const pass = (what) => { passed++; console.log(`PASS ${what}`); };

async function until(label, test, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    const hit = await test();
    if (hit) return hit;
    if (Date.now() > end) throw new Error(`timed out: ${label}`);
    await sleep(150);
  }
}

// A box in the rail's page, in screen pixels.
async function box(selector) {
  const r = await inRail(`JSON.stringify(document.querySelector(${J(selector)})?.getBoundingClientRect() || null)`);
  if (r === 'null') return null;
  const b = JSON.parse(r);
  const o = await inMain(`${RAIL}.getBounds()`);
  return { x: o.x + b.x, y: o.y + b.y, width: b.width, height: b.height, cx: o.x + b.x + b.width / 2, cy: o.y + b.y + b.height / 2 };
}
const railText = (selector) => inRail(`document.querySelector(${J(selector)})?.textContent || ''`);

try {
  const made = [];
  for (const [name, role] of [['Ada', 'Writes the docs'], ['Ben', 'Reviews code']]) {
    const r = await inApp(`window.conn.teammates.create(${J({ name, role, dir: s.project, mode: 'ask' })})`);
    assert.ok(r?.teammate?.id, J(r));
    made.push(r.teammate);
  }
  const [ada, ben] = made;

  // --- the rail shows the team, in the app's order
  await until('the rail shows', () => inMain(`!!${RAIL}?.isVisible()`), 15000);
  const order = await until('both faces', async () => {
    const ids = JSON.parse(await inRail('JSON.stringify([...document.querySelectorAll("[data-rail-teammate]")].map((e) => e.dataset.railTeammate))'));
    return ids.length === 2 ? ids : null;
  });
  const appOrder = (await inApp('window.conn.teammates.list()')).map((t) => t.id);
  assert.deepEqual(order, appOrder, 'the rail is in the app\'s order');
  const rb = await inMain(`(() => { const w = ${RAIL}; return { bounds: w.getBounds(), top: w.isAlwaysOnTop(), focused: w.isFocused() }; })()`);
  const work = await inMain('electron.screen.getPrimaryDisplay().workArea');
  assert.equal(rb.bounds.x + rb.bounds.width, work.x + work.width - 12, 'on the right edge');
  assert.equal(rb.top, true);
  assert.equal(rb.focused, false, 'opening takes no keyboard');
  const ids = { rail: await xid(RAIL), app: await xid(APP) };
  const nav = await box('[data-slot=teammate-rail]');
  const shape = x('shape', ids.rail);
  assert.equal(shape.length, 1, J(shape));
  assert.equal(shape[0].height, Math.round(nav.height), 'the window is cut to the rail alone');
  console.log(`screen ${x('shot', path.join(SHOTS, 'rail-1-faces.png'))}`);
  pass(`the rail shows ${order.length} teammates in the app's order on the right edge, cut to ${J(shape[0])}`);

  // --- hover says the name and line (the pointer moved by X)
  const adaFace = await box(`[data-rail-teammate="${ada.id}"]`);
  execFileSync('python3', ['-I', '-c', `import ctypes;x=ctypes.cdll.LoadLibrary('libX11.so.6');t=ctypes.cdll.LoadLibrary('libXtst.so.6');x.XOpenDisplay.restype=ctypes.c_void_p;d=ctypes.c_void_p(x.XOpenDisplay(None));t.XTestFakeMotionEvent(d,-1,${Math.round(adaFace.cx)},${Math.round(adaFace.cy)},0);x.XFlush(d)`], { env: xenv });
  const hover = await until('the hover card', async () => { const t = await railText('[data-slot=rail-hover]'); return t || null; });
  assert.match(hover, /^Ada/);
  assert.match(hover, /No conversations yet/);
  console.log(`screen ${x('shot', path.join(SHOTS, 'rail-2-hover.png'))}`);
  pass(`hovering Ada's face shows "${hover}"`);

  // --- click opens the floating chat, which takes the keyboard
  xclick(adaFace.cx, adaFace.cy);
  await until('the chat opens', async () => (await inRail('document.querySelector("[data-slot=rail-chat]")?.dataset.teammate')) === ada.id);
  await until('the composer has the keyboard', async () => (await inRail('document.activeElement?.dataset.slot')) === 'rail-chat-input' && await inMain(`${RAIL}.isFocused()`));
  assert.equal(x('focus'), ids.rail, 'X focus is on the rail');
  pass('a click on Ada\'s face opens her chat, and its composer takes the keyboard');

  // --- a message typed with X keys is sent; Ada works, then replies
  xtype('wait 2 ;; say: hello from the rail.');
  assert.equal(await inRail('document.querySelector("[data-slot=rail-chat-input]").value'), 'wait 2 ;; say: hello from the rail.');
  x('key', 'Return');
  await until('Ada works', async () => (await inRail(`document.querySelector('[data-rail-teammate="${ada.id}"] [data-slot=rail-dot]')?.dataset.dot`)) === 'working', 20000);
  console.log(`screen ${x('shot', path.join(SHOTS, 'rail-3-working.png'))}`);
  pass('the message went out and Ada\'s face shows the working dot');
  await until('the reply in the floating chat', async () => /hello from the rail\./.test(await railText('[data-rail-row=bot]')), 30000);
  const person = await railText('[data-rail-row=person]');
  assert.match(person, /wait 2 ;; say: hello from the rail\./);
  console.log(`screen ${x('shot', path.join(SHOTS, 'rail-4-reply.png'))}`);
  pass('Ada\'s reply landed in the floating chat under the message');

  // --- the same conversation is Ada's chat in the app
  await inApp(`document.querySelector('[data-teammate="${ada.id}"]')?.click(), 1`);
  await until('Ada\'s chat in the app', async () => {
    const t = await inApp('document.body.innerText');
    return /wait 2 ;; say: hello from the rail\./.test(t) && /hello from the rail\./.test(t.replace('wait 2 ;; say: hello from the rail.', '')) ? t : null;
  }, 15000);
  assert.ok(await inApp(`!!document.querySelector('[data-teammate-pill="${ada.id}"]')`), 'the app shows Ada\'s chat');
  const appShot = await shot(s, path.join(SHOTS, 'rail-5-app-chat.png'), { preview: false });
  console.log(`app ${appShot}`);
  pass('the message and reply are in Ada\'s chat in the app');

  // --- a permission card reads as needs you
  xclick(adaFace.cx, adaFace.cy);
  await until('the chat closes on its face', async () => !(await inRail('!!document.querySelector("[data-slot=rail-chat]")')));
  xclick(adaFace.cx, adaFace.cy);
  await until('open again', async () => (await inRail('document.activeElement?.dataset.slot')) === 'rail-chat-input');
  // A teammate has no shell; its question card is what waits on the person.
  // JSON is long to press key by key, so it goes in as typed characters.
  const ask = `tool AskUserQuestion ${J({ questions: [{ question: 'Ship the docs today?', header: 'Ship', options: [{ label: 'Yes', description: 'Now' }, { label: 'No', description: 'Later' }], multiSelect: false }] })}`;
  await inMain(`(() => { const wc = ${RAIL}.webContents; for (const ch of ${J(ask)}) wc.sendInputEvent({ type: 'char', keyCode: ch }); return 1; })()`);
  await until('typed', async () => (await inRail('document.querySelector("[data-slot=rail-chat-input]").value')) === ask);
  x('key', 'Return');
  await until('Ada needs you', async () => (await inRail(`document.querySelector('[data-rail-teammate="${ada.id}"]')?.dataset.state`)) === 'needs', 30000);
  assert.equal(await inRail(`document.querySelector('[data-rail-teammate="${ada.id}"] [data-slot=rail-dot]')?.dataset.dot`), 'needs');
  await until('the needs line in the chat', async () => /Ship the docs today/.test(await railText('[data-slot=rail-chat-needs]')));
  console.log(`screen ${x('shot', path.join(SHOTS, 'rail-6-needs.png'))}`);
  const need = JSON.parse(await inRail(`connDesktop.state().then((st) => JSON.stringify(st.team.needs.find((n) => n.teammate === ${J(ada.id)})))`));
  const denied = JSON.parse(await inRail(`connDesktop.act('decide', ${J({ ...need.decide, decision: 'deny' })}).then(JSON.stringify)`));
  assert.ok(!denied.error, J(denied));
  pass(`a permission card makes Ada's face read "needs you" ("${need.title}"), and it was denied`);

  // --- Esc closes it and gives the keyboard back
  x('key', 'Escape');
  await until('Esc closes the chat', async () => !(await inRail('!!document.querySelector("[data-slot=rail-chat]")')));
  await until('the keyboard is given back', async () => !(await inMain(`${RAIL}.isFocused()`)));
  pass('Esc closes the chat and the rail gives the keyboard back');

  // --- the keyboard going to another window closes it (a click outside)
  xclick(adaFace.cx, adaFace.cy);
  await until('open again', async () => (await inRail('document.activeElement?.dataset.slot')) === 'rail-chat-input');
  // Xvfb has no window manager to move the focus on a click, so the other
  // window takes it the way a window manager would give it.
  await inMain(`${APP}.focus()`);
  await until('a click away closes the chat', async () => !(await inRail('!!document.querySelector("[data-slot=rail-chat]")')));
  pass('the keyboard going to another window closes the chat');

  // --- the face's menu hides it from the rail
  const benFace = await box(`[data-rail-teammate="${ben.id}"]`);
  const local = { x: Math.round(benFace.cx - rb.bounds.x), y: Math.round(benFace.cy - rb.bounds.y) };
  await inMain(`(() => { const wc = ${RAIL}.webContents; wc.sendInputEvent({ type: 'mouseDown', x: ${local.x}, y: ${local.y}, button: 'right', clickCount: 1 }); wc.sendInputEvent({ type: 'mouseUp', x: ${local.x}, y: ${local.y}, button: 'right', clickCount: 1 }); return 1; })()`);
  const hide = await until('the menu', () => box('[data-slot=rail-hide]'));
  console.log(`screen ${x('shot', path.join(SHOTS, 'rail-7-menu.png'))}`);
  xclick(hide.cx, hide.cy);
  await until('Ben is off the rail', async () => !(await inRail(`!!document.querySelector('[data-rail-teammate="${ben.id}"]')`)));
  assert.deepEqual((await inApp('window.conn.settings.get()')).desktop.railHidden, [ben.id]);
  pass('the face\'s menu hides Ben from the rail (desktop.railHidden)');

  // --- Settings > Desktop lists him, and Show puts him back
  await click(s, 'css=button[title="Settings (Ctrl+,)"]');
  await until('Settings is open', () => inApp('!!document.querySelector("[role=dialog]")'));
  await click(s, 'Desktop');
  await until('Ben listed as hidden', () => inApp(`!!document.querySelector('[data-rail-show="${ben.id}"]')`));
  console.log(`app ${await shot(s, path.join(SHOTS, 'rail-8-settings.png'), { preview: false })}`);
  await click(s, `css=[data-rail-show="${ben.id}"]`);
  await until('Ben is back on the rail', () => inRail(`!!document.querySelector('[data-rail-teammate="${ben.id}"]')`));
  assert.deepEqual((await inApp('window.conn.settings.get()')).desktop.railHidden, []);
  await key(s, 'Escape');
  await until('Settings is closed', async () => !(await inApp('!!document.querySelector("[role=dialog]")')));
  pass('Settings > Desktop lists Ben as hidden, and Show puts him back on the rail');

  // --- the left edge
  await inApp('window.conn.settings.set({ desktop: { edge: "left" } }).then(() => 1)');
  await until('the rail on the left', async () => (await inMain(`${RAIL}.getBounds()`)).x === work.x + 12);
  await until('drawn on the left', async () => (await box('[data-slot=teammate-rail]'))?.x < work.x + 100);
  // Settings, clicked in Conn's window, raised it, and with no window manager
  // on this display nothing keeps the rail above it (one honours the
  // _NET_WM_STATE_ABOVE overlays-live.mjs checks). The shot is taken with
  // Conn's window out of the way.
  await inMain(`${APP}.hide()`);
  await sleep(300);
  console.log(`screen ${x('shot', path.join(SHOTS, 'rail-9-left.png'))}`);
  await inMain(`${APP}.show()`);
  pass('the edge setting moves the rail to the left edge');

  // --- + opens Conn, hidden in the tray, on the bot designer. (Xvfb has no
  // window manager to minimise to, so the window is hidden the way the tray
  // hides it.)
  await inMain(`${APP}.hide()`);
  await until('hidden', async () => !(await inMain(`${APP}.isVisible()`)));
  assert.equal(await inMain(`${RAIL}.isVisible()`), true, 'the rail stays up');
  const plus = await box('[data-slot=rail-new-teammate]');
  xclick(plus.cx, plus.cy);
  await until('Conn is back', () => inMain(`${APP}.isVisible()`));
  await until('on the bot designer', async () => /New teammate/.test(await inApp('[...document.querySelectorAll("[role=dialog]")].map((d) => d.textContent).join(" ")')));
  console.log(`app ${await shot(s, path.join(SHOTS, 'rail-10-designer.png'), { preview: false })}`);
  pass('+ brings Conn back from the tray, on the bot designer');

  // --- light: the rail and its chat follow Conn's theme
  await key(s, 'Escape');
  await inApp('window.conn.settings.set({ appearance: { theme: "light" } }).then(() => 1)');
  await until('the rail is light', async () => (await inRail('document.documentElement.dataset.theme')) === 'light');
  await inMain(`${APP}.hide()`);
  const adaLeft = await box(`[data-rail-teammate="${ada.id}"]`);
  xclick(adaLeft.cx, adaLeft.cy);
  await until('the chat, light', () => railText('[data-rail-row=bot]'));
  await sleep(300);
  console.log(`screen ${x('shot', path.join(SHOTS, 'rail-11-light.png'))}`);
  pass('the rail and its chat follow Conn\'s light theme');

  console.log(`\n${passed} live checks passed`);
} finally {
  if (!process.argv.includes('--keep')) await stop(s);
}
