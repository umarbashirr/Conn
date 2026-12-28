'use strict';
/* The desktop overlays: Conn's small always-on-top windows (the Conn bar, the
   teammate rail), opened by main and drawn by build/renderer/desktop.html.

   What they draw is the phone's team view (phone-team.js), pushed to every
   open overlay whenever it changes, with the desktop settings and the look.
   What they do goes through one action table to the same handlers the phone
   uses, in this process.

   An overlay kind is a row in KINDS: whether it is on for these settings,
   the size of its canvas, and where that goes on a display. Each kind opens
   once per display the settings name (overlay-window.js). */
const crypto = require('crypto');
const { ipcMain, screen, globalShortcut } = require('electron');
const { createOverlayWindow } = require('./overlay-window');
const { withWorkArea } = require('./work-areas');

const MARGIN = 12;

const KINDS = {
  /* A test overlay for drive.mjs: a pill in the top right of the work area
     on a wider transparent canvas, so a click beside the pill lands on the
     window below. Only with CONN_DESKTOP_PROBE=1. */
  probe: {
    on: (_prefs, env) => env.CONN_DESKTOP_PROBE === '1',
    size: { width: 360, height: 160 },
    place: (area, size) => ({ x: area.x + area.width - size.width - MARGIN, y: area.y + MARGIN }),
  },
  /* The Conn bar: a tab hanging from the top centre of the work area, room
     below it for an open card. Focusable for its text fields (Linux decides
     that when the window is made). */
  bar: {
    on: (prefs) => !!prefs.bar,
    size: { width: 480, height: 460 },
    place: (area, size) => ({ x: area.x + Math.round((area.width - size.width) / 2), y: area.y }),
    focusable: true,
  },
  /* The teammate rail: a column of faces on the edge the settings name, on
     a canvas the work area's full height and wide enough for the floating
     chat a face opens beside it. The page puts the strip down the edge where
     its grip was dragged (prefs.railY); the rest of the canvas lets clicks
     through. Focusable from the start, for the chat's text field.
     It sits on the edge itself, no margin in, because the strip it draws is
     fused to the screen edge and a gap would leave it floating. */
  rail: {
    on: (prefs) => prefs.rail === true,
    size: { width: 472, height: 4320 },
    focusable: true,
    place: (area, size, prefs) => ({
      x: prefs?.edge === 'left' ? area.x : area.x + area.width - size.width,
      y: area.y,
    }),
  },
};

/* Why the overlays cannot open here, or null. Native Wayland gives a client
   no way to place a window or keep it above others (only a compositor's own
   protocols, which Electron does not speak, can), so they stay closed and
   Settings says why. XWayland (Settings > Desktop, or CONN_X11=1) is X11 to
   Conn, and the compositor honours placement and keep-on-top there. */
const waylandLogin = (env, platform = process.platform) => platform === 'linux' && (!!env.WAYLAND_DISPLAY || env.XDG_SESSION_TYPE === 'wayland');

function blockedWhy({ platform = process.platform, env = process.env, ozone = '' } = {}) {
  if (platform !== 'linux' || ozone === 'x11') return null;
  if (ozone === 'wayland' || waylandLogin(env, platform)) {
    return 'Your desktop runs Wayland, which does not let an app place a small window or keep it on top. Notifications and the tray work as before. To use these, turn on Run through XWayland below and restart Conn.';
  }
  return null;
}

/* What an overlay can ask main to do. Each row names the keys it takes,
   turns the page's arguments into the handler's or refuses them, and names
   the handler: the phone's own (index.js wires the same functions). */
const text = (v, max = 4000) => typeof v === 'string' && v.trim() !== '' && v.length <= max;
const ID = /^[A-Za-z0-9_:.@-]{1,200}$/;
const id = (v) => typeof v === 'string' && ID.test(v);
const LABELS_MAX = 20;
const mate = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(v);

