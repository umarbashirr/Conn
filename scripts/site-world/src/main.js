/* The home page, played by scrolling. The page is ordinary: sections, text and
   links that work without any of this. Here the scroll position becomes a
   place on the path, the cards get their games, and the world behind them is
   drawn. If 3D is not there, everything but the world still works. */
import { COLORS, ITEMS, RELAY, ROLES, roleOf } from './data.js';
import { bugs, day, el, gate, jobs, relay } from './games.js';
import { loadModels } from './bot.js';
import { World, LAST } from './world.js';
import * as sound from './sound.js';

const $ = (s, at = document) => at.querySelector(s);
const $$ = (s, at = document) => [...at.querySelectorAll(s)];
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const levels = $$('.level');
const root = document.documentElement;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

// ------------------------------------------------------------ what is kept

const KEY = 'conn.play';
let kept = {};
try { kept = JSON.parse(localStorage.getItem(KEY)) || {}; } catch {}
const me = {
  role: roleOf(kept.role), name: String(kept.name || roleOf(kept.role).name).slice(0, 14), color: COLORS.some(([, c]) => c === kept.color) ? kept.color : roleOf(kept.role).color,
  won: new Set((Array.isArray(kept.won) ? kept.won : []).filter((id) => ITEMS.some((i) => i.id === id))), wearing: ITEMS.some((i) => i.id === kept.wearing) ? kept.wearing : null, tokens: new Set(),
};
const keep = () => { try { localStorage.setItem(KEY, JSON.stringify({ role: me.role.id, name: me.name, color: me.color, won: [...me.won], wearing: me.wearing })); } catch {} };

let world = null;
let u = 0;            // islands along the path, from the scroll position
const faces = new Map();
const game = {
  get role() { return me.role; }, get name() { return me.name; }, get world() { return world; }, get quick() { return calm.matches; },
  busy(b) { world?.play(b ? 'working' : 'idle'); },
  won, say: (text) => bubble(world?.player, text), sayAs: (id, text) => bubble(botOf(id), text), cheerAs: (id) => botOf(id)?.cheer(),
  seat: (id) => Math.max(0, world?.camp?.indexOf(botOf(id, 5)) ?? 0),
  face,
};

// A picture of a teammate: the file for one as it comes, else drawn by the
// world, or the file until there is a world to draw it.
function face(r, px = 72, color = r.color, worn = r.wears) {
  const span = el('span', { class: 'face', 'aria-hidden': 'true' });
  const img = el('img', { src: `bots/${r.id}.webp`, alt: '', width: px, height: px });
  span.append(img);
  if (world && (color !== r.color || String(worn) !== String(r.wears))) {
    const key = `${r.mark}${color}${worn}`;
    if (!faces.has(key)) faces.set(key, world.portrait(r.mark, color, worn, 176).toDataURL('image/webp', 0.9));
    img.src = faces.get(key);
  }
  return span;
}

// ------------------------------------------------------- getting about

// Where the scroll has to be to stand on island i, and where its hold ends.
let stops = [];
function measure() {
  const vh = innerHeight;
  if (world?.tall) world.room = levels.map((l, i) => { const c = $('.card', l); return [i ? 62 : $('.title-text').offsetTop + $('.title-text').offsetHeight + 4, c.offsetTop - 8]; });
  stops = levels.map((l) => { const top = l.offsetTop; return [top, Math.max(top, top + l.offsetHeight - vh)]; });
}
function placeAt(y) {
  if (y <= stops[0][1]) return 0;
  for (let i = 0; i < stops.length; i++) {
    const [from, to] = stops[i];
    if (y <= to) return i === LAST ? LAST + clamp((y - from) / Math.max(1, to - from), 0, 1) : i;
    if (i < LAST && y < stops[i + 1][0]) return i + (y - to) / (stops[i + 1][0] - to);
  }
  return LAST + 1;
}
let ride = 0;
function travel(to) {
  cancelAnimationFrame(ride);
  const from = scrollY; const far = Math.abs(to - from);
  if (calm.matches || far < 4) { scrollTo(0, to); return; }
  const long = clamp(900 + far * 0.75, 900, 3200); const start = performance.now();
  const go = (now) => {
    const k = Math.min(1, (now - start) / long); const e = k < 0.5 ? 2 * k * k : 1 - (2 - 2 * k) ** 2 / 2;
    scrollTo(0, from + (to - from) * e);
    if (k < 1) ride = requestAnimationFrame(go);
  };
  ride = requestAnimationFrame(go);
}
for (const e of ['wheel', 'touchstart', 'pointerdown']) addEventListener(e, () => cancelAnimationFrame(ride), { passive: true });
const goTo = (i) => travel(i === 0 ? 0 : stops[i][0] + 2);

