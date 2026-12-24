/* The bots' bodies as outlines in a 64 by 64 frame, face centred near
   (32, 32). Shared by the window and the phone app, which fill them with a
   teammate's colour, and by scripts/mascots, which blows each one up into a soft 3D toy in
   Blender and renders the light on it. Change an outline here and run
   `node scripts/mascots/build.mjs` again, or the light no longer fits.

   `d` is the body and `ears` the parts behind it, besides its feet. `top` is where the antenna
   leaves the body; `rot` leans the whole bot. */
'use strict';

/**
 * @typedef {{ d: string, top: number, rot?: number, ears?: string[], feet?: number }} Body
 * @typedef {{ d: string, fill?: string, stroke?: string, width?: number, cls?: string, lift?: number }} WornPart
 */


// The scalloped body, worked out once: bumps round a circle.
function scallop(cx, cy, r, bump, n) {
  const at = (a, rr) => [cx + rr * Math.cos(a), cy + rr * Math.sin(a)].map((v) => v.toFixed(2)).join(' ');
  const step = (Math.PI * 2) / n;
  let d = `M${at(-Math.PI / 2, r)}`;
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + i * step;
    d += `Q${at(a + step / 2, r + bump)} ${at(a + step, r)}`;
  }
  return `${d}Z`;
}
// An ellipse, leaning `rot` degrees, as a path.
function oval(cx, cy, rx, ry = rx, rot = 0) {
  const a = (rot * Math.PI) / 180;
  const [dx, dy] = [rx * Math.cos(a), rx * Math.sin(a)].map((v) => +v.toFixed(2));
  return `M${cx - dx} ${cy - dy}A${rx} ${ry} ${rot} 1 1 ${cx + dx} ${cy + dy}A${rx} ${ry} ${rot} 1 1 ${cx - dx} ${cy - dy}Z`;
}
// The same oval on both sides of the face.
const pair = (cx, cy, rx, ry = rx, rot = 0) => [oval(cx, cy, rx, ry, rot), oval(64 - cx, cy, rx, ry, -rot)];

/** @type {Record<string, Body>} */
const BODIES = {
  // A bear.
  ring: { d: 'M32 7a26.5 26.5 0 1 1 0 53a26.5 26.5 0 1 1 0-53Z', top: 7, ears: pair(12.5, 13, 8.5) },
  // A dome with side caps.
  halfdisc: { d: 'M6 38C6 20 17 8 32 8s26 12 26 30v12c0 7-4 10-11 10H17c-7 0-11-3-11-10Z', top: 8, ears: pair(5.5, 39, 5, 8.5) },
  // A capsule with two bolts.
  bars: { d: 'M13 26c0-12 8-20 19-20s19 8 19 20v14c0 12-8 20-19 20s-19-8-19-20Z', top: 6, ears: pair(11.5, 33, 5.6) },
  // A bunny.
  dots: { d: 'M7 30C7 12 14 6 32 6s25 6 25 24v6c0 18-7 24-25 24S7 54 7 36Z', top: 6, ears: pair(17.5, 3, 5.4, 12, -12) },
  // A pebble with a leaf.
  wave: { d: 'M11 22C15 8 42 4 52 16c8 10 5 20 4 30-1 10-10 16-24 15C16 60 6 50 8 38c1-6 1-11 3-16Z', top: 9, ears: ['M42 13C41 2 49-5 61-4C62 7 54 16 46 16Z'] },
  // A cat.
  chevron: {
    feet: 25, d: 'M5 27C5 13 17 7 32 7s27 6 27 20c0 17-12 33-27 33S5 44 5 27Z', top: 7,
    ears: ['M6 25C5 16 5 8 7 2Q8.5-1.5 12 .5C18 4 23 8 27 13Z', 'M37 13C41 8 46 4 52 .5Q55.5-1.5 57 2C59 8 59 16 58 25Z'],
  },
  // A clover.
  cross: { feet: 25, d: 'M32 6c8 0 13 6 13 12 7-1 13 5 13 13s-5 13-12 13c0 8-6 16-14 16s-14-7-14-14c-8 1-13-6-13-13s6-13 14-13c0-7 5-14 13-14Z', top: 6 },
  // A gem with two small horns.
  diamond: { feet: 25.5, d: 'M27 7.5a7 7 0 0 1 10 0l19.5 19.5a7 7 0 0 1 0 10L37 56.5a7 7 0 0 1-10 0L7.5 37a7 7 0 0 1 0-10Z', top: 6, ears: pair(14.5, 15.5, 4.6, 8, -42) },
  // A monkey.
  arcs: { d: 'M4 34c0-12 10-20 28-20s28 8 28 20v6c0 12-10 20-28 20S4 52 4 40Z', top: 14, ears: pair(5, 25, 8.5) },
  // A leaning pup, ears down.
  slash: { d: 'M13 26c0-12 8-20 19-20s19 8 19 20v14c0 12-8 20-19 20s-19-8-19-20Z', top: 6, rot: 12, ears: pair(11.5, 24, 5.6, 11.5, 14) },
  // A flower.
  sun: { d: scallop(32, 33, 23, 6, 10), top: 5 },
  // A little screen with knobs.
  stack: { d: 'M8 16c0-5 3-8 8-8h32c5 0 8 3 8 8v34c0 7-4 10-10 10H18c-6 0-10-3-10-10Z', top: 8, ears: pair(7, 34, 4.6, 7) },
  // Conn's own bot, first-run setup's guide: a chat bubble, tail and all. Not
  // one of the marks, so no teammate wears it.
  guide: { feet: 0, d: 'M21 7h22c11.5 0 19 7.5 19 19v11c0 8-3.8 14-10 17 .6 3.4 2.4 6 5.4 7.8-6.6.7-12.4-1.6-16-5.8H21C9.5 56 2 48.5 2 37V26C2 14.5 9.5 7 21 7Z', top: 7 },
};

