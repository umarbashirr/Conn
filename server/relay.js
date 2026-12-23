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

const SECRET = /^[0-9a-f]{64}$/;
const ROOM = /^[0-9a-f]{64}$/;
const FIRST_FRAME_MS = 5_000;
const ACCEPT_MS = 10_000;
const BEAT_MS = 30_000;
// One phone is linked at a time. The rest is room for one that is moving
// between networks while its old socket has yet to die.
const PHONES_PER_ROOM = 4;
const FULL_BYTES = 4_000_000;
const DRAINED_BYTES = 1_000_000;

const CLOSE = {
  replaced: [4000, 'replaced'],
  key: [4401, 'key'],
  away: [4404, 'away'],
  bad: [4400, 'bad frame'],
  busy: [4429, 'busy'],
};

const roomOf = (secret) => crypto.createHash('sha256').update(secret).digest('hex');

function same(a, b) {
  const digest = (v) => crypto.createHash('sha256').update(String(v ?? '')).digest();
  return crypto.timingSafeEqual(digest(a), digest(b));
}

// A code a socket may close with. The reserved ones only ever describe a
// close that had no code, and `ws` refuses to send them.
function sendable(code) {
  return (code >= 3000 && code <= 4999) || (code >= 1000 && code <= 1014 && ![1004, 1005, 1006].includes(code));
}

function shut(socket, [code, reason]) {
  if (socket.readyState === WebSocket.OPEN) socket.close(code, reason);
  else socket.terminate();
}

function createRelay({ key = '', maxRooms = 10_000 } = {}) {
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

  // The computer's sockets each say who they are in their first frame, never
  // in the address, where a proxy in front would log it.
  function first(socket, done) {
    const timer = setTimeout(() => shut(socket, CLOSE.bad), FIRST_FRAME_MS);
    socket.once('close', () => clearTimeout(timer));
    socket.once('message', (data, isBinary) => {
      clearTimeout(timer);
      let frame = null;
      try { frame = isBinary ? null : JSON.parse(data.toString()); } catch { /* refused below */ }
      if (!frame || typeof frame !== 'object' || typeof frame.secret !== 'string' || !SECRET.test(frame.secret)) {
        shut(socket, CLOSE.bad);
        return;
      }
      done(frame);
    });
  }

  function host(socket) {
    watch(socket);
    first(socket, (frame) => {
      if (frame.op !== 'host') return shut(socket, CLOSE.bad);
      if (key && !same(frame.key, key)) return shut(socket, CLOSE.key);
      const id = roomOf(frame.secret);
      let room = rooms.get(id);
      if (!room && rooms.size >= maxRooms) return shut(socket, CLOSE.busy);
      // A computer that slept comes back before its old socket is known dead.
      if (room) shut(room.host, CLOSE.replaced);
      else {
        room = { host: null, waiting: new Map(), linked: 0 };
        rooms.set(id, room);
      }
      room.host = socket;
      socket.on('close', () => {
        if (room.host !== socket) return;
        rooms.delete(id);
        for (const wait of room.waiting.values()) wait.drop();
      });
      socket.send(JSON.stringify({ op: 'ready' }));
      return undefined;
    });
  }

  function phone(socket, id) {
    watch(socket);
    const room = ROOM.test(id) ? rooms.get(id) : null;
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

  function accept(socket) {
    watch(socket);
    first(socket, (frame) => {
      const room = frame.op === 'accept' && rooms.get(roomOf(frame.secret));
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
    stop() {
      clearInterval(beat);
      for (const socket of sockets) socket.terminate();
      rooms.clear();
    },
  };
}

module.exports = { createRelay, same };
