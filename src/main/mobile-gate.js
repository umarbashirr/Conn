'use strict';

const crypto = require('crypto');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const { WebSocketServer, WebSocket } = require('ws');
const { encodeTicket } = require('../shared/phone-ticket');
const { MAX_PHOTOS, PHOTO_MEDIA } = require('../shared/phone-wire');
const { makeHello, acceptAuth, MAX_SEALED_BYTES } = require('../shared/phone-seal');
const { isProviderId } = require('./providers');
const { startPhoneRelay } = require('./phone-relay');
const { freshPairing } = require('./phone-pairing');

const FANOUT = new Set([
  'agent:message',
  'agent:permission',
  'agent:ready',
  'agent:decided',
  'agent:echo',
  'agent:error',
  'agent:closed',
]);

// A reply reaches the phone a few times a second, not once per word: each
// frame is sealed, sent and opened on its own, and costs far more than the
// word in it.
const GATHER_MS = 80;
const GATHER_MAX = 32_000;
// A phone that left the network without closing still looks linked. One that
// misses a whole beat is let go. Its socket answers on its own, whatever
// version of the app it is.
const BEAT_MS = 30_000;
// A socket that has not proved it is the phone yet. The phone does it in one
// round trip, so nothing honest needs long or needs many.
const AUTH_MS = 10_000;
const WAITING_MAX = 8;

// The streamed words in a live payload, or null for any other. `key` names
// the block they belong to, so only words of the same one are joined.
function wordsOf(channel, payload) {
  const msg = channel === 'agent:message' ? payload?.msg : null;
  const event = msg?.type === 'stream_event' ? msg.event : null;
  if (event?.type !== 'content_block_delta') return null;
  const field = { text_delta: 'text', thinking_delta: 'thinking' }[event.delta?.type];
  if (!field || typeof event.delta[field] !== 'string') return null;
  return { field, text: event.delta[field], key: JSON.stringify([payload.chat, msg.parent_tool_use_id ?? null, event.index ?? null, field]) };
}

const DECISIONS = new Set(['allow', 'deny', 'always']);
const SEND_KEYS = new Set(['op', 'chat', 'text', 'project', 'session', 'nonce', 'provider', 'images', 'teammate', 'mode', 'model']);
// Bypass is left to the desktop: the phone cannot start a chat that asks nothing.
const PHONE_MODES = new Set(['plan', 'ask', 'auto']);
const MODEL_MAX = 200;
const TEAMMATE_ID = /^[A-Za-z0-9_-]{1,64}$/;
// A session is a file's name on some agent's disk, and a chat can be named by
// its session (h:<provider>:<session>).
const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;
const isChat = (value) => nonEmpty(value) && value.length <= 300 && !/[\\/\0]/.test(value);
const IMAGE_KEYS = new Set(['media', 'data']);
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const DECIDE_KEYS = new Set(['op', 'chat', 'id', 'decision', 'input']);
const CHATS_KEYS = new Set(['op', 'project', 'nonce']);
const PROJECTS_KEYS = new Set(['op', 'nonce']);
const TRANSCRIPT_KEYS = new Set(['op', 'project', 'id', 'provider', 'nonce']);
const SNAPSHOT_KEYS = new Set(['op', 'nonce']);
const ANSWER_KEYS = new Set(['op', 'id', 'labels', 'other', 'dismissed', 'nonce']);
const RUN_KEYS = new Set(['op', 'routine', 'nonce']);
const DISMISS_KEYS = new Set(['op', 'id', 'nonce']);
const CONVERSATIONS_KEYS = new Set(['op', 'teammate', 'nonce']);
const FACTS_KEYS = new Set(['op', 'project', 'nonce']);
const MODELS_KEYS = new Set(['op', 'nonce']);
const CHAT_MODEL_KEYS = new Set(['op', 'chat', 'session', 'provider', 'model', 'nonce']);
const LABELS_MAX = 20;
const OTHER_MAX = 4000;
// Acks kept by nonce for the ops that change something, so a resend after a
// dropped link gets the first answer back rather than a second attempt.
const ACKS_KEPT = 64;

function idle(note) {
  const off = { status: 'off', note };
  return {
    publish() {},
    stop() {},
    follow() {},
    pushTeam() {},
    card() { return off; },
    linked() { return false; },
    renew() { return off; },
    reach() {},
  };
}

function keysOf(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return Object.keys(value);
}

function hasExtra(keys, allowed) {
  return keys.some((key) => !allowed.has(key));
}

function nonEmpty(value) {
  return typeof value === 'string' && value.trim() !== '';
}

function lanHost() {
  const nets = os.networkInterfaces();
  for (const list of Object.values(nets)) {
    for (const net of list || []) {
      const v4 = net.family === 'IPv4' || net.family === 4;
      if (v4 && !net.internal) return net.address;
    }
  }
  return null;
}

