/* Sounds, made on the spot: no files. Off until somebody turns them on. */
let ctx = null; let out = null; let on = false;
export const isOn = () => on;
export function toggle() {
  on = !on;
  if (on && !ctx) { ctx = new AudioContext(); out = ctx.createGain(); out.gain.value = 0.16; out.connect(ctx.destination); }
  if (on) { ctx.resume(); play('win'); } else ctx?.suspend();
  return on;
}
function note(from, to, at, long, type = 'sine', loud = 1) {
  const t = ctx.currentTime + at;
  const o = ctx.createOscillator(); const g = ctx.createGain();
  o.type = type; o.frequency.setValueAtTime(from, t); o.frequency.exponentialRampToValueAtTime(to, t + long);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(loud, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + long);
  o.connect(g); g.connect(out); o.start(t); o.stop(t + long + 0.02);
}
const SOUNDS = {
  tap: () => note(420, 620, 0, 0.07, 'triangle', 0.7),
  jump: () => note(260, 640, 0, 0.18, 'triangle', 0.8),
  land: () => note(170, 90, 0, 0.09, 'sine', 0.7),
  step: () => note(210, 150, 0, 0.05, 'triangle', 0.22),
  token: () => { note(880, 880, 0, 0.07, 'square', 0.22); note(1320, 1320, 0.07, 0.16, 'square', 0.22); },
  good: () => { note(520, 520, 0, 0.09, 'triangle', 0.8); note(780, 780, 0.09, 0.18, 'triangle', 0.8); },
  no: () => { note(240, 190, 0, 0.12, 'triangle', 0.8); note(180, 140, 0.12, 0.18, 'triangle', 0.8); },
  bell: () => { note(1180, 1170, 0, 0.8, 'sine', 0.6); note(2360, 2340, 0, 0.4, 'sine', 0.2); },
  win: () => [523, 659, 784, 1047].forEach((f, i) => note(f, f, i * 0.09, 0.24, 'triangle', 0.8)),
};
export function play(name) { if (on && ctx) SOUNDS[name]?.(); }
