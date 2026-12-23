'use strict';
/* Subagents in the chat, driven in the real app. A reply starts three agents,
   one of them an explorer, each with steps of its own. A Working pill above the
   composer counts them and opens the Background tab beside the chat, which
   lists each; the chosen one shows what the parent sent and its own stream; a
   chat row opens its agent there too; a finished explorer folds into its turn's
   line and shows a funnel there; the
   tab's Stop all stops every running one; and the pill goes once nothing runs.

   The agent and stopTask are answered from the main process over the Node
   inspector with Claude-shaped messages, so no agent runs. Screenshots of the
   Background tab land in the temp directory. Runs on a throwaway HOME.
   Needs a built renderer: `npx vite build` first. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launch } = require('./lib/launch');

const ROOT = path.join(__dirname, '..');
const SHOTS = {
  tab: path.join(os.tmpdir(), 'conn-background-tab.png'),
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const failures = [];
const check = (name, ok, detail) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `: ${detail}`}`);
  if (!ok) failures.push(name);
};

async function target(port, pick) {
  for (let i = 0; i < 60; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const hit = list.find(pick);
      if (hit) return hit.webSocketDebuggerUrl;
    } catch { /* not up yet */ }
    await sleep(500);
  }
  throw new Error(`nothing to debug on ${port}`);
}

function connect(url) {
  const ws = new WebSocket(url);
  let seq = 0;
  const waiting = new Map();
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && waiting.has(msg.id)) { waiting.get(msg.id)(msg); waiting.delete(msg.id); }
  };
  const send = (method, params = {}) => new Promise((resolve) => {
    const id = ++seq;
    waiting.set(id, resolve);
    ws.send(JSON.stringify({ id, method, params }));
  });
  const run = async (expression) => {
    const res = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (res.result?.exceptionDetails) throw new Error(JSON.stringify(res.result.exceptionDetails));
    return res.result?.result?.value;
  };
  const evaluate = (fn, ...args) => run(`(${fn})(...${JSON.stringify(args)})`);
  return new Promise((resolve) => { ws.onopen = () => resolve({ ws, send, run, evaluate }); });
}

async function until(page, fn, arg, ms = 5000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    last = await page.evaluate(fn, arg);
    if (last) return last;
    await sleep(150);
  }
  return last;
}

async function click(page, selector) {
  const p = await page.evaluate((s) => {
    const el = document.querySelector(s);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  }, selector);
  if (!p) throw new Error(`nothing to click at ${selector}`);
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y, button: 'none', buttons: 0 });
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button: 'left', buttons: 1, clickCount: 1 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button: 'left', buttons: 0, clickCount: 1 });
  await sleep(250);
}

async function shoot(page, file) {
  const res = await page.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(file, Buffer.from(res.result.data, 'base64'));
}

const AGENTS = [
  { id: 'toolu_design', task: 'task_design', type: 'general-purpose', description: 'Handover design GPT',
    prompt: 'Design the handover flow for the travel CMS. Read the architect skill first, then the existing signup canvas, and propose the screens a GPT needs to hand a booking over to a human agent. Keep it to three screens. Say which states each screen has and what the agent sees when the customer drops off halfway.' },
  { id: 'toolu_audit', task: 'task_audit', type: 'general-purpose', description: 'Audit the booking API',
    prompt: 'Find every place the booking API writes without a transaction.' },
  { id: 'toolu_explore', task: 'task_explore', type: 'Explore', description: 'Explore the repo layout',
    prompt: 'Map the repo: where the CMS, the API and the shared types live.' },
];

