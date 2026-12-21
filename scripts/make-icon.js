// Renders every icon Conn ships, with Electron itself, so the repo needs no
// image tooling. Run: npx electron scripts/make-icon.js (xvfb-run is fine).
//
// One look everywhere: Conn's bot, the orange bubble with a face, on warm
// paper (site/styles.css --paper). The drawing is shared with the title bar
// and the site through src/shared/conn-mark.js.
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const { VIEW, EYES, markSvg } = require('../src/shared/conn-mark');

const PAPER = '#f5f2ea';
// The view is 74 units square around the bot; a tile is drawn in the same units.
const [VX, VY, VS] = VIEW.split(' ').map(Number);
const CX = VX + VS / 2;
const CY = VY + VS / 2;

const mark = ({ scale = 1, ...look } = {}) =>
  `<g transform="translate(${CX} ${CY}) scale(${scale}) translate(${-CX} ${-CY})">${markSvg(look)}</g>`;
const paper = (rx = 0) => `<rect x="${VX}" y="${VY}" width="${VS}" height="${VS}" rx="${rx}" fill="${PAPER}"/>`;

const svg = (size, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="${VIEW}">${body}</svg>`;

// Themed icons keep only the alpha, so the bot is one solid shape with its
// eyes cut out.
const solid = `<mask id="eyes" maskUnits="userSpaceOnUse" x="${VX}" y="${VY}" width="${VS}" height="${VS}">`
  + `<rect x="${VX}" y="${VY}" width="${VS}" height="${VS}" fill="#fff"/>`
  + EYES.map((x) => `<ellipse cx="${x}" cy="29" rx="7" ry="8.4" fill="#000"/>`).join('')
  + `</mask><g transform="translate(${CX} ${CY}) scale(0.55) translate(${-CX} ${-CY})">`
  + `<g mask="url(#eyes)">${markSvg({ ink: '#000', body: '#000', face: false })}</g></g>`;
const ROOT = path.join(__dirname, '..');
// A rounded tile for the desktop and the tab icon, where the OS does not shape it.
const tile = `${paper(VS * 0.225)}${mark({ scale: 0.8 })}`;
const OUT = [
  ['build/icon.png', 512, tile],
  ['site/favicon.png', 64, tile],
  ['mobile/assets/favicon.png', 48, tile],
  // iOS and the store want a full square; the OS rounds it.
  ['mobile/assets/icon.png', 1024, `${paper()}${mark({ scale: 0.7 })}`],
  // Android masks the adaptive icon to its own shape and keeps only the middle
  // two thirds safe, so the foreground mark is smaller and sits on paper.
  ['mobile/assets/android-icon-background.png', 512, paper()],
  ['mobile/assets/android-icon-foreground.png', 512, mark({ scale: 0.55 })],
  ['mobile/assets/android-icon-monochrome.png', 432, solid],
  ['mobile/assets/splash-icon.png', 1024, mark({ scale: 0.6 })],
];

async function render(win, size, body) {
  win.setContentSize(size, size);
  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(
    `<html><body style="margin:0;background:transparent;overflow:hidden">${svg(size, body)}</body></html>`,
  ));
  await new Promise((r) => setTimeout(r, 300));
  const img = await win.webContents.capturePage({ x: 0, y: 0, width: size, height: size });
  // A HiDPI display captures at its scale; the files want exact pixels.
  return img.getSize().width === size ? img : img.resize({ width: size, height: size, quality: 'best' });
}

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1024, height: 1024, useContentSize: true, show: false, frame: false, transparent: true,
    webPreferences: { offscreen: true },
  });
  for (const [rel, size, body] of OUT) {
    const img = await render(win, size, body);
    fs.writeFileSync(path.join(ROOT, rel), img.toPNG());
    console.log(`wrote ${rel} (${img.getSize().width}x${img.getSize().height})`);
  }
  app.quit();
});
