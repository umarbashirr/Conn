/* A teammate as a little bot: a soft 3D body in its colour, one of twelve
   characters (its mark: a cat, a ghost, a star), with a dark screen for a face
   and two lit eyes. The eyes, the way the body moves and a few marks around it
   say everything. It may wear its props (a tie, a beret: shared/teammate.js
   PROPS), so a team reads as an office.

   The outlines (shared/bot-bodies.js) are filled here with the teammate's
   colour, and over them lies a picture of the light on that shape, rendered in
   Blender by scripts/mascots with no colour of its own, so any colour works.
   The screen and its eyes are drawn live on top, so they can move.

   `lively` faces (the Profile, an empty chat, Home's cards, the editor,
   onboarding) live a little: every few seconds, while the window is in
   front and someone is using it, they pick a move (blink, glance, look both ways, hop, drift off a
   step and back, wiggle, twirl) and hop when pointed at. Small faces (the
   list, the chat's header, chat rows) hold still at rest, so a column of
   them never fidgets. What it is doing sets its pose at every size: while it
   works it sways, eyes up in thought and a thought bubble beside it, which is
   the whole working signal (no ring round it); a "?" and a hop now and then
   while it waits on you; a grey droop, sad eyes and a bead of sweat when its
   last run failed. When a run ends well it cheers once: happy eyes, a jump
   and confetti. Someone who asked the system for less motion gets a still bot.

   The moves are CSS (index.css, .tm-bot): this only says which one is on, in
   data-move, and clears it when the move is done. */
import { useCallback, useEffect, useId, useRef } from 'react';

import { cn } from '@/lib/utils';
import { BODIES, EYES, HATS, LIT, NECK, RENDER, SCREEN, TONES, WORN, placeOf } from '../../../shared/bot-bodies.js';

// The light on each body and worn thing, by name. Asked for up front, so a
// bot's first frame is not a flat one.
const LIGHT = Object.fromEntries(Object.entries(import.meta.glob('../../../shared/bots/*.webp', { eager: true, query: '?url', import: 'default' }))
  .map(([file, url]) => [file.replace(/^.*\/|\.webp$/g, ''), url]));
if (typeof Image === 'function') for (const url of Object.values(LIGHT)) new Image().src = url;
const Light = ({ of }) => <image href={LIGHT[of]} x={RENDER.x} y={RENDER.y} width={RENDER.size} height={RENDER.size} />;

export const BOT_MARKS = Object.keys(BODIES).filter((m) => m !== 'guide');

/* The teammate's colour in each of its tones, as CSS: the guide's is the
   theme's own, known only as a variable. */
const TONE = Object.fromEntries(Object.entries(TONES).map(([name, { pow, with: other, keep = 1 }]) => {
  const own = pow === 1 ? 'var(--c)' : `color(from var(--c) srgb pow(r, ${pow}) pow(g, ${pow}) pow(b, ${pow}))`;
  return [name, other ? `color-mix(in srgb, ${own} ${keep * 100}%, ${other})` : own];
}));

// Things drawn over the body, `skin` where they have no colour of their own,
// then the light on them.
function Pieces({ of, list, skin }) {
  return (
    <>
      {list.map((p, i) => (p.stroke
        ? <path key={i} d={p.d} fill="none" stroke={TONE[p.stroke] || p.stroke} strokeWidth={p.width} strokeLinecap="round" />
        : <path key={i} d={p.d} fill={p.fill || TONE[p.tone] || skin} />))}
      <Light of={of} />
    </>
  );
}
const Eyes = ({ look, className }) => (
  <g className={className} strokeLinecap="round" strokeLinejoin="round">
    {EYES[look].map((e, i) => <path key={i} d={e.d} fill={e.width ? 'none' : LIT} stroke={e.width ? LIT : undefined} strokeWidth={e.width} />)}
  </g>
);
const MOODS = new Set(['idle', 'working', 'waiting', 'failed']);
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
// Someone is there: the window is in front and was touched lately. Each move
// draws the window again, all day in one left open on an empty desk.
const REST_AFTER_MS = 30_000;
let touched = 0;
for (const type of ['pointermove', 'pointerdown', 'wheel', 'keydown', 'focus']) window.addEventListener(type, () => { touched = performance.now(); }, { capture: true, passive: true });
const awake = () => document.visibilityState === 'visible' && document.hasFocus() && performance.now() - touched < REST_AFTER_MS;

