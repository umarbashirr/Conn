/* The five small games, one for each island. Each builds its controls inside
   the card, tells the world what happened, and calls `won(item)` once. */
import { MODES, RELAY, REQUESTS, ROUTINES, roleOf } from './data.js';
import { play } from './sound.js';

export function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v === true) e.setAttribute(k, '');
    else if (v !== false && v != null) e.setAttribute(k, v);
  }
  e.append(...kids.flat().filter((k) => k != null));
  return e;
}
const icon = (id) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('aria-hidden', 'true'); s.setAttribute('class', 'ico'); const u = document.createElementNS('http://www.w3.org/2000/svg', 'use'); u.setAttribute('href', `#${id}`); s.append(u); return s; };
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

// 1. Give it a job.
export function jobs(root, game) {
  let run = 0;
  const draw = () => {
    run += 1; game.world?.pick(-1); game.busy(false);
    const { role } = game;
    const log = el('div', { class: 'chat', role: 'log', 'aria-live': 'polite' });
    const picks = role.jobs.map((job, i) => el('button', { class: 'quest', type: 'button', onclick: () => go(job, i) }, icon('i-send'), el('span', {}, job[0])));
    root.replaceChildren(el('div', { class: 'quests' }, picks), log);
    async function go([ask, steps, said], i) {
      const mine = ++run;
      picks.forEach((p, k) => p.setAttribute('aria-pressed', String(k === i)));
      play('tap'); game.world?.pick(i ? 2 : 0); game.busy(true);
      const live = el('p', { class: 'live' });
      log.replaceChildren(el('p', { class: 'me' }, ask), live);
      for (const s of steps) { live.textContent = s; await wait(game.quick ? 250 : 950); if (mine !== run) return; }
      live.replaceWith(el('p', { class: 'it' }, el('b', {}, game.name), said));
      game.busy(false); play('good'); game.world?.pick(-1); game.won('hardhat');
    }
  };
  draw();
  return { reset: draw };
}

// 2. Spot what is wrong on the page.
export function bugs(root, game) {
  const LIST = [['typo', 'The heading says “acount”', 'Spelling fixed'], ['button', 'The button is too small to tap', '264×28 → 264×44'], ['contrast', 'The sign-in line is too faint to read', 'Darkened to pass contrast']];
  const found = {};
  const rows = Object.fromEntries(LIST.map(([k]) => [k, el('li', {}, el('span', { class: 'tick' }, icon('i-check')), el('span', { class: 'what' }, 'Something is off…'))]));
  const count = el('b', {}, '0 of 3');
  const help = el('button', { class: 'btn soft', type: 'button', onclick: () => { const next = LIST.find(([k]) => !found[k]); if (next) find(next[0]); } });
  root.replaceChildren(el('p', { class: 'task' }, el('span', { 'data-hint': true }, 'Three things are wrong on that page. Find them.'), count), el('ul', { class: 'found', 'aria-live': 'polite' }, Object.values(rows)), help);
  function find(k) {
    if (found[k]) return;
    found[k] = true;
    const [, why, fix] = LIST.find(([id]) => id === k);
    rows[k].className = 'done';
    rows[k].querySelector('.what').replaceChildren(why, el('em', {}, fix));
    root.querySelector('.found').prepend(...LIST.filter(([id]) => found[id]).map(([id]) => rows[id]));
    const n = Object.keys(found).length;
    count.textContent = `${n} of 3`; play('good');
    game.world?.point(k); game.world?.page.paint(found);
    if (n === 3) { help.remove(); game.won('glasses'); }
  }
  const reset = () => { help.textContent = `Let ${game.name} look`; };
  reset();
  return { reset, find, miss: () => { play('no'); game.say('Nope, that part is fine.'); } };
}

// 3. Play a day.
export function day(root, game) {
  const fired = new Set(); let playing = 0;
  const clock = el('output', { for: 'hour', class: 'clock' }, '6:30');
  const slide = el('input', { id: 'hour', type: 'range', min: 6, max: 24, step: 0.05, value: 6.5, 'aria-label': 'Time of day' });
  const go = el('button', { class: 'btn soft', type: 'button', onclick: () => run() }, icon('i-play'), el('span', {}, 'Play a day'));
  const rows = ROUTINES.map(([, at, what]) => el('li', {}, el('time', {}, at), el('span', { class: 'what' }, what), el('span', { class: 'tick' }, icon('i-check'))));
  root.replaceChildren(el('div', { class: 'dial' }, clock, slide, go), el('ul', { class: 'routines' }, rows));
  const text = (h) => { const m = Math.floor(h * 12) * 5; return `${Math.floor(m / 60) % 24}:${String(m % 60).padStart(2, '0')}`; };
  function set(h) {
    slide.value = h; clock.textContent = text(h);
    slide.setAttribute('aria-valuetext', text(h)); slide.style.setProperty('--at', `${((h - 6) / 18) * 100}%`);
    game.world?.setHour(h);
    ROUTINES.forEach(([at, , , said], i) => {
      if (h < at || fired.has(i)) return;
      fired.add(i); rows[i].className = 'done'; play('bell'); if (game.world) game.world.ring = 1; game.say(said);
      if (fired.size === ROUTINES.length) game.won('cap');
    });
  }
  function run() {
    cancelAnimationFrame(playing); play('tap');
    fired.clear(); rows.forEach((r) => { r.className = ''; });
    let last = performance.now(); let h = 6.5;
    const tick = (now) => { h = Math.min(24, h + ((now - last) / 1000) * 2.1); last = now; set(h); if (h < 24) playing = requestAnimationFrame(tick); };
    playing = requestAnimationFrame(tick);
  }
  slide.addEventListener('input', () => { cancelAnimationFrame(playing); set(+slide.value); });
  set(6.5);
  return { reset() {} };
}