function sameToken(sent, token) {
  if (typeof sent !== 'string') return false;
  const a = Buffer.from(sent);
  const b = Buffer.from(token);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// A web page's socket. The phone app's own names the address it dialled as its
// origin, so that one is let through, but only as an address: a page can have
// its site's name made to point here (DNS rebinding), and a name matches too.
function fromPage({ origin, host }, ours) {
  if (origin === undefined) return false;
  try {
    const from = new URL(origin);
    const dialled = new URL(`http://${host}`);
    const name = from.hostname.replace(/^\[|\]$/g, '');
    return from.host !== dialled.host || !(net.isIP(name) || name === ours.toLowerCase());
  } catch {
    return true;
  }
}

function portPlan() {
  const raw = process.env.CONN_MOBILE_PORT;
  if (raw === undefined || raw === '') return { ports: [4777, 0] };
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 0 || port > 65535) return { invalid: raw };
  return { ports: [port] };
}

function listen(server, host, port) {
  return new Promise((resolve, reject) => {
    const fail = (err) => {
      server.removeListener('listening', ready);
      reject(err);
    };
    const ready = () => {
      server.removeListener('error', fail);
      const addr = server.address();
      resolve(addr && typeof addr === 'object' ? addr.port : port);
    };
    server.once('error', fail);
    server.once('listening', ready);
    server.listen(port, host);
  });
}

function parseImages(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_PHOTOS) return null;
  const images = [];
  for (const entry of value) {
    const keys = keysOf(entry);
    if (!keys || keys.length !== IMAGE_KEYS.size || hasExtra(keys, IMAGE_KEYS)) return null;
    if (!PHOTO_MEDIA.includes(entry.media)) return null;
    if (typeof entry.data !== 'string' || entry.data === '' || !BASE64.test(entry.data)) return null;
    images.push({ media: entry.media, data: entry.data });
  }
  return images;
}

function parseSend(value) {
  const keys = keysOf(value);
  if (!keys || value.op !== 'send' || hasExtra(keys, SEND_KEYS)) return { error: 'bad send' };
  let teammate = null;
  if (Object.hasOwn(value, 'teammate') && value.teammate !== null) {
    if (typeof value.teammate !== 'string' || !TEAMMATE_ID.test(value.teammate)) return { error: 'bad send' };
    teammate = value.teammate;
  }
  if (!isChat(value.chat) || typeof value.text !== 'string') return { error: 'bad send' };
  if (!teammate && !nonEmpty(value.project)) return { error: 'bad send' };
  if (Object.hasOwn(value, 'project') && !nonEmpty(value.project)) return { error: 'bad send' };
  let mode = null;
  if (Object.hasOwn(value, 'mode') && value.mode !== null) {
    if (!PHONE_MODES.has(value.mode)) return { error: 'bad send' };
    mode = value.mode;
  }
  let model = null;
  if (Object.hasOwn(value, 'model') && value.model !== null) {
    if (typeof value.model !== 'string' || value.model.length > MODEL_MAX) return { error: 'bad send' };
    model = value.model;
  }
  if (value.text.trim() === '') return { error: 'blank text' };
  let session = null;
  if (Object.hasOwn(value, 'session') && value.session !== null) {
    if (typeof value.session !== 'string' || !SESSION_ID.test(value.session)) return { error: 'bad send' };
    session = value.session;
  }
  if (session !== null && session === value.chat) return { error: 'chat matches session' };
  let nonce;
  if (Object.hasOwn(value, 'nonce')) {
    if (!nonEmpty(value.nonce)) return { error: 'bad send' };
    nonce = value.nonce;
  }
  let provider = teammate ? null : 'claude';
  if (Object.hasOwn(value, 'provider')) {
    if (!isProviderId(value.provider)) return { error: 'bad send' };
    provider = value.provider;
  }
  let images = [];
  if (Object.hasOwn(value, 'images')) {
    const parsed = parseImages(value.images);
    if (!parsed) return { error: 'bad send' };
    images = parsed;
  }
  return {
    chat: value.chat,
    text: value.text,
    project: nonEmpty(value.project) ? value.project : null,
    session,
    provider,
    images,
    nonce,
    teammate,
    mode,
    model,
  };
}

// The new ops share one shape: an object with only the keys allowed, a
// nonce, and the fields each names. `fields` checks the rest.
function parseWith(value, op, allowed, fields) {
  const nonce = value && nonEmpty(value.nonce) ? value.nonce : undefined;
  const keys = keysOf(value);
  if (!keys || value.op !== op || hasExtra(keys, allowed) || !nonce) return { error: `bad ${op}`, nonce };
  const got = fields(value);
  if (!got) return { error: `bad ${op}`, nonce };
  return { ...got, nonce };
}

