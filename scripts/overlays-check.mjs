/* Desktop overlays (docs/plans/desktop/plan.md D1): the action table refuses
   unknown actions and malformed input and hands the rest to the phone's
   handlers; the desktop settings' defaults and validation; Wayland
   detection; where a canvas goes and the shapes it is cut to. */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { runAction, blockedWhy, ACTIONS, KINDS } = require('../src/main/overlays.js');
const { fitInto, cleanShapes } = require('../src/main/overlay-window.js');
const { normalize, DEFAULTS } = require('../src/main/settings.js');
const { isAccelerator } = require('../src/shared/accelerator.js');

let passed = 0;
const pass = (what) => { passed++; console.log(`PASS ${what}`); };

// A handler per action that records what it was called with.
const calls = [];
const handlers = Object.fromEntries(Object.keys(ACTIONS).map((name) => [name, async (args) => { calls.push([name, args]); return { done: name }; }]));

{
  for (const name of ['nope', '', null, 42, 'toString', '__proto__', 'constructor']) {
    assert.deepEqual(await runAction(handlers, name, {}), { error: 'unknown action' }, String(name));
  }
  assert.equal(calls.length, 0);
  pass('unknown actions are refused, inherited names included');
}

{
  const bad = [
    ['answer', null], ['answer', []], ['answer', 'id'], ['answer', {}], ['answer', { id: '' }], ['answer', { id: 'a', labels: 'x' }],
    ['answer', { id: 'a', labels: [1] }], ['answer', { id: 'a', labels: Array(21).fill('x') }], ['answer', { id: 'a', other: 3 }],
    ['answer', { id: 'a', dismissed: 'yes' }], ['answer', { id: 'a', extra: 1 }],
    ['decide', { chat: 'c', id: 'p' }], ['decide', { chat: 'c', id: 'p', decision: 'maybe' }], ['decide', { chat: '', id: 'p', decision: 'allow' }],
    ['decide', { chat: 'c', id: 'p', decision: 'deny', input: {} }], ['decide', { chat: 'c', id: 'p', decision: 'allow', input: [] }],
    ['send', { text: 'hi' }], ['send', { text: '', teammate: 'tm_a' }], ['send', { text: '   ', teammate: 'tm_a' }],
    ['send', { text: 'hi', teammate: 'tm a' }], ['send', { text: 'hi', chat: 'c' }], ['send', { text: 'hi', teammate: 'tm_a', session: 'c', chat: 'c' }],
    ['send', { text: 'hi', teammate: 'tm_a', images: [] }],
    ['stop', {}], ['stop', { chat: 3 }],
    ['run', {}], ['run', { routine: 'has space' }],
    ['dismiss', { id: 'perm:1' }], ['dismiss', {}],
    ['open', { chat: '' }], ['open', { page: 'x' }], ['open', { designer: 'yes' }], ['open', { designer: false }], ['open', { designer: true, chat: 'c' }],
    ['history', {}], ['history', { teammate: 'tm a' }], ['history', { teammate: 'tm_a', session: 'has space' }], ['history', { teammate: 'tm_a', chat: 'c' }],
    ['hideTeammate', {}], ['hideTeammate', { teammate: '../x' }], ['hideTeammate', { teammate: 'tm_a', all: true }],
  ];
  for (const [name, args] of bad) {
    assert.deepEqual(await runAction(handlers, name, args), { error: `bad ${name}` }, `${name} ${JSON.stringify(args)}`);
  }
  assert.equal(calls.length, 0, 'no handler sees malformed input');
  pass(`malformed input is refused before any handler (${bad.length} cases)`);
}

