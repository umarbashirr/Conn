// Four places on the agent screen count the same seconds, and each of them used
// to keep its own interval and its own copy of mm:ss. One of them rounded, one
// floored, and two clocks a pixel apart disagreeing by a beat is the sort of
// thing you notice without being able to say why. So: one formatter, one ticker.
import { useEffect, useState } from 'react';

export const clock = (ms) => {
  const s = Math.max(0, Math.round(ms / 1000));
  const pad = (n) => String(n).padStart(2, '0');
  if (s >= 3600) return `${Math.floor(s / 3600)}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
  return `${Math.floor(s / 60)}:${pad(s % 60)}`;
};

// How long something took, in words: "0.9s", "42s", "1m 14s", "2h 5m".
export const spell = (ms) => {
  if (ms < 9950) return `${(Math.max(0, ms) / 1000).toFixed(1).replace(/\.0$/, '')}s`;
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return s % 60 ? `${m}m ${s % 60}s` : `${m}m`;
  return m % 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${Math.floor(m / 60)}h`;
};

// A repaint a second while `live`, and no timer at all when it is not. The
// count it keeps is thrown away. The point is that whoever called it reads
// Date.now() again on the way through.
export function useTick(live) {
  const [, bump] = useState(0);
  useEffect(() => {
    if (!live) return undefined;
    const t = setInterval(() => bump((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [live]);
}