const ACTIONS = {
  // An action card (ask_person) answered.
  answer: {
    keys: ['id', 'labels', 'other', 'dismissed'],
    parse: (a) => {
      if (!text(a.id, 200)) return null;
      const labels = a.labels ?? [];
      if (!Array.isArray(labels) || labels.length > LABELS_MAX || !labels.every((l) => typeof l === 'string' && l.length <= 200)) return null;
      if (a.other !== undefined && (typeof a.other !== 'string' || a.other.length > 4000)) return null;
      if (a.dismissed !== undefined && typeof a.dismissed !== 'boolean') return null;
      return { id: a.id, labels, other: a.other || '', dismissed: a.dismissed === true };
    },
  },
  // A permission card, or an AskUserQuestion, decided.
  decide: {
    keys: ['chat', 'id', 'decision', 'input'],
    parse: (a) => {
      if (!text(a.chat, 400) || !text(a.id, 200) || !['allow', 'deny', 'always'].includes(a.decision)) return null;
      if (a.input !== undefined && (a.decision !== 'allow' || !a.input || typeof a.input !== 'object' || Array.isArray(a.input))) return null;
      return { chat: a.chat, id: a.id, decision: a.decision, ...(a.input && { input: a.input }) };
    },
  },
  // A message to a chat, or a teammate's new chat when no chat is named.
  send: {
    keys: ['chat', 'text', 'teammate', 'session', 'project'],
    parse: (a) => {
      if (!text(a.text, 100000)) return null;
      if (a.teammate !== undefined && !/^[A-Za-z0-9_-]{1,64}$/.test(String(a.teammate))) return null;
      if (a.chat !== undefined && !text(a.chat, 400)) return null;
      if (a.session !== undefined && a.session !== null && !id(a.session)) return null;
      if (a.project !== undefined && !text(a.project, 4096)) return null;
      if (!a.teammate && (!a.chat || !a.project)) return null;
      if (a.session && a.session === a.chat) return null;
      return {
        chat: a.chat || `desktop-${crypto.randomBytes(6).toString('hex')}`,
        text: a.text,
        teammate: a.teammate || null,
        session: a.session || null,
        project: a.project || null,
      };
    },
  },
  // Stop the turn a chat is on.
  stop: { keys: ['chat'], parse: (a) => (text(a.chat, 400) ? { chat: a.chat } : null) },
  // Run a routine now (a failed one, again).
  run: { keys: ['routine'], parse: (a) => (id(a.routine) ? { routine: a.routine } : null) },
  // Put a failed routine run away.
  dismiss: { keys: ['id'], parse: (a) => (text(a.id, 200) && a.id.startsWith('failed:') ? { id: a.id } : null) },
  // Show Conn's window, at a chat if one is named, or on the bot designer
  // (a new teammate) with `designer: true`.
  open: {
    keys: ['chat', 'designer'],
    parse: (a) => {
      if (a.chat !== undefined && !text(a.chat, 400)) return null;
      if (a.designer !== undefined && a.designer !== true) return null;
      if (a.designer && a.chat) return null;
      return { chat: a.chat || null, ...(a.designer && { designer: true }) };
    },
  },
  // A teammate's latest conversation as the phone reads it (transcript), or
  // the one `session` names: { chat, session, state, messages, chats }, with
  // chats its conversations newest first as { id, title, at }.
  history: {
    keys: ['teammate', 'session'],
    parse: (a) => {
      if (!mate(a.teammate)) return null;
      if (a.session !== undefined && a.session !== null && !id(a.session)) return null;
      return { teammate: a.teammate, session: a.session || null };
    },
  },
  // The floating chat was put away.
  closeChat: { keys: [], parse: () => ({}) },
  // Take a teammate off the rail (Settings > Desktop puts it back).
  hideTeammate: { keys: ['teammate'], parse: (a) => (mate(a.teammate) ? { teammate: a.teammate } : null) },
  // The rail dragged by its grip: where it now sits down the edge, 0 to 1.
  railY: { keys: ['y'], parse: (a) => (typeof a.y === 'number' && a.y >= 0 && a.y <= 1 ? { y: a.y } : null) },
};

/* Parse, then run. Anything unknown or malformed is refused before a handler
   sees it; a handler's failure comes back as { error }. */
async function runAction(handlers, name, args) {
  if (typeof name !== 'string' || !Object.hasOwn(ACTIONS, name)) return { error: 'unknown action' };
  const row = ACTIONS[name];
  const given = args ?? {};
  if (typeof given !== 'object' || Array.isArray(given) || Object.keys(given).some((k) => !row.keys.includes(k))) return { error: `bad ${name}` };
  const parsed = row.parse(given);
  if (!parsed) return { error: `bad ${name}` };
  if (typeof handlers[name] !== 'function') return { error: 'unavailable' };
  try {
    const res = await handlers[name](parsed);
    if (!res || typeof res !== 'object') return { ok: true };
    return res.error ? { ...res, error: String(res.error) } : { ok: true, ...res };
  } catch (err) {
    return { error: err?.message || String(err) };
  }
}

/* `team()` is the phone's team view, `prefs()` the desktop settings, `look()`
   the theme. `handlers` has one function per ACTIONS row. */
