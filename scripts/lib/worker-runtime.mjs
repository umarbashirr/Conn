// Enough of Cloudflare's runtime to run server/worker.mjs in Node: Durable
// Objects that keep their storage, and sockets that carry an attachment and
// tags. A stand-in for checks; `wrangler dev` runs the real one.
import { createHash } from 'node:crypto';
import { registerHooks } from 'node:module';

const RUNTIME = 'data:text/javascript,export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }';
registerHooks({
  resolve: (name, context, next) => (name === 'cloudflare:workers' ? { url: RUNTIME, shortCircuit: true } : next(name, context)),
});

const idOf = (name) => createHash('sha256').update(name).digest('hex');

const PlainResponse = globalThis.Response;
globalThis.Response = class extends PlainResponse {
  constructor(body, { status = 200, webSocket, ...init } = {}) {
    super(body, { status: status === 101 ? 200 : status, ...init });
    if (webSocket) Object.defineProperties(this, { status: { value: 101 }, webSocket: { value: webSocket } });
  }
};

class End {
  readyState = 1;
  heard = [];
  gone = new Promise((resolve) => { this.left = resolve; });
  serializeAttachment(value) { this.kept = structuredClone(value); }
  deserializeAttachment() { return structuredClone(this.kept) ?? null; }
  send(data) {
    if (this.readyState !== 1) throw new Error('closed');
    const { other } = this;
    if (other.room) queueMicrotask(() => other.room.webSocketMessage(other, data));
    else other.heard.push(JSON.parse(data));
  }
  close(code, reason) {
    if (this.readyState !== 1) return;
    const { other } = this;
    this.readyState = 3;
    other.readyState = 3;
    other.left(code);
    const inside = this.room ? this : other;
    queueMicrotask(() => inside.room.webSocketClose(inside, code, reason));
  }
  // The connection is cut and the object never hears of it.
  cut() { this.readyState = 3; this.other.readyState = 3; }
}
globalThis.WebSocketPair = class {
  constructor() {
    [this[0], this[1]] = [new End(), new End()];
    [this[0].other, this[1].other] = [this[1], this[0]];
  }
};

/* The worker with its bindings. `sleep()` drops every object that has no open
   socket, as Cloudflare does, and keeps what each had in storage. */
export async function startWorker(vars = {}) {
  const env = { ...vars };
  const { default: worker, ...classes } = await import('../../server/worker.mjs');
  const spaces = [];
  const space = (Kind) => {
    const live = new Map();
    const stored = new Map();
    spaces.push(live);
    const get = async (id) => {
      if (!live.has(id)) {
        if (!stored.has(id)) stored.set(id, new Map());
        const disk = stored.get(id);
        const sockets = [];
        let ready = null;
        const ctx = {
          acceptWebSocket(socket, tags = []) { Object.assign(socket, { room: object, tags }); sockets.push(socket); },
          getWebSockets: (tag) => sockets.filter((s) => s.readyState !== 3 && (tag === undefined || s.tags.includes(tag))),
          getTags: (socket) => socket.tags,
          blockConcurrencyWhile: (run) => { ready = run(); return ready; },
          storage: {
            list: async () => new Map(disk),
            put: async (key, value) => { disk.set(key, value); },
            delete: async (key) => disk.delete(key),
          },
        };
        const object = new Kind(ctx, env);
        live.set(id, { object, ready: () => ready, ctx });
      }
      await live.get(id).ready();
      return live.get(id).object;
    };
    return {
      stored,
      idFromName: idOf,
      idFromString: (id) => id,
      get: (id) => new Proxy({}, { get: (_, name) => async (...args) => (await get(id))[name](...args) }),
    };
  };
  const open = { limit: async () => ({ success: true }) };
  Object.assign(env, { DIALS: open, TOKENS: open, ROOMS: space(classes.Room), PLACES: space(classes.Places) });

  return {
    // How many places the object called `name` holds.
    held: (name) => env.PLACES.stored.get(idOf(name))?.size ?? 0,
    sleep() {
      for (const live of spaces) for (const [id, { ctx }] of live) if (!ctx.getWebSockets().length) live.delete(id);
    },
    fetch: (path, init = {}) => worker.fetch(new Request(`https://conn.example${path}`, init), env),
    // A socket from `address`, or the status it was refused with.
    async dial(path, address = '198.51.100.1', headers = {}) {
      const res = await worker.fetch(new Request(`https://conn.example${path}`, {
        headers: { upgrade: 'websocket', 'cf-connecting-ip': address, ...headers },
      }), env);
      return res.webSocket ?? res.status;
    },
  };
}
