/* The mark. Conn's own bot, first-run setup's guide: an orange chat bubble
   with a face, under an antenna. It is drawn like a teammate's face, flat, so
   it reads at 16px. The app's title bar and conn bar, the app icons and the
   site all draw it from here. The antenna is the one part in ink, so it can
   follow the text colour; every other part keeps its own colour. */
'use strict';

const VIEW = '-5 -11 74 74';
const ORANGE = '#ff5a1f';
const INK = '#15140f';

const BODY = 'M16 8h32c6 0 10 4 10 10v26c0 6-4 10-10 10h-1c1 3 3 6 6 8-5 0-10-2-13-8H16c-6 0-10-4-10-10V18c0-6 4-10 10-10Z';
const ANTENNA = 'M32 9V-4';
const SMILE = 'M27.5 43q4.5 4 9 0';
const EYES = [23, 41];

/* The mark's inner SVG, for places that write markup: the icon script, the
   splash and the site. `ink` colours the antenna, `body` the bubble. */
function markSvg({ ink = INK, body = ORANGE, face = true } = {}) {
  const eyes = face
    ? EYES.map((x) => `<ellipse cx="${x}" cy="29" rx="7" ry="8.4" fill="#fff"/>`
      + `<circle cx="${x + 1}" cy="30" r="4.2" fill="${INK}"/>`
      + `<circle cx="${x + 2.6}" cy="28" r="1.4" fill="#fff"/>`).join('')
      + `<path d="${SMILE}" fill="none" stroke="${INK}" stroke-width="2.8" stroke-linecap="round"/>`
    : '';
  return `<path d="${ANTENNA}" stroke="${ink}" stroke-width="4" stroke-linecap="round"/>`
    + `<circle cx="32" cy="-5.5" r="5" fill="${body}"/>`
    + `<path d="${BODY}" fill="${body}"/>${eyes}`;
}

module.exports = { VIEW, ORANGE, INK, BODY, ANTENNA, SMILE, EYES, markSvg };