{
  calls.length = 0;
  assert.deepEqual(await runAction(handlers, 'answer', { id: 'act_1', labels: ['Yes'] }), { ok: true, done: 'answer' });
  assert.deepEqual(calls.at(-1), ['answer', { id: 'act_1', labels: ['Yes'], other: '', dismissed: false }]);
  await runAction(handlers, 'decide', { chat: 'h:claude:1', id: 'p1', decision: 'deny' });
  assert.deepEqual(calls.at(-1), ['decide', { chat: 'h:claude:1', id: 'p1', decision: 'deny' }]);
  await runAction(handlers, 'send', { text: 'hello', teammate: 'tm_ab12' });
  const sent = calls.at(-1)[1];
  assert.match(sent.chat, /^desktop-[0-9a-f]{12}$/, 'a teammate send with no chat gets a fresh chat');
  assert.deepEqual({ ...sent, chat: 'x' }, { chat: 'x', text: 'hello', teammate: 'tm_ab12', session: null, project: null });
  await runAction(handlers, 'send', { text: 'again', chat: 'phone-k1', project: '/tmp/shop' });
  assert.equal(calls.at(-1)[1].chat, 'phone-k1');
  for (const [name, args] of [['stop', { chat: 'c1' }], ['run', { routine: 'rt_1' }], ['dismiss', { id: 'failed:run_1' }], ['open', {}], ['open', { chat: 'c1' }]]) {
    assert.deepEqual(await runAction(handlers, name, args), { ok: true, done: name });
  }
  assert.deepEqual(calls.at(-2), ['open', { chat: null }]);
  await runAction(handlers, 'open', { designer: true });
  assert.deepEqual(calls.at(-1), ['open', { chat: null, designer: true }]);
  await runAction(handlers, 'history', { teammate: 'tm_ab12' });
  assert.deepEqual(calls.at(-1), ['history', { teammate: 'tm_ab12', session: null }]);
  await runAction(handlers, 'history', { teammate: 'tm_ab12', session: '57826886-aa' });
  assert.deepEqual(calls.at(-1), ['history', { teammate: 'tm_ab12', session: '57826886-aa' }]);
  await runAction(handlers, 'hideTeammate', { teammate: 'tm_ab12' });
  assert.deepEqual(calls.at(-1), ['hideTeammate', { teammate: 'tm_ab12' }]);
  pass('well-formed actions reach their handler with parsed arguments');
}

{
  const failing = { decide: async () => ({ error: 'gone', already: true }), stop: async () => { throw new Error('boom'); }, run: () => undefined };
  assert.deepEqual(await runAction(failing, 'decide', { chat: 'c', id: 'p', decision: 'allow' }), { error: 'gone', already: true });
  assert.deepEqual(await runAction(failing, 'stop', { chat: 'c' }), { error: 'boom' });
  assert.deepEqual(await runAction(failing, 'run', { routine: 'r' }), { ok: true });
  assert.deepEqual(await runAction(failing, 'answer', { id: 'a' }), { error: 'unavailable' });
  pass('a handler error or throw comes back as { error }, a missing handler as unavailable');
}

{
  assert.deepEqual(DEFAULTS.desktop, { bar: true, rail: true, idleVisible: true, x11: false, edge: 'right', display: 'primary', hideShortcut: 'CommandOrControl+Alt+O', railHidden: [], railY: 0.5 });
  assert.deepEqual(normalize({}).desktop, DEFAULTS.desktop);
  assert.deepEqual(normalize(null).desktop, DEFAULTS.desktop);
  const kept = { bar: false, rail: false, idleVisible: false, x11: true, edge: 'left', display: 'all', hideShortcut: 'Ctrl+Shift+F12', railHidden: ['tm_a'], railY: 0.2 };
  assert.deepEqual(normalize({ desktop: kept }).desktop, kept);
  assert.equal(normalize({ desktop: { display: 'cursor' } }).desktop.display, 'cursor');
  const junk = normalize({ desktop: { bar: 'yes', rail: 1, idleVisible: null, x11: 'on', edge: 'top', display: 'second', hideShortcut: 'O', railHidden: 'tm_a', extra: 1 } }).desktop;
  assert.deepEqual(junk, DEFAULTS.desktop);
  assert.equal(normalize({ desktop: { hideShortcut: '' } }).desktop.hideShortcut, '', 'empty is no shortcut');
  assert.deepEqual(normalize({ desktop: { railHidden: ['tm_a', 7, '', '../x', 'tm_a', 'tm_b'] } }).desktop.railHidden, ['tm_a', 'tm_b'], 'only teammate ids, once each');
  for (const bad of [-0.1, 1.5, '0.3', NaN, null]) assert.equal(normalize({ desktop: { railY: bad } }).desktop.railY, 0.5, `railY ${bad} falls back`);
  pass('desktop settings: defaults, kept values, junk falls back');
}

{
  for (const ok of ['CommandOrControl+Alt+O', 'Ctrl+Shift+F12', 'Super+Space', 'Alt+.', 'CmdOrCtrl+Shift+Plus']) assert.ok(isAccelerator(ok), ok);
  for (const no of ['O', '', 'Ctrl+', '+O', 'Ctrl+Ctrl+O', 'Hyper+O', 'Ctrl+Shift+F25', 'Ctrl+ab', 7, null]) assert.ok(!isAccelerator(no), String(no));
  pass('the hide shortcut must be modifiers and a key');
}

