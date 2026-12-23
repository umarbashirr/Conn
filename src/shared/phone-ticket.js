'use strict';

const KEYS = ['url', 'token', 'project'];
// Where a Conn server passes the phone on to this computer, for when `url`
// cannot be reached. Only in a ticket when the person turned that on.
const RELAY_PATH = /^\/v1\/phone\/[0-9a-f]{64}$/;

/**
 * @param {unknown} raw
 * @returns {boolean}
 */
function isRelay(raw) {
  if (typeof raw !== 'string') return false;
  let dial;
  try {
    dial = new URL(raw);
  } catch {
    return false;
  }
  return (dial.protocol === 'ws:' || dial.protocol === 'wss:')
    && dial.username === '' && dial.password === '' && dial.hostname !== ''
    && RELAY_PATH.test(dial.pathname) && dial.search === '' && dial.hash === '';
}

function hasExplicitPort(raw, dial) {
  if (dial.port !== '') return true;
  return /^[a-z][a-z0-9+.-]*:\/\/(?:[^/?#@]*@)?(?:\[[^\]]+\]|[^/?#:]+):\d+(?=[/?#]|$)/i.test(raw);
}

/**
 * @param {{ url: string, token: string, project: string, relay?: string }} ticket
 * @returns {string}
 */
function encodeTicket(ticket) {
  if (!ticket || typeof ticket.url !== 'string' || typeof ticket.token !== 'string'
      || typeof ticket.project !== 'string') {
    throw new Error('bad ticket');
  }
  const params = new URLSearchParams({
    url: ticket.url,
    token: ticket.token,
    project: ticket.project,
    ...(ticket.relay && { relay: ticket.relay }),
  });
  return `conn://gate?${params.toString()}`;
}

/**
 * @param {unknown} raw
 * @returns {{ url: string, token: string, project: string, relay?: string } | null}
 */
function decodeTicket(raw) {
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (text === '') return null;
  let parsed;
  try {
    parsed = new URL(text);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'conn:' || parsed.hostname !== 'gate') return null;
  if (parsed.username !== '' || parsed.password !== '') return null;
  if (parsed.hash !== '') return null;
  if (parsed.pathname !== '' && parsed.pathname !== '/') return null;
  const params = parsed.searchParams;
  const seen = new Set();
  for (const key of params.keys()) {
    if (seen.has(key) || !(KEYS.includes(key) || key === 'relay')) return null;
    seen.add(key);
  }
  if (!KEYS.every((key) => seen.has(key))) return null;
  const relay = params.get('relay');
  if (relay !== null && !isRelay(relay)) return null;
  const url = params.get('url');
  const token = params.get('token');
  const project = params.get('project');
  if (url === null || token === null || project === null) return null;
  if (token === '' || /\s/.test(token)) return null;
  if (project === '' || /[\r\n]/.test(project)) return null;
  let dial;
  try {
    dial = new URL(url);
  } catch {
    return null;
  }
  if (dial.protocol !== 'ws:' && dial.protocol !== 'wss:') return null;
  if (dial.username !== '' || dial.password !== '') return null;
  if (dial.hostname === '') return null;
  if (!hasExplicitPort(url, dial)) return null;
  if (dial.pathname !== '' && dial.pathname !== '/') return null;
  if (dial.search !== '' || dial.hash !== '') return null;
  return { url, token, project, ...(relay !== null && { relay }) };
}

module.exports = { encodeTicket, decodeTicket, isRelay };
