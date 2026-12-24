/* Home in the real app, hidden, with a made-up team and the claude stand-in.

   Checks what a person does there: a routine run and its chat are one row in
   Recently done, a failed and a missed routine are up top and can be put
   away, a day picked lists that day's runs, and work typed into the box goes
   to the teammate picked in a new chat while Home stays up. Then shots, dark
   and light, wide and narrow, to $CONN_HOME_SHOTS (default /tmp/conn-home).
   Needs a built renderer (`npx vite build`). */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { boot, stop, evaluate, click, key, type, shot } from '../.claude/skills/verify/drive.mjs';

const OUT = process.env.CONN_HOME_SHOTS || '/tmp/conn-home';
const HOUR = 3600 * 1000;
const now = Date.now();
const at9 = (back, min = 0) => { const d = new Date(now); d.setHours(9, min, 0, 0); d.setDate(d.getDate() - back); return d.getTime(); };
const uuid = (n) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const TEAM = [
  { id: 'tm_aaaaaaaaaaa1', name: 'Ada', role: 'Chief of staff', color: 'blue', mark: 'ring', lead: true },
  { id: 'tm_aaaaaaaaaaa2', name: 'Dex', role: 'Shop developer', color: 'green', mark: 'stack' },
  { id: 'tm_aaaaaaaaaaa3', name: 'Sana', role: 'Bookkeeper', color: 'orange', mark: 'cross' },
];
const ROUTINES = [
  { id: 'rt_000000000001', teammate: TEAM[2].id, name: 'Supplier bills', repeat: 'daily', at: ['23:50'] },
  { id: 'rt_000000000002', teammate: TEAM[1].id, name: 'Dependency sweep', repeat: 'weekdays', at: ['23:40'] },
  { id: 'rt_000000000003', teammate: TEAM[0].id, name: 'Weekly plan', repeat: 'weekly', at: ['09:00'], days: ['mon', 'thu'] },
];
const run = (n, r, state, due, more) => ({
  id: `rr_000000000${n}`, at: due, routine: ROUTINES[r].id, teammate: ROUTINES[r].teammate, name: ROUTINES[r].name, due: new Date(due).toISOString(),
  manual: false, late: 0, state, why: '', chat: null, session: null, startedAt: due, endedAt: due + 40000, reply: '', pid: 1, ...more,
});
const BILLS = 'Two bills are due this week: packaging on Friday and the card reader on Sunday.';
const RUNS = [
  run(1, 0, 'done', at9(2), { chat: 'gone', session: uuid(1), reply: BILLS }),
  run(2, 0, 'missed', at9(1), { startedAt: null, why: 'Conn was not running' }),
  run(3, 1, 'failed', at9(1, 20), { session: uuid(2), why: 'The model is not supported with this account.' }),
  run(4, 2, 'done', at9(3), { session: uuid(3), reply: 'The plan for the week is in plan.md: launch the gift cards, then the returns page.' }),
];
const CHATS = [
  [uuid(1), 2, 'Supplier bills', BILLS, now - 20 * 60000],
  [uuid(4), 1, 'Fix the coupon field', 'SAVE10 now takes $4.00 off, and the total is right on a second try.', now - 2 * HOUR],
  [uuid(5), 0, 'Gift cards launch', 'Dex has the page and Sana has the pricing. Both report back tomorrow.', now - 26 * HOUR],
];

