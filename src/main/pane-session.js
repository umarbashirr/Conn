'use strict';
// What a pane's session lets its pages do. Electron's defaults grant every
// permission, ask nothing about downloads and let any page reach the
// machine's own ports, which suits an app's own pages and not the open web.
// A session is shared by every tab and sign-in popup of one project, so this
// runs once per session and asks paneOf(webContents) whose page it was.
const fs = require('fs');
const path = require('path');
const net = require('net');
const { app } = require('electron');

// Granted without asking: what ordinary sites need and cannot misuse. Not
// clipboard-read: a page gets what the person pastes into it and no more.
const ALLOWED = new Set(['clipboard-sanitized-write', 'fullscreen']);

const owners = new WeakMap(); // webContents -> BrowserPane
const configured = new WeakSet();

function own(wc, pane) { owners.set(wc, pane); }
function paneOf(wc) { return (wc && owners.get(wc)) || null; }

const WHAT = {
  media: 'camera/microphone', geolocation: 'location', notifications: 'notifications',
  midi: 'MIDI', midiSysex: 'MIDI', 'clipboard-read': 'clipboard read',
};

function originOf(url) {
  try { return new URL(url).origin; } catch { return String(url || 'a page'); }
}

/* Private network: loopback, RFC 1918, link-local (cloud metadata lives at
   169.254.169.254), CGNAT, IPv6 loopback, ULA and link-local, and the names
   that only mean this machine or this network. */
function isPrivateHost(host) {
  const h = String(host || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!h) return false;
  if (h === 'localhost' || h.endsWith('.localhost')) return true;
  if (net.isIPv4(h)) {
    const [a, b] = h.split('.').map(Number);
    return a === 127 || a === 10 || a === 0
      || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168)
      || (a === 169 && b === 254)
      || (a === 100 && b >= 64 && b <= 127);
  }
  if (net.isIPv6(h)) {
    if (h === '::1' || h === '::') return true;
    // An IPv4 address written as IPv6, which a URL spells in hex.
    const mapped = /^::ffff:(?:(\d+\.\d+\.\d+\.\d+)|([\da-f]{1,4}):([\da-f]{1,4}))$/.exec(h);
    if (mapped) {
      const [hi, lo] = [parseInt(mapped[2], 16), parseInt(mapped[3], 16)];
      return isPrivateHost(mapped[1] || [hi >> 8, hi & 255, lo >> 8, lo & 255].join('.'));
    }
    const first = parseInt(h.split(':')[0] || '0', 16);
    return (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80;
  }
  return false;
}

