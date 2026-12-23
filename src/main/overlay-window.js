'use strict';
/* One overlay: a small always-on-top window over the desktop, on one display,
   that Conn's window does not own. It stays up while that window is
   minimised or hidden in the tray.

   The window is a transparent canvas the size its kind asks for. What is
   drawn on it, and only that, is the window: the page reports the boxes it
   draws (desktop:shape) and they become the window's shape, so a click
   anywhere else on the canvas reaches whatever is below. With nothing drawn
   the window is hidden.

   It takes no keyboard unless its kind is made focusable, and then only when
   the page asks (a click into a text field). Linux cannot change that after
   the window is made, so a kind that needs typing is focusable from the
   start and is shown without taking focus. */
const path = require('path');
const { BrowserWindow } = require('electron');

const FILE = path.join(__dirname, '..', '..', 'build', 'renderer', 'desktop.html');
const PRELOAD = path.join(__dirname, '..', 'preload', 'desktop.js');
// A page that keeps dying is left closed rather than reloaded forever.
const RELOADS = 3;
const RELOAD_WINDOW_MS = 60 * 1000;
// Windows and macOS can make a window focusable after the fact.
const REFOCUSABLE = process.platform === 'win32' || process.platform === 'darwin';

/* Where the canvas goes on a display: the kind's place(), held inside the
   display's work area. Pure, so the check script can run it. */
function fitInto(area, size, place, prefs) {
  const width = Math.min(size.width, area.width);
  const height = Math.min(size.height, area.height);
  const at = place(area, { width, height }, prefs);
  const x = Math.round(Math.min(Math.max(at.x, area.x), area.x + area.width - width));
  const y = Math.round(Math.min(Math.max(at.y, area.y), area.y + area.height - height));
  return { x, y, width, height };
}

// The boxes a page reports, cut down to whole pixels inside the canvas.
function cleanShapes(rects, bounds) {
  if (!Array.isArray(rects)) return [];
  const out = [];
  for (const r of rects.slice(0, 64)) {
    if (!r || typeof r !== 'object') continue;
    const x = Math.max(0, Math.floor(Number(r.x)));
    const y = Math.max(0, Math.floor(Number(r.y)));
    const right = Math.min(bounds.width, Math.ceil(Number(r.x) + Number(r.width)));
    const bottom = Math.min(bounds.height, Math.ceil(Number(r.y) + Number(r.height)));
    if (![x, y, right, bottom].every(Number.isFinite) || right <= x || bottom <= y) continue;
    out.push({ x, y, width: right - x, height: bottom - y });
  }
  return out;
}

function createOverlayWindow({ kind, spec, display, prefs, onGone = () => {} }) {
  let bounds = fitInto(display.workArea, spec.size, spec.place, prefs);
  let shapes = [];
  let hidden = false;
  let closed = false;
  const deaths = [];

  const win = new BrowserWindow({
    ...bounds,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    // On X11 skipTaskbar never reaches the window manager, so GNOME's overview
    // and Alt+Tab listed each overlay as a Conn window of its own. A toolbar
    // window is one the window manager keeps out of both by itself.
    ...(process.platform === 'linux' ? { type: 'toolbar' } : {}),
    alwaysOnTop: true,
    focusable: !!spec.focusable,
    title: 'Conn',
    webPreferences: {
      preload: PRELOAD,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      // It has to keep up while Conn's window is hidden and it is the only
      // thing on screen.
      backgroundThrottling: false,
    },
  });
  // Above other apps' windows, full-screen ones included where the system
  // allows it.
  win.setAlwaysOnTop(true, 'screen-saver');
  if (process.platform !== 'win32') win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.setMenu(null);
  const wc = win.webContents;
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', (e) => e.preventDefault());

  const load = () => win.loadFile(FILE, { query: { overlay: kind } }).catch(() => {});
  load();

  wc.on('render-process-gone', (_e, details) => {
    if (closed || details.reason === 'clean-exit') return;
    const now = Date.now();
    while (deaths.length && deaths[0] < now - RELOAD_WINDOW_MS) deaths.shift();
    deaths.push(now);
    shapes = [];
    apply();
    if (deaths.length > RELOADS) {
      console.log(`[conn] desktop: the ${kind} overlay keeps crashing (${details.reason}); it stays closed until Conn restarts`);
      close();
      return;
    }
    console.log(`[conn] desktop: the ${kind} overlay's page died (${details.reason}); reloading`);
    setTimeout(() => { if (!closed) load(); }, 300);
  });
  win.on('closed', () => {
    if (closed) return;
    closed = true;
    onGone();
  });

  // Shown only when it draws something and is not hidden by the shortcut.
  function apply() {
    if (closed) return;
    if (hidden || !shapes.length) {
      if (win.isVisible()) win.hide();
      return;
    }
    if (process.platform === 'win32' || process.platform === 'linux') win.setShape(shapes);
    if (!win.isVisible()) {
      win.showInactive();
      win.setAlwaysOnTop(true, 'screen-saver');
      if (process.platform === 'win32' || process.platform === 'linux') win.setShape(shapes);
    }
  }

  function close() {
    if (closed) return;
    closed = true;
    if (!win.isDestroyed()) win.destroy();
    onGone();
  }

  return {
    kind,
    win,
    get displayId() { return display.id; },
    get bounds() { return { ...bounds }; },
    get shapes() { return shapes.map((r) => ({ ...r })); },
    get closed() { return closed; },
    owns: (sender) => !closed && !wc.isDestroyed() && sender === wc,
    // A display moved or changed size, or the prefs that place it changed.
    fit(nextDisplay, nextPrefs) {
      if (closed) return;
      display = nextDisplay;
      const next = fitInto(display.workArea, spec.size, spec.place, nextPrefs);
      if (next.x === bounds.x && next.y === bounds.y && next.width === bounds.width && next.height === bounds.height) return;
      bounds = next;
      win.setBounds(bounds);
      shapes = cleanShapes(shapes, bounds);
      apply();
    },
    setShapes(rects) {
      shapes = cleanShapes(rects, bounds);
      apply();
    },
    setHidden(value) {
      hidden = !!value;
      apply();
    },
    // The page asks for the keyboard (a text field was clicked) or gives it up.
    focus(want) {
      if (closed) return { error: 'closed' };
      if (want) {
        if (!spec.focusable && !REFOCUSABLE) return { error: 'This overlay cannot take the keyboard here.' };
        if (REFOCUSABLE) win.setFocusable(true);
        win.focus();
        wc.focus();
        return { ok: true };
      }
      if (REFOCUSABLE && !spec.focusable) win.setFocusable(false);
      if (win.isFocused()) win.blur();
      return { ok: true };
    },
    send(channel, payload) {
      if (!closed && !wc.isDestroyed()) wc.send(channel, payload);
    },
    close,
  };
}

module.exports = { createOverlayWindow, fitInto, cleanShapes };
