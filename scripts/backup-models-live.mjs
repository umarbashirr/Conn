/* Live proof that a backup model does not do finished work twice, in a hidden
   Conn with the real claude CLI on the local stand-in API. A teammate edits a
   note, then its model is overloaded until the CLI gives up. The backup takes
   over, and the edit was made once.

     npx vite build && node scripts/backup-models-live.mjs [--root <checkout>] */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { boot, stop, evaluate, click, type } from '../.claude/skills/verify/drive.mjs';

const at = process.argv.indexOf('--root');
const s = await boot({ claude: true, ...(at > 0 && { root: path.resolve(process.argv[at + 1]) }) });
const js = (code) => evaluate(s, code, { awaitPromise: true });
const until = async (what, test, ms = 60000) => {
  for (const end = Date.now() + ms; Date.now() < end;) {
    const got = await test();
    if (got) return got;
    await new Promise((r) => { setTimeout(r, 200); });
  }
  throw new Error(`timed out waiting for ${what}: ${(await js(`document.querySelector('[data-chat-column]')?.innerText || ''`)).slice(-600)}`);
};
const count = (text, of) => text.split(of).length - 1;
const own = path.join(s.home, 'Conn', 'mira');
fs.mkdirSync(own, { recursive: true });
const note = path.join(own, 'note.txt');
fs.writeFileSync(note, 'A nice day\n');
try {
  const made = JSON.parse(await js(`window.conn.teammates.create({ name: 'Mira', dir: ${JSON.stringify(own)}, mode: 'bypass', fullSetup: true, provider: 'claude', model: 'opus', models: [{ provider: 'claude', model: 'opus' }, { provider: 'claude', model: 'sonnet' }] }).then((r) => JSON.stringify(r))`));
  const id = made.teammate?.id;
  assert.ok(id, JSON.stringify(made));
  await until('the row', () => js(`!!document.querySelector('[data-teammate="${id}"]')`));
  await click(s, `css=[data-teammate="${id}"]`);
  await until('the chat', () => js(`!!document.querySelector('[data-teammate-pill="${id}"]')`));
  await js(`document.querySelector('#composer [contenteditable="true"]').focus()`);
  await type(s, `edit ${note}: A => A very ;; overloaded 4 ;; say: All done.`, { enter: true });
  const body = () => js('document.body.innerText');
  await until('the backup', async () => (await body()).includes('answers instead'), 60000);
  await until('its turn to end', async () => js(`!document.querySelector('#composer button[aria-label="Stop"], #composer button[title="Stop"]')`));
  await new Promise((r) => { setTimeout(r, 3000); });
  const edits = count(fs.readFileSync(note, 'utf8'), 'very');
  const asked = (await body()).includes('Carry on from where it stopped');
  console.log(`the edit was made ${edits} time(s); the backup was ${asked ? 'asked to carry on' : 'sent the message again'}`);
  assert.equal(edits, 1, 'the finished step ran twice, or not at all');
  assert.ok(asked);
  console.log('PASS the backup goes on from where the first model stopped');
} finally {
  await stop(s);
}
