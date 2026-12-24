/* The Conn server on Cloudflare. It answers what index.js answers.

   Each computer's room is a Durable Object of its own, found by the room's
   address, so there is no limit on rooms and no one process to outgrow. The
   object sleeps while its sockets are quiet: whatever it has to know about a
   socket is attached to that socket, and nothing is written to storage or
   logged. See relay.js for how a room works. */
import { DurableObject } from 'cloudflare:workers';
import connectLib from './connect.js';
import wire from './wire.js';

const { createConnect, fromEnv } = connectLib;
const { MAX_FRAME, MAX_BODY, FIRST_FRAME_MS, ACCEPT_MS, PHONES_PER_ROOM, SOCKET, TOKEN, CLOSE, roomOf, same, sendable, firstFrame } = wire;

const OPEN = 1;

const json = (status, body) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
});

async function readJson(request) {
  if (Number(request.headers.get('content-length')) > MAX_BODY) throw new Error('too long');
  const parts = [];
  let size = 0;
  for await (const part of request.body ?? []) {
    size += part.length;
    if (size > MAX_BODY) throw new Error('too long');
    parts.push(part);
  }
  return JSON.parse(await new Blob(parts).text());
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (request.method === 'GET' && pathname === '/health') return json(200, { ok: true });
    const who = request.headers.get('cf-connecting-ip') || '';

    const socket = pathname.match(SOCKET);
    if (socket && request.headers.get('upgrade')?.toLowerCase() === 'websocket') {
      // The computer is not a web page, and a browser always names the page's origin.
      if (socket[1] !== 'phone' && /^https?:/i.test(request.headers.get('origin') || '')) return json(403, { error: 'origin' });
      if (!(await env.DIALS.limit({ key: who })).success) return json(429, { error: 'slow_down' });
      return env.ROOMS.get(env.ROOMS.idFromName(socket[2])).fetch(request);
    }

    const token = request.method === 'POST' && pathname.match(TOKEN);
    if (!token && !(request.method === 'GET' && pathname === '/v1/connect')) return json(404, { error: 'not_found' });
    if (!(await env.TOKENS.limit({ key: who })).success) return json(429, { error: 'slow_down' });
    const key = env.CONN_SERVER_KEY?.trim();
    if (key && !same(request.headers.get('x-conn-key'), key)) return json(401, { error: 'key' });
    const connect = createConnect({ clients: fromEnv(env) });
    if (!token) return json(200, { providers: connect.offers() });
    let body;
    try { body = await readJson(request); } catch { return json(400, { error: 'invalid_request' }); }
    const answer = await connect.token(token[1], body);
    return json(answer.status, answer.body);
  },
};

/* What is attached to a socket: `is` says what it is now, `id` is the ticket
   of the phone it is or is for.
     new      the computer's, before its first frame; `wants` host or accept
     host     the computer's control socket
     waiting  a phone the computer has been told about
     phone    a phone that is linked, and `desk` the computer's end of it
     done     let go; its close is nobody's news */
export class Room extends DurableObject {
  fetch(request) {
    const [, wants, room] = new URL(request.url).pathname.match(SOCKET);
    const { 0: client, 1: socket } = new WebSocketPair();
    this.ctx.acceptWebSocket(socket);
    if (wants === 'phone') this.phone(socket);
    else {
      socket.serializeAttachment({ is: 'new', wants, room });
      setTimeout(() => { if (this.of(socket).is === 'new') this.shut(socket, CLOSE.bad); }, FIRST_FRAME_MS);
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  of(socket) {
    return socket.deserializeAttachment() ?? { is: 'done' };
  }

  find(is, id) {
    return this.ctx.getWebSockets().filter((s) => {
      const at = this.of(s);
      return s.readyState === OPEN && at.is === is && (id === undefined || at.id === id);
    });
  }

  shut(socket, [code, reason]) {
    socket.serializeAttachment({ is: 'done' });
    try { socket.close(code, reason); } catch { /* it was gone already */ }
  }

  phone(socket) {
    const [host] = this.find('host');
    if (!host) return this.shut(socket, CLOSE.away);
    if (this.find('waiting').length + this.find('phone').length >= PHONES_PER_ROOM) return this.shut(socket, CLOSE.busy);
    const id = crypto.randomUUID();
    socket.serializeAttachment({ is: 'waiting', id });
    setTimeout(() => { if (this.of(socket).is === 'waiting') this.shut(socket, CLOSE.away); }, ACCEPT_MS);
    host.send(JSON.stringify({ op: 'phone', id }));
    return undefined;
  }

  hello(socket, { wants, room }, data) {
    const frame = typeof data === 'string' ? firstFrame(data) : null;
    if (!frame || frame.op !== wants || roomOf(frame.secret) !== room) return this.shut(socket, CLOSE.bad);
    if (wants === 'host') {
      const key = this.env.CONN_SERVER_KEY?.trim();
      if (key && !same(frame.key, key)) return this.shut(socket, CLOSE.key);
      // A computer that slept comes back before its old socket is known dead.
      for (const old of this.find('host')) this.shut(old, CLOSE.replaced);
      socket.serializeAttachment({ is: 'host' });
      socket.send(JSON.stringify({ op: 'ready' }));
      return undefined;
    }
    const [phone] = typeof frame.id === 'string' ? this.find('waiting', frame.id) : [];
    if (!phone) return this.shut(socket, CLOSE.away);
    phone.serializeAttachment({ is: 'phone', id: frame.id });
    socket.serializeAttachment({ is: 'desk', id: frame.id });
    socket.send(JSON.stringify({ op: 'ok' }));
    return undefined;
  }

  webSocketMessage(socket, data) {
    const at = this.of(socket);
    if (at.is === 'new') return this.hello(socket, at, data);
    // The phone speaks only once it has the computer's hello.
    if (at.is === 'waiting') return this.shut(socket, CLOSE.bad);
    if (at.is !== 'phone' && at.is !== 'desk') return undefined;
    if ((data.length ?? data.byteLength) > MAX_FRAME) return this.gone(socket, 1009, 'too long');
    const [other] = this.find(at.is === 'phone' ? 'desk' : 'phone', at.id);
    other?.send(data);
    return undefined;
  }

  webSocketClose(socket, code, reason) {
    this.gone(socket, code, reason);
  }

  webSocketError(socket) {
    this.gone(socket, 1011, '');
  }

  // One end is gone, and what hung on it goes too.
  gone(socket, code, reason) {
    const at = this.of(socket);
    const say = sendable(code) ? [code, reason] : [1001, ''];
    this.shut(socket, say);
    if (at.is === 'host') for (const phone of this.find('waiting')) this.shut(phone, CLOSE.away);
    if (at.is === 'phone' || at.is === 'desk') {
      for (const other of this.find(at.is === 'phone' ? 'desk' : 'phone', at.id)) this.shut(other, say);
    }
  }
}
