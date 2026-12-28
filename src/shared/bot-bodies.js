/* The bots, as outlines in a 64 by 64 frame. Shared by the window and the phone
   app, which fill them with a teammate's colour, and by scripts/mascots, which
   blows each one up into a soft 3D toy in Blender and renders the light on it.
   Change an outline here and run `node scripts/mascots/build.mjs` again, or
   the light no longer fits.

   Every bot has a dark screen for a face (SCREEN), whose lit eyes are drawn
   live. `parts` are its body, back to front: feet, ears and a far arm behind
   (`back`), the head, a near arm before it (`front`). `top` is what it carries
   on its head, which a hat stands in for: antenna, halo, leaves. It goes
   behind the head unless `over`. `holds` is what is in front of it.
   `face` places the screen, `hat` the crown of the head and `neck` a tie. */
'use strict';

/**
 * A `tone` is the teammate's own colour, changed: see TONES. A `fill` is a colour of its own.
 * @typedef {'deep' | 'rich' | 'pale' | 'cap' | 'brim' | 'ink' | 'knot'} Tone
 * @typedef {{ d: string, tone?: Tone, back?: boolean, front?: boolean, over?: boolean, head?: boolean }} Part
 * @typedef {{ d: string, fill?: string, tone?: Tone, stroke?: string, width?: number, lift?: number }} WornPart
 * @typedef {{ x: number, y: number, rot: number, k?: number, eyes?: 'open' | 'happy' | 'wink' }} Spot
 * @typedef {{ parts: Part[], top?: WornPart[], over?: boolean, holds?: WornPart[], face: Spot, hat: Spot, neck: { x: number, y: number }, floats?: boolean }} Body
 */

const f = (n) => +n.toFixed(2);

// An ellipse, leaning `rot` degrees, as a path.
function oval(cx, cy, rx, ry = rx, rot = 0) {
  const a = (rot * Math.PI) / 180;
  const [dx, dy] = [rx * Math.cos(a), rx * Math.sin(a)];
  return `M${f(cx - dx)} ${f(cy - dy)}A${rx} ${ry} ${rot} 1 1 ${f(cx + dx)} ${f(cy + dy)}A${rx} ${ry} ${rot} 1 1 ${f(cx - dx)} ${f(cy - dy)}Z`;
}
// A soft closed outline through these points, x and y in turn.
function blob(...xy) {
  const n = xy.length / 2;
  const at = (i) => [xy[((i + n) % n) * 2], xy[((i + n) % n) * 2 + 1]];
  let d = `M${xy[0]} ${xy[1]}`;
  for (let i = 0; i < n; i++) {
    const [a, b, c, e] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    d += `C${f(b[0] + (c[0] - a[0]) / 6)} ${f(b[1] + (c[1] - a[1]) / 6)} ${f(c[0] - (e[0] - b[0]) / 6)} ${f(c[1] - (e[1] - b[1]) / 6)} ${c[0]} ${c[1]}`;
  }
  return `${d}Z`;
}
// A heart, its middle at cx cy.
function heart(cx, cy, k, rot) {
  const [cos, sin] = [Math.cos((rot * Math.PI) / 180) * k, Math.sin((rot * Math.PI) / 180) * k];
  const at = (...xy) => { const out = []; for (let i = 0; i < xy.length; i += 2) out.push(f(cx + xy[i] * cos - xy[i + 1] * sin), f(cy + xy[i] * sin + xy[i + 1] * cos)); return out.join(' '); };
  return `M${at(0, 8)}C${at(-5, 5, -10.4, 1, -10.4, -4)}C${at(-10.4, -10, -2.4, -11, 0, -4.8)}C${at(2.4, -11, 10.4, -10, 10.4, -4)}C${at(10.4, 1, 5, 5, 0, 8)}Z`;
}
// A box with rounded corners.
const box = (x, y, w, h, r) => `M${f(x + r)} ${y}h${f(w - 2 * r)}a${r} ${r} 0 0 1 ${r} ${r}v${f(h - 2 * r)}a${r} ${r} 0 0 1 ${-r} ${r}h${f(2 * r - w)}a${r} ${r} 0 0 1 ${-r} ${-r}v${f(2 * r - h)}a${r} ${r} 0 0 1 ${r} ${-r}Z`;

