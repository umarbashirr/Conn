'use strict';
/* What a release says, read out of GitHub: used by the desktop's update card
   (shell/UpdateCard.jsx) and the phone app's (mobile/src/update.ts). */

const plain = (s) => s
  .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
  .replace(/[*`_]/g, '')
  .replace(/\s+/g, ' ')
  .trim();

const firstSentence = (s) => (/^.*?[.!?](?=\s|$)/.exec(s)?.[0] || s).replace(/\.$/, '');

/* The few lines a card has room for. Conn's desktop notes put a bold line over
   each change, under "In this version"; the phone's are a plain list. */
function highlights(notes, max = 4) {
  const text = String(notes || '').replace(/\r/g, '');
  const body = /^##\s+In this version\s*$([^]*?)(?=^##\s|(?![^]))/mi.exec(text)?.[1] ?? text;
  const lines = body.split('\n');
  const bold = lines.map((l) => /^\*\*(.+?)\*\*\s*$/.exec(l.trim())?.[1]).filter(Boolean);
  const found = bold.length
    ? bold
    : lines.map((l) => /^[-*]\s+(.+)$/.exec(l)?.[1]).filter(Boolean).map((l) => firstSentence(plain(l)));
  return found.map(plain).filter(Boolean).slice(0, max);
}

const parts = (v) => /^(\d+)\.(\d+)\.(\d+)$/.exec(String(v || ''))?.slice(1).map(Number) || null;

function newer(a, b) {
  const [x, y] = [parts(a), parts(b)];
  if (!x || !y) return false;
  for (let i = 0; i < 3; i += 1) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescape = (s) => s.replace(/&(?:#(\d+)|(\w+));/g, (all, n, name) => (n ? String.fromCodePoint(Number(n)) : ENTITIES[name] ?? all));

/* The phone app's newest release after `current`, out of the repository's
   release feed. The feed, not the API: a phone shares its address with
   thousands of others, and the API answers an address 60 times an hour. */
function newestPhone(feed, current, repo = 'umarbashirr/Conn') {
  let best = null;
  for (const [, entry] of String(feed || '').matchAll(/<entry>([^]*?)<\/entry>/g)) {
    const version = /<id>[^<]*\/mobile-v(\d+\.\d+\.\d+)<\/id>/.exec(entry)?.[1];
    if (!version || !newer(version, best?.version || current)) continue;
    const html = unescape(/<content[^>]*>([^]*?)<\/content>/.exec(entry)?.[1] || '');
    const items = [...html.matchAll(/<li>([^]*?)<\/li>/g)].map(([, li]) => `- ${unescape(li.replace(/<[^>]*>/g, ''))}`);
    best = {
      version,
      url: `https://github.com/${repo}/releases/download/mobile-v${version}/conn-mobile-${version}.apk`,
      page: `https://github.com/${repo}/releases/tag/mobile-v${version}`,
      highlights: highlights(items.join('\n')),
    };
  }
  return best;
}

module.exports = { highlights, newer, newestPhone };
