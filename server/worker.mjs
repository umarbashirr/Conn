/* The Conn server on Cloudflare. It answers what index.js answers.

   Each computer's room is a Durable Object of its own, found by the room's
   address. The object sleeps while its sockets are quiet: whatever it has to
   know about a socket is attached to that socket. Places counts what is open
   across rooms. Nothing about who connects is logged. See relay.js for how a
   room works. */
import { DurableObject } from 'cloudflare:workers';
import { Buffer } from 'node:buffer';
import connectLib from './connect.js';
import wire from './wire.js';

const { createConnect, fromEnv } = connectLib;
const { MAX_FRAME, MAX_BODY, FIRST_FRAME_MS, ACCEPT_MS, PHONES_PER_ROOM, MAX_ROOMS, SOCKETS_PER_ADDRESS, SOCKET, TOKEN, HOOK, MAX_HOOK, HOOK_MS, HOOKS_AT_ONCE, hookAnswer, hookFrame, CLOSE, NO_KEY, keyOf, placeOf, roomOf, same, sendable, firstFrame } = wire;

const OPEN = 1;
const PLACE = 'x-conn-place';
const ASKED_AT_ONCE = 50;

// Said once by each copy of the Worker, with its first request: `wrangler tail`
// shows only what is logged while one is answered.
let warned = false;
function warnOnce(env) {
  if (!warned && !keyOf(env)) console.warn(NO_KEY);
  warned = true;
}

const json = (status, body) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
});

const readJson = async (request) => JSON.parse((await readBody(request, MAX_BODY)).toString('utf8'));

async function readBody(request, most) {
  if (Number(request.headers.get('content-length')) > most) throw new Error('too long');
  const parts = [];
  let size = 0;
  for await (const part of request.body ?? []) {
    size += part.length;
    if (size > most) throw new Error('too long');
    parts.push(part);
  }
  return Buffer.concat(parts);
}

export default {
  async fetch(request, env) {
    warnOnce(env);
    const { pathname } = new URL(request.url);
    if (request.method === 'GET' && pathname === '/health') return json(200, { ok: true });
    const who = placeOf(request.headers.get('cf-connecting-ip') || '');

    const socket = pathname.match(SOCKET);
    if (socket && request.headers.get('upgrade')?.toLowerCase() === 'websocket') {
      // The computer is not a web page, and a browser always names the page's origin.
      if (socket[1] !== 'phone' && /^https?:/i.test(request.headers.get('origin') || '')) return json(403, { error: 'origin' });
      if (!(await env.DIALS.limit({ key: who })).success) return json(429, { error: 'slow_down' });
      const holder = env.PLACES.idFromName(who);
      const place = `${holder}/${crypto.randomUUID()}`;
      if (!(await env.PLACES.get(holder).take(place, socket[2], SOCKETS_PER_ADDRESS))) return json(429, { error: 'slow_down' });
      const inside = new Request(request);
      inside.headers.set(PLACE, place);
      return env.ROOMS.get(env.ROOMS.idFromName(socket[2])).fetch(inside);
    }

    const hook = request.method === 'POST' && pathname.match(HOOK);
    if (hook) {
      if (!(await env.DIALS.limit({ key: `hook ${who}` })).success) return json(429, { error: 'slow_down' });
      let sent;
      try { sent = await readBody(request, MAX_HOOK); } catch { return json(413, { error: 'too_long' }); }
      const frame = hookFrame(crypto.randomUUID(), hook[2], (name) => request.headers.get(name), sent);
      return json(...hookAnswer(await env.ROOMS.get(env.ROOMS.idFromName(hook[1])).hook(frame)));
    }

    const token = request.method === 'POST' && pathname.match(TOKEN);
    if (!token && !(request.method === 'GET' && pathname === '/v1/connect')) return json(404, { error: 'not_found' });
    if (!(await env.TOKENS.limit({ key: who })).success) return json(429, { error: 'slow_down' });
    const key = keyOf(env);
    if (key && !same(request.headers.get('x-conn-key'), key)) return json(401, { error: 'key' });
    const connect = createConnect({ clients: fromEnv(env) });
    if (!token) return json(200, { providers: connect.offers() });
    let body;
    try { body = await readJson(request); } catch { return json(400, { error: 'invalid_request' }); }
    const answer = await connect.token(token[1], body);
    return json(answer.status, answer.body);
  },
};

/* So many of a thing at once, which no one Room can see: the sockets of each
   address, in an object for that address, and the rooms, in one called rooms.
   What is held is in storage, since an object that slept would forget it. Each
   entry names the Room it is in. A Room gives its places back, but one that was
   cut off cannot, so a full list asks the Rooms which are still open. */
