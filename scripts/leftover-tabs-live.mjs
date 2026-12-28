#!/usr/bin/env node
/* What happens to the browser tabs agents leave behind, in the real app. A
   chat's main thread, three subagents and a second chat open pages, turns and
   subagents end, a chat is deleted, a folder closes and the window reloads. At
   each point it prints the tabs, the pages still loaded, the processes behind
   them and their memory, and it checks the tabs that must stay as well as those
   that must go.
   src/main/tab-leftovers.js has the rules, src/main/browser.js the sleep.

   Boots a throwaway hidden instance; the agents are played from here.
     npx vite build && node scripts/leftover-tabs-live.mjs            about two minutes
     ROOT=<another checkout> node scripts/leftover-tabs-live.mjs      the same steps there
     SHOT_DIR=<folder>                                                keeps screenshots */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { boot, click, evaluate, hover, key, shot, stop, type } from '../.claude/skills/verify/drive.mjs';

const root = path.resolve(process.env.ROOT || path.join(import.meta.dirname, '..'));
const SHOTS = process.env.SHOT_DIR || '';
// The ten minutes a tab is left alone before its page is let go, cut short.
const IDLE = 12000;
process.env.CONN_DISCARD_MS = String(IDLE);

const failures = [];
const check = (name, ok, detail) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ` ${JSON.stringify(detail)?.slice(0, 500)}`}`);
  if (!ok) failures.push(name);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 8000) => {
  for (const end = Date.now() + ms; ;) {
    const v = await fn();
    if (v || Date.now() > end) return v;
    await sleep(150);
  }
};

// Every page weighs about what a small web app does, and each is a site of its
// own (127.0.0.N), so each has a process of its own.
const posts = [];
const server = http.createServer((req, res) => {
  if (req.method === 'POST') posts.push(req.url);
  const name = req.url.slice(1).split('?')[0] || 'root';
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end(`<!doctype html><title>${name}</title><h1>${name}</h1><input id="q"><form method="post" action="/receipt"><button id="buy">Buy</button></form>
<script>window.weight = Array.from({ length: 200000 }, (_, i) => ({ i, s: 'row ' + i }));
document.body.append('visits:' + (sessionStorage.token || 'signed out'));</script>`);
}).listen(0, '0.0.0.0');
await new Promise((r) => server.once('listening', r));
let site = 1;
const at = (name) => `http://127.0.0.${++site}:${server.address().port}/${name}`;

const s = await boot({ root });
const main = (expr) => evaluate(s, expr, { main: true, awaitPromise: true });
const page = (expr) => evaluate(s, expr, { awaitPromise: true });
const J = JSON.stringify;

const invoke = (chat, tool, args = {}, actor = { id: 'main', label: 'the main thread' }) => main(`globalThis.__chats[${chat}].invoke(${J(tool)}, ${J(args)}, ${J(actor)})`);
const emit = (chat, msg) => main(`(globalThis.__chats[${chat}].emit('message', ${J(msg)}), true)`);
const endTurn = async (chat) => { await emit(chat, { type: 'result', subtype: 'success', is_error: false, result: '' }); await sleep(1200); };
const sub = (n) => ({ id: `task-${n}`, label: `research ${n}`, type: 'general-purpose' });
const endSub = async (chat, n) => { await emit(chat, { type: 'system', subtype: 'task_notification', task_id: `task-${n}`, status: 'completed' }); await sleep(400); };
const tabs = async (chat) => (await invoke(chat, 'tabs')).tabs;
const names = async (chat) => (await tabs(chat)).map((t) => t.title).sort();
const tabOf = async (chat, name) => (await tabs(chat)).find((t) => t.title === name)?.id;
// The pages really loaded, whatever the strip says.
const loaded = () => main(`electron.webContents.getAllWebContents().filter((w) => /^http:\\/\\/127\\./.test(w.getURL())).map((w) => ({ title: w.getTitle(), pid: w.getOSProcessId() }))`);
const live = async (name) => (await loaded()).some((p) => p.title === name);
const inPage = (name, code) => main(`electron.webContents.getAllWebContents().find((w) => w.getTitle() === ${J(name)} && /^http/.test(w.getURL()))?.executeJavaScript(${J(code)})`);

