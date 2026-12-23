'use strict';
/* Where windows may go on each display, as the desktop says it.

   On X11, Chromium takes a display's work area from _NET_WORKAREA, one
   rectangle for the whole root window. A panel that is not on the root's
   outer edge (GNOME's top bar on a laptop screen placed below a monitor)
   is not in it, so Electron says that screen's work area starts under the
   panel's own pixels and an overlay hung from its top lands behind the bar.
   Mutter also publishes one work area per monitor, _GTK_WORKAREAS_D<desktop>;
   where it is there, it is the truth. Anywhere else, Electron's value stands. */
const { execFileSync } = require('child_process');

const CACHE_MS = 5000;
let cache = { at: 0, rects: null };

// The numbers after "= " in an xprop line, or [].
function numbersOf(line) {
  const m = /=\s*(.*)$/.exec(line || '');
  return m ? m[1].split(',').map((s) => Number(s.trim())).filter(Number.isFinite) : [];
}

// Mutter's per-monitor work areas for the current desktop, in X pixels, from
// `xprop -root` output. Null when it does not publish them.
function parseXprop(text) {
  const lines = String(text || '').split('\n');
  const desktop = numbersOf(lines.find((l) => l.startsWith('_NET_CURRENT_DESKTOP')))[0] ?? 0;
  const own = lines.find((l) => l.startsWith(`_GTK_WORKAREAS_D${desktop}(`));
  const n = numbersOf(own);
  if (n.length < 4 || n.length % 4) return null;
  const rects = [];
  for (let i = 0; i < n.length; i += 4) rects.push({ x: n[i], y: n[i + 1], width: n[i + 2], height: n[i + 3] });
  return rects;
}

function overlap(a, b) {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

/* The work area for one display: the per-monitor rectangle that covers most
   of it, held inside the display, in Electron's units. Not inside Electron's
   own work area: that is the union's, so it can carry another screen's dock. */
function areaFor(display, rects) {
  const own = display.workArea;
  if (!Array.isArray(rects) || !rects.length) return own;
  const s = display.scaleFactor || 1;
  const px = { x: display.bounds.x * s, y: display.bounds.y * s, width: display.bounds.width * s, height: display.bounds.height * s };
  const best = rects.reduce((a, r) => (overlap(r, px) > overlap(a, px) ? r : a), rects[0]);
  if (!overlap(best, px)) return own;
  const dip = { x: best.x / s, y: best.y / s, width: best.width / s, height: best.height / s };
  const b = display.bounds;
  const x = Math.max(b.x, dip.x);
  const y = Math.max(b.y, dip.y);
  const right = Math.min(b.x + b.width, dip.x + dip.width);
  const bottom = Math.min(b.y + b.height, dip.y + dip.height);
  if (right <= x || bottom <= y) return own;
  return { x: Math.round(x), y: Math.round(y), width: Math.round(right - x), height: Math.round(bottom - y) };
}

function readRects() {
  if (process.platform !== 'linux' || !process.env.DISPLAY) return null;
  if (Date.now() - cache.at < CACHE_MS) return cache.rects;
  let rects = null;
  try {
    rects = parseXprop(execFileSync('xprop', ['-root', '_NET_CURRENT_DESKTOP', '_GTK_WORKAREAS_D0', '_GTK_WORKAREAS_D1', '_GTK_WORKAREAS_D2', '_GTK_WORKAREAS_D3'], { encoding: 'utf8', timeout: 500, stdio: ['ignore', 'pipe', 'ignore'] }));
  } catch {
    rects = null;
  }
  cache = { at: Date.now(), rects };
  return rects;
}

// A display with the work area the desktop really leaves free.
function withWorkArea(display) {
  const area = areaFor(display, readRects());
  return area === display.workArea ? display : { ...display, workArea: area };
}

module.exports = { parseXprop, areaFor, withWorkArea };
