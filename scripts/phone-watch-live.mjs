// Live proof of what a phone off its screen is told, in two hidden Conns with
// the gate on loopback only. One runs the real claude CLI against the local
// stand-in API, for a card and a turn's end; the other the stand-in agent,
// which can run out of its plan:
//
//   npx vite build && node scripts/phone-watch-live.mjs
//
// A node client plays the phone. After `watch` it hears no chat's words, but
// it does hear that a card waits, that the turn ended, and that a chat out of
// its plan carried on.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { boot, stop, evaluate, say, type, click } from '../.claude/skills/verify/drive.mjs';
import { connectPhone } from './lib/phone-client.mjs';

const { decodeTicket } = createRequire(import.meta.url)('../src/shared/phone-ticket.js');
process.env.CONN_MOBILE_HOST = '127.0.0.1';
process.env.CONN_MOBILE_PORT = '0';

async function watching(options, run) {
  const s = await boot(options);
  let phone;
  try {
    const card = JSON.parse(await evaluate(s, 'window.conn.phone.card().then((c) => JSON.stringify(c))', { awaitPromise: true }));
    const { url, token } = decodeTicket(card.ticket);
    phone = connectPhone(url, token);
    await phone.waitFor((f) => f.op === 'ack' && f.of === 'auth');
    phone.send({ op: 'watch' });
    await phone.waitFor((f) => f.op === 'ack' && f.of === 'watch');
    let from = 0; // team frames older than this belong to an earlier step
    await run(s, async (what, test) => {
      const got = await phone.waitFor((f) => f.op === 'team' && phone.frames.indexOf(f) >= from && test(f.team), 20000)
        .catch(() => { throw new Error(`the phone was not told: ${what}`); });
      from = phone.frames.indexOf(got);
      console.log(`PASS ${what}`);
      return got.team;
    });
    assert.equal(phone.frames.filter((f) => f.op === 'live').length, 0, 'a watching phone was sent a chat\'s words');
  } finally {
    await phone?.close();
    await stop(s);
  }
}

await Promise.all([
  watching({ claude: true }, async (s, told) => {
    await evaluate(s, `document.querySelector('#composer [contenteditable="true"]').focus()`);
    await type(s, 'edit index.html: <h1>Your cart</h1> => <h1>Your basket</h1>', { enter: true });
    await told('a card waits', (t) => t.needs.length === 1);
    await click(s, 'Allow');
    await told('the card was answered on the computer', (t) => t.needs.length === 0);
    await told('the turn ended', (t) => t.done.length === 1);
  }),
  watching({}, async (s, told) => {
    const inMain = (code) => evaluate(s, code, { main: true });
    const emit = (m) => inMain(`globalThis.__agent.emit('message', ${JSON.stringify(m)})`);
    await say(s, 'Reading the cart page first.', { open: true, prompt: 'Fix the header' });
    await inMain('(globalThis.__agent.send = () => {}, 1)');
    await emit({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: 'five_hour', resetsAt: Math.floor(Date.now() / 1000) + 3600 } });
    await emit({ type: 'assistant', parent_tool_use_id: null, error: 'rate_limit', message: { role: 'assistant', content: [{ type: 'text', text: "You've hit your session limit" }] } });
    await emit({ type: 'result', subtype: 'success', is_error: true, duration_ms: 900, result: "You've hit your session limit" });
    await click(s, 'Carry on when it resets');
    await click(s, 'Carry on now');
    const { resumed } = await told('a chat out of its plan carried on', (t) => t.resumed.length === 1);
    assert.equal(resumed[0].title, 'Fix the header');
    assert.ok(resumed[0].chat, 'it names the chat to open');
  }),
]);
console.log('PASS no chat\'s words were sent while the phone watched');