const agentCall = (a) => ({ type: 'tool_use', id: a.id, name: 'Agent', input: { description: a.description, prompt: a.prompt, subagent_type: a.type } });
const read = (parent, id, file) => [
  { type: 'assistant', parent_tool_use_id: parent, message: { content: [{ type: 'tool_use', id, name: 'Read', input: { file_path: file } }] } },
  { type: 'user', parent_tool_use_id: parent, message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } },
];
const FIRST = [
  { type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'text', text: 'Splitting this three ways.' }, ...AGENTS.map(agentCall)] } },
  ...AGENTS.map((a) => ({ type: 'system', subtype: 'task_started', task_id: a.task, tool_use_id: a.id, description: a.description, subagent_type: a.type })),
  { type: 'assistant', parent_tool_use_id: 'toolu_design', message: { content: [{ type: 'text', text: 'Starting with the architect skill so the screens follow the house rules.' }] } },
  ...read('toolu_design', 'd1', '/skills/architect/README.md'),
  ...read('toolu_design', 'd2', '/skills/architect/rules.md'),
  ...read('toolu_design', 'd3', '/skills/architect/examples.md'),
  { type: 'assistant', parent_tool_use_id: 'toolu_design', message: { content: [{ type: 'tool_use', id: 'd4', name: 'Read', input: { file_path: '/skills/architect/SKILL.md' } }] } },
  { type: 'assistant', parent_tool_use_id: 'toolu_audit', message: { content: [{ type: 'tool_use', id: 'a1', name: 'Grep', input: { pattern: 'db.insert' } }] } },
];
const EXPLORED = { type: 'system', subtype: 'task_notification', task_id: 'task_explore', tool_use_id: 'toolu_explore', status: 'completed', summary: 'Three packages' };
const SECOND = [
  { type: 'assistant', parent_tool_use_id: null, message: { content: [agentCall({ id: 'toolu_again', type: 'Explore', description: 'Explore the tests', prompt: 'Where are the tests?' })] } },
  { type: 'system', subtype: 'task_started', task_id: 'task_again', tool_use_id: 'toolu_again', description: 'Explore the tests', subagent_type: 'Explore' },
];
const AGAIN_DONE = [
  { type: 'system', subtype: 'task_notification', task_id: 'task_again', tool_use_id: 'toolu_again', status: 'completed', summary: 'Under test/' },
  { type: 'result', subtype: 'success', result: 'done' },
];

function pill() {
  const p = document.querySelector('[data-slot="working-pill"]');
  return p && { text: p.textContent.trim() };
}

// The Background tab's rows, the selected one marked. With `n`, only once
// there are that many.
function tabRows(n) {
  const view = document.querySelector('[data-slot="background-view"]');
  if (!view || view.hidden) return null;
  return [...view.querySelectorAll('[data-background-job]')].map((r) => ({
    id: r.dataset.backgroundJob, kind: r.dataset.jobKind, state: r.dataset.state,
    text: r.textContent.replace(/\s+/g, ' ').trim(), selected: r.classList.contains('bg-secondary'),
  })).filter((_r, _i, all) => n == null || all.length === n);
}

// What the tab shows of the chosen agent. With `want`, only once that one is
// chosen and its stream is drawn.
function detail(want) {
  const view = document.querySelector('[data-slot="background-view"]');
  if (!view || view.hidden) return null;
  const chosen = view.querySelector('[data-background-job].bg-secondary')?.dataset.backgroundJob || null;
  if (want && (chosen !== want || !view.querySelector('[data-slot="sent-by-parent"]'))) return null;
  return {
    selected: view.querySelector('[data-background-job].bg-secondary')?.dataset.backgroundJob || null,
    sent: view.querySelector('[data-slot="sent-by-parent"]')?.textContent.replace(/\s+/g, ' ').trim() || '',
    body: view.textContent.replace(/\s+/g, ' '),
    activity: view.querySelector('[data-slot="subagent-activity"]')?.textContent.trim() || null,
  };
}

