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
const { BODIES, RENDER } = need('./src/shared/bot-bodies.js');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-models-'));
const PX = 256;
const { x, y, size } = RENDER;

try {
  const jobs = await Promise.all(Object.entries(BODIES).map(async ([id, b]) => ({
    id,
    parts: await Promise.all([...(b.ears || []), b.d].map(async (d, i) => {
      const file = path.join(work, `${id}-${i}.png`);
      await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${PX}" height="${PX}" viewBox="${x} ${y} ${size} ${size}"><rect x="${x}" y="${y}" width="${size}" height="${size}"/><path d="${d}" fill="#fff" transform="rotate(${b.rot || 0} 32 34)"/></svg>`)).png().toFile(file);
      return file;
    })),
  })));
  const lanes = [0, 1, 2, 3].map((n) => jobs.filter((_, i) => i % 4 === n));
  await Promise.all(lanes.map((lane, n) => {
    fs.writeFileSync(path.join(work, `jobs${n}.json`), JSON.stringify(lane));
    return promisify(execFile)(process.env.BLENDER || 'blender', ['-b', '--factory-startup', '-t', '4', '--python-exit-code', '1', '-P', path.join(here, 'models.py'), '--', work, `jobs${n}.json`], { maxBuffer: 1 << 26 });
  }));
  let at = 0;
  const index = {};
  const data = [];
  for (const { id } of jobs) {
    const bin = fs.readFileSync(path.join(work, `${id}.bin`));
    const pad = Buffer.alloc((4 - (bin.length % 4)) % 4);
    index[id] = { at, top: BODIES[id].top, ...JSON.parse(fs.readFileSync(path.join(work, `${id}.json`), 'utf8')) };
    data.push(bin, pad);
    at += bin.length + pad.length;
  }
  let head = JSON.stringify(index);
  head += ' '.repeat((4 - (Buffer.byteLength(head) % 4)) % 4);
  const len = Buffer.alloc(4);
  len.writeUInt32LE(Buffer.byteLength(head));
  const out = gzipSync(Buffer.concat([len, Buffer.from(head), ...data]), { level: 9 });
  fs.writeFileSync(path.join(root, 'site/world.bin'), out);
  console.log(JSON.stringify(index, null, 1), `site/world.bin ${(out.length / 1024).toFixed(0)} KB`);
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