const write = fs.writeFileSync;
fs.writeFileSync = function seed(file, data, ...args) {
  const done = write.call(this, file, data, ...args);
  if (!String(file).endsWith('/home/.conn/open-projects.json')) return done;
  const home = path.dirname(path.dirname(file));
  const project = JSON.parse(data)[0];
  const put = (name, body) => write(path.join(home, '.conn', name), JSON.stringify(body));
  put('teammates.json', { teammates: TEAM.map((t) => ({ ...t, dir: project, provider: 'claude', review: false, memory: false })) });
  put('routines.json', { routines: ROUTINES.map(({ repeat, at, days, ...r }) => ({
    ...r, prompt: 'say: Checked.', schedule: { repeat, at, timezone: 'local', ...(days && { days }) }, chat: { kind: 'new' }, on: true, skips: [],
    lastDue: now, failStreak: 0, createdAt: now - 400 * HOUR, updatedAt: now, createdBy: 'person',
  })) });
  put('routine-runs.json', { runs: RUNS });
  put('chat-teammates.json', Object.fromEntries(CHATS.map(([id, t, , reply, at]) => [id, { teammate: TEAM[t].id, reply, dir: project, at, replyAt: at }])));
  const dir = path.join(home, '.claude', 'projects', project.replace(/[^a-zA-Z0-9]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  for (const [id, , title, reply, at] of CHATS) {
    write(path.join(dir, `${id}.jsonl`), [['user', title], ['assistant', [{ type: 'text', text: reply }]]].map(([role, content], i) => JSON.stringify({
      type: role, message: { role, content }, cwd: project, sessionId: id, uuid: `${id}-${i}`, timestamp: new Date(at).toISOString(),
    })).join('\n') + '\n');
    fs.utimesSync(path.join(dir, `${id}.jsonl`), at / 1000, at / 1000);
  }
  const userData = path.join(path.dirname(home), 'userdata');
  fs.mkdirSync(userData, { recursive: true });
  const today = new Date(now).toLocaleDateString('sv');
  write(path.join(userData, 'teammate-usage.json'), JSON.stringify({ teammates: Object.fromEntries(TEAM.map((t, i) => [t.id,
    { [today]: { cost: [1.84, 4.12, 0.36][i], tokens: [910000, 2400000, 150000][i], reviewCost: 0, reviewTokens: 0, compactTokens: 0, priced: true } }])) }));
  return done;
};

let s;
try {
  s = await boot({ claude: true });
  fs.writeFileSync = write;
  const page = (code) => evaluate(s, code, { awaitPromise: true });
  const inMain = (code) => evaluate(s, code, { main: true, awaitPromise: true });
  const until = async (what, code, ms = 12000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await page(code).catch(() => false)) return;
      await new Promise((r) => setTimeout(r, 120));
    }
    throw new Error(`never: ${what}`);
  };
  const all = (slot, of) => page(`[...document.querySelectorAll('[data-slot="${slot}"]')].map((e) => ${of})`);
  const pass = (what) => console.log(`PASS ${what}`);

  await page(`window.conn.settings.set({ appearance: { theme: 'dark' } })`);
  await until('the splash is gone', `(() => { const b = document.querySelector('[title="Home"], [aria-label="Home"]'); if (!b) return false; const r = b.getBoundingClientRect(); return b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); })()`);
  await click(s, 'Home');
  await until('Home with its activity', `document.querySelectorAll('[data-slot=home-recent-item]').length >= 4 && document.querySelectorAll('[data-slot=home-need]').length === 2`);

  const recent = await all('home-recent-item', 'e.innerText.split("\\n")[0]');
  assert.equal(recent.filter((t) => t === 'Supplier bills').length, 1, `one row for a run and its chat: ${recent}`);
  assert.ok(recent.includes('Fix the coupon field'));
  pass('a routine run and its chat are one row');

  assert.deepEqual((await all('home-need', 'e.dataset.needKind')).sort(), ['failed', 'missed']);
  await shot(s, path.join(OUT, 'dark-wide.png'));
  await click(s, 'css=[data-need-kind="missed"] [data-home-dismiss]');
  await until('the missed one put away', `document.querySelectorAll('[data-slot=home-need]').length === 1`);
  pass('failed and missed routines are up top, and one can be put away');

  const days = await page(`[...document.querySelectorAll('[data-home-day]')].length`);
  assert.equal(days, 7);
  await click(s, 'css=[data-home-day]:nth-child(2)');
  await until('that day\'s runs', `document.querySelector('[data-home-day]:nth-child(2)').getAttribute('aria-pressed') === 'true' && [...document.querySelectorAll('[data-slot=home-upcoming-run]')].every((e) => e.innerText.includes('in 1 day') || e.innerText.includes('in 2 days') || /in \d+ h/.test(e.innerText))`);
  await click(s, 'css=[data-home-day]:nth-child(2)');
  pass('a day lists its runs');

  await click(s, 'css=[data-slot="home-ask-to"]');
  await until('the picker', `!!document.querySelector('[data-home-to="${TEAM[1].id}"]')`);
  await click(s, `css=[data-home-to="${TEAM[1].id}"]`);
  await until('Dex picked', `document.querySelector('[data-slot=home-ask]').dataset.to === '${TEAM[1].id}'`);
  await until('the menu shut', `!document.querySelector('[data-slot="dropdown-menu-content"]')`);
  await click(s, 'css=[data-slot="home-ask-text"]');
  await type(s, 'wait 6 ;; say: The header is blue now.');
  await key(s, 'Enter');
  await until('the sent line', `document.querySelector('[data-slot=home-ask-sent]')?.innerText.includes('Dex is on it')`);
  assert.equal(await page(`document.querySelector('[data-slot=home-ask-text]').value`), '');
  const card = `document.querySelector('[data-teammate-card="${TEAM[1].id}"]')`;
  await until('Dex working', `${card}.dataset.activity === 'working'`);
  assert.ok(await page(`!!document.querySelector('[data-slot=home-page]')`), 'Home stays up');
  await shot(s, path.join(OUT, 'dark-working.png'));
  await until('Dex answered', `${card}.innerText.includes('The header is blue now.')`, 20000);
  await until('the answer in Recently done', `document.querySelector('[data-slot=home-recent-item]').innerText.includes('The header is blue now.')`);
  await until('the line under the box says so', `document.querySelector('[data-slot=home-ask-sent]').innerText.includes('Dex has answered')`);
  pass('work typed on Home goes to the teammate picked, and Home stays up');

  await page(`window.conn.settings.set({ appearance: { theme: 'light' } })`);
  await new Promise((r) => setTimeout(r, 500));
  await shot(s, path.join(OUT, 'light-wide.png'));
  // As narrow as the sheet gets with a side panel open: the hidden display
  // has no window manager to make the window itself smaller.
  await page(`document.querySelector('[data-slot=home-page]').style.width = '560px'`);
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(await page(`(() => { const b = document.querySelector('[data-slot=home-body]'); return b.scrollWidth <= b.clientWidth; })()`), 'nothing runs off the side when narrow');
  await shot(s, path.join(OUT, 'narrow.png'));
  await page(`document.querySelector('[data-slot=home-body]').scrollTo(0, 99999)`);
  await shot(s, path.join(OUT, 'narrow-end.png'));
  pass('fits a narrow window');

  await click(s, 'Open the chat');
  await until('the new chat', `!document.querySelector('[data-slot=home-page]') && document.body.innerText.includes('The header is blue now.')`);
  pass('Open the chat opens it');
} catch (e) {
  if (s) await shot(s, path.join(OUT, 'failed.png')).catch(() => {});
  throw e;
} finally {
  if (s) await stop(s);
}
console.log(`home-repro: all passed, shots in ${OUT}`);
