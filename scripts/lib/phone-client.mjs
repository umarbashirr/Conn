// A node client that plays the phone on the sealed link (protocol v2), for
// checks and repros. It keeps every wire frame both ways in `wire`, so a
// check can look at exactly what crossed the socket.
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const require = createRequire(join(root, 'package.json'));
const { WebSocket } = require('ws');
const seal = require(join(root, 'src/shared/phone-seal.js'));

export { seal };

export function connectPhone(url, token, { auth = true, onFrame = () => {} } = {}) {
  const ws = new WebSocket(url);
  const frames = [];
  const wire = [];
  const waiters = new Set();
  let link = null;
  let hello = null;
  const closed = new Promise((resolve) => {
    ws.on('close', (code, reason) => resolve({ code, reason: reason.toString() }));
  });
  ws.on('error', () => {});

  function heard(frame) {
    frames.push(frame);
    onFrame(frame);
    for (const waiter of waiters) waiter();
  }

  ws.on('message', (data) => {
    const text = data.toString();
    wire.push({ from: 'desktop', text });
    let outer;
    try {
      outer = JSON.parse(text);
    } catch {
      return;
    }
    // Clear frames are the hello and a reject; the rest must open.
    if (!seal.isSealed(outer)) {
      if (outer.op === 'hello' && !hello) {
        hello = outer;
        if (auth) {
          const answer = seal.answerHello(token, outer);
          link = answer.link;
          sendRaw(JSON.stringify(answer.auth));
        }
      }
      heard(outer);
      return;
    }
    const frame = link && link.open(outer);
    if (!frame) {
      ws.close();
      return;
    }
    heard(frame);
  });

  function sendRaw(text) {
    wire.push({ from: 'phone', text });
    ws.send(text);
  }

  return {
    ws,
    frames,
    wire,
    closed,
    get hello() { return hello; },
    get link() { return link; },
    send(frame) {
      sendRaw(JSON.stringify(link.seal(frame)));
    },
    sendRaw,
    waitFor(test, ms = 5000) {
      const found = frames.find(test);
      if (found) return Promise.resolve(found);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          waiters.delete(check);
          reject(new Error(`no matching frame in ${ms} ms; heard ${frames.map((f) => f.op).join(', ')}`));
        }, ms);
        function check() {
          const hit = frames.find(test);
          if (!hit) return;
          clearTimeout(timer);
          waiters.delete(check);
          resolve(hit);
        }
        waiters.add(check);
      });
    },
    close() {
      ws.close();
      return closed;
    },
  };
}

// The same client behind the `ws` socket's own surface, for checks written
// against a plain socket: 'message' carries each opened frame as JSON text
// and send() seals the text it is given. It authenticates on its own.
export class SealedSocket extends EventEmitter {
  constructor(url, token) {
    super();
    this.phone = connectPhone(url, token, {
      onFrame: (frame) => this.emit('message', Buffer.from(JSON.stringify(frame))),
    });
    for (const name of ['open', 'close', 'error']) {
      this.phone.ws.on(name, (...args) => this.emit(name, ...args));
    }
  }

  send(text) {
    this.phone.sendRaw(JSON.stringify(this.phone.link.sealText(text)));
  }

  close() {
    this.phone.ws.close();
  }
}