async function main() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-subagents-'));
  const home = path.join(base, 'home');
  const proj = path.join(base, 'shop');
  for (const d of [path.join(home, '.conn'), proj]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(home, '.conn', 'open-projects.json'), JSON.stringify([proj]));
  // Past first-run setup, with tours off, so neither covers the chat.
  fs.writeFileSync(path.join(home, '.conn', 'settings.json'), JSON.stringify({ onboarding: { done: true, step: 0, version: 1 }, tours: { off: true } }));

  const { app, inspector, cdp } = await launch(ROOT, { userData: path.join(base, 'userdata'), env: { ...process.env, HOME: home, CONN_CWD: proj } });

  try {
    const main = await connect(inspector);
    await main.run(`(() => {
      const req = process.getBuiltinModule('module').createRequire(${JSON.stringify(path.join(ROOT, 'src/main/index.js'))});
      const { ipcMain } = req('electron');
      const turns = [${JSON.stringify(FIRST)}, ${JSON.stringify(SECOND)}];
      globalThis.__stopped = [];
      ipcMain.removeHandler('agent:send');
      ipcMain.handle('agent:send', (e, { chat }) => {
        globalThis.__say = (msgs) => msgs.forEach((msg) => e.sender.send('agent:message', { chat, msg }));
        const turn = turns.shift() || [];
        setTimeout(() => globalThis.__say(turn), 50);
        return { ok: true };
      });
      ipcMain.removeHandler('agent:stopTask');
      ipcMain.handle('agent:stopTask', (_e, { id }) => { globalThis.__stopped.push(id); return { ok: true }; });
      return true;
    })()`);
    const say = (msgs) => main.run(`globalThis.__say(${JSON.stringify(msgs)})`);

    const page = await connect(await target(cdp, (t) => t.type === 'page' && /index\.html/.test(t.url)));
    await page.send('Emulation.setDeviceMetricsOverride', { width: 1500, height: 950, deviceScaleFactor: 1, mobile: false });
    await page.evaluate(async () => {
      for (let i = 0; i < 60 && !window.connChat; i++) await new Promise((r) => setTimeout(r, 250));
      await new Promise((r) => setTimeout(r, 1000));
      [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Later')?.click();
    });

    const ask = async (text) => {
      await page.evaluate(() => document.querySelector('#agent-root [contenteditable="true"]').focus());
      await page.send('Input.insertText', { text });
      await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
      await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    };

    check('no-pill-before-agents', (await page.evaluate(pill)) === null, JSON.stringify(await page.evaluate(pill)));
    await ask('design the handover flow');

    const counted = await until(page, () => {
      const p = document.querySelector('[data-slot="working-pill"]');
      return p && /3/.test(p.textContent) ? p.textContent.trim() : null;
    }, null, 8000);
    check('pill-counts-running-agents', /Working\s*3/.test(counted || ''), counted);

    const inline = await page.evaluate(() => [...document.querySelectorAll('#agent-root [data-subagent]')]
      .filter((r) => !r.closest('[data-slot="working-panel"]'))
      .map((r) => ({ text: r.textContent, spinning: !!r.querySelector('.conn-braille') })));
    check('inline-links-per-agent', inline.length === 3 && inline.every((r) => r.spinning), JSON.stringify(inline));

    const frames = await page.evaluate(async () => {
      const el = document.querySelector('.conn-braille');
      const seen = new Set();
      for (let i = 0; i < 8; i++) {
        seen.add(getComputedStyle(el, '::before').content);
        await new Promise((r) => setTimeout(r, 90));
      }
      return seen.size;
    });
    check('spinner-animates', frames > 2, `${frames} frames`);

    await click(page, '[data-slot="working-pill"]');
    const rows = await until(page, tabRows, 3, 3000);
    const row = (id) => rows?.find((r) => r.id === id)?.text || '';
    check('pill-opens-background-tab', rows?.length === 3 && rows.every((r) => r.kind === 'agent' && r.state === 'running'), JSON.stringify(rows));
    check('tab-lists-each-agent', /Handover design GPT/.test(row('toolu_design')) && /Audit the booking API/.test(row('toolu_audit')) && /Explore the repo layout/.test(row('toolu_explore')), JSON.stringify(rows));
    check('no-sheet-over-chat', await page.evaluate(() => !document.querySelector('[data-slot="subagent-sheet"]')), 'a sheet opened');

    await click(page, '[data-background-job="toolu_design"]');
    const opened = await until(page, detail, 'toolu_design', 3000);
    check('tab-shows-parent-prompt', /Sent by parent/.test(opened?.sent) && opened.sent.includes('Design the handover flow'), opened?.sent);
    check('tab-shows-child-stream', /Starting with the architect skill/.test(opened?.body) && /SKILL\.md/.test(opened?.body), opened?.body.slice(0, 300));
    check('tab-shows-live-line', opened?.activity === 'Reading architect/SKILL.md', opened?.activity);
    await shoot(page, SHOTS.tab);

    await click(page, '#agent-root [data-subagent="toolu_audit"]');
    check('chat-row-opens-in-tab', (await until(page, detail, 'toolu_audit', 3000))?.selected === 'toolu_audit', JSON.stringify((await page.evaluate(detail))?.selected));

    await say([EXPLORED]);
    const two = await until(page, () => {
      const p = document.querySelector('[data-slot="working-pill"]');
      return p && /2/.test(p.textContent) ? p.textContent.trim() : null;
    }, null, 3000);
    check('pill-drops-finished-agent', /Working\s*2/.test(two || ''), two);
    // A finished agent folds into its turn's line (lib/turn-fold.js); open it.
    check('finished-explorer-folds-into-the-turn', await page.evaluate(() => !document.querySelector('#agent-root [data-subagent="toolu_explore"]')), 'still a row of its own');
    await click(page, '#agent-root [data-fold-line][aria-expanded="false"]');
    const funnel = await until(page, () => {
      const r = document.querySelector('#agent-root [data-subagent="toolu_explore"]');
      return r && { funnel: !!r.querySelector('.lucide-funnel'), spinning: !!r.querySelector('.conn-braille'), text: r.textContent };
    }, null, 3000);
    check('finished-explorer-shows-funnel', funnel?.funnel && !funnel.spinning, JSON.stringify(funnel));

    const live = (await page.evaluate(tabRows))?.filter((r) => r.state === 'running').map((r) => r.id);
    check('tab-lists-remaining-first', JSON.stringify(live) === JSON.stringify(['toolu_design', 'toolu_audit']), JSON.stringify(live));
    // An update notice can come up at any time, right over this button.
    const over = await page.evaluate(() => {
      const r = document.querySelector('[data-slot="background-stop-all"]').getBoundingClientRect();
      const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      if (top?.closest('[data-slot="background-stop-all"]')) return '';
      const text = document.body.innerText.match(/[^\n]* is out/)?.[0] || top?.outerHTML.slice(0, 120);
      [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Later')?.click();
      return text || 'something';
    });
    if (over) { console.log(`put away what covered Stop all: ${over}`); await new Promise((r) => setTimeout(r, 600)); }
    await click(page, '[data-slot="background-stop-all"]');
    const stopped = await until(page, () => !document.querySelector('[data-slot="working-pill"]') || null, null, 3000);
    const calls = await main.run('globalThis.__stopped');
    check('stop-all-stops-each', JSON.stringify([...calls].sort()) === JSON.stringify(['task_audit', 'task_design']), JSON.stringify(calls));
    check('pill-gone-after-stop-all', stopped === true, JSON.stringify(await page.evaluate(pill)));

    await say([{ type: 'result', subtype: 'success', result: 'stopped' }]);
    await sleep(300);
    await ask('where are the tests');
    const back = await until(page, () => {
      const p = document.querySelector('[data-slot="working-pill"]');
      return p && /1/.test(p.textContent) ? p.textContent.trim() : null;
    }, null, 5000);
    check('pill-returns-for-new-agent', /Working\s*1/.test(back || ''), back);
    await say(AGAIN_DONE);
    check('pill-gone-when-all-done', (await until(page, () => !document.querySelector('[data-slot="working-pill"]') || null, null, 3000)) === true, JSON.stringify(await page.evaluate(pill)));

    page.ws.close();
    main.ws.close();
  } finally {
    const exited = new Promise((r) => app.once('exit', r));
    app.kill();
    const stuck = setTimeout(() => app.kill('SIGKILL'), 3000);
    await exited;
    clearTimeout(stuck);
    fs.rmSync(base, { recursive: true, force: true, maxRetries: 5 });
  }

  console.log(`\ntab ${SHOTS.tab}`);
  console.log(failures.length ? `\n${failures.length} failed` : '\nall passed');
  process.exit(failures.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(2); });
