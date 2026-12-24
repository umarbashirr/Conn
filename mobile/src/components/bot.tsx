import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Animated, Easing, View } from 'react-native';
import Svg, { Circle, ClipPath, Defs, Ellipse, G, Image, Path, RadialGradient, Rect, Stop } from 'react-native-svg';
import { useLoop, useReducedMotion } from '../motion';
import { BODIES, RENDER, WORN, partsOf, type WornPart } from '../../../src/shared/bot-bodies.js';
import { alpha, mix, zinc } from '../theme/zinc';
import { LIGHT } from './bot-light';

/* A teammate as a little bot, the same characters as the desktop's
   src/renderer/ui/components/teammate-bot.jsx: a soft 3D body in its colour
   shaped by its mark (twelve marks, twelve characters), two eyes and an
   antenna, on two small feet. The outlines come from src/shared, filled here
   with the teammate's colour, and over them lies a picture of the light on
   that shape. It may wear its props (a tie, a beret), so a team reads as an
   office. What it is doing sets its pose: swaying with its eyes up and a
   thought bubble while it works; a "?" and a hop now and then while it waits
   on you; a grey droop and a bead of sweat when its last run failed. A run
   that ends well, working back to idle, is cheered once: happy eyes, a jump
   and confetti. Reduced motion gets the pose without the movement. */

export const BOT_MARKS = Object.keys(BODIES).filter((m) => m !== 'guide');

// The desktop's twelve colours (src/shared/teammate.js COLORS).
export const BOT_COLORS: Readonly<Record<string, string>> = {
  blue: '#4f8cff',
  olive: '#a3a03a',
  violet: '#9b7bff',
  green: '#34c779',
  pink: '#f0629c',
  red: '#f2555a',
  amber: '#f2b33d',
  teal: '#22b8b0',
  sky: '#38b2f0',
  indigo: '#6f72ff',
  lime: '#86c93a',
  graphite: '#8a8a96',
};

// A colour id from the desktop, or a hex already.
export function botHex(color: string): string {
  return BOT_COLORS[color] ?? (color.startsWith('#') ? color : BOT_COLORS.blue);
}

export type BotPose = 'idle' | 'working' | 'waiting' | 'failed';

const MOUTHS: Readonly<Record<BotPose, string>> = {
  idle: 'M28 42.5q4 3.6 8 0',
  working: 'M29.8 42.8q2.6 1.7 4.8-.5',
  waiting: 'M30.4 42.6a1.6 1.9 0 1 0 3.2 0a1.6 1.9 0 1 0-3.2 0',
  failed: 'M28.5 45q3.5-3 7 0',
};

const PUPIL: Readonly<Record<BotPose, readonly [number, number]>> = {
  idle: [0, 0], working: [2, -2.6], waiting: [0, -1.6], failed: [0, 2],
};

const INK = '#1c1c22';
/* The body fills the tile (the box from 0,1 to 64,65 in the drawing's units),
   so a 40pt face reads as 40pt. The drawing is laid on a larger canvas that
   reaches past the tile on every side, because react-native-svg clips to its
   own box and the antenna, hats and the marks round the bot stand outside
   the body. */
const VIEW = { x: -14, y: -17, w: 92 };
const TILE = { x: 0, y: 1, w: 64 };
const HEAD = new Set(['headset', 'beret', 'hardhat', 'cap', 'crown']);
const CONFETTI = ['#f2555a', '#f2b33d', '#34c779', '#4f8cff', '#f0629c', '#9b7bff', '#22b8b0', '#f2b33d'];

// The light on a body or a worn thing, over it.
const Light = ({ of }: { of: string }) => (
  <Image href={LIGHT[of]} x={RENDER.x} y={RENDER.y} width={RENDER.size} height={RENDER.size} />
);

// A worn part in the teammate's own colour: the desktop's index.css.
function tinted(cls: string, hex: string): string {
  if (cls.includes('knot')) return mix(hex, '#14141c', 0.54);
  if (cls.includes('ink')) return mix(hex, '#14141c', 0.42);
  if (cls.includes('brim')) return mix(hex, '#000000', 0.5);
  if (cls.includes('cap')) return mix(hex, '#000000', 0.66);
  return mix(hex, '#ffffff', 0.8);
}