// The dark screen, about its own middle.
const SCREEN = blob(0, -12.2, 9.5, -11.4, 15.6, -7.4, 17.6, -.4, 15.6, 7, 9.5, 11, 0, 11.9, -9.5, 11, -15.6, 7, -17.6, -.4, -15.6, -7.4, -9.5, -11.4);

/* The lit eyes, about the screen's middle, in the light's colour (LIT). Each
   mark has a pair it rests with (`face.eyes`, open unless it says), and `happy`
   and `sad` come and go with how its work went. */
const LIT = '#cdeeff';
/** @type {Record<'open' | 'happy' | 'wink' | 'sad', { d: string, width?: number }[]>} */
const EYES = {
  open: [{ d: box(-9.7, -5, 5.4, 10, 2.7) }, { d: box(4.3, -5, 5.4, 10, 2.7) }],
  happy: [{ d: 'M-11 2.2a3.6 4.2 0 0 1 7.2 0M3.8 2.2a3.6 4.2 0 0 1 7.2 0', width: 2.4 }],
  wink: [{ d: box(-9.7, -5, 5.4, 10, 2.7) }, { d: 'M9.8 -3.2L4.8 0L9.8 3.2', width: 2.4 }],
  sad: [{ d: 'M-10.6 2.6L-4.6 -.4M10.6 2.6L4.6 -.4', width: 2.6 }],
};