export class Places extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => { this.held = await ctx.storage.list(); });
  }

  async take(place, room, most) {
    const full = () => !this.held.has(place) && this.held.size >= most;
    if (full()) await (this.asking ??= this.ask().finally(() => { this.asking = null; }));
    if (full()) return false;
    this.held.set(place, room);
    await this.ctx.storage.put(place, room);
    return true;
  }

  async give(place) {
    this.held.delete(place);
    await this.ctx.storage.delete(place);
  }

  // The ones longest unasked. Those still open go to the back of the line.
  async ask() {
    const { ROOMS } = this.env;
    await Promise.all([...this.held].slice(0, ASKED_AT_ONCE).map(async ([place, room]) => {
      if (!(await ROOMS.get(ROOMS.idFromName(room)).holds(place))) await this.give(place);
      else if (this.held.delete(place)) this.held.set(place, room);
    }));
  }
}

/* What is attached to a socket: `is` says what it is now, `id` is the ticket
   of the phone it is or is for.
     new      the computer's, before its first frame; `wants` host or accept
     asking   the computer's, while Places is asked if there is room for it
     host     the computer's control socket; `id` is the room
     waiting  a phone the computer has been told about
     phone    a phone that is linked, and `desk` the computer's end of it
     done     let go; its close is nobody's news
   Its tag is its place among its address's sockets. */
export class Room extends DurableObject {
  fetch(request) {
    const [, wants, room] = new URL(request.url).pathname.match(SOCKET);
    const { 0: client, 1: socket } = new WebSocketPair();
    this.ctx.acceptWebSocket(socket, [request.headers.get(PLACE)]);
    if (wants === 'phone') this.phone(socket);
    else {
      socket.serializeAttachment({ is: 'new', wants, room });
      setTimeout(() => { if (this.of(socket).is === 'new') this.shut(socket, CLOSE.bad); }, FIRST_FRAME_MS);
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  /* An event for this room's computer, and what the computer said to it. It is
     held here only until then; the open request keeps the object awake. */
  async hook(frame) {
    const [host] = this.find('host');
    if (!host) return 503;
    this.hooks ??= new Map();
    if (this.hooks.size >= HOOKS_AT_ONCE) return 429;
    const { id } = JSON.parse(frame);
    return new Promise((resolve) => {
      const answer = (status) => { clearTimeout(timer); this.hooks.delete(id); resolve(status); };
      const timer = setTimeout(answer, HOOK_MS, 503);
      this.hooks.set(id, answer);
      host.send(frame);
    });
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

  // Whether a place in Places is still taken by something here.
  holds(place) {
    return this.find('host', place).length > 0 || this.ctx.getWebSockets(place).some((s) => s.readyState === OPEN);
  }

  // One that is not given back is found out when the list is full.
  give(holder, place) {
    return this.env.PLACES.get(holder).give(place).catch(() => {});
  }

  get rooms() {
    return this.env.PLACES.idFromName('rooms');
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

  async hello(socket, { wants, room }, data) {
    const frame = typeof data === 'string' ? firstFrame(data) : null;
    if (!frame || frame.op !== wants || roomOf(frame.secret) !== room) return this.shut(socket, CLOSE.bad);
    if (wants === 'host') {
      const key = keyOf(this.env);
      if (key && !same(frame.key, key)) return this.shut(socket, CLOSE.key);
      socket.serializeAttachment({ is: 'asking' });
      const taken = await this.env.PLACES.get(this.rooms).take(room, room, MAX_ROOMS).catch(() => false);
      if (!taken) return this.shut(socket, CLOSE.busy);
      if (this.of(socket).is !== 'asking') {
        // It left meanwhile.
        if (!this.find('host').length) await this.give(this.rooms, room);
        return undefined;
      }
      // A computer that slept comes back before its old socket is known dead.
      for (const old of this.find('host')) this.shut(old, CLOSE.replaced);
      socket.serializeAttachment({ is: 'host', id: room });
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
    if (at.is === 'host') {
      let word = null;
      try { word = JSON.parse(data); } catch { return undefined; }
      if (word?.op === 'hooked') this.hooks?.get(word.id)?.(word.status);
      return undefined;
    }
    if (at.is !== 'phone' && at.is !== 'desk') return undefined;
    if ((data.length ?? data.byteLength) > MAX_FRAME) return this.gone(socket, 1009, 'too long');
    const [other] = this.find(at.is === 'phone' ? 'desk' : 'phone', at.id);
    other?.send(data);
    return undefined;
  }

  webSocketClose(socket, code, reason) {
    return this.gone(socket, code, reason);
  }

  webSocketError(socket) {
    return this.gone(socket, 1011, '');
  }

  // One end is gone, and what hung on it goes too.
  async gone(socket, code, reason) {
    const at = this.of(socket);
    const say = sendable(code) ? [code, reason] : [1001, ''];
    this.shut(socket, say);
    if (at.is === 'host') for (const phone of this.find('waiting')) this.shut(phone, CLOSE.away);
    if (at.is === 'phone' || at.is === 'desk') {
      for (const other of this.find(at.is === 'phone' ? 'desk' : 'phone', at.id)) this.shut(other, say);
    }
    const [place] = this.ctx.getTags(socket);
    await this.give(this.env.PLACES.idFromString(place.split('/')[0]), place);
    if (at.is === 'host' && !this.find('host').length) await this.give(this.rooms, at.id);
  }
}