// One worn thing: its parts in their colours, then the light on them.
function Worn({ id, hex, fill }: { id: string; hex: string; fill?: string }) {
  return (
    <G>
      {WORN[id].map((p: WornPart, i: number) => (
        <Path
          key={i}
          d={p.d}
          fill={p.stroke ? 'none' : fill ?? (p.cls ? tinted(p.cls, hex) : p.fill)}
          stroke={p.stroke}
          strokeWidth={p.width}
          strokeLinecap="round"
        />
      ))}
      <Light of={id} />
    </G>
  );
}

export function Bot({ mark, color, props, size = 40, pose = 'idle', still = false }: {
  mark: string;
  color: string;
  props?: readonly string[];
  size?: number;
  pose?: BotPose;
  still?: boolean;
}) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, '');
  const reduced = useReducedMotion();
  const base = botHex(color);
  const failed = pose === 'failed';
  // Failed is the same colour, greyed.
  const hex = failed ? mix(base, '#8a8a96', 0.55) : base;
  const shape = BODIES[mark] ? mark : 'ring';
  const body = BODIES[shape];
  const parts = useMemo(() => partsOf(BODIES[shape]), [shape]);
  const working = pose === 'working';
  const waiting = pose === 'waiting';
  const worn = (props ?? []).filter((p) => p !== 'bulb' && WORN[p]);
  const hat = worn.some((p) => HEAD.has(p));

  // Working back to idle cheers once.
  const [cheering, setCheering] = useState(false);
  const jump = useRef(new Animated.Value(0)).current;
  const was = useRef(pose);
  useEffect(() => {
    const before = was.current;
    was.current = pose;
    if (still || reduced || before !== 'working' || pose !== 'idle') return undefined;
    setCheering(true);
    const hop = Animated.timing(jump, { toValue: 1, duration: 425, easing: Easing.out(Easing.quad), useNativeDriver: true });
    const land = Animated.timing(jump, { toValue: 0, duration: 425, easing: Easing.in(Easing.quad), useNativeDriver: true });
    const run = Animated.sequence([hop, land, hop, land]);
    run.start();
    const t = setTimeout(() => setCheering(false), 1700);
    return () => { run.stop(); clearTimeout(t); jump.setValue(0); };
  }, [pose, still, reduced, jump]);

  const bob = useLoop(2600, working && !still, 'bounce');
  const sway = useLoop(2400, working && !still, 'bounce');
  const hopLoop = useLoop(2800, waiting && !still);
  const shade = useMemo(() => ({
    stem: mix(hex, '#000000', 0.72),
    dot: mix(hex, '#000000', 0.7),
  }), [hex]);
  const lean = body.rot ? `rotate(${body.rot} 32 34)` : undefined;
  const droop = failed ? 'translate(0 3) rotate(-6 32 62)' : undefined;
  const [px, py] = PUPIL[pose];
  const scale = size / TILE.w;
  const canvas = {
    position: 'absolute' as const,
    left: (VIEW.x - TILE.x) * scale,
    top: (VIEW.y - TILE.y) * scale,
    width: VIEW.w * scale,
    height: VIEW.w * scale,
  };
  const lift = cheering
    ? jump.interpolate({ inputRange: [0, 1], outputRange: [0, -9 * scale] })
    : working
      ? bob.interpolate({ inputRange: [0, 1], outputRange: [0, -2 * scale] })
      : hopLoop.interpolate({ inputRange: [0, 0.8, 0.88, 1], outputRange: [0, 0, -9 * scale, 0] });
  const rotate = sway.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '-4deg'] });

  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ width: size, height: size }}
    >
      <Svg width={canvas.width} height={canvas.height} viewBox={`${VIEW.x} ${VIEW.y} ${VIEW.w} ${VIEW.w}`} style={canvas}>
        {/* Under a small face in a list the shadow reads as a stray line. */}
        {size >= 56 ? <Ellipse cx="32" cy="65.5" rx="19" ry="2.4" fill={alpha(zinc.fg, 0.13)} /> : null}
        {cheering ? CONFETTI.map((c, i) => (
          <Rect key={i} x={-6 + i * 10} y={-10 + (i % 3) * 14} width="3.5" height="5" rx="1" fill={c} transform={`rotate(${i * 40} ${-4 + i * 10} ${-8 + (i % 3) * 14})`} />
        )) : null}
      </Svg>
      <Animated.View style={{ width: size, height: size, transform: [{ translateY: lift }, { rotate: working && !still ? rotate : '0deg' }] }}>
        <Svg width={canvas.width} height={canvas.height} viewBox={`${VIEW.x} ${VIEW.y} ${VIEW.w} ${VIEW.w}`} style={canvas}>
          <Defs>
            <ClipPath id={`b${id}`}>{parts.map((d, i) => <Path key={i} d={d} transform={lean} />)}</ClipPath>
            <RadialGradient id={`w${id}`} cx="0.4" cy="0.3" r="0.8">
              <Stop offset="0.5" stopColor="#ffffff" />
              <Stop offset="1" stopColor="#c3c8d8" />
            </RadialGradient>
            <RadialGradient id={`p${id}`} cx="0.5" cy="0.85" r="0.8">
              <Stop offset="0" stopColor="#4c4c5e" />
              <Stop offset="0.7" stopColor="#15151b" />
            </RadialGradient>
          </Defs>
          <G transform={droop}>
            {hat ? null : (
              <G transform={failed ? 'rotate(34 32 12)' : undefined}>
                <Path d={`M32 ${body.top + 4}V-4`} stroke={shade.stem} strokeWidth={2.6} strokeLinecap="round" fill="none" />
                <Worn id="bulb" hex={hex} fill={cheering ? '#ffe27a' : undefined} />
              </G>
            )}
            {parts.map((d, i) => <Path key={i} d={d} transform={lean} fill={hex} />)}
            <G clipPath={`url(#b${id})`}><Light of={shape} /></G>
            {cheering ? (
              <Path d="M19.5 31q4.5-5.5 9 0M35.5 31q4.5-5.5 9 0" stroke={INK} strokeWidth={2.6} strokeLinecap="round" fill="none" />
            ) : [24, 40].map((x) => (
              <G key={x} transform={`translate(${x} 30)`}>
                <Ellipse rx="6.2" ry="7.2" fill={`url(#w${id})`} />
                <G transform={`translate(${px} ${py})`}>
                  <Circle r="4.2" fill={`url(#p${id})`} />
                  <Circle cx={1.5} cy={-1.95} r={1.45} fill="#fff" />
                  <Circle cx={-1.6} cy={1.9} r={0.67} fill="#fff" fillOpacity={0.7} />
                </G>
                {failed ? <Path d="M-7.2 -3.6L7.2 -5.6V-9H-7.2Z" fill={mix(hex, '#ffffff', 0.88)} /> : null}
              </G>
            ))}
            <Ellipse cx="15.5" cy="40" rx="3.6" ry="2.2" fill="#ff7d9b" opacity={cheering ? 0.7 : 0.4} />
            <Ellipse cx="48.5" cy="40" rx="3.6" ry="2.2" fill="#ff7d9b" opacity={cheering ? 0.7 : 0.4} />
            {cheering ? (
              <Path d="M26 40.5q6 8 12 0Z" fill={INK} />
            ) : (
              <Path
                d={MOUTHS[pose]}
                fill={waiting ? INK : 'none'}
                stroke={INK}
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}
            {worn.map((p) => (
              // A hat sits lower on a body whose crown is lower.
              <G key={p} transform={HEAD.has(p) && p !== 'headset' && body.top > 8 ? `translate(0 ${body.top - 8})` : undefined}>
                <Worn id={p} hex={hex} />
              </G>
            ))}
          </G>
        </Svg>
      </Animated.View>
      <Svg width={canvas.width} height={canvas.height} viewBox={`${VIEW.x} ${VIEW.y} ${VIEW.w} ${VIEW.w}`} style={canvas} pointerEvents="none">
        {working ? (
          <G>
            <Circle cx="52" cy="6" r="2" fill="#d6d6de" />
            <Circle cx="57" cy="0" r="3" fill="#d6d6de" />
            <Ellipse cx="66" cy="-9" rx="8" ry="6" fill="#d6d6de" />
            {[62.5, 66, 69.5].map((x) => <Circle key={x} cx={x} cy="-9" r="1.3" fill={shade.dot} />)}
          </G>
        ) : null}
        {waiting ? (
          <G>
            <Circle cx="62" cy="1" r="8" fill="#fff" stroke={INK} strokeWidth={1.3} />
            <Path d="M59.4 -1.4q0-3.4 2.8-3.4q2.8 0 2.8 2.6q0 1.6-2 2.6q-.9.5-.9 1.8M62.1 5.2v.1" fill="none" stroke={INK} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
          </G>
        ) : null}
        {failed ? <Path d="M52 16q4 6 0 8.5q-4-2.5 0-8.5Z" fill="#7cc4ff" /> : null}
      </Svg>
    </View>
  );
}
