// Each display's work area from mutter's per-monitor rectangles (work-areas.js).
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { parseXprop, areaFor } = createRequire(import.meta.url)('../src/main/work-areas.js');

// A laptop screen below a monitor, GNOME's top bar and dock on the laptop:
// _NET_WORKAREA is the union, so Electron's own value misses the top bar.
const xprop = '_NET_CURRENT_DESKTOP(CARDINAL) = 1\n'
  + '_GTK_WORKAREAS_D0(CARDINAL) = 0, 0, 10, 10\n'
  + '_GTK_WORKAREAS_D1(CARDINAL) = 0, 0, 1920, 1080, 66, 1112, 1854, 1168\n';
const rects = parseXprop(xprop);
assert.deepEqual(rects, [{ x: 0, y: 0, width: 1920, height: 1080 }, { x: 66, y: 1112, width: 1854, height: 1168 }], 'reads the current desktop');

const laptop = { bounds: { x: 0, y: 1080, width: 1920, height: 1200 }, workArea: { x: 66, y: 1080, width: 1854, height: 1200 }, scaleFactor: 1 };
const monitor = { bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 66, y: 0, width: 1854, height: 1080 }, scaleFactor: 1 };
assert.deepEqual(areaFor(laptop, rects), { x: 66, y: 1112, width: 1854, height: 1168 }, 'laptop starts under the top bar');
assert.deepEqual(areaFor(monitor, rects), { x: 0, y: 0, width: 1920, height: 1080 }, 'the monitor carries no dock of the laptop');

const hidpi = { bounds: { x: 0, y: 0, width: 1280, height: 800 }, workArea: { x: 0, y: 0, width: 1280, height: 800 }, scaleFactor: 2 };
assert.deepEqual(areaFor(hidpi, [{ x: 0, y: 64, width: 2560, height: 1536 }]), { x: 0, y: 32, width: 1280, height: 768 }, 'pixels become Electron units');

assert.equal(areaFor(laptop, null), laptop.workArea, 'no rectangles: Electron stands');
assert.equal(areaFor(laptop, [{ x: 5000, y: 5000, width: 10, height: 10 }]), laptop.workArea, 'no overlap: Electron stands');
assert.equal(parseXprop('_NET_CURRENT_DESKTOP(CARDINAL) = 3\n'), null, 'no rectangles for the desktop');
assert.equal(parseXprop('_NET_CURRENT_DESKTOP(CARDINAL) = 0\n_GTK_WORKAREAS_D0(CARDINAL) = 1, 2, 3\n'), null, 'a broken list');
console.log('work-areas: all checks passed');
