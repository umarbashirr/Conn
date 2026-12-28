/* Renders Conn's logo in Blender: node scripts/mascots/mark.mjs

   The bot in src/shared/conn-mark.js as a 3D toy, cut out, in two sizes: the
   big one here, which scripts/make-icon.js puts on every icon, and a small one
   for the window and the site. Run make-icon.js after it. */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

import mark from '../../src/shared/conn-mark.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '../..');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-mark-'));
const px = Number(process.argv[2]) || 1024;
const [x, y, span] = mark.VIEW.split(' ').map(Number);

try {
  const mask = async (name, shape) => {
    const file = path.join(work, `${name}.png`);
    await sharp(Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="${mark.VIEW}"><rect x="${x}" y="${y}" width="${span}" height="${span}"/>${shape}</svg>`,
    )).png().toFile(file);
    return file;
  };
  fs.writeFileSync(path.join(work, 'mark.json'), JSON.stringify({
    x, y, span, px, orange: mark.ORANGE, ink: mark.INK, lit: mark.LIT,
    body: await mask('body', `<path d="${mark.BODY}" fill="#fff"/>`),
    screen: await mask('screen', `<path d="${mark.SCREEN}" fill="#fff"/>`),
    eyes: await mask('eyes', mark.eyes('#fff')),
  }));
  await promisify(execFile)(process.env.BLENDER || 'blender', ['-b', '--factory-startup', '--python-exit-code', '1', '-P', path.join(here, 'mark.py'), '--', work], { maxBuffer: 1 << 26 });
  const big = await sharp(path.join(work, 'mark.png')).toColourspace('srgb')
    // Light on plastic greys a strong colour; this brings the brand orange back.
    .modulate({ saturation: 1.3, brightness: 1.03 }).png().toBuffer();
  const out = async (rel, size) => {
    await sharp(big).resize(size).webp({ quality: 92, alphaQuality: 100, effort: 6 }).toFile(path.join(root, rel));
    console.log(`${rel} ${size}px ${(fs.statSync(path.join(root, rel)).size / 1024).toFixed(1)} KB`);
  };
  await out('scripts/mascots/conn-mark.webp', px);
  await out('src/shared/conn-mark.webp', 192);
  await out('site/mark.webp', 192);
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
