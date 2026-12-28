/* The Session panel's Connectors are the ones the chat called. A hidden Conn,
   a real Claude CLI on the scripted API and three small MCP servers, of which
   the chat calls one, then another. Needs a built renderer: `npx vite build`.
     node scripts/session-connectors-live.mjs */
import fs from 'node:fs';
import path from 'node:path';
import { boot, stop, evaluate, click, type, shot } from '../.claude/skills/verify/drive.mjs';

const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const failures = [];
const check = (name, ok, detail) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${JSON.stringify(detail)}`);
  if (!ok) failures.push(name);
};
const SERVER = `
import readline from 'node:readline';
const reply = (id, result) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\\n');
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.method === 'initialize') reply(m.id, { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'stub', version: '1' } });
  else if (m.method === 'tools/list') reply(m.id, { tools: [{ name: 'ping', description: 'Says pong', inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: true } }] });
  else if (m.method === 'tools/call') reply(m.id, { content: [{ type: 'text', text: 'pong' }] });
  else if (m.id != null) reply(m.id, {});
});`;
const SHOWN = `[...document.querySelectorAll('[data-session-section=connectors] [data-connector]')].map((e) => e.dataset.connector + ':' + e.dataset.state)`;

const s = await boot({ claude: true });
try {
  const until = async (what, code, ms = 20000) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await evaluate(s, code)) return;
    await shot(s, '/tmp/verify-evidence/session-connectors-stuck.png');
    throw new Error(`timed out waiting for ${what}`);
  };
  const home = path.join(s.dir || s.session, 'home');
  const stub = path.join(home, 'stub-mcp.mjs');
  fs.writeFileSync(stub, SERVER);
  const file = path.join(home, '.claude.json');
  const doc = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  doc.mcpServers = Object.fromEntries(['alpha', 'beta', 'gamma'].map((n) => [n, { command: process.execPath, args: [stub] }]));
  fs.writeFileSync(file, JSON.stringify(doc));

  const send = async (text) => {
    await evaluate(s, `document.querySelector('#composer [contenteditable="true"]').focus()`);
    await type(s, text, { enter: true });
  };
  const said = (text) => `document.querySelector('#agent-root [role=log]')?.innerText.includes(${JSON.stringify(text)}) && !document.querySelector('[data-live-line]')`;
  const call = async (server, done) => {
    await send(`tool mcp__${server}__ping {} ;; say: ${done}`);
    for (const end = Date.now() + 20000; Date.now() < end; await sleep(150)) {
      if (await evaluate(s, `[...document.querySelectorAll('#agent-root button')].some((b) => /^Allow\\b/.test(b.innerText.trim()))`)) { await click(s, 'Allow'); break; }
      if (await evaluate(s, `[...document.querySelectorAll('#agent-root .is-assistant')].some((e) => e.innerText.includes(${JSON.stringify(done)}))`)) break;
    }
    await until(`the reply after ${server}`, `[...document.querySelectorAll('#agent-root .is-assistant')].some((e) => e.innerText.includes(${JSON.stringify(done)}))`);
    await sleep(400);
  };

  await send('say: Nothing used.');
  await until('the first reply', said('Nothing used.'));
  await evaluate(s, `(window.conn.catalog.refresh().then((c) => { window.__have = c.mcp.map((m) => m.name + ':' + m.status); }), 0)`);
  await until('the catalogue', 'Array.isArray(window.__have)');
  const have = await evaluate(s, 'window.__have');
  check('the folder has all three', ['alpha', 'beta', 'gamma'].every((n) => have.some((h) => h.startsWith(`${n}:`))), have);
  check('a chat that used none has no Connectors section', !(await evaluate(s, `!!document.querySelector('[data-session-section=connectors]')`)), await evaluate(s, SHOWN));

  await call('beta', 'Beta answered.');
  check('the one it called is the only one listed', JSON.stringify(await evaluate(s, SHOWN)) === '["beta:connected"]', await evaluate(s, SHOWN));
  await call('alpha', 'Alpha answered.');
  check('a second joins it', JSON.stringify(await evaluate(s, SHOWN)) === '["beta:connected","alpha:connected"]', await evaluate(s, SHOWN));
  await shot(s, '/tmp/verify-evidence/session-connectors.png');

  await evaluate(s, 'location.reload()');
  await sleep(500);
  await until('the chat after a reload', said('Alpha answered.'));
  await until('its connectors', `document.querySelectorAll('[data-session-section=connectors] [data-connector]').length > 0`, 5000);
  check('the same two after a reload', (await evaluate(s, SHOWN)).map((x) => x.split(':')[0]).join() === 'beta,alpha', await evaluate(s, SHOWN));

  await click(s, 'css=[data-session-section=connectors] button');
  await until('the Marketplace', `!!document.querySelector('[data-slot=marketplace-dialog]')`);
  check('Manage still opens every server', (await evaluate(s, `document.querySelector('[data-slot=marketplace-dialog]').innerText`)).includes('gamma'), 'gamma');
} finally {
  await stop(s);
}
console.log(failures.length ? `${failures.length} failure(s)` : 'session-connectors-live: all passed');
process.exit(failures.length ? 1 : 0);