/** @type {Record<string, Body>} */
const BODIES = {
  // An angel, a halo over it.
  diamond: {
    parts: [
      { d: oval(24.9, 59.3, 6.8, 4.7, -6), back: true },
      { d: oval(40.9, 57.6, 5.9, 4.2, -8), back: true },
      { d: oval(54.5, 40.5, 5.2, 7.8, 28), back: true },
      { d: blob(14.3, 39.1, 32, 34.4, 48.4, 33.2, 51.9, 37.9, 50.8, 48.5, 43.7, 56.7, 32, 60, 21.4, 57.9, 16.1, 50.8) },
      { d: oval(12.7, 49.9, 5.9, 9.2, 33), front: true },
      { d: blob(30.8, 3.6, 42.5, 5.6, 51.3, 12.6, 55.5, 23.8, 53.1, 32.6, 44.9, 37.9, 32, 41.2, 20.2, 42.4, 9.6, 37.9, 4.3, 28.5, 5.2, 17.9, 12, 9.1, 20.8, 4.8), head: true },
    ],
    top: [
      { d: oval(22.4, -1.4, 14.2, 5.2, -24), stroke: 'pale', width: 2.6 },
    ],
    face: { x: 33, y: 23.4, rot: -6 }, hat: { x: 31, y: 3.6, rot: -8 }, neck: { x: 32, y: 46 },
  },
  // A cat, sitting, tail up.
  chevron: {
    parts: [
      { d: blob(48.6, 54.5, 52, 47, 50.4, 40, 52.6, 34.4, 57.6, 33.2, 61, 37.4, 60.2, 44, 57.6, 51, 54, 56.6), tone: 'deep', back: true },
      { d: oval(17.2, 57.6, 6.3, 6.6), tone: 'deep', back: true },
      { d: oval(47.5, 57.2, 5.9, 7.0), tone: 'deep', back: true },
      { d: blob(2.1, 22.4, 1.9, 8.3, 5.1, 5.6, 10.3, 6.5, 18, 9.5, 13.9, 18.9), back: true },
      { d: blob(30.3, 8.3, 35.6, 1.2, 40.3, -1.1, 44.4, 0.7, 46.8, 7.1, 47, 15.3, 38.5, 15.3), back: true },
      { d: blob(5.4, 18.3, 5.1, 10.6, 8, 8.3, 13.5, 9.7, 9.2, 14.8), tone: 'deep', back: true, over: true },
      { d: blob(35, 5.9, 40.9, 1.8, 43.6, 4.8, 45, 11.2, 39.7, 9.5), tone: 'deep', back: true, over: true },
      { d: blob(16.2, 43.5, 31.5, 38.8, 45.6, 40, 48.5, 50.6, 45.6, 60, 32.1, 62.9, 18.6, 60, 15.3, 51.8) },
      { d: oval(23, 52.9, 6.8, 11.3, -17), front: true },
      { d: oval(41.1, 52.9, 6.8, 11.3, 17), front: true },
      { d: blob(30.3, 5.9, 42.1, 8.3, 50.9, 16.5, 53.2, 25.9, 50.3, 34.1, 41.5, 40, 29.1, 43.5, 18.6, 45.3, 9.2, 41.8, 2.7, 33, 2.7, 23.6, 9.2, 14.8, 18.6, 8.3), head: true },
    ],
    face: { x: 30, y: 26.2, rot: -9, eyes: 'happy' }, hat: { x: 29.5, y: 6.4, rot: -8 }, neck: { x: 31.5, y: 46 },
  },
  // A robot with an antenna, waving.
  bars: {
    parts: [
      { d: oval(21.1, 59.7, 6.6, 4.5, 6), back: true },
      { d: oval(39, 59.7, 6.3, 4.5, -6), back: true },
      { d: oval(55.7, 36.7, 5.6, 10.1, 14), back: true },
      { d: blob(15.5, 39, 33.1, 35.5, 49.6, 34.3, 51.3, 43.7, 48.4, 53.1, 40.2, 59.2, 29.6, 61.1, 19, 58.4, 13.2, 50.8) },
      { d: oval(10.1, 48.2, 5.9, 8.9, 28), front: true },
      { d: blob(30.8, 6.8, 42.5, 8.2, 50.8, 14.9, 53.1, 24.9, 50.2, 34.3, 40.2, 39, 27.3, 40.8, 15.5, 40.8, 7.9, 35.5, 4.7, 26.1, 7.3, 15.5, 16.7, 8.5), head: true },
    ],
    top: [
      { d: 'M31.6 7L33 -1', stroke: 'deep', width: 2.6 },
      { d: oval(31.5, 6.3, 3.8, 1.4) },
      { d: oval(33.1, -2.3, 4.1, 4.1), lift: 1.5 },
    ],
    face: { x: 32.8, y: 25.2, rot: -2 }, hat: { x: 32, y: 6.4, rot: -3 }, neck: { x: 32, y: 45.5 },
  },
  // A round seedling with two leaves.
  wave: {
    parts: [
      { d: oval(24.2, 60.4, 7.0, 4.0, 8), back: true },
      { d: oval(43.2, 60.2, 7.0, 4.0, -10), back: true },
      { d: oval(58, 43, 5.9, 6.3), back: true },
      { d: blob(32.1, 11, 44.4, 14.2, 53.8, 23.6, 57.6, 36, 55, 48.9, 46.8, 57.7, 32.1, 61.8, 18.6, 59.5, 9.8, 50.6, 6.6, 38.3, 9.2, 25.4, 18.6, 15.4), head: true },
      { d: oval(8.2, 51.5, 5.4, 6.6, 25), front: true },
    ],
    top: [
      { d: oval(33.6, 11.3, 3.3, 1.2) },
      { d: blob(31.7, 10.7, 32.4, 6.6, 33.6, 6.6, 34.8, 10.7), fill: '#35b45e' },
      { d: blob(33.6, 7.5, 26.8, 4.2, 21.5, 0.1, 21.1, -4, 24.4, -5.9, 30.3, -4, 33.8, 0.7, 34.5, 6), fill: '#9be24f', lift: .5 },
      { d: blob(34.5, 8, 36.8, 2.5, 42.1, -0.7, 47.7, -0.5, 48.2, 2.5, 44.4, 6.3, 38.5, 7.5), fill: '#86dc4b', lift: 1 },
    ],
    face: { x: 30.2, y: 34, rot: -5, eyes: 'happy' }, hat: { x: 32, y: 11, rot: 0 }, neck: { x: 31.5, y: 49.5 },
  },
  // A floating listener in headphones.
  arcs: {
    parts: [
      { d: oval(12.9, 37.6, 4.2, 6.3, -12), back: true },
      { d: oval(47, 41.4, 4.9, 5.4), back: true },
      { d: blob(31, 28, 43.5, 31, 45, 40, 40.5, 49.5, 30.5, 54.8, 21, 50.5, 16.6, 41, 18, 31) },
      { d: blob(29.2, .3, 42, 2.2, 52, 8, 56, 16.4, 54.6, 25.6, 47, 32.4, 34, 35.4, 21, 33.4, 12, 25.6, 10.6, 13.4, 17, 4.4), head: true },
    ],
    top: [
      { d: 'M10.1 7.8C17.4 -11.8 49.1 -11.8 55.0 12.5', stroke: 'deep', width: 2.5 },
      { d: oval(8.6, 17.4, 5, 9.6, 4), tone: 'deep', lift: 1.5 },
      { d: oval(57.6, 19.8, 5, 9.6, 2), tone: 'deep', lift: 1.5 },
    ],
    face: { x: 33.6, y: 18, rot: 3 }, hat: { x: 32, y: .5, rot: 4 }, neck: { x: 31, y: 38.5 }, floats: true, over: true,
  },
  // A round worker with a laptop.
  stack: {
    parts: [
      { d: oval(21.4, 59, 7.3, 4.9, 8), back: true },
      { d: oval(41.1, 59, 7.3, 4.9, -8), back: true },
      { d: oval(55, 20.9, 2.3, 6.6), back: true },
      { d: blob(32, 0.6, 43.7, 3.4, 51.9, 11, 55.5, 22.8, 54.9, 35.7, 50.8, 48.6, 44.9, 55.7, 32, 59.2, 19, 56.3, 10.8, 47.5, 7.3, 35.7, 6.5, 24, 10.8, 12.2, 20.2, 3.4), head: true },
      { d: blob(4, 38.1, 5.5, 32.8, 10.8, 31, 16.7, 33.4, 19, 40.4, 18.4, 46.9, 12, 48.6, 6.1, 45.1), front: true },
    ],
    face: { x: 35.6, y: 20, rot: 0 }, hat: { x: 32.5, y: -1, rot: 0 }, neck: { x: 27, y: 38 }, holds: [
      { d: 'M23.5 50.4L32.2 49.2L34.3 54.3L30.8 54.0Z', fill: '#74747f' },
      { d: 'M37.6 34.6Q38.1 33.1 39.7 33.1L61.5 33.6Q63.1 33.6 62.6 35.1L57.7 52.1Q57.2 53.6 55.6 53.7L33.3 54.4Q31.7 54.5 32.2 53Z', fill: '#9494a1', lift: 1.5 },
      { d: oval(47.9, 44.2, 2, 2), fill: '#b9b9c4', lift: 2 },
    ],
  },
  // A star.
  sun: {
    parts: [
      { d: oval(21.6, 60.9, 6.1, 3.3, 8), tone: 'deep', back: true },
      { d: oval(40.4, 60.9, 6.1, 3.3, -8), tone: 'deep', back: true },
      { d: blob(31.5, 5.4, 38, 8.5, 44.6, 16.7, 58.5, 19.6, 62.3, 24.9, 60.3, 32, 54.4, 40.8, 57.3, 50.8, 57.3, 57.2, 51.5, 60.4, 42.1, 59, 31.3, 55.7, 20.9, 59.6, 12.1, 61.1, 6.8, 57.8, 6.5, 49.6, 9.2, 40.8, 3.3, 32, 1.6, 24.3, 5.6, 19.6, 19.2, 17, 25.6, 8.5), head: true },
    ],
    face: { x: 32.4, y: 30.8, rot: 0, eyes: 'happy' }, hat: { x: 32, y: 6.5, rot: 0, k: .8 }, neck: { x: 32.2, y: 47 },
  },
  // A blushing blob with a heart on its head.
  cross: {
    parts: [
      { d: oval(22.3, 60.2, 7.0, 3.8, 8), tone: 'deep', back: true },
      { d: oval(41.8, 60.2, 7.0, 3.8, -8), tone: 'deep', back: true },
      { d: blob(31.3, 14.6, 43, 17.3, 51.8, 25.5, 57.1, 36.7, 61.2, 44.9, 58.3, 54.3, 48.9, 59.6, 31.3, 61.7, 14.8, 58.4, 7.2, 49, 5.4, 37.8, 8.9, 26.1, 18.3, 17.9), head: true },
      { d: oval(9.9, 41.1, 7.0, 8.7, -18), front: true },
      { d: oval(55.7, 44.9, 5.9, 10.3, -14), front: true },
    ],
    top: [
      { d: heart(33.6, 8.6, 1.02, 12), tone: 'rich' },
    ],
    face: { x: 30.8, y: 34.2, rot: 0, eyes: 'wink' }, hat: { x: 32, y: 13.6, rot: 0, k: .92 }, neck: { x: 31, y: 49.5 },
  },
  // A little ghost in its sheet.
  halfdisc: {
    parts: [
      { d: oval(40.7, 60.2, 10.8, 3.5, -6), tone: 'deep', back: true },
      { d: blob(29.6, 4.9, 40.7, 8, 48.6, 16.9, 53.3, 25.6, 58.3, 32.7, 56.2, 41.4, 57.3, 47.9, 61.3, 53.8, 59.5, 57.6, 49.6, 56.4, 39, 57.8, 28.4, 63, 16.7, 63.9, 6.8, 59.7, 2.6, 53.1, 4, 46.8, 8.5, 40.9, 4.5, 35, 6.8, 27.3, 10.8, 17.9, 17.9, 8.7), head: true },
    ],
    face: { x: 31.9, y: 28, rot: -5 }, hat: { x: 30.5, y: 6, rot: -4, k: .84 }, neck: { x: 31.5, y: 44.5 },
  },
  // A round one in a baseball cap.
  slash: {
    parts: [
      { d: oval(21.9, 59.7, 7.0, 4.0, 8), back: true },
      { d: oval(42.5, 59.7, 7.0, 4.0, -8), back: true },
      { d: oval(7.5, 41.6, 5.9, 10.3, 14), back: true },
      { d: oval(56.4, 41.6, 5.9, 10.3, -14), back: true },
      { d: blob(31.5, 13.9, 44.4, 16.7, 54.3, 25.6, 58.3, 36.7, 56.4, 48.4, 47.9, 57.1, 31.5, 60.9, 15.5, 57.3, 7, 48.6, 5.2, 36.7, 9.4, 25.6, 19.3, 16.7), head: true },
    ],
    top: [
      { d: oval(31.5, 2.6, 2.1, 0.9), tone: 'cap' },
      { d: blob(20.2, 14.8, 21.1, 7.8, 25.8, 3.5, 32, 2.3, 39, 3.8, 44.2, 9.2, 45.1, 16.2, 32.7, 13.4), tone: 'cap' },
      { d: blob(10.1, 15.7, 12.7, 12.5, 20.9, 10.8, 29.6, 11.5, 33.8, 13.6, 25.6, 16.2, 15, 18.6), tone: 'brim', lift: 2 },
    ],
    face: { x: 31.5, y: 35.4, rot: 0, eyes: 'wink' }, hat: { x: 32.4, y: 14.5, rot: 0, k: .95 }, neck: { x: 32, y: 51 }, over: true,
  },
  // A bear.
  ring: {
    parts: [
      { d: oval(23, 60, 6.8, 4.4, 8), back: true }, { d: oval(41, 60, 6.8, 4.4, -8), back: true },
      { d: oval(13, 10.5, 8.4, 8.4), back: true }, { d: oval(51, 10.5, 8.4, 8.4), back: true },
      { d: oval(13, 10.5, 4.6, 4.6), tone: 'deep', back: true, over: true }, { d: oval(51, 10.5, 4.6, 4.6), tone: 'deep', back: true, over: true },
      { d: blob(32, 34, 46, 36, 52, 46, 48, 57, 32, 61.5, 16, 57, 12, 46, 18, 36) },
      { d: oval(10.6, 47.5, 5.6, 8, 24), front: true }, { d: oval(53.4, 47.5, 5.6, 8, -24), front: true },
      { d: blob(32, 4.6, 45, 7, 56.5, 16, 59.5, 27.5, 54, 38, 43, 43, 32, 44, 21, 43, 10, 38, 4.5, 27.5, 7.5, 16, 19, 7), head: true },
    ],
    face: { x: 32, y: 25.6, rot: 0 }, hat: { x: 32, y: 5, rot: 0 }, neck: { x: 32, y: 46 },
  },
  // A bunny.
  dots: {
    parts: [
      { d: oval(23, 60, 6.8, 4.4, 8), back: true }, { d: oval(40, 60, 6.8, 4.4, -8), back: true },
      { d: oval(20.5, 3, 5.6, 14, -10), back: true }, { d: oval(43, 2.6, 5.6, 14, 14), back: true },
      { d: oval(20.8, 3, 2.8, 9.6, -10), tone: 'deep', back: true, over: true }, { d: oval(42.8, 2.8, 2.8, 9.6, 14), tone: 'deep', back: true, over: true },
      { d: oval(53, 44.5, 5.4, 8, 32), back: true },
      { d: blob(32, 36, 45, 38, 50, 47, 46, 57, 32, 61.5, 18, 57, 14, 47, 19, 38) },
      { d: oval(12.4, 49, 5.6, 8.4, 28), front: true },
      { d: blob(32, 9.5, 46, 12, 56, 20, 58.5, 30, 54, 39.5, 43.5, 45, 32, 46.5, 20, 45.5, 9.5, 40, 5.5, 30.5, 8, 20, 18, 12), head: true },
    ],
    face: { x: 32, y: 29, rot: -3, eyes: 'happy' }, hat: { x: 32, y: 10, rot: 0, k: .9 }, neck: { x: 32, y: 48.5 },
  },

  // Conn's own bot, first-run setup's guide: a chat bubble, tail and all. Not
  // one of the marks, so no teammate wears it.
  guide: {
    parts: [{ d: 'M21 7h22c11.5 0 19 7.5 19 19v11c0 8-3.8 14-10 17 .6 3.4 2.4 6 5.4 7.8-6.6.7-12.4-1.6-16-5.8H21C9.5 56 2 48.5 2 37V26C2 14.5 9.5 7 21 7Z', head: true }],
    top: [
      { d: 'M32 8V-1', stroke: 'deep', width: 2.6 },
      { d: oval(32, -3, 4.1, 4.1), lift: 1.5 },
    ],
    face: { x: 32, y: 30, rot: 0, k: 1.25 }, hat: { x: 32, y: 7, rot: 0 }, neck: { x: 32, y: 48 },
  },
};