// A page served from the machine or the local network, by address or by a
// name only a hosts file or local DNS can answer. Such a page talking to
// localhost is a dev setup, not an attack.
const LOCAL_SUFFIX = /\.(local|test|internal|lan|home\.arpa|localdomain)$/;
function isLocalOrigin(url) {
  let u;
  try { u = new URL(url); } catch { return true; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return true;
  const h = u.hostname.toLowerCase();
  // An IPv6 address has no dot either, and most of them are out on the web.
  return isPrivateHost(h) || !/[.:]/.test(h) || LOCAL_SUFFIX.test(h);
}

const isLoopback = (host) => {
  const h = String(host || '').toLowerCase().replace(/^\[|\]$/g, '');
  return h === 'localhost' || h === '::1' || /^127\./.test(h);
};

/* The site asking. For a subframe the request is the frame's own load, so
   whoever embedded it is the one asking. A frame with no site of its own (a
   sandboxed or srcdoc one) is its parent's doing. Failing a frame, what
   Chromium says started it, the referrer, and then the tab's page. */
const isWeb = (url) => /^https?:/.test(String(url || ''));
function initiatorOf(d) {
  try {
    let f = d.resourceType === 'subFrame' ? d.frame?.parent : d.frame;
    while (f && !isWeb(f.origin) && f.parent) f = f.parent;
    if (f && (isWeb(f.origin) || f.url)) return isWeb(f.origin) ? f.origin : f.url;
  } catch { /* frame gone */ }
  if (isWeb(d.initiatorOrigin)) return d.initiatorOrigin;
  if (d.referrer) return d.referrer;
  try { return d.webContents?.getURL() || ''; } catch { return ''; }
}

/* A name inside a company can be a public one that answers with a private
   address, and such a page may talk to its own network. What counts is where
   the page itself came from, tab by tab, and once a host has sent this tab a
   page from outside it stays outside: its owner can point the name at this
   machine a moment later. */
const servedFrom = new WeakMap(); // webContents -> Map(host -> whether from a private address)
const noting = new WeakMap();     // webContents -> the note of its last page, while it is being made
const hostOf = (url) => { try { return new URL(url).hostname; } catch { return ''; } };
function noteServed(wc, url, isPrivate) {
  if (!wc) return;
  if (!servedFrom.has(wc)) servedFrom.set(wc, new Map());
  const hosts = servedFrom.get(wc);
  const host = hostOf(url);
  if (hosts.get(host) !== false) hosts.set(host, isPrivate);
}

// Whether the page asking may reach private addresses. An unknown one may, but
// not a blank window a sandboxed page opened, which hides who it is.
function fromLocalPage(d) {
  const from = initiatorOf(d);
  if (d.initiatorOrigin === 'null' && !isWeb(from)) return false;
  return !from || isLocalOrigin(from) || servedFrom.get(d.webContents)?.get(hostOf(from)) === true;
}

// Navigations of the tab itself are what the person or the agent typed, a link
// they followed, or a redirect at the top, and all are allowed.
const mayReachPrivate = (d) => d.resourceType === 'mainFrame' || fromLocalPage(d);

// A proxy does its own lookups and its own connecting, so with one in the way
// neither an address found here nor the one that answered is the site's.
const isDirect = (ses, url) => ses.resolveProxy(url).then((v) => v === 'DIRECT', () => false);

/* Whether a name answers with a private address, by the session's own
   resolver, whose answer Chromium's connection then reuses. One that does not
   resolve is let through to fail by itself. */
const LOOKUP_MS = 30 * 1000;
const MAX_LOOKUPS = 500;
const lookups = new WeakMap(); // session -> Map(host -> { at, isPrivate })
function answersPrivate(ses, url, host) {
  if (!lookups.has(ses)) lookups.set(ses, new Map());
  const known = lookups.get(ses);
  const had = known.get(host);
  if (had && Date.now() - had.at < LOOKUP_MS) return had.isPrivate;
  if (known.size >= MAX_LOOKUPS) known.delete(known.keys().next().value);
  const entry = { at: Date.now() };
  entry.isPrivate = isDirect(ses, url)
    .then((direct) => direct && ses.resolveHost(host).then((r) => r.endpoints.some((e) => isPrivateHost(e.address)), () => false))
    .then((v) => { entry.isPrivate = v; return v; });
  known.set(host, entry);
  return entry.isPrivate;
}

// "report.pdf", then "report (1).pdf", skipping names a download still in
// flight has already taken.
const reserved = new Set();
function uniquePath(dir, name) {
  const safe = path.basename(String(name || 'download')).replace(/[\\/:*?"<>|\0]/g, '_') || 'download';
  const ext = path.extname(safe);
  const stem = safe.slice(0, safe.length - ext.length) || 'download';
  for (let i = 0; ; i++) {
    const p = path.join(dir, i ? `${stem} (${i})${ext}` : safe);
    if (!reserved.has(p) && !fs.existsSync(p)) { reserved.add(p); return p; }
  }
}

function guardSession(ses) {
  if (configured.has(ses)) return;
  configured.add(ses);
  // host:port the person let through a bad certificate on, this run only.
  ses.connCertAllowed = new Set();

  ses.setPermissionRequestHandler((wc, permission, callback, details = {}) => {
    const pane = paneOf(wc);
    const ok = ALLOWED.has(permission);
    if (!ok && pane) {
      const what = WHAT[permission] || permission;
      pane.note('warning', `Conn blocked ${what} for ${originOf(details.requestingUrl || wc?.getURL?.())}`);
    }
    callback(ok);
  });
  ses.setPermissionCheckHandler((_wc, permission) => ALLOWED.has(permission));

  ses.on('will-download', (_e, item, wc) => {
    const pane = paneOf(wc);
    let dir;
    try { dir = app.getPath('downloads'); } catch { dir = app.getPath('home'); }
    try { fs.mkdirSync(dir, { recursive: true }); } catch { /* setSavePath reports it */ }
    const file = uniquePath(dir, item.getFilename());
    item.setSavePath(file);
    pane?.downloadStarted({ url: item.getURL(), file });
    item.once('done', (_ev, state) => {
      reserved.delete(file);
      if (!pane) return;
      pane.downloadEnded();
      if (state === 'completed') pane.note('info', `Downloaded ${path.basename(file)} to ${file}`);
      else pane.note('error', `Download of ${path.basename(file)} ${state === 'cancelled' ? 'was cancelled' : 'failed'} (${item.getURL()})`);
    });
  });

  // The answer for a page from outside, once it is known where both ends are.
  const settle = async (d, isPrivate, cb) => {
    if (!await isPrivate) return cb({});
    await noting.get(d.webContents);
    if (fromLocalPage(d)) return cb({});
    paneOf(d.webContents)?.note('error', `Conn blocked ${originOf(initiatorOf(d))} from reaching private address ${d.url}`);
    cb({ cancel: true });
  };
  ses.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (d, cb) => {
    if (mayReachPrivate(d)) return cb({});
    const host = hostOf(d.url);
    const isAddress = net.isIP(host.replace(/^\[|\]$/g, ''));
    settle(d, isPrivateHost(host) || (!isAddress && answersPrivate(ses, d.url, host)), cb);
  });

  // The name can answer differently between the lookup and the connection, so
  // the address that did answer is looked at before the page gets a byte.
  ses.webRequest.onHeadersReceived((d, cb) => {
    if (!isPrivateHost(d.ip) || mayReachPrivate(d)) return cb({});
    settle(d, isDirect(ses, d.url), cb);
  });
  ses.webRequest.onResponseStarted((d) => {
    if (d.resourceType !== 'mainFrame' && d.resourceType !== 'subFrame') return;
    if (!isPrivateHost(d.ip)) return noteServed(d.webContents, d.url, false);
    if (d.webContents) noting.set(d.webContents, isDirect(ses, d.url).then((yes) => noteServed(d.webContents, d.url, yes)));
  });
}

/* A bad certificate is refused, which leaves Chromium's error and so the
   pane's error card. The one way through is a loopback host the person has
   said yes to, for a self-signed dev server. */
function certificateAllowed(ses, url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && isLoopback(u.hostname) && !!ses.connCertAllowed?.has(u.host);
  } catch { return false; }
}

function allowCertificate(ses, url) {
  const u = new URL(url);
  if (u.protocol !== 'https:' || !isLoopback(u.hostname)) throw new Error('only https on localhost can be let through');
  if (!ses.connCertAllowed) ses.connCertAllowed = new Set();
  ses.connCertAllowed.add(u.host);
}

module.exports = { guardSession, own, paneOf, isPrivateHost, isLocalOrigin, isLoopback, certificateAllowed, allowCertificate };
