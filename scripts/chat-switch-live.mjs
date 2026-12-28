/* Live proof that a teammate's chat leaves the screen when another chat is
   opened while it works, and that a teammate whose saved chat is gone opens on
   a chat that takes messages, in a hidden Conn with the real claude CLI on the
   local stand-in API.

     npx vite build && node scripts/chat-switch-live.mjs [--root <checkout>] */
import assert from 'node:assert/strict';
import path from 'node:path';
import { boot, stop, evaluate, click, type, shot } from '../.claude/skills/verify/drive.mjs';

const at = process.argv.indexOf('--root');
const s = await boot({ claude: true, ...(at > 0 && { root: path.resolve(process.argv[at + 1]) }) });
const js = (code) => evaluate(s, code, { awaitPromise: true });
const column = () => js(`document.querySelector('[data-chat-column]')?.innerText || ''`);
const until = async (what, test, ms = 30000) => {
  for (const end = Date.now() + ms; Date.now() < end;) {
    const got = await test();
    if (got) return got;
    await new Promise((r) => { setTimeout(r, 150); });
  }
  throw new Error(`timed out waiting for ${what}: ${(await column()).slice(-500)}`);
};
const add = async (name) => {
  const made = JSON.parse(await js(`window.conn.teammates.create({ name: '${name}', dir: ${JSON.stringify(s.project)}, provider: 'claude', model: 'opus' }).then((r) => JSON.stringify(r))`));
  assert.ok(made.teammate?.id, JSON.stringify(made));
  await until(`${name}'s row`, () => js(`!!document.querySelector('[data-teammate="${made.teammate.id}"]')`));
  return made.teammate.id;
};
const go = async (id) => {
  await click(s, `css=[data-teammate="${id}"]`);
  await until('the chat', () => js(`!!document.querySelector('[data-teammate-pill="${id}"]')`));
};
const ask = async (text) => {
  await js(`document.querySelector('#composer [contenteditable="true"]').focus()`);
  await type(s, text, { enter: true });
};
let failed = 0;
const say = (ok, line) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${line}`); if (!ok) failed += 1; };
try {
  const [mira, john] = [await add('Mira'), await add('John')];
  await go(mira);
  await ask('say: Mira here.');
  await until('her reply', async () => (await column()).includes('Mira here.') && !(await js(`!!document.querySelector('[data-teammate-at-work]')`)));
  await go(john);
  await ask('wait 25 ;; say: John is done.');
  await until('John at work', async () => (await column()).includes('John is done.') && js(`document.querySelector('[data-chat-column]').children.length > 1`));
  await new Promise((r) => { setTimeout(r, 1500); });
  for (let round = 1; round <= 2; round += 1) {
    await go(mira);
    await new Promise((r) => { setTimeout(r, 400); });
    say(!(await column()).includes('John is done.'), `Mira's chat shows only her messages, visit ${round}`);
    if (round === 1) await shot(s, `/tmp/verify-evidence/switch-${at > 0 ? 'before' : 'after'}.png`);
    await go(john);
    await new Promise((r) => { setTimeout(r, 400); });
    const text = await column();
    say(!text.includes('Mira here.') && text.split('John is done.').length === 2, `John's chat shows his message once, visit ${round}`);
  }

  // A new, empty chat in a project, opened while John is still at work.
  await js(`window.connChat.newChat(${JSON.stringify(s.project)})`);
  await until('the new chat', async () => (await column()).includes('What should change?'));
  await new Promise((r) => { setTimeout(r, 400); });
  const blank = await column();
  say(!blank.includes('John is done.') && !blank.includes('Mira here.'), 'a new chat opens empty');
  await shot(s, `/tmp/verify-evidence/new-chat-${at > 0 ? 'before' : 'after'}.png`);

  // The chat main remembers as the newest has no transcript any more.
  const gone = await add('Nora');
  await js(`window.conn.teammates.tag('0a0a0a0a-1111-4222-8333-444444444444', '${gone}', 'An old reply', ${JSON.stringify(s.project)}, Date.now())`);
  await js('window.connRail.refresh()');
  await until('the old reply in the list', () => js(`document.querySelector('[data-teammate="${gone}"]').innerText.includes('An old reply')`));
  await go(gone);
  await new Promise((r) => { setTimeout(r, 1500); });
  say(!(await column()).includes('could not open'), 'a teammate whose saved chat is gone opens without an error');
  await ask('say: Nora here.');
  await until('an answer from Nora', async () => /Nora here\.[^]*Nora here\.|could not reply/.test(await column()));
  await new Promise((r) => { setTimeout(r, 800); });
  say(!(await column()).includes('could not reply'), 'and answers the next message');

  // A caller that knows only the teammate.
  const bare = await add('Omar');
  await js(`window.connChat.open({ teammate: '${bare}' })`);
  await until("Omar's chat", () => js(`!!document.querySelector('[data-teammate-pill="${bare}"]')`));
  await new Promise((r) => { setTimeout(r, 1000); });
  say(!(await column()).includes('could not open'), 'a teammate with no chat yet opens on a new one');
} catch (e) {
  say(false, e.message);
} finally {
  await stop(s);
}
process.exit(failed ? 1 : 0);