let chats = 0;
async function measure(when) {
  const pages = await loaded();
  const pids = [...new Set(pages.map((p) => p.pid))];
  let kb = 0;
  for (const pid of pids) { try { kb += Number(/^Pss:\s+(\d+)/m.exec(fs.readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8'))?.[1] || 0); } catch { /* just gone */ } }
  let rows = 0;
  for (let c = 0; c < chats; c++) rows += (await tabs(c).catch(() => [])).length;
  console.log(`  ${when.padEnd(46)} tabs ${String(rows).padStart(2)}   pages ${String(pages.length).padStart(2)}   processes ${String(pids.length).padStart(2)}   ${String(Math.round(kb / 1024)).padStart(4)} MB`);
}
const picture = async (name) => { if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await shot(s, path.join(SHOTS, `${name}.png`)); } };

async function newChat(prompt, dir = s.project) {
  if (chats) { await page(`window.connChat.newChat(${J(dir)}), true`); await sleep(700); }
  await page('window.connChat.focusComposer(), true');
  await until(() => page(`!!document.activeElement?.matches('#composer [contenteditable="true"]')`), 3000);
  await type(s, prompt);
  await key(s, 'Enter');
  if (!await until(() => main(`globalThis.__chats.length > ${chats}`))) throw new Error('no chat started');
  return chats++;
}

try {
  await main(`(() => {
    globalThis.__chats = [];
    const { AgentSession } = req('./agent');
    AgentSession.prototype.start = async function start() {
      this.sessionId = '7a7a7a7a-0000-4000-8000-00000000000' + (globalThis.__chats.push(this));
      setTimeout(() => this.emit('ready', { sessionId: this.sessionId }), 0);
    };
    return true;
  })()`);

  const A = await newChat('compare the shops');
  await invoke(A, 'navigate', { url: at('shop') });
  for (let i = 1; i <= 5; i++) await invoke(A, 'tabNew', { url: at(`docs${i}`) });
  await invoke(A, 'tabNew', { url: at('form') });
  await invoke(A, 'fill', { target: '#q', value: 'half a letter' });
  await invoke(A, 'tabNew', { url: at('answer') });
  await inPage('answer', "sessionStorage.token = 'signed in'");
  for (const n of [1, 2, 3]) await invoke(A, 'navigate', { url: at(`sub${n}`) }, sub(n));
  await invoke(A, 'tabNew', { url: at('sub3-more') }, sub(3));
  await measure('turn running, three subagents');
  await picture('1-turn-running');

  // The person opens one subagent's page and is reading it as it finishes.
  await click(s, 'sub2');
  await until(async () => (await tabs(A)).find((t) => t.title === 'sub2')?.onScreen);
  for (const n of [1, 2, 3]) await endSub(A, n);
  await measure('subagents finished');
  let now = await names(A);
  check('a finished subagent\'s tabs go', !now.some((n) => /^sub[13]/.test(n)), now);
  check('but not the one the person is looking at', now.includes('sub2'), now);
  check('nor any of the main thread\'s', ['shop', 'docs1', 'docs5', 'form', 'answer'].every((n) => now.includes(n)), now);

  await click(s, 'answer');
  await sleep(300);
  // The person works in a page the agent opened.
  await click(s, 'docs2');
  await until(async () => (await tabs(A)).find((t) => t.title === 'docs2')?.onScreen);
  await main(`(() => { const w = electron.webContents.getAllWebContents().find((x) => x.getTitle() === 'docs2'); w.focus(); w.sendInputEvent({ type: 'keyDown', keyCode: 'End' }); w.sendInputEvent({ type: 'keyUp', keyCode: 'End' }); return true; })()`);
  // Takes control of another, and hands it back.
  const taken = await tabOf(A, 'docs3');
  await page(`(async () => { await window.conn.browser.seize(${J(taken)}); await window.conn.browser.handBack(${J(taken)}); return true; })()`);
  // One more subagent is still at work when the turn ends.
  await main(`(globalThis.__chats[${A}].unfinished.add('task-4'), true)`);
  await invoke(A, 'navigate', { url: at('sub4') }, sub(4));
  // And opens one of their own.
  await click(s, 'Open another tab');
  await click(s, 'Browser');
  await sleep(500);
  const own = await page("document.querySelector('section#right [role=tab][aria-selected=true]')?.id || ''");
  await until(async () => (await tabs(A)).some((t) => /^b/.test(t.id)));
  const mine = (await tabs(A)).find((t) => /^b/.test(t.id))?.id;
  await page(`window.conn.browser.action('navigate', ${J(at('mine'))}, ${J(mine)}).then(() => true)`);
  await click(s, 'answer');
  await sleep(300);

  await endTurn(A);
  await measure('turn ended');
  now = await names(A);
  check('the main thread\'s tabs keep their place when its turn ends', ['shop', 'docs1', 'docs5', 'form', 'answer', 'mine'].every((n) => now.includes(n)), now);
  check('a subagent\'s tab goes once the person has moved on', !now.includes('sub2'), now);
  check('a subagent still running keeps its tab', now.includes('sub4') && await live('sub4'), now);
  check('pages the agent only read give their memory back', !(await live('docs1')) && !(await live('docs5')), await loaded());
  check('the page it left as its result stays loaded', await live('answer'), await loaded());
  check('a page the agent typed in stays loaded', await live('form'), await loaded());
  check('a page the person used stays loaded', await live('docs2') && await live('mine'), await loaded());
  await picture('2-turn-ended');

  // A row that was put to sleep is one click from its page.
  await click(s, 'docs4');
  check('clicking a sleeping tab loads its page again', await until(() => live('docs4')), await loaded());
  await picture('3-woken');
  await click(s, 'answer');

  // Another chat takes the screen, with its own tabs and a receipt no reload could bring back.
  const B = await newChat('another job');
  await invoke(B, 'navigate', { url: at('bill') });
  await invoke(B, 'click', { target: '#buy' });
  await until(() => live('receipt'));
  await invoke(B, 'tabNew', { url: at('b-docs') });
  await invoke(B, 'tabNew', { url: at('b-answer') });
  await endTurn(B);
  await measure('a second chat worked and ended');

  await main(`(globalThis.__chats[${A}].unfinished.delete('task-4'), true)`);
  await endSub(A, 4);
  await sleep(IDLE * 2 + 2500);
  await measure('nobody touched the first chat for a while');
  check('a half-typed form is never put to sleep', await live('form'), await loaded());
  check('nor a page that came from sending a form', await live('receipt') && posts.length === 1, { posts, pages: await loaded() });
  check('the rest of a chat off screen is asleep', !(await live('answer')) && !(await live('shop')), await loaded());
  check('the page on screen is not', await live('b-answer'), await loaded());

  // Work comes back to the first chat: its page, signed in as it was.
  const text = (await invoke(A, 'text')).text ?? await invoke(A, 'text');
  check('a page woken for the agent is still signed in', /signed in/.test(J(text)), text);
  await endTurn(A);
  now = await names(A);
  await measure('the first chat\'s next turn ended');
  check('tabs the agent left asleep are closed', !now.some((n) => ['docs1', 'docs5', 'shop'].includes(n)), now);
  check('its result, the form and the person\'s tabs are not', ['answer', 'form', 'mine', 'docs2'].every((n) => now.includes(n)), now);
  check('nor the one the person took control of', now.includes('docs3'), now);
  check('the half-typed text is still there', await inPage('form', "document.querySelector('#q').value") === 'half a letter');

  // The agent is still on a page, however long it takes over the next step.
  await main(`(() => { globalThis.__chats[${A}].busy = true; return true; })()`);
  await invoke(A, 'text');
  await sleep(IDLE * 2 + 3000); // past the grace after a call as well
  check('a page an agent is working with is not put to sleep', await live('answer'), await loaded());
  await main(`(() => { globalThis.__chats[${A}].busy = false; return true; })()`);

  // Deleting the second chat, which is the one on screen.
  await click(s, 'Projects');
  await hover(s, 'css=[data-sidebar=menu-button][title="another job"]');
  await click(s, 'Delete another job');
  await sleep(400);
  await click(s, 'Delete');
  await sleep(1500);
  await measure('the second chat deleted');
  check('deleting a chat frees its pages', !(await live('b-answer')) && !(await live('receipt')), await loaded());

  // A folder of its own, with a chat and a page, then closed.
  const other = path.join(s.dir, 'other');
  fs.mkdirSync(other);
  await page(`window.conn.project.open({ dir: ${J(other)} }).then(() => true)`);
  await sleep(1200);
  const C = await newChat('a job elsewhere', other);
  await invoke(C, 'navigate', { url: at('elsewhere') });
  await endTurn(C);
  await measure('a chat in another folder');
  await page(`window.conn.project.close(${J(other)}).then(() => true)`);
  await sleep(1000);
  await measure('that folder closed');
  check('closing a folder frees its pages', !(await live('elsewhere')), await loaded());

  await page('(setTimeout(() => location.reload(), 50), true)');
  await sleep(4000);
  await measure('the window reloaded');
  check('a reloaded window leaves no page nobody can reach', (await loaded()).length === 0, await loaded());
} catch (e) {
  check('the run finished', false, e.stack);
} finally {
  await stop(s).catch(() => {});
  server.close();
  server.closeAllConnections();
}
console.log(failures.length ? `\n${failures.length} failed` : '\nall passed');
process.exit(failures.length ? 1 : 0);
