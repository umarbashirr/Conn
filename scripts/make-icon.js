// Renders every icon Conn ships, with Electron itself, so the repo needs no
// image tooling. Run: npx electron scripts/make-icon.js (xvfb-run is fine).
// Name files after it to draw only those.
//
// One look everywhere: Conn's bot, the 3D one scripts/mascots/mark.mjs renders,
// on the sky of the site's home page.
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const { VIEW, SCREEN, eyes, markSvg } = require('../src/shared/conn-mark');

const SKY = ['#a5dcff', '#4fb0ff'];
const BOT = `data:image/webp;base64,${fs.readFileSync(path.join(__dirname, 'mascots', 'conn-mark.webp')).toString('base64')}`;
// The view is 74 units square around the bot; a tile is drawn in the same units.
const [VX, VY, VS] = VIEW.split(' ').map(Number);
const CX = VX + VS / 2;
const CY = VY + VS / 2;

const mark = (scale = 1) =>
  `<image href="${BOT}" x="${CX - (VS * scale) / 2}" y="${CY - (VS * scale) / 2}" width="${VS * scale}" height="${VS * scale}"/>`;
const sky = (rx = 0) => `<defs><linearGradient id="sky" x2="0" y2="1"><stop stop-color="${SKY[0]}"/><stop offset="1" stop-color="${SKY[1]}"/></linearGradient></defs>`
  + `<rect x="${VX}" y="${VY}" width="${VS}" height="${VS}" rx="${rx}" fill="url(#sky)"/>`;

const svg = (w, h, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${VIEW}">${body}</svg>`;

// Themed icons keep only the alpha, so the bot is one solid shape with its
// screen cut out, and its eyes back in it.
const solid = `<mask id="face" maskUnits="userSpaceOnUse" x="${VX}" y="${VY}" width="${VS}" height="${VS}">`
  + `<rect x="${VX}" y="${VY}" width="${VS}" height="${VS}" fill="#fff"/>`
  + `<path d="${SCREEN}" fill="#000"/>${eyes('#fff')}`
  + `</mask><g transform="translate(${CX} ${CY}) scale(0.55) translate(${-CX} ${-CY})">`
  + `<g mask="url(#face)">${markSvg({ antenna: '#000', body: '#000', face: false })}</g></g>`;
const ROOT = path.join(__dirname, '..');
// A rounded tile for the desktop and the tab icon, where the OS does not shape it.
const tile = `${sky(VS * 0.225)}${mark(0.86)}`;
const OUT = [
  ['build/icon.png', 512, tile],
  ['site/favicon.png', 64, tile],
  ['mobile/assets/favicon.png', 48, tile],
  // iOS and the store want a full square; the OS rounds it.
  ['mobile/assets/icon.png', 1024, `${sky()}${mark(0.76)}`],
  // Android masks the adaptive icon to its own shape and keeps only the middle
  // two thirds safe, so the foreground mark is smaller and sits on its own sky.
  ['mobile/assets/android-icon-background.png', 512, sky()],
  ['mobile/assets/android-icon-foreground.png', 512, mark(0.56)],
  ['mobile/assets/android-icon-monochrome.png', 432, solid],
  ['mobile/assets/splash-icon.png', 1024, mark(0.6)],
];

// The Microsoft Store package's: the tile, with room round it on the big ones.
const small = (k) => `<svg x="${CX - (VS * k) / 2}" y="${CY - (VS * k) / 2}" width="${VS * k}" height="${VS * k}" viewBox="${VIEW}">${tile}</svg>`;
const store = (name, size, body = tile) => OUT.push([`build/appx/${name}.png`, size, body]);
for (const [name, size, body] of [['Square44x44Logo', 44], ['StoreLogo', 50], ['Square150x150Logo', 150, small(0.66)], ['Wide310x150Logo', [310, 150], small(0.66)]]) {
  store(name, size, body);
  store(`${name}.scale-200`, Array.isArray(size) ? size.map((n) => n * 2) : size * 2, body);
}
for (const size of [16, 24, 32, 48, 256]) for (const form of ['', '_altform-unplated', '_altform-lightunplated']) store(`Square44x44Logo.targetsize-${size}${form}`, size);

// The installer window's .exe icon. An .ico is a list of pictures by size, and
// Windows takes PNGs in it.
const ICO = 'setup/windows/conn.ico';
const ICO_SIZES = [16, 24, 32, 48, 64, 256];

function ico(images) {
  const head = Buffer.alloc(6 + 16 * images.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(images.length, 4);
  let at = head.length;
  images.forEach(({ size, png }, i) => {
    const e = 6 + 16 * i;
    head.writeUInt8(size % 256, e);
    head.writeUInt8(size % 256, e + 1);
    head.writeUInt16LE(1, e + 4);
    head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(png.length, e + 8);
    head.writeUInt32LE(at, e + 12);
    at += png.length;
  });
  return Buffer.concat([head, ...images.map((i) => i.png)]);
}

const only = process.argv.slice(2).filter((a) => !a.startsWith('-') && !a.endsWith('make-icon.js'));
const wanted = (rel) => !only.length || only.includes(rel);

async function render(win, size, body) {
  const [w, h] = Array.isArray(size) ? size : [size, size];
  win.setContentSize(w, h);
  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(
    `<html><body style="margin:0;background:transparent;overflow:hidden">${svg(w, h, body)}</body></html>`,
  ));
  await new Promise((r) => setTimeout(r, 300));
  const img = await win.webContents.capturePage({ x: 0, y: 0, width: w, height: h });
  // A HiDPI display captures at its scale; the files want exact pixels.
  return img.getSize().width === w ? img : img.resize({ width: w, height: h, quality: 'best' });
}

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1024, height: 1024, useContentSize: true, show: false, frame: false, transparent: true,
    webPreferences: { offscreen: true },
  });
  for (const [rel, size, body] of OUT) {
    if (!wanted(rel)) continue;
    const img = await render(win, size, body);
    fs.writeFileSync(path.join(ROOT, rel), img.toPNG());
    console.log(`wrote ${rel} (${img.getSize().width}x${img.getSize().height})`);
  }
  if (wanted(ICO)) {
    const images = [];
    for (const size of ICO_SIZES) images.push({ size, png: (await render(win, size, tile)).toPNG() });
    fs.writeFileSync(path.join(ROOT, ICO), ico(images));
    console.log(`wrote ${ICO} (${ICO_SIZES.join(', ')})`);
  }
  app.quit();
});
