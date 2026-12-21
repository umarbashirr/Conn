/* A teammate as a little bot: a body in its colour, shaped by its mark (the
   twelve marks are twelve bodies), two eyes that look about and an antenna,
   floating over its shadow. No arms or legs: the face, the way the body moves
   and a few marks around it say everything. It may wear its props (a tie, a
   beret: shared/teammate.js PROPS), so a team reads as an office. Conn's own
   drawing.

   `lively` faces (the Profile, an empty chat, Home's cards, the editor,
   onboarding) live a little: every few seconds, while the window is in
   front, they pick a move (blink, glance, look both ways, hop, drift off a
   step and back, wiggle, twirl) and hop when pointed at. Small faces (the
   list, the chat's header, chat rows) hold still at rest, so a column of
   them never fidgets. What it is doing sets its pose at every size: while it
   works it sways, eyes up in thought, a thought bubble beside it and its
   antenna pulsing, which is the whole working signal (no ring round it); a
   "?" and a hop now and then while it waits on you; a grey droop and a bead
   of sweat when its last run failed. When a run ends well it cheers once:
   happy eyes, a jump and confetti. Someone who asked the system for less
   motion gets a still bot.

   The moves are CSS (index.css, .tm-bot): this only says which one is on, in
   data-move, and clears it when the move is done. */
import { useCallback, useEffect, useId, useRef } from 'react';

import { cn } from '@/lib/utils';

// The scalloped body, worked out once: bumps round a circle.
function scallop(cx, cy, r, bump, n) {
  const at = (a, rr) => [cx + rr * Math.cos(a), cy + rr * Math.sin(a)].map((v) => v.toFixed(2)).join(' ');
  const step = (Math.PI * 2) / n;
  let d = `M${at(-Math.PI / 2, r)}`;
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + i * step;
    d += `Q${at(a + step / 2, r + bump)} ${at(a + step, r)}`;
  }
  return `${d}Z`;
}

/* Bodies in a 64 by 64 frame, face centred near (32, 32). `top` is where the
   antenna leaves the body; `rot` leans the whole body. */
const BODIES = {
  ring: { d: 'M32 7a26.5 26.5 0 1 1 0 53a26.5 26.5 0 1 1 0-53Z', top: 7 },
  halfdisc: { d: 'M6 38C6 20 17 8 32 8s26 12 26 30v12c0 7-4 10-11 10H17c-7 0-11-3-11-10Z', top: 8 },
  bars: { d: 'M13 26c0-12 8-20 19-20s19 8 19 20v14c0 12-8 20-19 20s-19-8-19-20Z', top: 6 },
  dots: { d: 'M7 30C7 12 14 6 32 6s25 6 25 24v6c0 18-7 24-25 24S7 54 7 36Z', top: 6 },
  wave: { d: 'M11 22C15 8 42 4 52 16c8 10 5 20 4 30-1 10-10 16-24 15C16 60 6 50 8 38c1-6 1-11 3-16Z', top: 9 },
  chevron: { d: 'M5 27C5 13 17 7 32 7s27 6 27 20c0 17-12 33-27 33S5 44 5 27Z', top: 7 },
  cross: { d: 'M32 6c8 0 13 6 13 12 7-1 13 5 13 13s-5 13-12 13c0 8-6 16-14 16s-14-7-14-14c-8 1-13-6-13-13s6-13 14-13c0-7 5-14 13-14Z', top: 6 },
  diamond: { d: 'M27 7.5a7 7 0 0 1 10 0l19.5 19.5a7 7 0 0 1 0 10L37 56.5a7 7 0 0 1-10 0L7.5 37a7 7 0 0 1 0-10Z', top: 6 },
  arcs: { d: 'M4 34c0-12 10-20 28-20s28 8 28 20v6c0 12-10 20-28 20S4 52 4 40Z', top: 14 },
  slash: { d: 'M13 26c0-12 8-20 19-20s19 8 19 20v14c0 12-8 20-19 20s-19-8-19-20Z', top: 6, rot: 12 },
  sun: { d: scallop(32, 33, 23, 6, 10), top: 5 },
  stack: { d: 'M8 16c0-5 3-8 8-8h32c5 0 8 3 8 8v34c0 7-4 10-10 10H18c-6 0-10-3-10-10Z', top: 8 },
  // Conn's own bot, first-run setup's guide: a chat bubble, tail and all. Not
  // one of the marks, so no teammate wears it.
  guide: { d: 'M16 8h32c6 0 10 4 10 10v26c0 6-4 10-10 10h-1c1 3 3 6 6 8-5 0-10-2-13-8H16c-6 0-10-4-10-10V18c0-6 4-10 10-10Z', top: 8 },
};
export const BOT_MARKS = Object.keys(BODIES).filter((m) => m !== 'guide');

