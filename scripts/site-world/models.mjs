/* Exports the bots as 3D models: npm run models. Writes site/world.bin, one
   gzipped file: a 4-byte length, a JSON index, then each model's data. */
import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '../..');
const need = createRequire(path.join(root, 'package.json'));
const sharp = need('sharp');
const { BODIES, RENDER, SCREEN } = need('./src/shared/bot-bodies.js');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-models-'));
const PX = 256;
const { x, y, size } = RENDER;


// The middle and size of a part drawn as one ellipse.
const oval = (d) => { const [, x1, y1, rx, ry, , x2, y2] = d.match(/^M(\S+) (\S+)A(\S+) (\S+) (\S+) 1 1 (\S+) (\S+)A/)?.map(Number) || []; return rx && { x: (x1 + x2) / 2, y: (y1 + y2) / 2, rx, ry }; };
// Feet are left out of the models: the site draws and walks them itself.
const footOf = (p) => { const o = p.back && oval(p.d); return o && o.y > 56 ? { ...o, paint: p.tone || 'skin' } : null; };
// Only these are modelled on the head; src/bot.js builds an antenna, a halo,
// a cap and headphones itself.
const GROWS = new Set(['wave', 'cross']);

try {
  const jobs = await Promise.all(Object.entries(BODIES).map(async ([id, b]) => {
    let n = 0;
    const draw = async (d, more = '') => {
      const file = path.join(work, `${id}-${n++}.png`);
      await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${PX}" height="${PX}" viewBox="${x} ${y} ${size} ${size}"><rect x="${x}" y="${y}" width="${size}" height="${size}"/><path d="${d}" fill="#fff" ${more}/></svg>`)).png().toFile(file);
      return file;
    };
    const { face } = b;
    return {
      id,
      face,
      neck: b.neck,
      parts: await Promise.all(b.parts.filter((p) => !footOf(p)).map(async (p) => ({ mask: await draw(p.d), paint: p.tone || 'skin', at: p.back ? 'back' : p.front ? 'front' : 'body', over: !!p.over }))),
      grows: GROWS.has(id) ? await Promise.all(b.top.map(async (p) => ({ mask: await draw(p.d), paint: p.fill || p.tone || 'skin', lift: p.lift || 0 }))) : [],
      screen: await draw(SCREEN, `transform="translate(${face.x} ${face.y}) rotate(${face.rot}) scale(${face.k ?? 1})"`),
      // One foot is a sheet's hem, not a foot.
      feet: b.parts.map(footOf).filter(Boolean),
    };
  }));
  const lanes = [0, 1, 2, 3].map((n) => jobs.filter((_, i) => i % 4 === n));
  await Promise.all(lanes.map((lane, n) => {
    fs.writeFileSync(path.join(work, `jobs${n}.json`), JSON.stringify(lane));
    return promisify(execFile)(process.env.BLENDER || 'blender', ['-b', '--factory-startup', '-t', '4', '--python-exit-code', '1', '-P', path.join(here, 'models.py'), '--', work, `jobs${n}.json`], { maxBuffer: 1 << 26 });
  }));
  let at = 0;
  const index = {};
  const data = [];
  for (const { id, feet, face, neck } of jobs) {
    const { meshes, ...more } = JSON.parse(fs.readFileSync(path.join(work, `${id}.json`), 'utf8'));
    const bin = fs.readFileSync(path.join(work, `${id}.bin`));
    for (const m of meshes) m.at += at;
    index[id] = { ...more, meshes, face, neck, hat: BODIES[id].hat, feet: feet.length > 1 ? feet : [] };
    data.push(bin);
    at += bin.length;
  }
  let head = JSON.stringify(index);
  head += ' '.repeat((4 - (Buffer.byteLength(head) % 4)) % 4);
  const len = Buffer.alloc(4);
  len.writeUInt32LE(Buffer.byteLength(head));
  const out = gzipSync(Buffer.concat([len, Buffer.from(head), ...data]), { level: 9 });
  fs.writeFileSync(path.join(root, 'site/world.bin'), out);
  console.log(Object.entries(index).map(([id, m]) => `${id} ${m.meshes.map((q) => `${q.paint} ${q.t}`).join(', ')}`).join('\n'), `\nsite/world.bin ${(out.length / 1024).toFixed(0)} KB`);
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