function createOverlays({ team, prefs, look, handlers, env = process.env, ozone = '' }) {
  const open = new Map(); // `${kind}@${display id}` -> overlay window
  let hidden = false;
  let started = false;
  let shortcut = '';
  let cursorTimer = null;
  const blocked = blockedWhy({ env, ozone });

  const state = () => ({ team: team(), prefs: prefs(), look: look(), hidden });
  const byWc = (sender) => [...open.values()].find((o) => o.owns(sender)) || null;

  function displaysFor(where) {
    const pick = where === 'all' ? screen.getAllDisplays()
      : where === 'cursor' ? [screen.getDisplayNearestPoint(screen.getCursorScreenPoint())]
        : [screen.getPrimaryDisplay()];
    return pick.map(withWorkArea);
  }

  // Opens what the settings want, closes what they do not, and fits the rest.
  function sync() {
    if (!started || blocked) return;
    const p = prefs();
    const displays = displaysFor(p.display);
    const wanted = new Map();
    for (const [kind, spec] of Object.entries(KINDS)) {
      if (!spec.on(p, env)) continue;
      for (const d of displays) wanted.set(`${kind}@${d.id}`, { kind, spec, display: d });
    }
    for (const [key, o] of open) if (!wanted.has(key)) o.close();
    for (const [key, w] of wanted) {
      const have = open.get(key);
      if (have) { have.fit(w.display, p); continue; }
      const o = createOverlayWindow({ ...w, prefs: p, onGone: () => { if (open.get(key) === o) open.delete(key); } });
      o.setHidden(hidden);
      open.set(key, o);
    }
    bindShortcut(p.hideShortcut);
    followCursor(p.display === 'cursor' && open.size > 0);
  }

  function bindShortcut(want) {
    if (want === shortcut) return;
    if (shortcut) globalShortcut.unregister(shortcut);
    shortcut = '';
    if (!want) return;
    try {
      if (globalShortcut.register(want, toggle)) shortcut = want;
      else console.log(`[conn] desktop: ${want} is taken by another app`);
    } catch (e) {
      console.log(`[conn] desktop: ${want} could not be bound (${e.message})`);
    }
  }

  // The display under the pointer can change without any screen event.
  function followCursor(on) {
    if (!on) { clearInterval(cursorTimer); cursorTimer = null; return; }
    if (cursorTimer) return;
    let last = null;
    cursorTimer = setInterval(() => {
      const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).id;
      if (d !== last) { last = d; sync(); }
    }, 1000);
    cursorTimer.unref?.();
  }

  function push() {
    if (!open.size) return;
    const s = state();
    for (const o of open.values()) o.send('desktop:state', s);
  }

  function toggle() {
    hidden = !hidden;
    for (const o of open.values()) o.setHidden(hidden);
    push();
  }

  function onShape(e, rects) { byWc(e.sender)?.setShapes(rects); }
  function onState(e) { return byWc(e.sender) ? state() : null; }
  function onFocus(e, want) { return byWc(e.sender)?.focus(!!want) || { error: 'not an overlay' }; }
  async function onAct(e, name, args) {
    if (!byWc(e.sender)) return { error: 'not an overlay' };
    return runAction(handlers, name, args);
  }

  const refit = () => sync();

  return {
    blocked,
    // After the app is ready and the team view can be read.
    start() {
      if (started) return;
      started = true;
      ipcMain.on('desktop:shape', onShape);
      ipcMain.handle('desktop:state', onState);
      ipcMain.handle('desktop:focus', onFocus);
      ipcMain.handle('desktop:act', onAct);
      if (blocked) {
        console.log('[conn] desktop: overlays off (Wayland)');
        return;
      }
      for (const ev of ['display-added', 'display-removed', 'display-metrics-changed']) screen.on(ev, refit);
      sync();
    },
    sync,
    push,
    toggle,
    // What Settings shows. `wayland` is the login, whatever Conn runs on.
    status: () => ({ supported: !blocked, why: blocked, wayland: waylandLogin(env), hidden, shortcut, open: [...open.values()].map((o) => ({ kind: o.kind, display: o.displayId })) }),
    // The Conn bar is on screen, so a notification would only cover it.
    barUp: () => !hidden && [...open.values()].some((o) => o.kind === 'bar'),
    // For drive.mjs and the check script: the open overlays' windows.
    windows: () => [...open.values()].map((o) => ({ kind: o.kind, id: o.win.id, bounds: o.bounds, shapes: o.shapes })),
    stop() {
      if (!started) return;
      started = false;
      followCursor(false);
      if (shortcut) globalShortcut.unregister(shortcut);
      shortcut = '';
      for (const ev of ['display-added', 'display-removed', 'display-metrics-changed']) screen.removeListener(ev, refit);
      for (const o of [...open.values()]) o.close();
      open.clear();
      ipcMain.removeListener('desktop:shape', onShape);
      for (const ch of ['desktop:state', 'desktop:focus', 'desktop:act']) ipcMain.removeHandler(ch);
    },
  };
}

module.exports = { createOverlays, runAction, blockedWhy, ACTIONS, KINDS };
