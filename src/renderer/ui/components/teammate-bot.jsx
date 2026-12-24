/* A teammate as a little bot: a body in its colour, shaped by its mark (the
   twelve marks are twelve characters: a bear, a cat, a little screen), two
   eyes that look about and an antenna, on two small feet. It has no arms: the
   face, the way the body moves and a few marks around it say everything. It
   may wear its props (a tie, a beret: shared/teammate.js PROPS), so a team
   reads as an office. Conn's own design.

   The bodies are soft 3D toys. Their outlines (shared/bot-bodies.js) are filled
   here with the teammate's colour, and over them lies a picture of the light
   on that shape, rendered in Blender by scripts/mascots with no colour of its
   own, so any colour works. The face is drawn live on top, so it can move.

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
import { BODIES, RENDER, WORN, partsOf } from '../../../shared/bot-bodies.js';

// The light on each body and worn thing, by name. Asked for up front, so a
// bot's first frame is not a flat one.
const LIGHT = Object.fromEntries(Object.entries(import.meta.glob('../../../shared/bots/*.webp', { eager: true, query: '?url', import: 'default' }))
  .map(([file, url]) => [file.replace(/^.*\/|\.webp$/g, ''), url]));
if (typeof Image === 'function') for (const url of Object.values(LIGHT)) new Image().src = url;
const Light = ({ of }) => <image href={LIGHT[of]} x={RENDER.x} y={RENDER.y} width={RENDER.size} height={RENDER.size} />;

export const BOT_MARKS = Object.keys(BODIES).filter((m) => m !== 'guide');

const MOUTHS = {
  idle: 'M28 42.5q4 3.6 8 0',
  working: 'M29.8 42.8q2.6 1.7 4.8-.5',
  waiting: 'M30.4 42.6a1.6 1.9 0 1 0 3.2 0a1.6 1.9 0 1 0-3.2 0',
  failed: 'M28.5 45q3.5-3 7 0',
};

// One worn thing: its parts in their colours, then the light on them.
function Worn({ id, className }) {
  return (
    <g className={cn('tm-bot-prop', className)}>
      {WORN[id].map((p, i) => (
        <path key={i} d={p.d} className={p.cls} fill={p.stroke ? 'none' : p.fill} stroke={p.stroke} strokeWidth={p.width} strokeLinecap="round" />
      ))}
      <Light of={id} />
    </g>
  );
}
// A head prop stands in for the antenna.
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
  const shape = BODIES[mark] ? mark : 'ring';
  const body = BODIES[shape];
  const parts = partsOf(body);
  const showFull = full ?? true;
  const isLively = !still && (lively ?? size >= 56);
  const mood = MOUTHS[state] ? state : 'idle';
  const worn = showFull && Array.isArray(props) ? props.filter((p) => p !== 'bulb' && WORN[p]) : [];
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
  const eye = showFull ? { rx: 6.2, ry: 7.2, r: 4.2, y: 30 } : { rx: 6.8, ry: 7.9, r: 4.6, y: 30 };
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
          <clipPath id={`b${id}`}>{parts.map((d, i) => <path key={i} d={d} transform={lean} />)}</clipPath>
          <radialGradient id={`w${id}`} cx=".4" cy=".3" r=".8">
            <stop offset=".5" stopColor="#fff" />
            <stop offset="1" stopColor="#c3c8d8" />
          </radialGradient>
          <radialGradient id={`p${id}`} cx=".5" cy=".85" r=".8">
            <stop offset="0" stopColor="#4c4c5e" />
            <stop offset=".7" stopColor="#15151b" />
          </radialGradient>
        </defs>
        {/* Only a face that hops gets a shadow: under a still face in a list
            it reads as a stray line below the tile. */}
        {showFull && isLively && <ellipse className="tm-bot-shadow" cx="32" cy="65.5" rx="19" ry="2.4" />}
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
                  <Worn id="bulb" />
                </g>
              )}
              <g className="tm-bot-body">
                {parts.map((d, i) => <path key={i} d={d} transform={lean} fill="var(--c)" />)}
                <g clipPath={`url(#b${id})`}><Light of={shape} /></g>
              </g>
              <g className="tm-bot-face">
                <g className="tm-bot-eyes">
                  {[24, 40].map((x) => (
                    <g key={x} transform={`translate(${x} ${eye.y})`}>
                      <ellipse rx={eye.rx} ry={eye.ry} fill={`url(#w${id})`} />
                      <g className="tm-bot-pupil">
                        <circle r={eye.r} fill={`url(#p${id})`} />
                        <circle cx={eye.r * 0.36} cy={-eye.r * 0.46} r={eye.r * 0.35} fill="#fff" />
                        <circle cx={-eye.r * 0.38} cy={eye.r * 0.45} r={eye.r * 0.16} fill="#fff" fillOpacity=".7" />
                      </g>
                      {/* Heavy lids when its last run failed. */}
                      {showFull && <path className="tm-bot-lid" d="M-7.2 -3.6L7.2 -5.6V-9H-7.2Z" />}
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
                    {worn.map((p) => (
                      // A hat sits lower on a body whose crown is lower.
                      <g key={p} transform={HEAD.has(p) && p !== 'headset' && body.top > 8 ? `translate(0 ${body.top - 8})` : undefined}><Worn id={p} /></g>
                    ))}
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
