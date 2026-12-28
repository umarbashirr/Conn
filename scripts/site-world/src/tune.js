/* The music: sixteen easy bars, round and round, in C like the sounds over it. */
const BEAT = 0.625; const BAR = BEAT * 4;
const CHORDS = { C: [48, 60, 64, 67], Em: [52, 59, 64, 67], F: [53, 60, 65, 69], G: [55, 59, 62, 67], Am: [57, 60, 64, 69], Dm: [50, 62, 65, 69] };
const BARS = ['C', 'Am', 'F', 'G', 'C', 'Em', 'F', 'G', 'Am', 'F', 'C', 'G', 'F', 'Em', 'Dm', 'G'];
// One note for each half beat, 0 for a rest.
const LEAD = [
  [76, 0, 79, 0, 0, 76, 74, 0], [72, 0, 0, 74, 76, 0, 0, 0], [77, 0, 76, 0, 0, 72, 69, 0], [74, 0, 0, 0, 71, 0, 74, 0],
  [76, 0, 79, 0, 0, 84, 83, 0], [79, 0, 0, 76, 79, 0, 0, 0], [81, 0, 79, 0, 0, 77, 76, 0], [74, 0, 0, 76, 74, 0, 0, 0],
  [81, 0, 0, 79, 76, 0, 72, 0], [77, 0, 0, 76, 72, 0, 0, 0], [79, 0, 0, 76, 72, 0, 76, 0], [74, 0, 0, 71, 67, 0, 0, 0],
  [69, 0, 72, 0, 77, 0, 76, 0], [71, 0, 76, 0, 79, 0, 0, 0], [77, 0, 76, 0, 74, 0, 72, 0], [74, 0, 71, 0, 67, 0, 0, 0],
];

export function playTune(ctx, out) {
  const note = (key, at, long, type, loud, rise = 0.008) => {
    const o = ctx.createOscillator(); const g = ctx.createGain();
    o.type = type; o.frequency.value = 440 * 2 ** ((key - 69) / 12);
    g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(loud, at + rise); g.gain.exponentialRampToValueAtTime(0.0001, at + long);
    o.connect(g); g.connect(out); o.start(at); o.stop(at + long);
    return o;
  };
  let bar = 0; let next = ctx.currentTime + 0.5; // the chime of the button first
  const write = () => {
    const at = Math.max(next, ctx.currentTime); next = at + BAR;
    const [low, ...chord] = CHORDS[BARS[bar]];
    for (const beat of [0, 1.5, 2, 3.5]) note(low, at + beat * BEAT, 0.6, 'triangle', 0.4);
    for (let i = 0; i < 8; i += 1) note(chord[[0, 1, 2, 1][i % 4]], at + i * BEAT / 2, 0.35, 'triangle', 0.14);
    LEAD[bar].forEach((key, i) => { if (key) { note(key, at + i * BEAT / 2, 0.9, 'triangle', 0.36); note(key + 12, at + i * BEAT / 2, 0.3, 'sine', 0.12); } });
    bar = (bar + 1) % BARS.length;
    // The end of a bar's chord writes the bar after next. No timer: a pause stops it
    // too, and a busy page has a whole bar to catch up.
    chord.map((key) => note(key, at, BAR, 'sine', 0.12, 0.3))[0].onended = write;
  };
  write(); write();
}