const MOUTHS = {
  idle: 'M28 42.5q4 3.6 8 0',
  working: 'M29.5 43.5q2.5-1.2 5 0',
  waiting: 'M30.4 42.6a1.6 1.9 0 1 0 3.2 0a1.6 1.9 0 1 0-3.2 0',
  failed: 'M28.5 45q3.5-3 7 0',
};

/* What it wears, in the 64 frame, drawn over the face. A head prop stands in
   for the antenna. */
const PROPS = {
  tie: (
    <g className="tm-bot-prop">
      <path d="M27 49l5 2.5 5-2.5-1.5 3.5h-7Z" fill="#fff" fillOpacity=".9" />
      <path d="M30.4 51.5h3.2l1 2-1.2 6-1.4 1.6-1.4-1.6-1.2-6Z" className="tm-bot-ink-dark" />
    </g>
  ),
  bowtie: (
    <g className="tm-bot-prop">
      <path d="M32 52l-6-3v6Zm0 0l6-3v6Z" fill="#e8475a" />
      <circle cx="32" cy="52" r="1.6" fill="#b8293a" />
    </g>
  ),
  glasses: (
    <g className="tm-bot-prop" fill="none" stroke="#1c1c22" strokeWidth="1.8">
      <circle cx="24" cy="30" r="7.4" />
      <circle cx="40" cy="30" r="7.4" />
      <path d="M31.4 29.5q.6-1.4 1.2 0M16.6 29l-5-2M47.4 29l5-2" />
    </g>
  ),
  headset: (
    <g className="tm-bot-prop">
      <path d="M7 31C7 12 57 12 57 31" fill="none" stroke="#2c2c34" strokeWidth="3.2" />
      <rect x="2.5" y="25" width="8" height="13" rx="4" fill="#2c2c34" />
      <rect x="53.5" y="25" width="8" height="13" rx="4" fill="#2c2c34" />
      <path d="M8 37q2 9 14 8" fill="none" stroke="#2c2c34" strokeWidth="2" />
      <circle cx="23" cy="45" r="2.2" fill="#2c2c34" />
    </g>
  ),
  beret: (
    <g className="tm-bot-prop">
      <ellipse cx="27" cy="7" rx="17" ry="6.5" fill="#d64550" transform="rotate(-12 27 7)" />
      <circle cx="25" cy="0.5" r="2" fill="#d64550" />
    </g>
  ),
  hardhat: (
    <g className="tm-bot-prop">
      <path d="M13 14C13 1 51 1 51 14Z" fill="#f5c232" />
      <rect x="8" y="12" width="48" height="5" rx="2.5" fill="#e0a91c" />
      <rect x="30" y="0" width="4" height="13" rx="2" fill="#e0a91c" />
    </g>
  ),
  cap: (
    <g className="tm-bot-prop">
      <path d="M50 13h11q-1-5-11-5Z" className="tm-bot-cap tm-bot-cap-brim" />
      <path d="M12 13C12 -4 52 -4 52 13Z" className="tm-bot-cap" />
      <circle cx="32" cy="-3.5" r="2" className="tm-bot-cap tm-bot-cap-brim" />
    </g>
  ),
  crown: (
    <g className="tm-bot-prop">
      <path d="M20 12l2-10 6 6 4-8 4 8 6-6 2 10Z" fill="#f2c23d" stroke="#d29a12" strokeWidth="1" />
    </g>
  ),
};
const HEAD = new Set(['headset', 'beret', 'hardhat', 'cap', 'crown']);
const CONFETTI = ['#f2555a', '#f2b33d', '#34c779', '#4f8cff', '#f0629c', '#9b7bff', '#22b8b0', '#f2b33d'];

