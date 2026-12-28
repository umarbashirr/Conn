/* The mark. Conn's own bot, first-run setup's guide: an orange chat bubble
   under an antenna, with a dark screen for a face and two lit eyes. This is its
   shape. scripts/mascots/mark.mjs renders it in Blender as conn-mark.webp,
   which the app, the icons and the site show. The flat drawing below is for the
   places a picture cannot go: the startup screen, the two installer windows and
   Android's one-colour icon. After a change here run mark.mjs, `build.mjs
   guide`, splash.mjs and make-icon.js. */
'use strict';

const VIEW = '-5 -11 74 74';
const ORANGE = '#ff5a1f';
const DEEP = '#e0440c'; // the antenna
const INK = '#0a0d1c'; // the screen
const LIT = '#cdeeff'; // the eyes

const BODY = 'M21 7h22c11.5 0 19 7.5 19 19v11c0 8-3.8 14-10 17 .6 3.4 2.4 6 5.4 7.8-6.6.7-12.4-1.6-16-5.8H21C9.5 56 2 48.5 2 37V26C2 14.5 9.5 7 21 7Z';
const ANTENNA = 'M32 9V-3';
const SCREEN = 'M32 14.8c15 0 22 4.8 22 15s-7 15-22 15-22-4.8-22-15 7-15 22-15Z';
// The middle of each eye, and half its width and height: a bar with round ends.
const EYES = [23.2, 40.8];
const EYE = { y: 30, rx: 3.4, ry: 6.2 };
// The eyes when an install is done, and when it failed: lines 3 wide.
const HAPPY = 'M18.7 32.8a4.5 5.2 0 0 1 9 0M36.3 32.8a4.5 5.2 0 0 1 9 0';
const SAD = 'M18.9 33.2L26.4 29.5M45.1 33.2L37.6 29.5';

const eyes = (fill) => EYES.map((x) => `<rect x="${+(x - EYE.rx).toFixed(2)}" y="${EYE.y - EYE.ry}" width="${EYE.rx * 2}" height="${EYE.ry * 2}" rx="${EYE.rx}" fill="${fill}"/>`).join('');

/* The mark's inner SVG, for places that write markup. */
function markSvg({ antenna = DEEP, body = ORANGE, face = true } = {}) {
  return `<path d="${ANTENNA}" stroke="${antenna}" stroke-width="5" stroke-linecap="round"/>`
    + `<circle cx="32" cy="-4.6" r="6" fill="${body}"/>`
    + `<path d="${BODY}" fill="${body}"/>${face ? `<path d="${SCREEN}" fill="${INK}"/>${eyes(LIT)}` : ''}`;
}

module.exports = { VIEW, ORANGE, DEEP, INK, LIT, BODY, ANTENNA, SCREEN, EYES, EYE, HAPPY, SAD, eyes, markSvg };
