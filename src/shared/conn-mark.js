/* The mark. Conn's own bot, first-run setup's guide: an orange chat bubble
   with a face, under an antenna. This is its shape. scripts/mascots/mark.mjs
   renders it in Blender as conn-mark.webp, which the app, the icons and the
   site show. The flat drawing below is for the places a picture cannot go: the
   startup screen, the two installer windows and Android's one-colour icon.
   After a change here run mark.mjs, `build.mjs guide` and make-icon.js. */
'use strict';

const VIEW = '-5 -11 74 74';
const ORANGE = '#ff5a1f';
const INK = '#15140f';

const BODY = 'M21 7h22c11.5 0 19 7.5 19 19v11c0 8-3.8 14-10 17 .6 3.4 2.4 6 5.4 7.8-6.6.7-12.4-1.6-16-5.8H21C9.5 56 2 48.5 2 37V26C2 14.5 9.5 7 21 7Z';
const ANTENNA = 'M32 9V-3';
const SMILE = 'M27 44q5 4.6 10 0';
const EYES = [21.5, 42.5];

/* The mark's inner SVG, for places that write markup: the icon script, the
   splash and the site. `ink` colours the antenna, `body` the bubble. */
function markSvg({ ink = INK, body = ORANGE, face = true } = {}) {
  const eyes = face
    ? EYES.map((x) => `<ellipse cx="${x}" cy="29" rx="8" ry="9.4" fill="#fff"/>`
      + `<circle cx="${x + 0.9}" cy="30" r="5.4" fill="${INK}"/>`
      + `<circle cx="${x + 2.9}" cy="27.4" r="1.9" fill="#fff"/>`).join('')
      + `<path d="${SMILE}" fill="none" stroke="${INK}" stroke-width="2.8" stroke-linecap="round"/>`
    : '';
  return `<path d="${ANTENNA}" stroke="${ink}" stroke-width="5" stroke-linecap="round"/>`
    + `<circle cx="32" cy="-4.6" r="6" fill="${body}"/>`
    + `<path d="${BODY}" fill="${body}"/>${eyes}`;
}

module.exports = { VIEW, ORANGE, INK, BODY, ANTENNA, SMILE, EYES, markSvg };