/* What a bot wears, back to front, drawn for a head whose crown is at 32 8, a
   screen in the middle at 32 30 and a neck at 32 49: `hat`, `face` and `neck`
   move it to each body. A part is an outline with a `fill` or a `tone`, or a
   line with a `stroke` and `width`. `lift` is how far it stands off what is
   behind it. Blender lights these the same way as the bodies. */
/** @type {Record<string, WornPart[]>} */
const WORN = {
  tie: [
    { d: 'M29.8 51.5h4.4l2.8 6.9q.3.9-.4 1.6L32.9 63.4q-.9.8-1.8 0L27.4 60q-.7-.7-.4-1.6Z', tone: 'ink' },
    { d: 'M28.2 48.2h7.6q1.2 0 .8 1.1L35.3 52.3q-.4.9-1.3.9h-4q-.9 0-1.3-.9L27.4 49.3q-.4-1.1.8-1.1Z', tone: 'knot', lift: 1.5 },
  ],
  bowtie: [
    { d: 'M32 52.5C29 49.5 26 48.2 23.8 48.6Q22.8 52.5 23.8 56.4C26 56.8 29 55.5 32 52.5Z', fill: '#e8475a' },
    { d: 'M32 52.5C35 55.5 38 56.8 40.2 56.4Q41.2 52.5 40.2 48.6C38 48.2 35 49.5 32 52.5Z', fill: '#e8475a' },
    { d: oval(32, 52.5, 2.3, 2.6), fill: '#c92f43', lift: 1.5 },
  ],
  glasses: [
    { d: 'M30.6 29.4q1.4-1.6 2.8 0', stroke: '#f6c453', width: 2 },
    { d: 'M17.4 28.6l-3.6-1.4M46.6 28.6l3.6-1.4', stroke: '#f6c453', width: 2 },
    { d: oval(24.2, 30, 6.8, 7.6), stroke: '#f6c453', width: 2 },
    { d: oval(39.8, 30, 6.8, 7.6), stroke: '#f6c453', width: 2 },
  ],
  headset: [
    { d: 'M6.5 31C6.5 -2 57.5 -2 57.5 31', stroke: '#33333d', width: 4 },
    { d: 'M7 37q2 10.5 15 9', stroke: '#33333d', width: 2.2 },
    { d: box(1.5, 23.5, 10, 16, 5), fill: '#33333d', lift: 1.5 },
    { d: box(52.5, 23.5, 10, 16, 5), fill: '#33333d', lift: 1.5 },
    { d: oval(23, 46, 3, 2.5), fill: '#e8475a', lift: 1 },
  ],
  beret: [
    { d: 'M25.5 -2.5q-.5-3 1.5-4.5', stroke: '#c43542', width: 2.4 },
    { d: 'M12 9.5C5 2 14 -5 27 -4.5C42 -4 53 1 50 8.5C48 13 40 12.5 32 12.5S15 13.5 12 9.5Z', fill: '#dc4854' },
  ],
  hardhat: [
    { d: 'M13 13C13 -7 51 -7 51 13Z', fill: '#f7c531' },
    { d: box(28.5, -4.5, 7, 17, 3.5), fill: '#f7c531', lift: 2.5 },
    { d: box(8, 9.5, 48, 6.4, 3.2), fill: '#eeb61f', lift: 2 },
  ],
  cap: [
    { d: oval(32, -4.4, 2.3, 1.8), tone: 'brim' },
    { d: 'M12 12.5C12 -8 52 -8 52 12.5Z', tone: 'cap' },
    { d: 'M13.5 14.5C13 9.5 22 7.8 32 7.8S51 9.5 50.5 14.5C50 17 42 13.8 32 13.8S14 17 13.5 14.5Z', tone: 'brim', lift: 2.5 },
  ],
  crown: [
    { d: 'M18.5 11L16.8 -2.5Q17 -4 18.4 -3.2L25 2.5L30.9 -6.3Q32 -7.5 33.1 -6.3L39 2.5L45.6 -3.2Q47 -4 47.2 -2.5L45.5 11Q32 14 18.5 11Z', fill: '#f5c53f' },
    { d: oval(17, -3.4, 2.2), fill: '#fbd766', lift: 1 },
    { d: oval(32, -7, 2.4), fill: '#fbd766', lift: 1 },
    { d: oval(47, -3.4, 2.2), fill: '#fbd766', lift: 1 },
    { d: oval(32, 7, 2.5), fill: '#e8475a', lift: 1.5 },
  ],
};