document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href^="#"]');
  const i = a ? levels.findIndex((l) => `#${l.id}` === a.getAttribute('href')) : -1;
  if (i < 0) return;
  e.preventDefault(); sound.play('tap'); goTo(i); history.replaceState(null, '', a.getAttribute('href'));
  // Move the reading position too, without a second scroll.
  $('h1, h2', levels[i])?.focus({ preventScroll: true });
});

// ------------------------------------------------------------ the display

const map = $('.map'); const marker = $('.map-me'); const dots = $$('.map a');
const tokens = $('[data-tokens]'); const bag = $('.bag'); const bagCount = $('[data-bag]'); const bagList = $('.bag-list');
const TOKENS = LAST * 5;

function drawBag() {
  bagCount.textContent = me.won.size;
  bagList.replaceChildren(...ITEMS.map((i) => {
    const has = me.won.has(i.id); const on = me.wearing === i.id;
    return el('li', {}, el('button', { type: 'button', disabled: !has, 'aria-pressed': String(on), onclick: () => { me.wearing = on ? null : i.id; dress(); sound.play('tap'); } }, el('b', {}, has ? i.label : '???'), el('span', {}, has ? (on ? 'Wearing it' : 'Put it on') : i.id === 'crown' ? 'Win the other five' : `On island ${i.from}`)));
  }));
}
const outfit = () => (me.wearing ? [me.wearing] : []);
function dress() { world?.player.set(me.role.mark, me.color, outfit()); keep(); drawBag(); paintMe(); }

const prize = $('.prize'); let prizeTimer = 0;
function won(id) {
  if (me.won.has(id)) { world?.player.cheer(); return; }
  const item = ITEMS.find((i) => i.id === id);
  me.won.add(id); me.wearing = id;
  dress(); world?.player.cheer(); sound.play('win'); confetti();
  $('b', prize).textContent = item.label;
  $('span', prize).textContent = id === 'crown' ? `Every island done. Bow to ${me.name}.` : `${me.name} is wearing it. More in the backpack.`;
  prize.dataset.on = ''; clearTimeout(prizeTimer); prizeTimer = setTimeout(() => { delete prize.dataset.on; }, 3800);
  bag.dataset.new = '';
  document.querySelector(`.level[data-isle="${item.from}"]`)?.setAttribute('data-done', '');
  dots[item.from]?.setAttribute('data-done', '');
  if (id !== 'crown' && ITEMS.slice(0, 5).every((i) => me.won.has(i.id))) setTimeout(() => won('crown'), 4200);
}
function confetti() {
  if (calm.matches) return;
  const box = el('div', { class: 'confetti', 'aria-hidden': 'true' });
  const at = world ? world.headOf(world.player) : { x: innerWidth / 2, y: innerHeight / 2 };
  for (let i = 0; i < 34; i++) {
    const a = Math.random() * Math.PI * 2; const d = 90 + Math.random() * 190;
    box.append(el('i', { style: `left:${at.x}px;top:${at.y + 40}px;background:${COLORS[i % COLORS.length][1]};--x:${Math.cos(a) * d}px;--y:${Math.sin(a) * d - 130}px;--r:${Math.random() * 720 - 360}deg;animation-delay:${Math.random() * 90}ms` }));
  }
  document.body.append(box); setTimeout(() => box.remove(), 1900);
}

// One speech bubble, over whoever is talking.
const talk = $('.talk'); let talker = null; let talkUntil = 0;
function bubble(bot, text) {
  if (!bot) return;
  talker = bot; talk.textContent = text; talk.hidden = false; talkUntil = performance.now() + 1500 + text.length * 55;
}
function moveTalk(now) {
  if (!talker) return;
  const p = world.headOf(talker);
  if (now > talkUntil || !p.seen || !talker.root.visible) { talker = null; talk.hidden = true; return; }
  const half = talk.offsetWidth / 2 + 12;
  talk.style.transform = `translate(${clamp(p.x, half, innerWidth - half)}px, ${Math.max(p.y, talk.offsetHeight + 76)}px) translate(-50%, -100%)`;
}

// --------------------------------------------------------- choosing yours

