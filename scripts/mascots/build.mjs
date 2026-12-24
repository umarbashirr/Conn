/* Renders the bots and what they wear in Blender: node scripts/mascots/build.mjs [name…]

   Each body and worn thing in src/shared/bot-bodies.js becomes one picture in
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

import { BODIES, RENDER, WORN, partsOf } from '../../src/shared/bot-bodies.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, '../../src/shared/bots');
const only = process.argv.slice(2);
const marks = [...Object.keys(BODIES), ...Object.keys(WORN)].filter((m) => !only.length || only.includes(m));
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
const bodyPart = (d, rot) => `<path d="${d}" transform="rotate(${rot || 0} 32 34)" fill="#fff" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/>`;
const wornPart = (p) => (p.stroke
  ? `<path d="${p.d}" fill="none" stroke="#fff" stroke-width="${p.width}" stroke-linecap="round"/>`
  : `<path d="${p.d}" fill="#fff"/>`);

try {
  const jobs = [];
  for (const id of marks) {
    const b = BODIES[id];
    // Ears and feet sit behind the body; a worn thing's parts stack up.
    const list = b
      ? partsOf(b).map((d, i, all) => ({ shape: bodyPart(d, b.rot), depth: i === all.length - 1 ? 0.62 : 0.8, z: i === all.length - 1 ? 2 : 0 }))
      : WORN[id].map((p) => ({ shape: wornPart(p), depth: 0.8, z: p.lift || 0 }));
    const parts = await Promise.all(list.map(async ({ shape, depth, z }, i) => {
      const file = path.join(work, `${id}-${i}.png`);
      await mask(shape, file);
      return { mask: file, depth, z };
    }));
    jobs.push({ id, parts, eyes: !!b });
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