function parseChatModel(value) {
  return parseWith(value, 'chatModel', CHAT_MODEL_KEYS, (v) => {
    const session = v.session ?? null;
    const model = v.model ?? null;
    if (!isChat(v.chat) || !isProviderId(v.provider)) return null;
    if (session !== null && (typeof session !== 'string' || !SESSION_ID.test(session))) return null;
    if (model !== null && (!nonEmpty(model) || model.length > MODEL_MAX)) return null;
    return { chat: v.chat, session, provider: v.provider, model };
  });
}

function parseAnswer(value) {
  return parseWith(value, 'answer', ANSWER_KEYS, (v) => {
    if (!nonEmpty(v.id)) return null;
    let labels = [];
    if (Object.hasOwn(v, 'labels')) {
      if (!Array.isArray(v.labels) || v.labels.length > LABELS_MAX || !v.labels.every((l) => typeof l === 'string')) return null;
      labels = v.labels;
    }
    if (Object.hasOwn(v, 'other') && (typeof v.other !== 'string' || v.other.length > OTHER_MAX)) return null;
    if (Object.hasOwn(v, 'dismissed') && typeof v.dismissed !== 'boolean') return null;
    return { id: v.id, labels, other: typeof v.other === 'string' ? v.other : '', dismissed: v.dismissed === true };
  });
}

function parseDecide(value) {
  const keys = keysOf(value);
  if (!keys || value.op !== 'decide' || hasExtra(keys, DECIDE_KEYS)) return { error: 'bad decide' };
  if (!nonEmpty(value.chat) || !nonEmpty(value.id) || !DECISIONS.has(value.decision)) {
    return { error: 'bad decide' };
  }
  let input;
  if (Object.hasOwn(value, 'input')) {
    if (value.decision !== 'allow') return { error: 'bad decide' };
    if (!value.input || typeof value.input !== 'object' || Array.isArray(value.input)) {
      return { error: 'bad decide' };
    }
    input = value.input;
  }
  return { chat: value.chat, id: value.id, decision: value.decision, input };
}

function sendAck(chat, nonce, body) {
  return { op: 'ack', of: 'send', chat, ...(nonce ? { nonce } : {}), ...body };
}

function nonceOf(value) {
  return nonEmpty(value) ? value : undefined;
}

function parseProjects(value) {
  const nonce = value && nonEmpty(value.nonce) ? value.nonce : undefined;
  const keys = keysOf(value);
  if (!keys || value.op !== 'projects' || hasExtra(keys, PROJECTS_KEYS) || !nonce) {
    return { error: 'bad projects', nonce };
  }
  return { nonce };
}

function parseChats(value) {
  const nonce = value && nonEmpty(value.nonce) ? value.nonce : undefined;
  const keys = keysOf(value);
  if (!keys || value.op !== 'chats' || hasExtra(keys, CHATS_KEYS)) return { error: 'bad chats', nonce };
  if (!nonEmpty(value.project) || !nonce) return { error: 'bad chats', nonce };
  return { project: value.project, nonce };
}

function parseTranscript(value) {
  const nonce = value && nonEmpty(value.nonce) ? value.nonce : undefined;
  const id = value && nonEmpty(value.id) ? value.id : '';
  const keys = keysOf(value);
  if (!keys || value.op !== 'transcript' || hasExtra(keys, TRANSCRIPT_KEYS)) {
    return { error: 'bad transcript', id, nonce };
  }
  if (!nonEmpty(value.project) || !SESSION_ID.test(id) || !nonce) return { error: 'bad transcript', id, nonce };
  if (Object.hasOwn(value, 'provider') && !nonEmpty(value.provider)) {
    return { error: 'bad transcript', id, nonce };
  }
  return {
    project: value.project,
    id,
    provider: nonEmpty(value.provider) ? value.provider : null,
    nonce,
  };
}

function chatsAck(project, nonce, body) {
  return { op: 'ack', of: 'chats', project, nonce, ...body };
}

function transcriptAck(id, nonce, body) {
  return { op: 'ack', of: 'transcript', id, nonce, ...body };
}

function failure(err) {
  return err && err.message ? err.message : String(err);
}

