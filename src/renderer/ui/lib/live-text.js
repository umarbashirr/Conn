/* The words still coming in, kept out of the chat's state.

   A reply arrives a few characters at a time. Putting each piece into the chat
   list redrew the whole window for every one of them: the header, the rail,
   every message above. Here the pieces go to the one row that shows them, and
   the chat's own copy catches up about once a second, and always when the
   block ends.

   The row draws the words at a steady pace rather than in the lumps they
   arrive in. No JSX, so plain node can check it: scripts/live-text-check.mjs. */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

const texts = new Map();
const watchers = new Map();

export function appendLive(id, chunk) {
  texts.set(id, (texts.get(id) || '') + chunk);
  for (const fn of watchers.get(id) || []) fn();
}

export const liveText = (id) => texts.get(id);

export const endLive = (id) => texts.delete(id);

function watch(id, fn) {
  if (!watchers.has(id)) watchers.set(id, new Set());
  watchers.get(id).add(fn);
  return () => {
    const all = watchers.get(id);
    all?.delete(fn);
    if (!all?.size) watchers.delete(id);
  };
}

// A step this often reads as flowing. A long message, or a slow computer,
// costs more to draw, and then the steps spread out so drawing never takes
// more than about a quarter of the time and typing stays quick.
const STEP_MS = 32;
const COST_SHARE = 4;

/* How much of `text` to show next, having shown `shown` characters: a share of
   what is waiting, so a burst lands within a few steps and a trickle shows as
   it comes. Never in the middle of a surrogate pair. */
export function nextCut(text, shown) {
  const waiting = text.length - shown;
  if (waiting <= 0) return text.length;
  let cut = Math.min(text.length, shown + Math.max(3, Math.ceil(waiting / 4)));
  const code = text.charCodeAt(cut - 1);
  if (cut < text.length && code >= 0xd800 && code <= 0xdbff) cut += 1;
  return cut;
}

export const stepAfter = (cost) => Math.max(STEP_MS, Math.min(250, cost * COST_SHARE));

/* The text a row shows: what has come so far while its item streams, and the
   item's own text once it is done. */
export function useLiveText(item) {
  const { id, text, streaming } = item;
  const [cut, setCut] = useState(() => (texts.get(id) || text || '').length);
  const shown = useRef(cut);
  shown.current = cut;
  const drawn = useRef(0);
  const began = performance.now();
  // What a step costs is React's part, then the browser laying it out and
  // painting it, which is over by the first task after the frame.
  useLayoutEffect(() => {
    if (!streaming) return undefined;
    const react = performance.now() - began;
    const frame = requestAnimationFrame(() => {
      const from = performance.now();
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = () => { drawn.current = react + performance.now() - from; port1.close(); };
      port2.postMessage(0);
    });
    return () => cancelAnimationFrame(frame);
  }, [cut, streaming]);

  useEffect(() => {
    if (!streaming) return undefined;
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let timer = 0;
    let frame = 0;
    const step = () => {
      frame = 0;
      const all = texts.get(id) || '';
      if (shown.current >= all.length) return;
      setCut(calm ? all.length : nextCut(all, shown.current));
      timer = setTimeout(ask, stepAfter(drawn.current));
    };
    const ask = () => {
      timer = 0;
      if (!frame && shown.current < (texts.get(id) || '').length) frame = requestAnimationFrame(step);
    };
    const off = watch(id, () => { if (!timer) ask(); });
    ask();
    return () => { off(); clearTimeout(timer); cancelAnimationFrame(frame); };
  }, [id, streaming]);

  if (!streaming) return text;
  const all = texts.get(id);
  return all === undefined ? text : all.slice(0, cut);
}
