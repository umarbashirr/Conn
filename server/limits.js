'use strict';

// So many of a thing per address in a minute. Counts live in memory and are
// forgotten a minute later: an address is never written anywhere.
const MINUTE = 60_000;

function perMinute(max) {
  const seen = new Map();
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [who, slot] of seen) if (now - slot.from >= MINUTE) seen.delete(who);
  }, MINUTE);
  sweep.unref();
  return {
    take(who) {
      const now = Date.now();
      const slot = seen.get(who);
      if (!slot || now - slot.from >= MINUTE) {
        seen.set(who, { from: now, count: 1 });
        return true;
      }
      slot.count += 1;
      return slot.count <= max;
    },
    stop() { clearInterval(sweep); },
  };
}

module.exports = { perMinute };