async function startMobileGate({
  focused,
  knownProject,
  deliverTurn,
  deliverDecision,
  listChats,
  listProjects,
  readTranscript,
  teamSnapshot,
  answerCard,
  runRoutine,
  dismissNeed,
  listConversations,
  listModels,
  chatModel,
  projectFacts,
  onLink,
  // Where the pairing is kept between runs (phone-pairing.js).
  store = null,
}) {
  const plan = portPlan();
  if (plan.invalid) {
    console.log('[conn] mobile gate off');
    return idle('Phone link is off.');
  }

  const host = process.env.CONN_MOBILE_HOST || '0.0.0.0';
  // CONN_MOBILE_TOKEN is only where the token starts: unpairing, or an old
  // app sending it in the clear, replaces it.
  let { token, secret } = freshPairing();
  // Set for the Conn that holds the usual port. A second one open at the same
  // time has a pairing of its own that ends with it.
  let keeps = null;
  let away = null;
  let relay = null;
  function newPairing() {
    ({ token, secret } = freshPairing());
    keeps?.write({ token, secret });
    openRelay();
  }
  const nonces = new Map();
  let client = null;
  // Sockets still to prove they are the phone, by where each came from, oldest
  // first. The linked phone stays linked until one of them does.
  const waiting = new Map();
  // A socket's seal once its phone has proved it holds the token, and the
  // hello it was sent before that. Nothing but hello and reject goes out
  // to a socket without a link.
  const links = new WeakMap();
  const hellos = new WeakMap();
  // The sockets that came in through a Conn server.
  const far = new WeakSet();
  let stopped = false;
  let opened = null;
  let followedSocket = null;
  let followedFolder = null;

  const server = http.createServer((_req, res) => {
    res.writeHead(404);
    res.end();
  });
  server.on('error', () => {});
  server.headersTimeout = AUTH_MS;
  const wss = new WebSocketServer({
    server,
    maxPayload: MAX_SEALED_BYTES,
    verifyClient: ({ req }, done) => done(!fromPage(req.headers, host), 403),
  });
  wss.on('error', () => {});

  // Phones off their screen (`watch`): told how the team stands, not every
  // word of every chat. One that comes back opens a new link.
  const watching = new WeakSet();

  // Streamed words waiting to go out together.
  let gathered = null;
  function sendGathered() {
    if (!gathered) return;
    const { channel, payload, field, parts, timer } = gathered;
    gathered = null;
    clearTimeout(timer);
    const { msg } = payload;
    const delta = { ...msg.event.delta, [field]: parts.join('') };
    writeClient({ op: 'live', channel, payload: { ...payload, msg: { ...msg, event: { ...msg.event, delta } } } });
  }

  function dropGathered() {
    if (gathered) clearTimeout(gathered.timer);
    gathered = null;
  }

  function gather(channel, payload, words) {
    if (gathered && gathered.key !== words.key) sendGathered();
    if (!gathered) {
      gathered = { channel, payload, key: words.key, field: words.field, parts: [], size: 0, timer: setTimeout(() => {
        try { sendGathered(); } catch { /* the phone is gone */ }
      }, GATHER_MS) };
    }
    gathered.parts.push(words.text);
    gathered.size += words.text.length;
    if (gathered.size >= GATHER_MAX) sendGathered();
  }

  // Whatever else is written goes after the words that came before it.
  function write(socket, frame) {
    if (gathered && socket === client) sendGathered();
    const link = socket && links.get(socket);
    if (!link || socket.readyState !== WebSocket.OPEN) return;
    socket.send(JSON.stringify(link.seal(frame)));
  }

  function writeClear(socket, frame) {
    if (socket.readyState !== WebSocket.OPEN) return;
    socket.send(JSON.stringify(frame));
  }

  function writeClient(frame) {
    if (!client || !links.has(client)) return;
    if (frame.op === 'live' && watching.has(client)) return;
    write(client, frame);
  }

  async function onSend(parsed) {
    const { chat, nonce } = parsed;
    const slot = nonce ? nonces.get(chat) : null;
    if (slot && slot.nonce === nonce && slot.ack) {
      writeClient(slot.ack);
      return;
    }
    if (slot && slot.nonce === nonce && slot.pending) return;

    if (nonce) nonces.set(chat, { nonce, pending: true, ack: null });

    // A teammate's chat runs in the teammate's folder, which main opens.
    const dir = parsed.project ? path.resolve(parsed.project) : null;
    let ack;
    if (!parsed.teammate && !knownProject(dir)) {
      ack = sendAck(chat, nonce, { error: 'That folder is not open in Conn.' });
    } else {
      let result;
      try {
        result = await deliverTurn({
          chat,
          text: parsed.text,
          images: parsed.images,
          project: dir,
          session: parsed.session,
          provider: parsed.provider,
          nonce,
          ...(parsed.teammate && { teammate: parsed.teammate }),
          ...(parsed.mode && { mode: parsed.mode }),
          ...(parsed.model !== null && { model: parsed.model }),
        });
      } catch (err) {
        result = { error: failure(err) };
      }
      ack = result && result.error
        ? sendAck(chat, nonce, { error: result.error })
        : sendAck(chat, nonce, {
          ok: true,
          sessionId: result.sessionId ?? null,
          ...(result.teammate && { teammate: result.teammate }),
          ...(result.project && { project: result.project }),
        });
    }

    if (nonce) {
      const current = nonces.get(chat);
      if (current && current.nonce === nonce) nonces.set(chat, { nonce, pending: false, ack });
    }
    writeClient(ack);
  }

  function onDecide(parsed) {
    if (parsed.error) {
      writeClient({ op: 'ack', of: 'decide', error: parsed.error });
      return;
    }
    let accepted = false;
    try {
      accepted = deliverDecision({
        chat: parsed.chat,
        id: parsed.id,
        decision: parsed.decision,
        input: parsed.input,
      }) === true;
    } catch (err) {
      writeClient({
        op: 'ack',
        of: 'decide',
        chat: parsed.chat,
        id: parsed.id,
        error: failure(err),
      });
      return;
    }
    writeClient({
      op: 'ack',
      of: 'decide',
      chat: parsed.chat,
      id: parsed.id,
      ok: true,
      ...(accepted ? {} : { already: true }),
    });
  }

  async function onProjects(parsed) {
    const nonce = nonceOf(parsed.nonce);
    if (parsed.error) {
      writeClient({ op: 'ack', of: 'projects', nonce, error: parsed.error });
      return;
    }
    if (typeof listProjects !== 'function') {
      writeClient({ op: 'ack', of: 'projects', nonce, error: 'unavailable' });
      return;
    }
    let result;
    try {
      result = await listProjects();
    } catch (err) {
      result = { error: failure(err) };
    }
    if (!result || result.error) {
      writeClient({
        op: 'ack',
        of: 'projects',
        nonce,
        error: result && result.error ? result.error : 'unavailable',
      });
      return;
    }
    writeClient({
      op: 'ack',
      of: 'projects',
      nonce,
      ok: true,
      folders: Array.isArray(result.folders) ? result.folders : [],
    });
  }

  async function onChats(parsed) {
    const nonce = nonceOf(parsed.nonce);
    if (parsed.error) {
      writeClient(chatsAck('', nonce, { error: parsed.error }));
      return;
    }
    const dir = path.resolve(parsed.project);
    if (!knownProject(dir)) {
      writeClient(chatsAck(dir, nonce, { error: 'That folder is not open in Conn.' }));
      return;
    }
    if (typeof listChats !== 'function') {
      writeClient(chatsAck(dir, nonce, { error: 'unavailable' }));
      return;
    }
    let result;
    try {
      result = await listChats(dir);
    } catch (err) {
      result = { error: failure(err) };
    }
    if (!result || result.error) {
      writeClient(chatsAck(dir, nonce, { error: result && result.error ? result.error : 'unavailable' }));
      return;
    }
    writeClient(chatsAck(dir, nonce, {
      ok: true,
      folder: typeof result.folder === 'string' && result.folder !== '' ? result.folder : path.basename(dir),
      chats: Array.isArray(result.chats) ? result.chats : [],
    }));
  }

  async function onTranscript(parsed) {
    const nonce = nonceOf(parsed.nonce);
    const id = nonEmpty(parsed.id) ? parsed.id : '';
    if (parsed.error) {
      writeClient(transcriptAck(id, nonce, { error: parsed.error }));
      return;
    }
    const dir = path.resolve(parsed.project);
    if (!knownProject(dir)) {
      writeClient(transcriptAck(id, nonce, { error: 'That folder is not open in Conn.' }));
      return;
    }
    if (typeof readTranscript !== 'function') {
      writeClient(transcriptAck(id, nonce, { error: 'unavailable' }));
      return;
    }
    let result;
    try {
      result = await readTranscript(dir, parsed.id, parsed.provider);
    } catch (err) {
      result = { error: failure(err) };
    }
    if (!result || result.error) {
      writeClient(transcriptAck(id, nonce, { error: result && result.error ? result.error : 'unavailable' }));
      return;
    }
    writeClient(transcriptAck(id, nonce, {
      ok: true,
      messages: Array.isArray(result.messages) ? result.messages : [],
    }));
  }

  // Acks of the ops that change something, by op and nonce, newest last.
  const kept = new Map();
  function keep(key, ack) {
    kept.set(key, ack);
    while (kept.size > ACKS_KEPT) kept.delete(kept.keys().next().value);
  }

  /* One new op: parse, answer a repeat from the kept acks, call main, ack.
     `call` returns the body of the ack, or { error }. */
  async function handle(frame, { op, parse, call, echo = () => ({}), once = false }) {
    const parsed = parse(frame);
    const nonce = parsed.nonce;
    const head = { op: 'ack', of: op, ...(nonce && { nonce }) };
    if (parsed.error) {
      writeClient({ ...head, ...echo(frame), error: parsed.error });
      return;
    }
    const key = `${op}\0${nonce}`;
    if (once && kept.has(key)) {
      const prior = kept.get(key);
      if (prior) writeClient(prior);
      return;
    }
    if (once) kept.set(key, null);
    let body;
    try {
      body = typeof call.fn === 'function' ? await call.run(parsed) : { error: 'unavailable' };
    } catch (err) {
      body = { error: failure(err) };
    }
    if (!body || typeof body !== 'object') body = { error: 'unavailable' };
    const ack = body.error
      ? { ...head, ...echo(parsed), ...body, error: String(body.error) }
      : { ...head, ...echo(parsed), ok: true, ...body };
    if (once) keep(key, ack);
    writeClient(ack);
  }

  const OPS = {
    snapshot: {
      parse: (v) => parseWith(v, 'snapshot', SNAPSHOT_KEYS, () => ({})),
      call: { fn: teamSnapshot, run: async () => ({ team: await teamSnapshot() }) },
    },
    answer: {
      once: true,
      parse: parseAnswer,
      echo: (v) => (nonEmpty(v?.id) ? { id: v.id } : {}),
      call: { fn: answerCard, run: (p) => answerCard({ id: p.id, labels: p.labels, other: p.other, dismissed: p.dismissed }) },
    },
    run: {
      once: true,
      parse: (v) => parseWith(v, 'run', RUN_KEYS, (x) => (nonEmpty(x.routine) ? { routine: x.routine } : null)),
      echo: (v) => (nonEmpty(v?.routine) ? { routine: v.routine } : {}),
      call: { fn: runRoutine, run: (p) => runRoutine(p.routine) },
    },
    dismiss: {
      once: true,
      parse: (v) => parseWith(v, 'dismiss', DISMISS_KEYS, (x) => (nonEmpty(x.id) ? { id: x.id } : null)),
      echo: (v) => (nonEmpty(v?.id) ? { id: v.id } : {}),
      call: { fn: dismissNeed, run: (p) => dismissNeed(p.id) },
    },
    conversations: {
      parse: (v) => parseWith(v, 'conversations', CONVERSATIONS_KEYS, (x) => (nonEmpty(x.teammate) ? { teammate: x.teammate } : null)),
      echo: (v) => (nonEmpty(v?.teammate) ? { teammate: v.teammate } : {}),
      call: { fn: listConversations, run: (p) => listConversations(p.teammate) },
    },
    models: {
      parse: (v) => parseWith(v, 'models', MODELS_KEYS, () => ({})),
      call: { fn: listModels, run: () => listModels() },
    },
    chatModel: {
      parse: parseChatModel,
      echo: (v) => (isChat(v?.chat) ? { chat: v.chat } : {}),
      call: { fn: chatModel, run: (p) => chatModel({ chat: p.chat, session: p.session, provider: p.provider, model: p.model }) },
    },
    facts: {
      parse: (v) => parseWith(v, 'facts', FACTS_KEYS, (x) => (nonEmpty(x.project) ? { project: path.resolve(x.project) } : null)),
      echo: (v) => (nonEmpty(v?.project) ? { project: path.resolve(v.project) } : {}),
      call: {
        fn: projectFacts,
        run: (p) => (knownProject(p.project) ? projectFacts(p.project) : { error: 'That folder is not open in Conn.' }),
      },
    },
  };

  // The team as it is now, to the phone, if one is linked, and only when
  // it reads differently from the last one that phone was sent.
  let lastTeam = null;
  let lastTeamSocket = null;
  async function pushTeam() {
    if (stopped || typeof teamSnapshot !== 'function' || !client || !links.has(client)) return;
    const socket = client;
    let team;
    try {
      team = await teamSnapshot();
    } catch {
      return;
    }
    if (!team || socket !== client) return;
    const { at: _at, ...rest } = team;
    const same = JSON.stringify(rest);
    if (socket === lastTeamSocket && same === lastTeam) return;
    lastTeam = same;
    lastTeamSocket = socket;
    writeClient({ op: 'team', team });
  }

  // Full, the oldest from whoever holds the most gives way, so a crowd from one
  // address pushes out its own.
  function makeRoom() {
    if (waiting.size < WAITING_MAX) return;
    const held = new Map();
    for (const [socket, from] of waiting) held.set(from, [...(held.get(from) || []), socket]);
    const [oldest] = [...held.values()].reduce((a, b) => (b.length > a.length ? b : a));
    waiting.delete(oldest);
    oldest.terminate();
  }

  function take(socket, from) {
    makeRoom();
    waiting.set(socket, from);
    const late = setTimeout(() => { if (waiting.has(socket)) socket.terminate(); }, AUTH_MS);
    const hello = makeHello();
    hellos.set(socket, hello);
    writeClear(socket, hello);
    socket.on('error', () => {});
    let alive = true;
    socket.on('pong', () => { alive = true; });
    const beat = setInterval(() => {
      if (!alive) {
        socket.terminate();
        return;
      }
      alive = false;
      socket.ping();
    }, BEAT_MS);
    socket.on('close', () => {
      clearInterval(beat);
      clearTimeout(late);
      waiting.delete(socket);
      if (client === socket) client = null;
      // Settings shows whether a phone is on the link right now.
      if (links.has(socket)) linkChanged();
    });
    socket.on('message', (data, isBinary) => {
      if (socket !== client && !waiting.has(socket)) return;
      if (isBinary) {
        socket.close(4002, 'text');
        return;
      }
      let wire;
      try {
        wire = JSON.parse(data.toString());
      } catch {
        socket.close(4002, 'json');
        return;
      }
      if (!links.has(socket)) {
        // A 0.2.0 app sends its token in the clear and cannot read a seal.
        // Anyone on the network may have read it, so the token it sent is
        // dead from here on and the pairing card shows a new one.
        if (wire && wire.op === 'auth' && Object.hasOwn(wire, 'token')) {
          if (sameToken(wire.token, token)) {
            newPairing();
            // A link made with that token can be read by whoever read it.
            client?.close(4001, 'unpaired');
            client = null;
            linkChanged();
          }
          socket.close(4003, 'upgrade');
          return;
        }
        const link = acceptAuth(token, hellos.get(socket), wire);
        if (!link) {
          writeClear(socket, { op: 'reject', reason: 'auth' });
          socket.close(4001, 'auth');
          return;
        }
        waiting.delete(socket);
        clearTimeout(late);
        client?.close(4000, 'replaced');
        client = socket;
        dropGathered();
        links.set(socket, link);
        linkChanged();
        write(socket, { op: 'ack', of: 'auth' });
        follow();
        tellAway();
        pushTeam();
        return;
      }
      const frame = links.get(socket).open(wire);
      if (!frame) {
        socket.close(4001, 'auth');
        return;
      }
      const keys = keysOf(frame);
      if (!keys || typeof frame.op !== 'string') {
        write(socket, { op: 'ack', error: 'bad frame' });
        return;
      }
      if (frame.op === 'send') {
        const parsed = parseSend(frame);
        if (parsed.error) {
          write(socket, sendAck(
            nonEmpty(frame.chat) ? frame.chat : '',
            nonEmpty(frame.nonce) ? frame.nonce : undefined,
            { error: parsed.error },
          ));
          return;
        }
        onSend(parsed).catch((err) => {
          writeClient(sendAck(parsed.chat, parsed.nonce, { error: failure(err) }));
        });
        return;
      }
      if (frame.op === 'decide') {
        onDecide(parseDecide(frame));
        return;
      }
      if (frame.op === 'projects') {
        onProjects(parseProjects(frame)).catch((err) => {
          writeClient({ op: 'ack', of: 'projects', nonce: nonceOf(frame.nonce), error: failure(err) });
        });
        return;
      }
      if (frame.op === 'chats') {
        onChats(parseChats(frame)).catch((err) => {
          writeClient(chatsAck('', nonceOf(frame.nonce), { error: failure(err) }));
        });
        return;
      }
      if (frame.op === 'transcript') {
        onTranscript(parseTranscript(frame)).catch((err) => {
          writeClient(transcriptAck(
            nonEmpty(frame.id) ? frame.id : '',
            nonceOf(frame.nonce),
            { error: failure(err) },
          ));
        });
        return;
      }
      if (Object.hasOwn(OPS, frame.op)) {
        handle(frame, { op: frame.op, ...OPS[frame.op] }).catch(() => {});
        return;
      }
      if (frame.op === 'ping') {
        write(socket, { op: 'ack', of: 'ping' });
        return;
      }
      if (frame.op === 'watch') {
        watching.add(socket);
        write(socket, { op: 'ack', of: 'watch' });
        return;
      }
      if (frame.op === 'auth') {
        write(socket, { op: 'ack', of: 'auth' });
        follow();
        return;
      }
      write(socket, { op: 'ack', error: 'unknown op' });
    });
  }

  wss.on('connection', (socket, req) => {
    if (stopped) {
      socket.close(4000, 'stopped');
      return;
    }
    take(socket, req.socket.remoteAddress);
  });

  let bound = null;
  for (const port of plan.ports) {
    try {
      bound = await listen(server, host, port);
      break;
    } catch (err) {
      const inUse = err && err.code === 'EADDRINUSE' && plan.ports.length > 1 && port !== 0;
      if (!inUse) break;
    }
  }

  if (bound === null) {
    stopped = true;
    wss.close();
    server.close();
    console.log('[conn] mobile gate off');
    return idle('Phone link is off.');
  }

  if (store && bound === plan.ports[0]) {
    keeps = store;
    const kept = store.read();
    if (kept) ({ token, secret } = kept);
    else store.write({ token, secret });
  }
  // For this run only: the kept one is back on the next.
  if (process.env.CONN_MOBILE_TOKEN) token = process.env.CONN_MOBILE_TOKEN;

  const lan = lanHost();
  console.log(`[conn] mobile gate listening on ${host}:${bound}`);
  if (lan) console.log(`[conn] mobile gate lan ws://${lan}:${bound}`);

  function advertised() {
    const wildcard = host === '0.0.0.0' || host === '::';
    const chosen = wildcard ? lanHost() : host;
    if (!chosen) return null;
    return chosen.includes(':') ? `[${chosen}]` : chosen;
  }

  // Opens the way in through a Conn server, or closes it (`reach`).
  function openRelay() {
    relay?.stop();
    relay = null;
    if (stopped || !away) return;
    relay = startPhoneRelay({
      ...away,
      secret,
      onPhone: (socket) => {
        if (stopped) {
          socket.close();
          return;
        }
        far.add(socket);
        take(socket, 'relay');
      },
      onState: linkChanged,
    });
  }

  function present(ticket) {
    return {
      status: 'ready',
      // A phone is on the link right now.
      paired: linked(),
      // connecting, ready, down or refused; null with no server in use.
      away: relay ? relay.state() : null,
      ticket: encodeTicket({ ...ticket, ...(relay && { relay: relay.url }) }),
      lines: [
        { label: 'Address', value: ticket.url },
        { label: 'Token', value: ticket.token },
        { label: 'Folder', value: ticket.project },
      ],
    };
  }

  // What a ticket is made of right now, or a note on why there is none.
  function place() {
    const dialHost = advertised();
    if (!dialHost) return { note: 'This computer has no network address the phone can reach.' };
    const project = focused();
    if (typeof project !== 'string' || project.trim() === '') {
      return { note: 'Open a folder to put it on the phone link.' };
    }
    return { ticket: { url: `ws://${dialHost}:${bound}`, token, project } };
  }

  function card() {
    const { ticket, note } = place();
    return ticket ? present(ticket) : { status: 'off', note };
  }

  const linked = () => !!client && links.has(client) && client.readyState === WebSocket.OPEN;
  function linkChanged() {
    try { onLink?.(); } catch { /* the window may be gone */ }
  }

  function follow() {
    const socket = client;
    if (!socket || !links.has(socket) || socket.readyState !== WebSocket.OPEN) return;
    const now = focused();
    if (socket === followedSocket && now === followedFolder) return;
    const { ticket } = place();
    if (!ticket) return;
    // Without the relay, which an app from before it would not read. That goes
    // in a frame of its own (tellAway).
    write(socket, { op: 'ticket', ticket: encodeTicket(ticket) });
    followedSocket = socket;
    followedFolder = now;
  }

  // Tells a linked phone the way in from another network, so one that paired
  // before it was turned on needs no second scan.
  function tellAway() {
    writeClient({ op: 'away', relay: relay ? relay.url : null });
  }

  opened = {
    publish(channel, payload) {
      if (stopped || !FANOUT.has(channel)) return;
      try {
        // A tool's input as it is typed: the app waits for the whole call.
        if (payload?.msg?.event?.delta?.type === 'input_json_delta') return;
        const words = wordsOf(channel, payload);
        if (words) {
          if (linked()) gather(channel, payload, words);
          return;
        }
        writeClient({ op: 'live', channel, payload });
      } catch {
        return;
      }
    },
    stop() {
      if (stopped) return;
      stopped = true;
      dropGathered();
      relay?.stop();
      if (client) client.close(4000, 'stopped');
      for (const socket of waiting.keys()) socket.terminate();
      wss.close();
      server.close();
    },
    follow,
    card,
    linked,
    pushTeam,
    /* Unpair: a new token, and the phone on the old one is dropped. It has
       to scan again to come back. */
    renew() {
      if (stopped) return card();
      newPairing();
      if (client) client.close(4001, 'unpaired');
      client = null;
      return card();
    },
    // The Conn server a phone may come in through: { origin, key }, or null.
    reach(next) {
      if (stopped || JSON.stringify(next) === JSON.stringify(away)) return;
      away = next;
      openRelay();
      tellAway();
      // Turned off, or moved, is off at once for a phone already on it too.
      if (client && far.has(client)) client.close(4000, 'stopped');
      for (const socket of waiting.keys()) if (far.has(socket)) socket.terminate();
      linkChanged();
    },
  };
  return opened;
}

module.exports = { startMobileGate };