const roster = $('.roster'); const role = $('.role'); const nameBox = $('#mate-name'); const swatches = $('.swatches');
const parts = [];
function paintMe() {
  for (const n of $$('[data-name]')) n.textContent = me.name;
  $('b', role).textContent = me.role.role;
  $('[data-does]', role).textContent = me.role.does; $('[data-never]', role).textContent = `Never: ${me.role.never[0].toLowerCase()}${me.role.never.slice(1)}`;
  $$('input', roster).forEach((r) => { r.checked = r.value === me.role.id; });
  $$('input', swatches).forEach((r) => { r.checked = r.value === me.color; });
  root.style.setProperty('--mine', me.color);
  marker.replaceChildren(face(me.role, 40, me.color, outfit()));
}
function choose(r) {
  me.role = r; me.name = r.name; me.color = r.color; nameBox.value = r.name;
  cast(); dress(); parts.forEach((p) => p.reset());
  world?.player.cheer(); sound.play('good'); bubble(world?.player, r.hello);
}
function buildPicker() {
  roster.append(...ROLES.map((r) => el('label', { title: r.role }, el('input', { type: 'radio', name: 'mate', value: r.id, class: 'sr-only', 'aria-label': `${r.name}, ${r.role}`, onchange: () => choose(r) }), face(r, 72))));
  swatches.append(...COLORS.map(([label, c]) => el('label', { style: `--c:${c}` }, el('input', { type: 'radio', name: 'mate-color', value: c, class: 'sr-only', 'aria-label': label, onchange: () => { me.color = c; dress(); world?.player.jump(5); sound.play('tap'); } }), el('i'))));
  $('.waking').src = `bots/${me.role.id}.webp`;
  nameBox.value = me.name;
  nameBox.addEventListener('input', () => { me.name = nameBox.value.trim() || me.role.name; paintMe(); keep(); });
  nameBox.addEventListener('change', () => { nameBox.value = me.name; parts.forEach((p) => p.reset()); });
}

// ------------------------------------------------------------- the others

/* Everyone who is not yours is somewhere in the world. [island, x, z, size, turn]
   The first three are at the camp, where the relay needs them. */
const SPOTS = [[5, -2.5, -0.3, 0.92, 0.75], [5, 0.2, -2.5, 0.92, 0], [5, 3.3, -0.2, 0.92, -0.75], [0, 2.35, 0.2, 0.7, -0.4], [0, -2.6, -1, 0.7, 0.4], [1, -3.7, -0.3, 0.8, 0.5], [2, 4.4, 0.2, 0.75, -0.4], [3, 3.2, -0.5, 0.8, -0.3], [4, -4.6, 0.6, 0.78, 0.5], [6, 4.3, 0.2, 0.85, -0.5], [6, -4.3, 0.1, 0.85, 0.5]];
let others = [];
function cast() {
  if (!world) return;
  const camp = RELAY.map(([id]) => id).filter((id) => id !== me.role.id).slice(0, 3);
  const order = [...camp, ...ROLES.map((r) => r.id).filter((id) => id !== me.role.id && !camp.includes(id))].map(roleOf);
  order.forEach((r, i) => {
    if (!others[i]) others[i] = world.addBot(r.mark, r.color, r.wears, ...SPOTS[i]);
    else others[i].set(r.mark, r.color, r.wears);
    others[i].who = r;
  });
  world.camp = [world.player, ...others.slice(0, 3)];
}
const botOf = (id, isle) => others.find((b) => b.who.id === id && (isle === undefined || b.isle === isle));

// --------------------------------------------------------- keys and taps

const onStage = () => scrollY < stops[LAST][1] + innerHeight * 0.5;
const typing = () => document.activeElement?.closest('input, textarea, select, button, a, summary, [contenteditable]');
const held = new Set();
addEventListener('keydown', (e) => {
  if (!world || e.ctrlKey || e.metaKey || e.altKey || !onStage() || typing()) return;
  const way = { ArrowRight: 1, d: 1, D: 1, ArrowLeft: -1, a: -1, A: -1 }[e.key];
  if (way) { held.add(way); cancelAnimationFrame(ride); e.preventDefault(); } else if (e.key === ' ' && !e.shiftKey) { e.preventDefault(); if (!e.repeat) world.leap(); }
});
addEventListener('keyup', (e) => { const way = { ArrowRight: 1, d: 1, D: 1, ArrowLeft: -1, a: -1, A: -1 }[e.key]; if (way) held.delete(way); });
addEventListener('blur', () => held.clear());

let found;
function tapped(e) {
  if (!world || e.target.closest('.card, .hud, .rest, a, button, input, label, .prize')) return;
  const bot = world.hit(e.clientX, e.clientY);
  if (bot && bot !== world.player) {
    bot.cheer(); sound.play('jump');
    if (bot.isle === 5 && Math.round(u) === 5 && world.camp.includes(bot)) parts[4].give(bot.who.id); else bubble(bot, bot.who.hello);
    return;
  }
  const spot = bot ? null : world.hitPage(e.clientX, e.clientY);
  if (spot) found.find(spot); else if (spot === '') found.miss(); else world.leap();
}

// ------------------------------------------------------------------ go

