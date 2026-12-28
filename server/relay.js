'use strict';

/* Carries a paired phone's link to a computer it cannot reach directly.

   The computer keeps one control socket open here and names its room with a
   secret; the room's address is the secret's hash. A phone that dials the
   address is announced on the control socket, the computer opens a second
   socket for it, and from then on frames pass between the two untouched.

   Everything after the hello is sealed with a key only the phone and the
   computer have (src/shared/phone-seal.js), so there is nothing here to read:
   no chat, no name, no token. Rooms live in memory and nothing is logged. */

const crypto = require('crypto');
const { WebSocket } = require('ws');
const { FIRST_FRAME_MS, ACCEPT_MS, PHONES_PER_ROOM, MAX_ROOMS, HOOK_MS, HOOKS_AT_ONCE, hookFrame, CLOSE, roomOf, same, sendable, firstFrame } = require('./wire');

const BEAT_MS = 30_000;
const FULL_BYTES = 4_000_000;
const DRAINED_BYTES = 1_000_000;

function shut(socket, [code, reason]) {
  if (socket.readyState === WebSocket.OPEN) socket.close(code, reason);
  else socket.terminate();
}

function createRelay({ key = '', maxRooms = MAX_ROOMS } = {}) {
  const rooms = new Map();
  const sockets = new Set();

  const beat = setInterval(() => {
    for (const socket of sockets) {
      if (!socket.alive) {
        socket.terminate();
        continue;
      }
      socket.alive = false;
      socket.ping();
    }
  }, BEAT_MS);
  beat.unref();

  function watch(socket) {
    socket.alive = true;
    sockets.add(socket);
    socket.on('pong', () => { socket.alive = true; });
    socket.on('error', () => {});
    socket.on('close', () => sockets.delete(socket));
  }

  // The computer's sockets each prove who they are in their first frame, never
  // in the address, where a proxy in front would log it.
  function first(socket, id, done) {
    const timer = setTimeout(() => shut(socket, CLOSE.bad), FIRST_FRAME_MS);
    socket.once('close', () => clearTimeout(timer));
    socket.once('message', (data, isBinary) => {
      clearTimeout(timer);
      const frame = isBinary ? null : firstFrame(data.toString());
      // The room in the address is the one the secret owns.
      if (!frame || roomOf(frame.secret) !== id) {
        shut(socket, CLOSE.bad);
        return;
      }
      done(frame);
    });
  }

  function host(socket, id) {
    watch(socket);
    first(socket, id, (frame) => {
      if (frame.op !== 'host') return shut(socket, CLOSE.bad);
      if (key && !same(frame.key, key)) return shut(socket, CLOSE.key);
      let room = rooms.get(id);
      if (!room && rooms.size >= maxRooms) return shut(socket, CLOSE.busy);
      // A computer that slept comes back before its old socket is known dead.
      if (room) shut(room.host, CLOSE.replaced);
      else {
        room = { host: null, waiting: new Map(), hooks: new Map(), linked: 0 };
        rooms.set(id, room);
      }
      room.host = socket;
      socket.on('close', () => {
        if (room.host !== socket) return;
        rooms.delete(id);
        for (const wait of room.waiting.values()) wait.drop();
        for (const answer of room.hooks.values()) answer(503);
      });
      socket.on('message', (data) => {
        let word = null;
        try { word = JSON.parse(data.toString()); } catch { return; }
        if (word?.op === 'hooked') room.hooks.get(word.id)?.(word.status);
      });
      socket.send(JSON.stringify({ op: 'ready' }));
      return undefined;
    });
  }

  function phone(socket, id) {
    watch(socket);
    const room = rooms.get(id);
    if (!room) return shut(socket, CLOSE.away);
    if (room.waiting.size + room.linked >= PHONES_PER_ROOM) return shut(socket, CLOSE.busy);
    const ticket = crypto.randomBytes(16).toString('hex');
    const timer = setTimeout(() => drop(), ACCEPT_MS);
    function forget() {
      clearTimeout(timer);
      room.waiting.delete(ticket);
    }
    function drop() {
      forget();
      shut(socket, CLOSE.away);
    }
    // The phone speaks only once it has the computer's hello.
    const early = () => { forget(); shut(socket, CLOSE.bad); };
    socket.once('message', early);
    socket.once('close', forget);
    room.waiting.set(ticket, {
      drop,
      take() {
        forget();
        socket.off('message', early);
        socket.off('close', forget);
        return socket;
      },
    });
    room.host.send(JSON.stringify({ op: 'phone', id: ticket }));
    return undefined;
  }

  // An event for the computer of a room, and what the computer said to it. It
  // is held here only until then.
  function hook(id, token, header, body) {
    const room = rooms.get(id);
    if (!room) return Promise.resolve(503);
    if (room.hooks.size >= HOOKS_AT_ONCE) return Promise.resolve(429);
    const ticket = crypto.randomBytes(16).toString('hex');
    return new Promise((resolve) => {
      const answer = (status) => { clearTimeout(timer); room.hooks.delete(ticket); resolve(status); };
      const timer = setTimeout(answer, HOOK_MS, 503);
      room.hooks.set(ticket, answer);
      room.host.send(hookFrame(ticket, token, header, body));
    });
  }

  function accept(socket, id) {
    watch(socket);
    first(socket, id, (frame) => {
      const room = frame.op === 'accept' && rooms.get(id);
      const wait = room && typeof frame.id === 'string' && room.waiting.get(frame.id);
      if (!wait) return shut(socket, CLOSE.away);
      const other = wait.take();
      room.linked += 1;
      socket.once('close', () => { room.linked -= 1; });
      join(socket, other);
      join(other, socket);
      socket.send(JSON.stringify({ op: 'ok' }));
      return undefined;
    });
  }

  function join(from, to) {
    from.on('message', (data, isBinary) => {
      if (to.readyState !== WebSocket.OPEN) return;
      to.send(data, { binary: isBinary }, () => {
        if (from.isPaused && to.bufferedAmount < DRAINED_BYTES) from.resume();
      });
      // A side that reads slowly holds the other back, rather than its
      // frames piling up here.
      if (to.bufferedAmount > FULL_BYTES) from.pause();
    });
    from.on('close', (code, reason) => {
      if (to.isPaused) to.resume();
      if (sendable(code)) shut(to, [code, reason.toString()]);
      else to.terminate();
    });
  }

  return {
    host,
    phone,
    accept,
    hook,
    stop() {
      clearInterval(beat);
      for (const socket of sockets) socket.terminate();
      rooms.clear();
    },
  };
}

module.exports = { createRelay };
