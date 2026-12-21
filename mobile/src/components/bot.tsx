import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Animated, Easing, View } from 'react-native';
import Svg, { Circle, Defs, Ellipse, G, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { useLoop, useReducedMotion } from '../motion';
import { alpha, mix, zinc } from '../theme/zinc';

/* A teammate as a little bot, ported from the desktop's
   src/renderer/ui/components/teammate-bot.jsx: a body in its colour shaped
   by its mark (twelve marks, twelve bodies), two eyes and an antenna,
   floating over its shadow, with no arms or legs. It may wear its props (a
   tie, a beret), so a team reads as an office. What it is doing sets its
   pose: swaying with its eyes up and a thought bubble while it works; a "?"
   and a hop now and then while it waits on you; a grey droop and a bead of
   sweat when its last run failed. A run that ends well, working back to
   idle, is cheered once: happy eyes, a jump and confetti. Reduced motion
   gets the pose without the movement. */

function scallop(cx: number, cy: number, r: number, bump: number, n: number): string {
  const at = (a: number, rr: number) => [cx + rr * Math.cos(a), cy + rr * Math.sin(a)].map((v) => v.toFixed(2)).join(' ');
  const step = (Math.PI * 2) / n;
  let d = `M${at(-Math.PI / 2, r)}`;
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + i * step;
    d += `Q${at(a + step / 2, r + bump)} ${at(a + step, r)}`;
  }
  return `${d}Z`;
}

type Body = { readonly d: string; readonly top: number; readonly rot?: number };

const BODIES: Readonly<Record<string, Body>> = {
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
};

export const BOT_MARKS = Object.keys(BODIES);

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
  working: 'M29.5 43.5q2.5-1.2 5 0',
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