// Two small feet under it. `feet` moves them in for a body narrow at the foot.
const feet = (b) => (b.feet === 0 ? [] : pair(b.feet || 22.5, 59.6, 6.4, 4.6));

/** Every part of a bot, back to front, the body last. @param {Body} b @returns {string[]} */
const partsOf = (b) => [...(b.ears || []), ...feet(b), b.d];

const f = (n) => +n.toFixed(2);
// A box with rounded corners, as a path.
const box = (x, y, w, h, r) => `M${f(x + r)} ${y}h${f(w - 2 * r)}a${r} ${r} 0 0 1 ${r} ${r}v${f(h - 2 * r)}a${r} ${r} 0 0 1 ${-r} ${r}h${f(2 * r - w)}a${r} ${r} 0 0 1 ${-r} ${-r}v${f(2 * r - h)}a${r} ${r} 0 0 1 ${r} ${-r}Z`;

/* What a bot wears, over its face, back to front. A part is an outline with a
   `fill`, or a line with a `stroke` and `width`; `cls` colours it from the
   teammate's own colour in index.css instead. `lift` is how far it stands off
   what is behind it. Blender lights these the same way as the bodies.
   `bulb` is the ball on the antenna, which every hatless bot has. */
/** @type {Record<string, WornPart[]>} */
const WORN = {
  tie: [
    { d: 'M29.8 51.5h4.4l2.8 6.9q.3.9-.4 1.6L32.9 63.4q-.9.8-1.8 0L27.4 60q-.7-.7-.4-1.6Z', cls: 'tm-bot-ink' },
    { d: 'M28.2 48.2h7.6q1.2 0 .8 1.1L35.3 52.3q-.4.9-1.3.9h-4q-.9 0-1.3-.9L27.4 49.3q-.4-1.1.8-1.1Z', cls: 'tm-bot-ink tm-bot-ink-knot', lift: 1.5 },
  ],
  bowtie: [
    { d: 'M32 52.5C29 49.5 26 48.2 23.8 48.6Q22.8 52.5 23.8 56.4C26 56.8 29 55.5 32 52.5Z', fill: '#e8475a' },
    { d: 'M32 52.5C35 55.5 38 56.8 40.2 56.4Q41.2 52.5 40.2 48.6C38 48.2 35 49.5 32 52.5Z', fill: '#e8475a' },
    { d: oval(32, 52.5, 2.3, 2.6), fill: '#c92f43', lift: 1.5 },
  ],
  glasses: [
    { d: 'M31 29.5q1-1.6 2 0', stroke: '#22222a', width: 2.2 },
    { d: 'M15.2 28.5l-5.5-1.8M48.8 28.5l5.5-1.8', stroke: '#22222a', width: 2.2 },
    { d: oval(23.2, 30, 8.2, 8.6), stroke: '#22222a', width: 2.3 },
    { d: oval(40.8, 30, 8.2, 8.6), stroke: '#22222a', width: 2.3 },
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
    { d: oval(32, -4.4, 2.3, 1.8), cls: 'tm-bot-cap tm-bot-cap-brim' },
    { d: 'M12 12.5C12 -8 52 -8 52 12.5Z', cls: 'tm-bot-cap' },
    { d: 'M13.5 14.5C13 9.5 22 7.8 32 7.8S51 9.5 50.5 14.5C50 17 42 13.8 32 13.8S14 17 13.5 14.5Z', cls: 'tm-bot-cap tm-bot-cap-brim', lift: 2.5 },
  ],
  crown: [
    { d: 'M18.5 11L16.8 -2.5Q17 -4 18.4 -3.2L25 2.5L30.9 -6.3Q32 -7.5 33.1 -6.3L39 2.5L45.6 -3.2Q47 -4 47.2 -2.5L45.5 11Q32 14 18.5 11Z', fill: '#f5c53f' },
    { d: oval(17, -3.4, 2.2), fill: '#fbd766', lift: 1 },
    { d: oval(32, -7, 2.4), fill: '#fbd766', lift: 1 },
    { d: oval(47, -3.4, 2.2), fill: '#fbd766', lift: 1 },
    { d: oval(32, 7, 2.5), fill: '#e8475a', lift: 1.5 },
  ],
  bulb: [{ d: oval(32, -6, 4.2), cls: 'tm-bot-bulb' }],
};

// What the renders cover, in the same units: room for ears past the frame.
const RENDER = { x: -12, y: -14, size: 88 };

module.exports = { BODIES, WORN, RENDER, partsOf };