// These sit on the head, in place of the mark's own `top`.
const HATS = new Set(['headset', 'beret', 'hardhat', 'cap', 'crown']);
const NECK = new Set(['tie', 'bowtie']);
/** Where a worn thing goes on a body, as an SVG transform. @param {Body} body @param {string} id */
function placeOf({ face, hat, neck }, id) {
  if (NECK.has(id)) return `translate(${neck.x} ${neck.y}) scale(0.9) translate(-32 -49)`;
  if (HATS.has(id)) return `translate(${hat.x} ${hat.y}) rotate(${hat.rot}) scale(${hat.k ?? 1}) translate(-32 -8)`;
  return `translate(${face.x} ${face.y}) rotate(${face.rot}) translate(-32 -30)`;
}

// What the renders cover, in the same units: room for ears past the frame.
const RENDER = { x: -12, y: -14, size: 88 };

/* What a tone does to the teammate's colour. `pow` raises each channel to that
   power, which darkens a colour and makes it richer rather than muddy; then
   `keep` of it is left, mixed with `with`. `high` and `base` are the top and
   the bottom of every body. The window says it in CSS
   (teammate-bot.jsx), for a colour it only knows by its variable. */
/** @type {Record<Tone | 'high' | 'base', { pow: number, with?: string, keep?: number }>} */
const TONES = {
  high: { pow: 1, with: '#ffffff', keep: 0.68 },
  base: { pow: 1.22 },
  deep: { pow: 1.7 },
  rich: { pow: 1.5 },
  pale: { pow: 1, with: '#c8f4ff', keep: 0.5 },
  cap: { pow: 1.9, with: '#0a1a50', keep: 0.8 },
  brim: { pow: 1.9, with: '#0a1a50', keep: 0.64 },
  ink: { pow: 1, with: '#14141c', keep: 0.42 },
  knot: { pow: 1, with: '#14141c', keep: 0.54 },
};
const channels = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
/** The colour a tone makes of a hex. @param {string} hex @param {Tone | 'high' | 'base'} tone */
function toned(hex, tone) {
  const { pow, with: other, keep = 1 } = TONES[tone];
  const o = channels(other || '#000000');
  return `#${channels(hex).map((v, i) => Math.round(255 * (v / 255) ** pow * keep + o[i] * (1 - keep)).toString(16).padStart(2, '0')).join('')}`;
}

module.exports = { BODIES, SCREEN, EYES, LIT, WORN, HATS, NECK, placeOf, TONES, RENDER, toned };
