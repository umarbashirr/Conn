/* Renders the bots and what they wear in Blender: node scripts/mascots/build.mjs [name…]

   Each body, thing on a head, and worn thing in src/shared/bot-bodies.js becomes one picture in
   src/shared/bots, the light and shine on a soft toy of that shape
   with no colour of its own, so the window and the phone app lay it over a body
   filled with any teammate's colour. Needs `blender` on PATH (or BLENDER=<path>); the app only
   ever ships the pictures. */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

import { BODIES, RENDER, WORN } from '../../src/shared/bot-bodies.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, '../../src/shared/bots');
const only = process.argv.slice(2);
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-mascots-'));
fs.mkdirSync(out, { recursive: true });

const MASK = 512;
const OUT = 288;
const { x, y, size } = RENDER;

const mask = (shape, file) => sharp(Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="${MASK}" height="${MASK}" viewBox="${x} ${y} ${size} ${size}"><rect x="${x}" y="${y}" width="${size}" height="${size}"/>${shape}</svg>`,
)).png().toFile(file);
// A body is drawn a touch fat, so the toy runs past the outline the window
// clips it to and the edge is never a dark line.
const bodyPart = (p) => `<path d="${p.d}" fill="#fff" stroke="#fff" stroke-width="1.2" stroke-linejoin="round"/>`;
const wornPart = (p) => (p.stroke
  ? `<path d="${p.d}" fill="none" stroke="#fff" stroke-width="${p.width}" stroke-linecap="round"/>`
  : `<path d="${p.d}" fill="#fff"/>`);
// How far forward a part of the body stands: feet and ears at the back, a near arm in front.
// On a body that is all head, the arm has more of a bulge to clear.
const standing = (p, b) => (p.back ? 0 : p.front ? (b.parts.some((o) => !o.back && !o.front && !o.head) ? 12 : 20) : p.head ? 6 : 3) + (p.over ? 1.5 : 0);

// Every picture to make: each body, what it has on its head and holds, and what any can wear.
const pictures = {};
for (const [id, b] of Object.entries(BODIES)) {
  pictures[id] = b.parts.map((p) => ({ shape: bodyPart(p), depth: p.head ? 0.62 : 0.72, z: standing(p, b) }));
  for (const more of ['top', 'holds']) if (b[more]) pictures[`${id}-${more}`] = b[more].map((p) => ({ shape: wornPart(p), depth: 0.8, z: p.lift || 0 }));
}
for (const [id, list] of Object.entries(WORN)) pictures[id] = list.map((p) => ({ shape: wornPart(p), depth: 0.8, z: p.lift || 0 }));
const marks = Object.keys(pictures).filter((m) => !only.length || only.includes(m.split('-')[0]));

try {
  const jobs = [];
  for (const id of marks) {
    const parts = await Promise.all(pictures[id].map(async ({ shape, depth, z }, i) => {
      const file = path.join(work, `${id}-${i}.png`);
      await mask(shape, file);
      return { mask: file, depth, z };
    }));
    jobs.push({ id, parts });
  }
  // Four Blenders side by side, four threads each: most of the time goes on
  // steps that use one core, and this leaves the computer usable.
  const lanes = [0, 1, 2, 3].map((n) => jobs.filter((_, i) => i % 4 === n)).filter((l) => l.length);
  await Promise.all(lanes.map((lane, n) => {
    fs.writeFileSync(path.join(work, `jobs${n}.json`), JSON.stringify(lane));
    return promisify(execFile)(process.env.BLENDER || 'blender', ['-b', '--factory-startup', '--python-exit-code', '1', '-P', path.join(here, 'render.py'), '--', work, `jobs${n}.json`], { maxBuffer: 1 << 26 });
  }));

  for (const id of marks) {
    const raw = (look) => sharp(path.join(work, `${id}-${look}.png`)).toColourspace('srgb').ensureAlpha().raw({ depth: 'uchar' }).toBuffer({ resolveWithObject: true });
    const [light, shine] = await Promise.all([raw('light'), raw('shine')]);
    const px = Buffer.alloc(light.data.length);
    for (let i = 0; i < px.length; i += 4) {
      if (!light.data[i + 3]) continue;
      // Over a colour c this must come out as c * lit + white: so it hides
      // 1 - lit of the colour and adds the white itself.
      const lit = Math.min(1, (light.data[i + 1] / 255) * 1.1);
      const white = Math.min(1, shine.data[i + 1] / 255);
      const a = Math.min(1, Math.max(1 - lit, white));
      const v = a ? Math.min(1, white / a) : 0;
      px[i] = px[i + 1] = px[i + 2] = Math.round(v * 255);
      px[i + 3] = Math.round(a * light.data[i + 3]);
    }
    const { width, height } = light.info;
    await sharp(px, { raw: { width, height, channels: 4 } }).resize(OUT).webp({ quality: 88, alphaQuality: 92, effort: 6 }).toFile(path.join(out, `${id}.webp`));
  }
  console.log(marks.map((m) => `${m} ${(fs.statSync(path.join(out, `${m}.webp`)).size / 1024).toFixed(1)} KB`).join('\n'));
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