function widgets() {
  const at = (id) => $(`[data-game="${id}"]`);
  buildPicker();
  found = bugs(at('bugs'), game);
  parts.push(jobs(at('jobs'), game), found, day(at('day'), game), gate(at('gate'), game), relay(at('relay'), game));
  tokens.textContent = `0/${TOKENS}`;
  for (const n of $$('[data-face]')) n.append(face(roleOf(n.dataset.face), 96));
  drawBag(); paintMe();
  for (const i of ITEMS) if (me.won.has(i.id)) dots[i.from]?.setAttribute('data-done', '');
  bag.addEventListener('toggle', () => { delete bag.dataset.new; });
  document.addEventListener('click', (e) => { if (bag.open && !e.composedPath().includes(bag)) bag.open = false; });
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && bag.open) { bag.open = false; $('summary', bag).focus(); } });
  const loud = $('.loud'); loud.hidden = !window.AudioContext;
  loud.addEventListener('click', sound.toggle);
  sound.watch((on) => loud.setAttribute('aria-pressed', String(on)));
}

let shown = -1;
function follow() {
  u = placeAt(scrollY);
  const near = Math.min(LAST, Math.round(u));
  marker.style.setProperty('--at', Math.min(u, LAST) / LAST);
  if (near !== shown) { shown = near; talkUntil = 0; dots.forEach((d, i) => (i === near ? d.setAttribute('aria-current', 'step') : d.removeAttribute('aria-current'))); root.dataset.isle = near; }
  world?.goTo(u);
}

async function start() {
  if (location.search.includes('og')) root.classList.add('og');
  measure(); widgets(); follow();
  addEventListener('scroll', follow, { passive: true });
  addEventListener('resize', () => { world?.resize(); measure(); follow(); });
  const seen = new ResizeObserver(() => measure()); $$('.level .card').forEach((c) => seen.observe(c));
  document.fonts?.ready.then(() => { measure(); follow(); });
  try {
    if (new URLSearchParams(location.search).has('flat')) throw new Error('3D turned off');
    await loadModels(new URL('world.bin', import.meta.url));
    await document.fonts?.load('400 40px "Bagel Fat One"').catch(() => {});
    world = new World($('#world'), { reduced: calm.matches });
  } catch (e) { root.classList.add('flat'); console.info('Conn: showing the page without its 3D world.', e.message); return; }
  world.player.set(me.role.mark, me.color, outfit());
  cast();
  const sides = levels.map((l) => (l.dataset.side === 'right' ? 1 : -1));
  Object.assign(world.on, {
    token(t) { me.tokens.add(t.k); tokens.textContent = `${me.tokens.size}/${TOKENS}`; tokens.parentElement.animate?.([{ transform: 'scale(1.25)' }, { transform: 'none' }], 260); sound.play('token'); $$('[data-got]').forEach((n) => { n.textContent = me.tokens.size; }); },
    jump() { sound.play('jump'); }, land() { sound.play('land'); },
    home(is) { if (!is) { world.screen.paint(); return; } world.screen.paint(world.portrait(me.role.mark, me.color, outfit(), 380)); sound.play('win'); confetti(); },
  });
  world.setHour(6.5); world.openGate(false, 0); world.u = u; world.goTo(u); follow(); measure();
  addEventListener('pointermove', (e) => { world.pointer.set((e.clientX / innerWidth) * 2 - 1, 1 - (e.clientY / innerHeight) * 2); }, { passive: true });
  document.addEventListener('click', tapped);
  calm.addEventListener('change', () => { world.reduced = calm.matches; });

  // Every shader now, so the first walk does not stutter.
  await world.r.compileAsync(world.scene, world.cam).catch(() => {});
  let last = performance.now(); let slow = -120; let foot = 0; let first = true;
  const frame = (now) => {
    requestAnimationFrame(frame);
    const gap = Math.max(0, now - last); last = now; // the first frame can be dated before this script finished
    if (document.hidden || !onStage()) return;
    const dt = Math.min(gap / 1000, 0.1);
    if (held.size) scrollBy(0, [...held].reduce((a, b) => a + b, 0) * dt * innerHeight * 0.75);
    world.frame(dt, sides[Math.min(LAST, Math.round(world.u))]);
    if (first) { first = false; root.classList.add('ready'); if (!u) world.player.cheer(); paintMe(); }
    moveTalk(now);
    const step = Math.floor(world.player.stride * 1.67); if (step !== foot) { foot = step; if (world.player.walking > 0.4) sound.play('step'); }
    // A machine that cannot keep up gets a softer picture, then no shadows.
    slow += gap > 26 ? 1 : slow > 0 ? -0.7 : 0.5;
    if (slow >= 75) { slow = -60; if (world.dpr > 0.8) { world.dpr = Math.max(0.75, world.dpr * 0.82); world.r.setPixelRatio(world.dpr); world.resize(); } else world.sun.castShadow = false; }
  };
  requestAnimationFrame(frame);
  if (location.search.includes('debug')) window.play = { world, me, game, won, sound };
}
start();
