/* Writes the boot splash's four bots into src/renderer/index.html, from the
   same outlines and pictures as the app's (src/shared/bot-bodies.js). Run it
   after a change to either:

     node scripts/mascots/splash.mjs

   Each bot is cut into layers that move on their own: what is on its head
   (.bs-an), its body and screen, and its eyes (.bs-ey blinks, .bs-pu looks).
   The page's own CSS plays them. */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '../..');
const { BODIES, EYES, LIT, RENDER, SCREEN, TONES, toned } = require('../../src/shared/bot-bodies.js');
const PAGE = path.join(ROOT, 'src/renderer/index.html');
const [START, END] = ['<!-- bots: scripts/mascots/splash.mjs -->', '<!-- /bots -->'];

// The cast, left to right. Each has something on its head to wave.
const CAST = [
  { id: 'diamond', hex: '#4f8cff' },
  // Conn's own, in the theme's orange once there is one.
  { id: 'guide', hex: '#f1581d', css: 'hsl(var(--brand, 16 88.1% 50.6%))' },
  { id: 'bars', hex: '#9b7bff' },
  { id: 'wave', hex: '#34c779' },
];

const svg = (inner) => `<svg viewBox="-14 -17 92 92">${inner}</svg>`;
const light = (name) => `<image href="../shared/bots/${name}.webp" x="${RENDER.x}" y="${RENDER.y}" width="${RENDER.size}" height="${RENDER.size}" />`;

function bot({ id, hex, css }, n) {
  const b = BODIES[id];
  const f = b.face;
  const skin = `url(#bs-g${n})`;
  const tone = (t) => toned(hex, t);
  const at = `transform="translate(${f.x} ${f.y}) rotate(${f.rot}) scale(${f.k ?? 1})"`;
  // The light on top of a head is drawn outside the body's own gradient, so
  // the top layer carries its colours as they are.
  const top = b.top.map((p) => (p.stroke
    ? `<path d="${p.d}" fill="none" stroke="${TONES[p.stroke] ? tone(p.stroke) : p.stroke}" stroke-width="${p.width}" stroke-linecap="round" />`
    : `<path d="${p.d}" fill="${p.fill || (p.tone ? tone(p.tone) : tone('high'))}" />`)).join('');
  const parts = b.parts.map((p) => `<path d="${p.d}" fill="${p.tone ? tone(p.tone) : skin}" />`).join('');
  const eyes = EYES[f.eyes || 'open'].map((e) => (e.width
    ? `<path d="${e.d}" fill="none" stroke="${LIT}" stroke-width="${e.width}" stroke-linecap="round" stroke-linejoin="round" />`
    : `<path d="${e.d}" fill="${LIT}" />`)).join('');
  return `      <div class="bs-bot b${n}"><div class="bs-in"><div class="bs-mv">
        <i class="bs-sh"></i>
        <div class="bs-hp"><div class="bs-tl">
          <i class="bs-an" style="transform-origin: ${b.hat.x + 14}px ${b.hat.y + 17}px">${svg(top + light(`${id}-top`))}</i>
          <i>${svg(`<defs><linearGradient id="bs-g${n}" gradientUnits="userSpaceOnUse" x1="24" y1="0" x2="36" y2="62"><stop offset="0" stop-color="${tone('high')}" /><stop offset=".55" stop-color="${css || hex}" /><stop offset="1" stop-color="${tone('base')}" /></linearGradient><clipPath id="bs-c${n}">${b.parts.map((p) => `<path d="${p.d}" />`).join('')}</clipPath></defs>${parts}<g clip-path="url(#bs-c${n})">${light(id)}</g><g ${at}><path d="${SCREEN}" transform="scale(1.05 1.07)" class="bs-rim" /><path d="${SCREEN}" fill="#0a0d1c" /></g>`)}</i>
          <div class="bs-ey" style="transform-origin: ${f.x + 14}px ${f.y + 17}px"><i class="bs-pu">${svg(`<g ${at}>${eyes}</g>`)}</i></div>
        </div></div>
      </div></div></div>`;
}

const html = fs.readFileSync(PAGE, 'utf8');
const [from, to] = [html.indexOf(START), html.indexOf(END)];
if (from < 0 || to < 0) throw new Error(`${PAGE} has no "${START}" … "${END}"`);
fs.writeFileSync(PAGE, `${html.slice(0, from + START.length)}\n${CAST.map((c, i) => bot(c, i + 1)).join('\n')}\n      ${html.slice(to)}`);
console.log('splash written');
