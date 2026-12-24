// Live proof of what the phone may not do, in the real app with the local
// Claude stand-in answering. It boots its own hidden Conn and stops it:
//
//   node scripts/phone-limits-live.mjs [--root <checkout>] [--shots <folder>]
//
// Every chat starts in Full bypass here, as for a person who chose that in
// Settings. A command that needs a card in Auto is asked for from the phone,
// in a chat of the phone's own and in one the computer started, and must put
// up its card. The card is then answered with another command in its place,
// which must be refused, and a question is answered for real.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { connectPhone } from './lib/phone-client.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const { decodeTicket } = require('../src/shared/phone-ticket.js');
const option = (name) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : null);
const app = option('--root') || root;
const shots = option('--shots');

const driver = path.join(root, '.claude/skills/verify/drive.mjs');
const env = { ...process.env, CONN_MOBILE_HOST: '127.0.0.1', CONN_MOBILE_PORT: '0' };
const boot = execFileSync(process.execPath, [driver, 'boot', '--claude', '--root', app], { encoding: 'utf8', env });
const session = /^session (.+)$/m.exec(boot)[1];
const drive = (...args) => execFileSync(process.execPath, [driver, ...args, '--session', session], { encoding: 'utf8' }).trim();
const js = (code) => JSON.parse(drive('js', `Promise.resolve(${code}).then((v) => JSON.stringify(v ?? null))`));
const until = async (what, test, ms = 20000) => {
  for (const end = Date.now() + ms; Date.now() < end;) {
    const got = await test();
    if (got) return got;
    await new Promise((r) => { setTimeout(r, 200); });
  }
  throw new Error(`timed out waiting for ${what}`);
};

let phone;
try {
  js("window.conn.settings.set({ agent: { mode: 'bypass' } })");
  const { url, token, project } = decodeTicket(js('window.conn.phone.card()').ticket);
  const flag = path.join(project, 'made-by-phone');
  phone = connectPhone(url, token);
  await phone.waitFor((f) => f.op === 'ack' && f.of === 'auth');
  let n = 0;
  const say = async (frame) => {
    n += 1;
    phone.send({ op: 'send', project, nonce: `n${n}`, ...frame });
    return phone.waitFor((f) => f.of === 'send' && f.nonce === `n${n}`, 30000);
  };
  const card = (test) => phone.waitFor((f) => f.op === 'live' && f.channel === 'agent:permission' && test(f.payload), 30000).then((f) => f.payload);
  const decide = async (chat, id, more) => {
    phone.send({ op: 'decide', chat, id, ...more });
    return phone.waitFor((f) => f.of === 'decide' && f.id === id && !f.seen, 10000).then((f) => { const got = { ...f }; f.seen = true; return got; });
  };
  const told = (chat) => phone.frames.some((f) => f.op === 'live' && f.payload.chat === chat && JSON.stringify(f.payload.msg || '').includes('Full bypass'));
  const risky = (name) => `bash: truncate -s 0 ${flag}-${name}`;

  // A chat the phone starts, naming no mode.
  assert.equal((await say({ chat: 'phone-1', text: risky('one') })).ok, true);
  const first = await card((p) => p.tool === 'Bash' && p.input.command.includes('-one')).catch(() => null);
  assert.ok(first, 'the phone started a chat that runs a risky command with no card');
  assert.equal(fs.existsSync(`${flag}-one`), false);
  assert.ok(told('phone-1'), 'the phone is told why');
  console.log('PASS a chat the phone starts is not in Full bypass, though that is the default');

  // The card, answered with a command of the phone's own.
  const swapped = await decide('phone-1', first.id, { decision: 'allow', input: { command: `touch ${flag}-swapped` } });
  assert.match(swapped.error || '', /question/, `the swapped command was taken: ${JSON.stringify(swapped)}`);
  assert.equal((await decide('phone-1', first.id, { decision: 'allow' })).ok, true);
  await until('the allowed command', () => fs.existsSync(`${flag}-one`));
  assert.equal(fs.existsSync(`${flag}-swapped`), false);
  console.log('PASS a card runs the command it showed, never one the phone sends');

  const question = { question: 'Which size?', header: 'Size', multiSelect: false, options: [{ label: 'Small', description: '' }, { label: 'Large', description: '' }] };
  await phone.waitFor((f) => f.payload?.chat && f.payload.msg?.type === 'result', 20000);
  assert.equal((await say({ chat: 'phone-1', text: `tool AskUserQuestion ${JSON.stringify({ questions: [question] })}` })).ok, true);
  const ask = await card((p) => p.tool === 'AskUserQuestion');
  assert.equal((await decide('phone-1', ask.id, { decision: 'allow', input: { ...ask.input, answers: { 'Which size?': 'Large' } } })).ok, true);
  await phone.waitFor((f) => f.payload?.msg?.type === 'user' && JSON.stringify(f.payload.msg).includes('Large'), 20000);
  console.log('PASS a question is still answered from the phone');

  // A chat the computer started, in Full bypass, that the phone goes on with.
  drive('click', 'css=.composer-input, [contenteditable=true], textarea');
  drive('type', 'say: Hello from the desk', '--enter');
  const list = async () => {
    n += 1;
    phone.send({ op: 'projects', nonce: `p${n}` });
    const { folders } = await phone.waitFor((f) => f.nonce === `p${n}`);
    return folders.flatMap((f) => f.chats).find((c) => /Hello from the desk/.test(c.title) && c.state === 'idle');
  };
  const desk = await until('the chat in the phone\'s list', list);
  const name = `h:claude:${desk.id}`;
  if (shots) drive('shot', '--out', path.join(shots, 'before-phone.png'));
  assert.equal((await say({ chat: name, session: desk.id, text: risky('two') })).ok, true);
  const second = await card((p) => p.tool === 'Bash' && p.input.command.includes('-two')).catch(() => null);
  assert.ok(second, 'the phone ran a risky command with no card in a chat in Full bypass');
  assert.equal(fs.existsSync(`${flag}-two`), false);
  assert.ok(told(name), 'the phone is told why');
  if (shots) drive('shot', '--out', path.join(shots, 'after-phone.png'));
  await until('the window to show Auto', () => js("[...document.querySelectorAll('button')].some((b) => b.innerText.trim().startsWith('Auto'))"));
  assert.equal((await decide(name, second.id, { decision: 'deny' })).ok, true);
  console.log('PASS a chat in Full bypass goes on in Auto for the phone, and the window shows it');
} finally {
  phone?.ws.close();
  drive('stop');
}
process.exit(0);