{
  assert.equal(blockedWhy({ platform: 'linux', env: { DISPLAY: ':0', XDG_SESSION_TYPE: 'x11' } }), null);
  assert.match(blockedWhy({ platform: 'linux', env: { WAYLAND_DISPLAY: 'wayland-0', XDG_SESSION_TYPE: 'wayland' } }), /Wayland/);
  assert.match(blockedWhy({ platform: 'linux', env: { XDG_SESSION_TYPE: 'wayland' } }), /Wayland/);
  assert.match(blockedWhy({ platform: 'linux', env: {}, ozone: 'wayland' }), /Wayland/);
  assert.equal(blockedWhy({ platform: 'linux', env: { WAYLAND_DISPLAY: 'wayland-0', XDG_SESSION_TYPE: 'wayland' }, ozone: 'x11' }), null, 'CONN_X11=1 runs on XWayland');
  assert.equal(blockedWhy({ platform: 'win32', env: { WAYLAND_DISPLAY: 'x' } }), null);
  assert.equal(blockedWhy({ platform: 'darwin', env: {} }), null);
  pass('Wayland is detected; X11, XWayland and Windows are not blocked');
}

{
  const area = { x: 0, y: 27, width: 1600, height: 973 };
  const right = (a, s) => ({ x: a.x + a.width - s.width - 12, y: a.y + 12 });
  assert.deepEqual(fitInto(area, { width: 360, height: 160 }, right), { x: 1228, y: 39, width: 360, height: 160 });
  const second = { x: 1600, y: 0, width: 1280, height: 1024 };
  assert.deepEqual(fitInto(second, { width: 360, height: 160 }, right), { x: 2508, y: 12, width: 360, height: 160 });
  assert.deepEqual(fitInto(area, { width: 2000, height: 50 }, () => ({ x: -500, y: 5000 })), { x: 0, y: 950, width: 1600, height: 50 }, 'held inside the work area');
  assert.equal(fitInto(area, { width: 10, height: 10 }, (_a, _s, p) => ({ x: p.edge === 'left' ? 0 : 9999, y: 0 }), { edge: 'left' }).x, 0, 'place() sees the prefs');
  const b = { width: 360, height: 160 };
  assert.deepEqual(cleanShapes([{ x: 10.4, y: 0.5, width: 100.2, height: 40 }], b), [{ x: 10, y: 0, width: 101, height: 41 }]);
  assert.deepEqual(cleanShapes([{ x: 300, y: 150, width: 200, height: 200 }], b), [{ x: 300, y: 150, width: 60, height: 10 }], 'cut to the canvas');
  assert.deepEqual(cleanShapes([null, { x: 'a' }, { x: 0, y: 0, width: 0, height: 5 }, { x: 400, y: 0, width: 10, height: 10 }], b), []);
  assert.deepEqual(cleanShapes('nope', b), []);
  assert.equal(cleanShapes(Array(100).fill({ x: 0, y: 0, width: 1, height: 1 }), b).length, 64);
  pass('a canvas is placed inside its display, and shapes are cut to it');
}

{
  const { rail } = KINDS;
  const area = { x: 0, y: 27, width: 1600, height: 973 };
  assert.equal(rail.on({ rail: true }, {}), true);
  assert.equal(rail.on({ rail: false }, {}), false);
  assert.equal(rail.focusable, true, 'the floating chat types');
  const right = fitInto(area, rail.size, rail.place, { edge: 'right' });
  const left = fitInto(area, rail.size, rail.place, { edge: 'left' });
  assert.equal(right.x + right.width, area.x + area.width, 'on the right edge itself');
  assert.equal(left.x, area.x, 'on the left edge itself');
  assert.deepEqual([right.y, right.height], [area.y, area.height], 'the whole height of the edge, for the strip to move in');
  const short = fitInto({ x: 0, y: 0, width: 1024, height: 600 }, rail.size, rail.place, { edge: 'right' });
  assert.deepEqual([short.y, short.height], [0, 600], 'a short screen gets the whole height');
  pass('the rail goes on the edge the settings name, the whole height, and fits a short screen');
}

console.log(`\n${passed} checks passed`);
