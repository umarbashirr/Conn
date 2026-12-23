// The phone link's live words: a streamed reply reaches the phone joined
// into a few frames, whole and in order with everything around it, and a
// phone that went away without closing is let go.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mock } from 'node:test';
import { connectPhone } from './lib/phone-client.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(root, 'package.json'));
const { startMobileGate } = require(join(root, 'src/main/mobile-gate.js'));
const { decodeTicket } = require(join(root, 'src/shared/phone-ticket.js'));

Object.assign(process.env, { CONN_MOBILE_HOST: '127.0.0.1', CONN_MOBILE_PORT: '0', CONN_MOBILE_TOKEN: 'words-token' });

// The gate's beat, fired by hand.
const beats = [];
const realInterval = globalThis.setInterval;
mock.method(globalThis, 'setInterval', (fn, ms, ...rest) => {
  if (ms !== 30_000) return realInterval(fn, ms, ...rest);
  beats.push(fn);
  return realInterval(() => {}, 1e9);
});

const gate = await startMobileGate({ focused: () => '/tmp/folder', knownProject: () => true });
const { url, token } = decodeTicket(gate.card().ticket);
const settle = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const live = (phone) => phone.frames.filter((f) => f.op === 'live').map((f) => f.payload);
const say = (chat, delta, more = {}) => gate.publish('agent:message', {
  chat, msg: { type: 'stream_event', parent_tool_use_id: null, ...more, event: { type: 'content_block_delta', index: 1, delta } },
});

try {
  const phone = connectPhone(url, token);
  await phone.waitFor((f) => f.of === 'auth');

  const text = 'The coupon field now checks the code before it applies. '.repeat(12);
  const pieces = text.match(/.{1,4}/gs);
  const first = { chat: 'c1', msg: { type: 'stream_event', event: { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'x' } } } };
  const before = JSON.stringify(first);
  for (const piece of pieces) say('c1', { type: 'text_delta', text: piece });
  gate.publish('agent:message', { chat: 'c1', msg: { type: 'stream_event', event: { type: 'content_block_stop', index: 1 } } });
  await phone.waitFor((f) => f.payload?.msg?.event?.type === 'content_block_stop');
  let heard = live(phone);
  assert.equal(heard.length, 2, `${pieces.length} words arrive as one frame, then the stop`);
  assert.equal(heard[0].msg.event.delta.text, text, 'no word is lost');
  assert.equal(heard[1].msg.event.type, 'content_block_stop', 'and the stop comes after them');

  // Two blocks, two chats and thoughts are never joined with each other.
  phone.frames.length = 0;
  say('c1', { type: 'thinking_delta', thinking: 'hm' });
  say('c1', { type: 'text_delta', text: 'a' });
  say('c2', { type: 'text_delta', text: 'b' });
  say('c2', { type: 'text_delta', text: 'c' }, { parent_tool_use_id: 'agent1' });
  say('c2', { type: 'text_delta', text: 'd' }, { parent_tool_use_id: 'agent1' });
  say('c2', { type: 'input_json_delta', partial_json: '{"file' });
  await phone.waitFor((f) => f.payload?.msg?.event?.delta?.text === 'cd');
  heard = live(phone).map((p) => [p.chat, p.msg.parent_tool_use_id, p.msg.event.delta.text ?? p.msg.event.delta.thinking]);
  assert.deepEqual(heard, [['c1', null, 'hm'], ['c1', null, 'a'], ['c2', null, 'b'], ['c2', 'agent1', 'cd']]);

  // What the window was sent is not changed by joining.
  gate.publish('agent:message', first);
  gate.publish('agent:message', first);
  await phone.waitFor((f) => f.payload?.msg?.event?.delta?.text === 'xx');
  assert.equal(JSON.stringify(first), before);

  // An answer to the phone also waits its turn, and ping gets one.
  phone.frames.length = 0;
  say('c1', { type: 'text_delta', text: 'last' });
  phone.send({ op: 'ping' });
  await phone.waitFor((f) => f.of === 'ping');
  assert.deepEqual(phone.frames.map((f) => f.of ?? f.payload.msg.event.delta.text), ['last', 'ping']);

  // Words for a phone that left are not kept for the next one.
  say('c1', { type: 'text_delta', text: 'secret' });
  const next = connectPhone(url, token);
  await next.waitFor((f) => f.of === 'auth');
  await settle(150);
  assert.equal(live(next).length, 0);

  // A phone that answers the beat stays; one that stopped answering goes.
  beats.at(-1)();
  await settle(100);
  beats.at(-1)();
  await settle(100);
  assert.equal(next.ws.readyState, next.ws.OPEN, 'a phone that answers is kept');
  assert.equal(gate.card().paired, true);
  next.ws._socket.pause();
  beats.at(-1)();
  await settle(100);
  beats.at(-1)();
  await settle(100);
  assert.equal(gate.card().paired, false, 'a silent phone is let go');
  next.ws.terminate();
} finally {
  gate.stop();
}
console.log('phone-words-check ok');
process.exit(0);