// How long each move runs, in ms: the CSS animations' lengths.
const MOVES = {
  blink: 180, 'glance-l': 1200, 'glance-r': 1200, look: 1800, hop: 750,
  'walk-l': 2200, 'walk-r': 2200, wiggle: 620, twirl: 800, cheer: 1700,
};
// Weighted: a quiet bot mostly blinks and looks about.
const POOLS = {
  lively: ['blink', 'blink', 'blink', 'look', 'look', 'glance-l', 'glance-r', 'hop', 'hop', 'walk-l', 'walk-r', 'wiggle', 'twirl'],
  still: ['blink'],
};
const pick = (list) => list[Math.floor(Math.random() * list.length)];
const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const awake = () => document.visibilityState === 'visible' && document.hasFocus();

/**
 * `mark` picks the body and `hex` fills it. `props` is what it wears. `size`
 * is the square its body fills, in px. `full` draws the antenna, props, mouth,
 * cheeks and the marks round it (on by default; the editor's mark pickers
 * turn it off to show the body alone); `lively` lets it hop and drift (on by
 * default from 56px); `still` stops it moving at all (the editor's pickers).
 * `cue` plays one move when it changes: "hop", or "hop:3" to play the same
 * move again for a new reason.
 */
export function TeammateBot({ mark, hex, props, size = 32, state = 'idle', full, lively, still = false, cue, className }) {
  const id = useId().replace(/:/g, '');
  const ref = useRef(null);
  const timer = useRef(0);
  const body = BODIES[mark] || BODIES.ring;
  const showFull = full ?? true;
  const isLively = !still && (lively ?? size >= 56);
  const mood = MOUTHS[state] ? state : 'idle';
  const worn = showFull && Array.isArray(props) ? props.filter((p) => PROPS[p]) : [];
  const hat = worn.some((p) => HEAD.has(p));

  // A cheer cuts into whatever idle move is on; any other move waits its turn.
  const play = useCallback((move) => {
    const el = ref.current;
    if (!el || reduced() || (el.dataset.move && move !== 'cheer')) return;
    el.dataset.move = move;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { if (ref.current) delete ref.current.dataset.move; }, MOVES[move] || 600);
  }, []);

  useEffect(() => {
    if (!cue || still) return undefined;
    const t = setTimeout(() => play(String(cue).split(':')[0]), 60);
    return () => clearTimeout(t);
  }, [cue, still, play]);

  // A run that ends well, working back to idle, is cheered once, at every
  // size: the one moment a small face moves on its own at rest.
  const was = useRef(state);
  useEffect(() => {
    const before = was.current;
    was.current = state;
    if (!still && showFull && before === 'working' && state === 'idle') play('cheer');
  }, [state, still, showFull, play]);

  useEffect(() => {
    // A small face holds still at rest; working, its pose is the motion.
    if (still || reduced() || !isLively || state === 'working') return undefined;
    const pool = state === 'waiting' || state === 'failed' ? POOLS.still : POOLS.lively;
    let next;
    const wait = () => {
      const gap = 4000 + Math.random() * 6000;
      next = setTimeout(() => { if (awake()) play(pick(pool)); wait(); }, gap);
    };
    // A lively bot says hello when it arrives.
    const hello = state === 'idle' ? setTimeout(() => awake() && play('hop'), 500 + Math.random() * 700) : 0;
    wait();
    // Cancelling the timer that ends a move would leave the move on for
    // good, blocking every move after it, so end it here.
    return () => {
      clearTimeout(next); clearTimeout(hello); clearTimeout(timer.current);
      if (ref.current?.dataset.move !== 'cheer') delete ref.current?.dataset.move;
    };
  }, [state, isLively, still, play]);

  // The body fills the tile, as a face does in a messenger list, so a 36px
  // face reads as 36px. The antenna, hats, shadow and the marks round it draw
  // past the box (the svg does not clip), which is why rows that hold a face
  // leave it room above and beside.
  const view = showFull ? '0 1 64 64' : '0 0 64 64';
  const eye = showFull ? { rx: 5.6, ry: 6.6, r: 3.3, y: 30 } : { rx: 6.6, ry: 7.8, r: 3.9, y: 30 };
  const lean = body.rot ? `rotate(${body.rot} 32 34)` : undefined;

  return (
    <span
      ref={ref}
      aria-hidden
      data-slot="teammate-bot"
      data-mark={mark}
      data-state={state}
      data-lively={isLively || undefined}
      onPointerEnter={isLively ? () => play('hop') : undefined}
      className={cn('tm-bot relative inline-block shrink-0', className)}
      style={{ width: size, height: size, '--c': hex }}>
      <svg viewBox={view} width={size} height={size} overflow="visible" className="block">
        <defs>
          <linearGradient id={`g${id}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" style={{ stopColor: 'color-mix(in oklab, var(--c) 66%, white)' }} />
            <stop offset=".55" style={{ stopColor: 'var(--c)' }} />
            <stop offset="1" style={{ stopColor: 'color-mix(in oklab, var(--c) 80%, black)' }} />
          </linearGradient>
        </defs>
        {/* Only a face that hops gets a shadow: under a still face in a list
            it reads as a stray line below the tile. */}
        {showFull && isLively && <ellipse className="tm-bot-shadow" cx="32" cy="66" rx="17" ry="2.4" />}
        {showFull && (
          <g className="tm-bot-confetti">
            {CONFETTI.map((c, i) => (
              <rect key={i} x={-6 + i * 10} y={-10 + (i % 3) * 6} width="3.5" height="5" rx="1" fill={c} style={{ animationDelay: `${(i * 0.13).toFixed(2)}s` }} />
            ))}
          </g>
        )}
        <g className="tm-bot-walk">
          <g className="tm-bot-hop">
            <g className="tm-bot-tilt">
              {showFull && !hat && (
                <g className="tm-bot-antenna">
                  <path d={`M32 ${body.top + 4}V-4`} />
                  <circle className="tm-bot-bulb" cx="32" cy="-6" r="3.8" />
                </g>
              )}
              <g transform={lean} className="tm-bot-body">
                <path d={body.d} fill={`url(#g${id})`} />
                <path d={body.d} className="tm-bot-rim" />
              </g>
              <g className="tm-bot-face">
                <g className="tm-bot-eyes">
                  {[24, 40].map((x) => (
                    <g key={x} transform={`translate(${x} ${eye.y})`}>
                      <ellipse rx={eye.rx} ry={eye.ry} fill="#fff" />
                      <g className="tm-bot-pupil">
                        <circle r={eye.r} fill="#1c1c22" />
                        <circle cx={eye.r * 0.38} cy={-eye.r * 0.45} r={eye.r * 0.34} fill="#fff" />
                      </g>
                      {/* Heavy lids when its last run failed. */}
                      {showFull && <path className="tm-bot-lid" d="M-7 -4.4L7 -7.2V-9H-7Z" />}
                    </g>
                  ))}
                </g>
                {showFull && (
                  <>
                    <path className="tm-bot-happy" d="M19.5 31q4.5-5.5 9 0M35.5 31q4.5-5.5 9 0" />
                    <ellipse cx="15.5" cy="40" rx="3.6" ry="2.2" className="tm-bot-cheek" />
                    <ellipse cx="48.5" cy="40" rx="3.6" ry="2.2" className="tm-bot-cheek" />
                    <path d={MOUTHS[mood]} className={cn('tm-bot-mouth', mood === 'waiting' && 'tm-bot-mouth-o')} />
                    <path className="tm-bot-grin" d="M26 40.5q6 8 12 0Z" />
                    {worn.map((p) => <g key={p}>{PROPS[p]}</g>)}
                  </>
                )}
              </g>
            </g>
          </g>
        </g>
        {showFull && (
          <>
            {/* Working: a thought bubble whose dots take turns. */}
            <g className="tm-bot-think">
              <circle cx="52" cy="6" r="2" />
              <circle cx="57" cy="0" r="3" />
              <ellipse cx="66" cy="-9" rx="8" ry="6" />
              {[62.5, 66, 69.5].map((x, i) => (
                <circle key={x} className="tm-bot-dot" cx={x} cy="-9" r="1.3" style={{ animationDelay: `${i * 0.2}s` }} />
              ))}
            </g>
            {/* Waiting on you: a question. */}
            <g className="tm-bot-ask">
              <circle cx="62" cy="1" r="8" />
              <path d="M59.4 -1.4q0-3.4 2.8-3.4q2.8 0 2.8 2.6q0 1.6-2 2.6q-.9.5-.9 1.8M62.1 5.2v.1" />
            </g>
            {/* Failed: a bead of sweat. */}
            <path className="tm-bot-sweat" d="M52 16q4 6 0 8.5q-4-2.5 0-8.5Z" />
          </>
        )}
      </svg>
    </span>
  );
}
