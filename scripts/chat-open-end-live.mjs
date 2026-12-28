/* Going from one teammate's chat to another, or to a project chat, opens it at
   its newest line, however long its last turn was and wherever the chat before
   it was scrolled to. Measured in a hidden Conn, a real Claude CLI on the
   scripted API. Needs a built renderer: `npx vite build` first.
     node scripts/chat-open-end-live.mjs */
import fs from 'node:fs';
import path from 'node:path';
import { boot, stop, evaluate, click, type, shot } from '../.claude/skills/verify/drive.mjs';

const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const failures = [];
const check = (name, ok, detail) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${JSON.stringify(detail)}`);
  if (!ok) failures.push(name);
};
const GEO = `(() => {
  const sc = document.querySelector('#agent-root [role=log] > div');
  if (!sc) return null;
  return { fromEnd: Math.round(sc.scrollHeight - sc.clientHeight - sc.scrollTop - (parseFloat(sc.style.paddingBottom) || 0)), height: sc.scrollHeight, view: sc.clientHeight, last: sc.innerText.trim().slice(-40).replace(/\\s+/g, ' ') };
})()`;

const began = Date.now();
const s = await boot({ claude: true });
try {
  const until = async (what, code, ms = 15000) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(80)) if (await evaluate(s, code)) return;
    throw new Error(`timed out waiting for ${what}`);
  };
  const settled = async () => {
    let last = JSON.stringify(await evaluate(s, GEO));
    for (let same = 0, i = 0; same < 4 && i < 60; i += 1) {
      await sleep(80);
      const now = JSON.stringify(await evaluate(s, GEO));
      same = now === last ? same + 1 : 0;
      last = now;
    }
    return JSON.parse(last);
  };
  await click(s, 'Later').catch(() => {});
  const mates = ['Asha', 'Bilal', 'Chen'];
  for (const name of mates) await evaluate(s, `window.conn.teammates.create({ name: ${JSON.stringify(name)}, role: 'Tester', dir: ${JSON.stringify(s.project)}, provider: 'claude', mode: 'ask' }).then((r) => r.error || 1)`);
  // By the name on the row: evaluate() hands back only plain values.
  await until('the rows', `document.querySelectorAll('[data-teammate]').length >= 3`);
  const row = async (name) => `css=[data-teammate="${await evaluate(s, `[...document.querySelectorAll('[data-teammate]')].find((e) => e.innerText.includes(${JSON.stringify(name)}))?.dataset.teammate || ''`)}"]`;
  // The stand-in API reads the reply's steps from this file.
  const say = async (text, reply) => {
    fs.writeFileSync(path.join(s.dir, 'script.txt'), `say: ${reply} END-${text}`);
    await evaluate(s, `document.querySelector('#agent-root [contenteditable="true"]').focus()`);
    await type(s, text, { enter: true });
    await until(`the reply to ${text}`, `document.querySelector('#agent-root [role=log]').innerText.includes('END-${text}')`);
    await until('the turn to end', `!document.querySelector('#agent-root [aria-label="Stop"]')`);
  };
  const words = (n) => 'lorem ipsum dolor sit amet '.repeat(n);
  // How long each turn's reply is. Chen's last turn is short, Bilal's is far longer than the view.
  const turns = { Asha: [150, 160], Bilal: [420], Chen: [150, 4] };
  for (const name of mates) {
    await click(s, await row(name));
    await until(`${name}'s chat`, `!!document.querySelector('[data-chat-pill], [data-teammate-pill]') && document.querySelector('#agent-root').innerText.includes(${JSON.stringify(name)})`);
    for (const [i, n] of turns[name].entries()) await say(`${name}${i}`, words(n));
  }
  const open = async (name, note) => {
    await click(s, await row(name));
    await until(`${name}'s last line`, `document.querySelector('#agent-root [role=log]').innerText.includes('END-${name}${turns[name].length - 1}')`);
    const at = await settled();
    check(`${name} opens at the end${note}`, Math.abs(at.fromEnd) <= 4 && at.last.includes(`${name}${turns[name].length - 1}`), at);
  };
  for (const name of ['Asha', 'Bilal', 'Chen', 'Bilal']) await open(name, '');
  await shot(s, '/tmp/verify-evidence/chat-open-end.png').catch(() => {});
  // The chat left behind was scrolled up.
  for (const [from, to] of [['Bilal', 'Asha'], ['Asha', 'Chen']]) {
    await open(from, ' (before scrolling up)');
    await evaluate(s, `(document.querySelector('#agent-root [role=log] > div').scrollTop = 40, 1)`);
    await sleep(150);
    await open(to, `, after ${from} was left scrolled up`);
    await open(from, ', though it was left scrolled up');
  }
  // From disk: a window that has none of them in memory.
  await evaluate(s, '(setTimeout(() => location.reload(), 50), 1)');
  await sleep(1500);
  await until('the window', `!!document.querySelector('[data-teammate]')`);
  for (const name of ['Bilal', 'Asha', 'Chen']) await open(name, ', read from disk');
} finally {
  await stop(s);
}
if (failures.length) { console.log(`${failures.length} failed`); process.exit(1); }
console.log(`chat-open-end-live: all passed in ${Math.round((Date.now() - began) / 1000)}s`);
process.exit(0);