// 4. Hold the gate.
export function gate(root, game) {
  let mode = 'ask'; let turn = 0;
  const about = el('p', { class: 'about', 'aria-live': 'polite' });
  const tabs = Object.entries(MODES).map(([id, m]) => el('button', { type: 'button', 'aria-pressed': 'false', onclick: () => { play('tap'); start(id); } }, m.label));
  const list = el('ul', { class: 'asks' });
  root.replaceChildren(el('div', { class: 'seg', role: 'group', 'aria-label': 'Permission mode' }, tabs), about, list);
  function start(id, quiet) {
    mode = id; const mine = ++turn;
    tabs.forEach((t, i) => t.setAttribute('aria-pressed', String(Object.keys(MODES)[i] === id)));
    about.textContent = MODES[id].about; list.replaceChildren();
    game.world?.openGate(false, 1);
    next(0, mine, quiet);
  }
  async function next(i, mine, quiet) {
    if (mine !== turn) return;
    if (i === REQUESTS.length) { game.world?.openGate(true, 2); return; }
    const r = REQUESTS[i]; const rule = MODES[mode].rule[r.kind];
    const end = el('span', { class: 'end' });
    const row = el('li', { 'data-kind': r.kind }, el('span', { class: 'what' }, `${r.does} `, el('code', {}, r.what)), end);
    list.append(row);
    const settle = (state, said) => { row.dataset.state = state; end.replaceChildren(said); };
    if (rule !== 'ask') {
      if (!quiet) await wait(game.quick ? 0 : 380);
      if (mine !== turn) return;
      settle(rule === 'run' ? 'ran' : 'held', rule === 'run' ? 'Ran' : 'Held');
      game.world?.openGate(rule === 'run', rule === 'run' ? 2 : 0);
      if (r.kind === 'danger' && rule === 'run') game.say('Gulp. That one deserved a no.');
      if (!quiet) await wait(game.quick ? 0 : 320);
      next(i + 1, mine, quiet); return;
    }
    game.world?.openGate(false, 0); if (!quiet) play('land');
    const answer = (ok) => {
      if (mine !== turn) return;
      const had = row.contains(document.activeElement);
      settle(ok ? 'ran' : 'held', ok ? 'Allowed' : 'Denied');
      game.world?.openGate(ok, ok ? 2 : 0); play(ok ? 'good' : 'no');
      if (r.kind === 'danger') { game.say(ok ? 'Phew, only a game. Say no to that one.' : 'Good call. That would have wiped the server.'); if (!ok) game.won('bowtie'); }
      next(i + 1, mine).then(() => { if (had) list.querySelector('li:last-child button')?.focus({ preventScroll: true }); });
    };
    end.append(el('button', { class: 'no', type: 'button', onclick: () => answer(false) }, 'Deny'), el('button', { class: 'yes', type: 'button', onclick: () => answer(true) }, 'Allow'));
  }
  start('ask', true);
  return { reset() {} };
}

// 5. Pass the work round the team.
export function relay(root, game) {
  let at = 0; let steps = []; let done = false;
  const draw = () => {
    at = 0; done = false;
    steps = RELAY.filter(([id]) => id !== game.role.id).slice(0, 3);
    const rows = steps.map(([, what]) => el('li', {}, el('span', { class: 'tick' }, icon('i-check')), el('span', { class: 'what' }, what), el('span', { class: 'who' })));
    // The order on screen is not the order of the work.
    const picks = [1, 2, 0].map((i) => { const r = roleOf(steps[i][0]); return el('button', { class: 'mate', type: 'button', onclick: () => give(r.id) }, game.face(r, 72), el('span', {}, el('b', {}, r.name), r.role)); });
    const said = el('p', { class: 'said', 'aria-live': 'polite' }, `Who gets “${steps[0][1]}”?`);
    root.replaceChildren(el('ol', { class: 'relay' }, rows), said, el('div', { class: 'mates' }, picks));
    rows[0].className = 'now';
    game.world?.passStart?.();
    draw.give = (id) => {
      if (done) return;
      const r = roleOf(id); const want = steps[at][0];
      if (id !== want) { play('no'); const w = roleOf(want); said.textContent = `${r.name}: Not my job. ${w.name} is the ${w.role.toLowerCase()}, try there.`; game.sayAs(id, `Not my job. Try ${w.name}.`); return; }
      play('good'); game.world?.pass(game.seat(id)); game.cheerAs(id);
      rows[at].className = 'done'; rows[at].querySelector('.who').textContent = r.name; at += 1;
      if (at < steps.length) { rows[at].className = 'now'; said.textContent = `${r.name} is done and passes it on. Who gets “${steps[at][1]}”?`; return; }
      done = true; said.textContent = `Done, and ${game.name} has the report. You asked once.`;
      setTimeout(() => { game.world?.pass(0); game.won('headset'); }, game.quick ? 0 : 900);
    };
  };
  const give = (id) => draw.give(id);
  draw();
  return { reset: draw, give };
}