// What it wears, in the 64 frame, over the face (shared/teammate.js PROPS).
function Prop({ id, hex }: { id: string; hex: string }) {
  switch (id) {
    case 'tie':
      return (
        <G>
          <Path d="M27 49l5 2.5 5-2.5-1.5 3.5h-7Z" fill="#fff" fillOpacity={0.9} />
          <Path d="M30.4 51.5h3.2l1 2-1.2 6-1.4 1.6-1.4-1.6-1.2-6Z" fill={mix(hex, '#000000', 0.45)} />
        </G>
      );
    case 'bowtie':
      return (
        <G>
          <Path d="M32 52l-6-3v6Zm0 0l6-3v6Z" fill="#e8475a" />
          <Circle cx="32" cy="52" r="1.6" fill="#b8293a" />
        </G>
      );
    case 'glasses':
      return (
        <G fill="none" stroke={INK} strokeWidth={1.8}>
          <Circle cx="24" cy="30" r="7.4" />
          <Circle cx="40" cy="30" r="7.4" />
          <Path d="M31.4 29.5q.6-1.4 1.2 0M16.6 29l-5-2M47.4 29l5-2" />
        </G>
      );
    case 'headset':
      return (
        <G>
          <Path d="M7 31C7 12 57 12 57 31" fill="none" stroke="#2c2c34" strokeWidth={3.2} />
          <Rect x="2.5" y="25" width="8" height="13" rx="4" fill="#2c2c34" />
          <Rect x="53.5" y="25" width="8" height="13" rx="4" fill="#2c2c34" />
          <Path d="M8 37q2 9 14 8" fill="none" stroke="#2c2c34" strokeWidth={2} />
          <Circle cx="23" cy="45" r="2.2" fill="#2c2c34" />
        </G>
      );
    case 'beret':
      return (
        <G>
          <Ellipse cx="27" cy="7" rx="17" ry="6.5" fill="#d64550" transform="rotate(-12 27 7)" />
          <Circle cx="25" cy="0.5" r="2" fill="#d64550" />
        </G>
      );
    case 'hardhat':
      return (
        <G>
          <Path d="M13 14C13 1 51 1 51 14Z" fill="#f5c232" />
          <Rect x="8" y="12" width="48" height="5" rx="2.5" fill="#e0a91c" />
          <Rect x="30" y="0" width="4" height="13" rx="2" fill="#e0a91c" />
        </G>
      );
    case 'cap':
      return (
        <G>
          <Path d="M50 13h11q-1-5-11-5Z" fill={mix(hex, '#000000', 0.5)} stroke="rgba(255,255,255,0.28)" strokeWidth={1} />
          <Path d="M12 13C12 -4 52 -4 52 13Z" fill={mix(hex, '#000000', 0.62)} stroke="rgba(255,255,255,0.28)" strokeWidth={1} />
          <Circle cx="32" cy="-3.5" r="2" fill={mix(hex, '#000000', 0.5)} stroke="rgba(255,255,255,0.28)" strokeWidth={1} />
        </G>
      );
    case 'crown':
      return <Path d="M20 12l2-10 6 6 4-8 4 8 6-6 2 10Z" fill="#f2c23d" stroke="#d29a12" strokeWidth={1} />;
    default:
      return null;
  }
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
  const body = BODIES[mark] ?? BODIES.ring;
  const working = pose === 'working';
  const waiting = pose === 'waiting';
  const worn = (props ?? []).filter((p) => p !== '');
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
    light: mix(hex, '#ffffff', 0.66),
    dark: mix(hex, '#000000', 0.8),
    stem: mix(hex, '#000000', 0.72),
    bulb: mix(hex, '#ffffff', 0.8),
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
        {size >= 56 ? <Ellipse cx="32" cy="66" rx="17" ry="2.4" fill={alpha(zinc.fg, 0.13)} /> : null}
        {cheering ? CONFETTI.map((c, i) => (
          <Rect key={i} x={-6 + i * 10} y={-10 + (i % 3) * 14} width="3.5" height="5" rx="1" fill={c} transform={`rotate(${i * 40} ${-4 + i * 10} ${-8 + (i % 3) * 14})`} />
        )) : null}
      </Svg>
      <Animated.View style={{ width: size, height: size, transform: [{ translateY: lift }, { rotate: working && !still ? rotate : '0deg' }] }}>
        <Svg width={canvas.width} height={canvas.height} viewBox={`${VIEW.x} ${VIEW.y} ${VIEW.w} ${VIEW.w}`} style={canvas}>
          <Defs>
            <LinearGradient id={`g${id}`} x1="0" y1="0" x2="1" y2="1">
              <Stop offset="0" stopColor={shade.light} />
              <Stop offset="0.55" stopColor={hex} />
              <Stop offset="1" stopColor={shade.dark} />
            </LinearGradient>
          </Defs>
          <G transform={droop}>
            {hat ? null : (
              <G transform={failed ? 'rotate(34 32 12)' : undefined}>
                <Path d={`M32 ${body.top + 4}V-4`} stroke={shade.stem} strokeWidth={2.6} strokeLinecap="round" fill="none" />
                <Circle cx="32" cy="-6" r="3.8" fill={cheering ? '#ffe27a' : shade.bulb} />
              </G>
            )}
            <G transform={lean}>
              <Path d={body.d} fill={`url(#g${id})`} />
              <Path d={body.d} fill="none" stroke="rgba(255,255,255,0.16)" strokeWidth={1.2} />
            </G>
            {cheering ? (
              <Path d="M19.5 31q4.5-5.5 9 0M35.5 31q4.5-5.5 9 0" stroke={INK} strokeWidth={2.6} strokeLinecap="round" fill="none" />
            ) : [24, 40].map((x) => (
              <G key={x} transform={`translate(${x} 30)`}>
                <Ellipse rx="5.6" ry="6.6" fill="#fff" />
                <G transform={`translate(${px} ${py})`}>
                  <Circle r="3.3" fill={INK} />
                  <Circle cx={3.3 * 0.38} cy={-3.3 * 0.45} r={3.3 * 0.34} fill="#fff" />
                </G>
                {failed ? <Path d="M-7 -4.4L7 -7.2V-9H-7Z" fill={mix(hex, '#ffffff', 0.88)} /> : null}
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
            {worn.map((p) => <Prop key={p} id={p} hex={hex} />)}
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
