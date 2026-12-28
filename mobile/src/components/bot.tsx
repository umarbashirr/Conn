import { useEffect, useId, useRef, useState } from 'react';
import { Animated, Easing, View } from 'react-native';
import Svg, { Circle, ClipPath, Defs, Ellipse, G, Image, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { useLoop, useReducedMotion } from '../motion';
import { BODIES, EYES, HATS, LIT, NECK, RENDER, SCREEN, TONES, WORN, placeOf, toned, type Tone, type WornPart } from '../../../src/shared/bot-bodies.js';
import { alpha, mix, zinc } from '../theme/zinc';
import { LIGHT } from './bot-light';

/* A teammate as a little bot, the same characters as the desktop's
   src/renderer/ui/components/teammate-bot.jsx: a soft 3D body in its colour,
   one of twelve characters (its mark), with a dark screen for a face and two
   lit eyes. The outlines come from src/shared, filled here with the teammate's
   colour, and over them lies a picture of the light on that shape. It may wear
   its props (a tie, a beret), so a team reads as an office. What it is doing
   sets its pose: swaying with its eyes up and a thought bubble while it works;
   a "?" and a hop now and then while it waits on you; a grey droop, sad eyes
   and a bead of sweat when its last run failed. A run that ends well, working
   back to idle, is cheered once: happy eyes, a jump and confetti. Reduced
   motion gets the pose without the movement. */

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

// Where its eyes go.
const GAZE: Readonly<Record<BotPose, readonly [number, number]>> = {
  idle: [0, 0], working: [2.6, -2.8], waiting: [0, -1.2], failed: [0, 1.6],
};

const INK = '#1c1c22';
/* The body fills the tile (the box from 0,1 to 64,65 in the drawing's units),
   so a 40pt face reads as 40pt. The drawing is laid on a larger canvas that
   reaches past the tile on every side, because react-native-svg clips to its
   own box and ears, halos, hats and the marks round the bot stand outside
   it. */
const VIEW = { x: -14, y: -17, w: 92 };
const TILE = { x: 0, y: 1, w: 64 };
const CONFETTI = ['#f2555a', '#f2b33d', '#34c779', '#4f8cff', '#f0629c', '#9b7bff', '#22b8b0', '#f2b33d'];

// The light on a body or a worn thing, over it.
const Light = ({ of }: { of: string }) => (
  <Image href={LIGHT[of]} x={RENDER.x} y={RENDER.y} width={RENDER.size} height={RENDER.size} />
);

const tint = (hex: string, tone?: string) => (tone && tone in TONES ? toned(hex, tone as Tone) : undefined);

// Things drawn over the body, `skin` where they have no colour of their own,
// then the light on them.
function Pieces({ of, list, hex, skin }: { of: string; list: readonly WornPart[]; hex: string; skin: string }) {
  return (
    <G>
      {list.map((p, i) => (
        <Path
          key={i}
          d={p.d}
          fill={p.stroke ? 'none' : p.fill ?? tint(hex, p.tone) ?? skin}
          stroke={tint(hex, p.stroke) ?? p.stroke}
          strokeWidth={p.width}
          strokeLinecap="round"
        />
      ))}
      <Light of={of} />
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
  const working = pose === 'working';
  const waiting = pose === 'waiting';
  const worn = (props ?? []).filter((p) => WORN[p]);
  const hat = worn.some((p) => HATS.has(p));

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
  const { face } = body;
  const skin = `url(#s${id})`;
  // Awake while it works or asks, whatever its eyes do at rest.
  const eyes = cheering ? 'happy' : failed ? 'sad' : pose === 'idle' ? face.eyes ?? 'open' : 'open';
  const wear = (p: string) => <G key={p} transform={placeOf(body, p)}><Pieces of={p} list={WORN[p]} hex={hex} skin={skin} /></G>;
  const top = body.top && !hat ? (
    <G transform={failed && !body.over ? `rotate(14 ${body.hat.x} ${body.hat.y})` : undefined}>
      <Pieces of={`${shape}-top`} list={body.top} hex={hex} skin={skin} />
    </G>
  ) : null;
  const droop = failed ? 'translate(0 3) rotate(-6 32 62)' : undefined;
  const [gx, gy] = GAZE[pose];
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
        {size >= 56 ? <Ellipse cx="32" cy={body.floats ? 67 : 65.5} rx="19" ry="2.4" fill={alpha(zinc.fg, 0.13)} /> : null}
        {cheering ? CONFETTI.map((c, i) => (
          <Rect key={i} x={-6 + i * 10} y={-10 + (i % 3) * 14} width="3.5" height="5" rx="1" fill={c} transform={`rotate(${i * 40} ${-4 + i * 10} ${-8 + (i % 3) * 14})`} />
        )) : null}
      </Svg>
      <Animated.View style={{ width: size, height: size, transform: [{ translateY: lift }, { rotate: working && !still ? rotate : '0deg' }] }}>
        <Svg width={canvas.width} height={canvas.height} viewBox={`${VIEW.x} ${VIEW.y} ${VIEW.w} ${VIEW.w}`} style={canvas}>
          <Defs>
            <ClipPath id={`b${id}`}>{body.parts.map((p, i) => <Path key={i} d={p.d} />)}</ClipPath>
            <LinearGradient id={`s${id}`} gradientUnits="userSpaceOnUse" x1="24" y1="0" x2="36" y2="62">
              <Stop offset="0" stopColor={toned(hex, 'high')} />
              <Stop offset="0.55" stopColor={hex} />
              <Stop offset="1" stopColor={toned(hex, 'base')} />
            </LinearGradient>
          </Defs>
          <G transform={droop}>
            {body.over ? null : top}
            {body.parts.map((p, i) => <Path key={i} d={p.d} fill={tint(hex, p.tone) ?? skin} />)}
            <G clipPath={`url(#b${id})`}><Light of={shape} /></G>
            {worn.filter((p) => NECK.has(p)).map(wear)}
            <G transform={`translate(${face.x} ${face.y}) rotate(${face.rot}) scale(${face.k ?? 1})`}>
              <Path d={SCREEN} transform="scale(1.05 1.07)" fill={mix(hex, '#000000', 0.7)} opacity={0.45} />
              <Path d={SCREEN} fill="#0a0d1c" />
              <G transform={`translate(${gx} ${gy})`} opacity={failed ? 0.75 : 1}>
                {EYES[eyes].map((e, i) => (
                  <Path
                    key={i}
                    d={e.d}
                    fill={e.width ? 'none' : LIT}
                    stroke={e.width ? LIT : undefined}
                    strokeWidth={e.width}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                ))}
              </G>
            </G>
            {body.over ? top : null}
            {body.holds ? <Pieces of={`${shape}-holds`} list={body.holds} hex={hex} skin={skin} /> : null}
            {worn.filter((p) => !NECK.has(p)).map(wear)}
          </G>
        </Svg>
      </Animated.View>
      <Svg width={canvas.width} height={canvas.height} viewBox={`${VIEW.x} ${VIEW.y} ${VIEW.w} ${VIEW.w}`} style={canvas} pointerEvents="none">
        {working ? (
          <G>
            <Circle cx="52" cy="6" r="2" fill="#d6d6de" />
            <Circle cx="57" cy="0" r="3" fill="#d6d6de" />
            <Ellipse cx="66" cy="-9" rx="8" ry="6" fill="#d6d6de" />
            {[62.5, 66, 69.5].map((x) => <Circle key={x} cx={x} cy="-9" r="1.3" fill={mix(hex, '#000000', 0.7)} />)}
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