/**
 * `mark` picks the body and `hex` fills it. `props` is what it wears. `size`
 * is the square its body fills, in px. `full` draws its props and the marks
 * round it (on by default; the editor's mark pickers turn it off to show the
 * character alone); `lively` lets it hop and drift (on by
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
  const showFull = full ?? true;
  const isLively = !still && (lively ?? size >= 56);
  const mood = MOODS.has(state) ? state : 'idle';
  const worn = showFull && Array.isArray(props) ? props.filter((p) => WORN[p]) : [];
  const hat = worn.some((p) => HATS.has(p));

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
  // face reads as 36px. Ears, halos, hats, the shadow and the marks round it
  // draw past the box (the svg does not clip), which is why rows that hold a
  // face leave it room above and beside.
  const skin = `url(#s${id})`;
  const { face } = body;
  // Awake while it works or asks, whatever its eyes do at rest.
  const eyes = mood === 'failed' ? 'sad' : mood === 'idle' ? face.eyes || 'open' : 'open';
  const wear = (p) => <g key={p} transform={placeOf(body, p)}><Pieces of={p} list={WORN[p]} skin={skin} /></g>;
  const top = body.top && !hat && (
    <g className={body.over ? undefined : 'tm-bot-top'} style={{ transformOrigin: `${body.hat.x}px ${body.hat.y}px` }}>
      <Pieces of={`${shape}-top`} list={body.top} skin={skin} />
    </g>
  );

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
      <svg viewBox="0 1 64 64" width={size} height={size} overflow="visible" className="block">
        <defs>
          <clipPath id={`b${id}`}>{body.parts.map((p, i) => <path key={i} d={p.d} />)}</clipPath>
          <linearGradient id={`s${id}`} gradientUnits="userSpaceOnUse" x1="24" y1="0" x2="36" y2="62">
            <stop offset="0" stopColor={TONE.high} />
            <stop offset=".55" stopColor="var(--c)" />
            <stop offset="1" stopColor={TONE.base} />
          </linearGradient>
        </defs>
        {/* Only a face that hops gets a shadow: under a still face in a list
            it reads as a stray line below the tile. */}
        {showFull && isLively && <ellipse className="tm-bot-shadow" cx="32" cy={body.floats ? 67 : 65.5} rx="19" ry="2.4" />}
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
              {!body.over && top}
              {body.parts.map((p, i) => <path key={i} d={p.d} fill={TONE[p.tone] || skin} />)}
              <g clipPath={`url(#b${id})`}><Light of={shape} /></g>
              {worn.filter((p) => NECK.has(p)).map(wear)}
              <g transform={`translate(${face.x} ${face.y}) rotate(${face.rot}) scale(${face.k ?? 1})`}>
                <g className="tm-bot-face">
                  <path className="tm-bot-rim" d={SCREEN} transform="scale(1.05 1.07)" />
                  <path className="tm-bot-screen" d={SCREEN} />
                  <g className="tm-bot-gaze">
                    <Eyes look={eyes} className="tm-bot-eyes" />
                    {showFull && <Eyes look="happy" className="tm-bot-happy" />}
                  </g>
                </g>
              </g>
              {body.over && top}
              {body.holds && <Pieces of={`${shape}-holds`} list={body.holds} skin={skin} />}
              {worn.filter((p) => !NECK.has(p)).map(wear)}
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
