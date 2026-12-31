'use strict';
const { WebContentsView, nativeImage, app, net, webContents, MessageChannelMain } = require('electron');
const { EventEmitter } = require('events');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { normalizeUrl, isAllowedUrl, engineOf } = require('./url');
const { screenshotFilePath } = require('./screenshot-path');
const { ensurePrivateDir } = require('./private-dir');
const paneSession = require('./pane-session');
const { Recorder } = require('./recorder');
const { modelFit, cut } = require('../shared/browser-tools');
const emulation = require('../shared/browser-emulation');
const { SecretGuard } = require('./secret-guard');
const { snapshotDiff } = require('../shared/snapshot-diff');

// Electron's default user agent names the app and Electron, and Google's
// sign-in refuses any browser that says so ("This browser or app may not be
// secure"). Strip those tokens and the pane reads as the Chromium it is.
function chromeUserAgent(ua) {
  return String(ua).replace(/\s(conn|Electron)\/\S+/gi, '');
}

// Set app-wide so sign-in popups, which the pane does not create, get it too.
app.userAgentFallback = chromeUserAgent(app.userAgentFallback);

// That alone no longer gets past Google: Electron's Chromium is a year behind
// and its client hints name no "Google Chrome", and Google turns away a Chrome
// that does not look like the real one. It does not check Firefox that way, so
// its sign-in host is told the pane is Firefox and is not sent the hints at all.
const GOOGLE_SIGN_IN = ['https://accounts.google.com/*'];

// A Firefox from a year ago would trip the same check, so the version follows
// the calendar: one release every four weeks since 128, kept one behind.
function firefoxUserAgent(platform = process.platform, now = Date.now()) {
  const v = 128 + Math.floor((now - Date.UTC(2024, 6, 9)) / (28 * 864e5)) - 1;
  const os = platform === 'win32' ? 'Windows NT 10.0; Win64; x64'
    : platform === 'darwin' ? 'Macintosh; Intel Mac OS X 10.15'
    : 'X11; Linux x86_64';
  return `Mozilla/5.0 (${os}; rv:${v}.0) Gecko/20100101 Firefox/${v}.0`;
}

function asFirefox(headers, ua) {
  const out = {};
  for (const [k, v] of Object.entries(headers)) {
    if (!/^sec-ch-ua/i.test(k) && k.toLowerCase() !== 'user-agent') out[k] = v;
  }
  out['User-Agent'] = ua;
  return out;
}

const isGoogleSignIn = (url) => /^https:\/\/accounts\.google\.com\//.test(String(url));

// Headers, once per session: a session keeps one onBeforeSendHeaders listener,
// and the pane and its sign-in popups share theirs.
const disguised = new WeakSet();
function disguiseGoogleSignIn(ses) {
  if (disguised.has(ses)) return;
  disguised.add(ses);
  const ua = firefoxUserAgent();
  ses.webRequest.onBeforeSendHeaders({ urls: GOOGLE_SIGN_IN }, (d, cb) => {
    cb({ requestHeaders: asFirefox(d.requestHeaders, ua) });
  });
}

// And the page's own navigator.userAgent, per webContents: a sign-in page that
// hears Firefox and reads Chrome is turned away as surely as plain Chrome.
function disguiseGoogleSignInPage(wc, userAgent = () => '') {
  disguiseGoogleSignIn(wc.session);
  const firefox = firefoxUserAgent();
  wc.on('did-start-navigation', (_e, url, _inPlace, isMainFrame) => {
    if (!isMainFrame) return;
    const want = isGoogleSignIn(url) ? firefox : userAgent() || app.userAgentFallback;
    if (wc.getUserAgent() !== want) wc.setUserAgent(want);
  });
}

// The preload is the helper the tools talk to, and frames need theirs too.
const PANE_PREFS = {
  sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true,
  preload: path.join(__dirname, 'page-script.js'), nodeIntegrationInSubFrames: true,
};

// Where a pane keeps its cookies, by the Keep cookies setting: one store per
// folder on disk (the default), one on disk every folder shares, or one per
// folder that lives in memory and is gone when Conn quits.
const COOKIE_MODES = ['project', 'shared', 'none'];

function partitionFor(project, mode = 'project') {
  if (mode === 'shared') return 'persist:conn-shared';
  const key = crypto.createHash('sha256').update(String(project || '')).digest('hex').slice(0, 16);
  return mode === 'none' ? `conn-temp-${key}` : `persist:conn-${key}`;
}

// A ref in a frame from another site names the frame: f12e3 (page-script.js).
const FRAME_REF = /^f(\d+)e\d+$/;
const MAX_FRAMES = 12;
const FRAME_LINES = 80;         // of one such frame, so an advert cannot fill a snapshot
const FRAME_WAIT_MS = 1500;     // a frame that does not answer is left out
// What a page needs before it can be used. Pictures, fonts and media are not.
const PAGE_WORK = new Set(['Document', 'Script', 'Stylesheet', 'XHR', 'Fetch']);
const READY_MS = 2500;          // the longest a loaded document is waited on to settle
const READY_QUIET_MS = 100;
const SHOT_LOAD_MS = 3000;      // and a picture waits this long for the page's own pictures
const MODIFIER_BITS = { alt: 1, control: 2, ctrl: 2, meta: 4, shift: 8 };
const KEY_CODES = {
  Return: 13, Tab: 9, Escape: 27, Backspace: 8, Delete: 46, Up: 38, Down: 40, Left: 37, Right: 39,
  PageUp: 33, PageDown: 34, Home: 36, End: 35, Space: 32,
};
const KEY_NAMES = { Return: 'Enter', Up: 'ArrowUp', Down: 'ArrowDown', Left: 'ArrowLeft', Right: 'ArrowRight', Space: ' ' };
const within = (promise, ms, what) => {
  let timer;
  return Promise.race([promise, new Promise((_r, rej) => { timer = setTimeout(() => rej(new Error(what)), ms); })]).finally(() => clearTimeout(timer));
};

/* One method of the helper in `frame`'s document (page-script.js), answered
   on a port only that document's helper holds. */
function askPage(frame, { method, args, seed, prefix }) {
  return new Promise((resolve, reject) => {
    const { port1, port2 } = new MessageChannelMain();
    port1.on('message', ({ data }) => { resolve(data); port1.close(); });
    port1.on('close', () => reject(new Error('the page went away before it answered')));
    port1.start();
    frame.postMessage('conn:page', { method, args, seed, prefix }, [port2]);
  });
}

const PAGE_GONE = 'the page crashed';
const RING = 300;
// In-flight requests only. A page that polls (an HMR socket, a dashboard) would
// otherwise leave one entry here per request for as long as the window is open.
const MAX_INFLIGHT = 500;
// A press opens one window, within the time Chromium lets a page act on it,
// and a tab has a few at most: a sign-in window and its helpers.
const GESTURE_MS = 5000;
const MAX_POPUPS = 4;
// Every screenshot the agent takes lands on disk and nothing ever collected
// them. Keep a working set; the agent only ever looks at the recent ones.
const MAX_SHOTS = 60;
// How long an action's result waits on the requests it started.
const SETTLE_MS = 1000;
// How long the page must go without a DOM change to count as settled after
// an action, inside the same SETTLE_MS the action's requests get.
const QUIET_MS = 150;
// How long an agent's hold keeps a hidden tab unthrottled after its last call.
const HOLD_GRACE_MS = 15000;
// How long a tab sits unseen and undriven before its page is let go (see
// #touch). CONN_DISCARD_MS shortens it for testing.
const DISCARD_AFTER_MS = Number(process.env.CONN_DISCARD_MS) > 0 ? Number(process.env.CONN_DISCARD_MS) : 10 * 60 * 1000;
// How long routine page events wait to share one state message.
const PUSH_MS = 32;
// How long a full-page capture waits for the page's cover to be drawn before it
// goes ahead without one, and for the page to be drawn again after.
const COVER_MS = 2000;
const TWO_FRAMES = 'new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))';
// A page's handlers have run by the time an action returns, but what they set
// off can start a frame later: a framework's effect runs after its render.
// Measured in the pane, a request a fill starts itself reaches main within
// 1 ms of the fill returning, and one started on the next frame within 19 ms.
// 80 ms, the beat press and hover already take after their input, is about
// four frames.
const BEAT_MS = 80;
// A stream stays open for as long as the page wants it, so an action's
// result does not wait for one to finish: an EventSource or WebSocket from
// the start, a fetch once its answer says text/event-stream.
const STREAM_TYPES = new Set(['EventSource', 'WebSocket']);
// Electron's own notices land in the page's console from its bundled scripts.
// They are about the app, never the page, so they are not the page's errors.
const ELECTRON_SOURCE = /^(?:electron\/|node:electron\/|sandbox_bundle|renderer_init)/;
const MAX_RECORDINGS = 20;

const ERR_ABORTED = -3;
const isMainFrameNavFail = (isMainFrame, code) => isMainFrame && code !== ERR_ABORTED;

const KEY_ALIASES = {
  enter: 'Return', esc: 'Escape', escape: 'Escape', tab: 'Tab', backspace: 'Backspace',
  delete: 'Delete', up: 'Up', down: 'Down', left: 'Left', right: 'Right',
  pageup: 'PageUp', pagedown: 'PageDown', home: 'Home', end: 'End', space: 'Space',
};

class BrowserPane extends EventEmitter {
  /* `editorTab` is a tab of the editor's own browser, for a chat beside the
     code (conn-ide's connTabs.ts). The page and its place on screen are the
     editor's, which the person uses like any other tab there. What is here
     only drives it: it makes no page, gives none back and moves none. */
  constructor(win, homeUrl, { project, searchEngine, cookieMode, inUse, editorTab } = {}) {
    super();
    this.editorTab = editorTab || null;
    this.win = win;
    this.searchEngine = searchEngine || (() => undefined);
    this.inUse = inUse || (() => false); // whether an agent mid-turn is on this tab
    this.person = false;            // whether the person has used it, which makes it theirs
    this.usedAt = Date.now();
    this.leftAt = 0;                // the first turn end since then that found it left behind
    this.popups = new Set();
    this.pressedAt = 0;             // when a person or an agent last pressed something in the page
    this.project = project || '';
    this.partition = partitionFor(this.project, cookieMode);
    this.console = [];
    this.network = [];
    this.seq = 0;                   // numbers every console and network row
    this.reported = null;           // the last row an action's result told
    this.reportedAt = 0;            // and when
    this.pending = new Set();
    this.reqs = new Map();          // requestId -> the bits needed to log a failure
    this.lastActivity = Date.now();
    this.debuggerAttached = false;
    this.emulation = null;
    this.emulationResetPending = false;
    this.visible = false;           // born parked; the window says when it is in the box
    this.box = { x: 4000, y: 40, width: 1280, height: 800 }; // where the window wants the view
    this.borrowed = false;          // #awake has the view; the window's moves wait for it
    this.peeking = null;            // peek() has the view, until this settles
    this.acting = 0;                // clicks and drags under way, which peek() keeps out of
    this.holds = 0;                 // agent tool calls in flight on this tab
    this.heldUntil = 0;             // and a grace after the last, so a turn's next call finds timers running
    this.throttled = true;
    this.retuneTimer = null;
    this.favicon = '';
    this.refBase = 0;               // the highest ref any of this tab's documents handed out
    this.frameRefs = new Map();     // and the same for each frame from another site, by its id
    this.docs = 0;                  // counts documents, so a snapshot is only compared within one
    this.scripted = null;           // the document an agent's script last ran in
    this.handled = null;            // and the one anybody last pressed or typed in
    this.lastDocument = null;       // the last request for a document, { url, method }
    this.posted = false;            // whether the page is the answer to a form
    this.scriptedPopups = new WeakSet(); // and the windows one may have reached
    this.readers = new Map();       // reader -> the snapshot it was last given whole
    this.guard = new SecretGuard(); // what the vault put in this tab's pages
    this.shotDir = ensurePrivateDir('conn-shots');
    this.#pruneShots();
    this.recorder = new Recorder({
      send: (method, params) => this.wc.debugger.sendCommand(method, params),
      attached: () => this.debuggerAttached,
      size: () => this.view.getBounds(),
      // A hidden view draws again when it is shown, even for the length of one
      // call, which is too short to reach the screen. One in the box already
      // draws, and hiding it to nudge it stops the frames.
      nudge: () => { if (!this.visible && !this.editorTab) { this.view.setVisible(true); this.view.setVisible(false); } },
      ended: (result) => this.emit('recorded', result),
      changed: () => { this.#touch(); if (!this.wc.isDestroyed()) { this.#retune(); this.emit('state', this.state()); } },
    });

    this.downloads = 0;             // counts downloads this tab started, so navigate can tell one apart
    this.downloading = 0;           // and those still running, which a discard would orphan
    this.discarded = null;          // what the tab showed when its page was let go, or null
    this.keptStore = null;          // its sessionStorage then, { origin, entries }, or null
    this.reviving = null;           // the load that brings it back, while it runs
    this.idleTimer = null;

    this.#makeView();
    if (homeUrl) this.navigate(homeUrl).catch(() => {});
    this.#touch();
  }

  /* The one place a page is made: at birth, and again when a discarded tab
     comes back. Everything a page needs from Conn is set up here, so the two
     cannot drift apart. */
  #makeView() {
    if (this.editorTab) {
      this.view = this.editorTab;
      this.wc = this.view.webContents;
      const placed = () => {
        this.win = this.editorTab.window;
        this.setBounds(this.editorTab.getBounds());
        this.setVisible(this.editorTab.visible);
        this.emit('placed');
      };
      placed();
      this.editorTab.onPlaced(placed);
      this.wc.once('destroyed', () => this.emit('gone'));
      this.#wireEvents();
      this.#attachDebugger();
      this.#retune();
      return;
    }
    this.view = new WebContentsView({
      webPreferences: { ...PANE_PREFS, partition: this.partition, ...(this.keptStore && { additionalArguments: ['--conn-kept-store'] }) },
    });
    this.view.setBorderRadius(10); // matches #paneslot's corners
    this.wc = this.view.webContents;
    paneSession.guardSession(this.wc.session);
    paneSession.own(this.wc, this);
    disguiseGoogleSignInPage(this.wc, () => this.emulation?.userAgent);
    if (this.emulation?.userAgent) this.wc.setUserAgent(this.emulation.userAgent);
    // Born parked and idle, so throttled like any hidden tab: #retune lifts it
    // while the tab is on screen, driven by an agent, or recording.
    this.throttled = true;
    this.wc.setBackgroundThrottling(true);
    this.win.contentView.addChildView(this.view);
    // Parked at a real size: the renderer refines this once it has measured,
    // but the page always has a viewport to lay out in. It takes that size
    // only from a box inside the window, so a hidden one starts there.
    this.view.setBounds(this.visible ? this.box : { ...this.box, x: 0, y: 0 });
    this.view.setVisible(this.visible);

    this.#wireEvents();
    this.#attachDebugger();
    this.#retune();
  }

  #wireEvents() {
    const wc = this.wc;
    // The person typing or clicking in the page is using it.
    wc.on('before-input-event', () => this.#pressed());
    // A load fires start, navigate, title, favicon, dom-ready and finish within
    // a few ms, and an SPA fires in-page navigations in bursts. Each was a full
    // state over IPC and a re-render of the bar, so they share one send a frame
    // or two later, read when it goes so it is the latest.
    const push = () => {
      if (this.pushTimer) return;
      this.pushTimer = setTimeout(() => {
        this.pushTimer = null;
        if (!wc.isDestroyed()) this.emit('state', this.state());
      }, PUSH_MS);
    };

    /* A page that commits a load takes the keyboard, wherever its view is:
       parked behind another chat's panel, or beside the chat box the person
       is typing in. Nothing gave it back, so their next keys went to a page
       they may not even see. A load the person started from the address bar
       (byPerson) keeps that focus, as in any browser; any other load hands
       the keyboard back to whatever had it. */
    wc.on('did-start-navigation', (_e, _url, inPlace, isMainFrame) => {
      if (!isMainFrame || inPlace || this.editorTab) return;
      const person = this.byPerson;
      this.byPerson = false;
      this.focusGuard = person || wc.isFocused() ? null : { prior: webContents.getFocusedWebContents() };
    });
    // Not inside the event: a focus moved while Chromium is still moving it
    // is dropped. The page takes it twice per load, hence the timer check.
    const giveBack = () => {
      const guard = this.focusGuard;
      if (!guard || guard.timer) return;
      guard.timer = setTimeout(() => {
        guard.timer = null;
        if (!wc.isDestroyed() && wc.isFocused()) this.#giveBack(guard.prior);
      }, 0);
    };
    wc.on('focus', giveBack);
    const unguard = () => {
      const guard = this.focusGuard;
      this.focusGuard = null;
      if (guard && !guard.timer && !wc.isDestroyed() && wc.isFocused()) this.#giveBack(guard.prior);
    };
    wc.on('did-stop-loading', unguard);
    wc.on('did-fail-load', unguard);

    wc.on('did-start-loading', push);
    wc.on('did-stop-loading', push);
    wc.on('page-title-updated', push);
    wc.on('did-navigate', (_e, url) => { this.docs++; this.posted = this.lastDocument?.method === 'POST' && this.lastDocument.url === url.split('#')[0]; this.readers.clear(); this.favicon = ''; this.#touch(); this.#refit(); push(); });
    wc.on('did-navigate-in-page', () => { this.#touch(); push(); });
    wc.on('did-finish-load', () => { this.#inject(); this.#refit(); push(); });
    wc.on('dom-ready', () => this.#inject());
    wc.on('page-favicon-updated', (_e, favicons) => {
      this.favicon = (favicons && favicons[0]) || '';
      push();
    });
    // DevTools takes the debugger when it opens; take it back when it closes,
    // whoever closed it, or the pane is left without one.
    wc.on('devtools-closed', () => { if (!this.debuggerAttached) this.#attachDebugger(); this.#touch(); });
    wc.debugger.on('message', (_e, method, params) => this.#onCdp(method, params));
    wc.debugger.on('detach', () => {
      this.debuggerAttached = false;
      this.recorder.end('detached');
    });
    wc.on('did-fail-load', (_e, code, desc, url, isMainFrame) => {
      if (isMainFrameNavFail(isMainFrame, code)) {
        this.#log(this.network, { kind: 'navigation-failed', url, code, desc });
        // failedUrl matters: after a failed load getURL() can still report the
        // previous page, and the error card needs the address that broke.
        this.emit('state', { ...this.state(), error: `${desc} (${code})`, failedUrl: url });
      }
    });
    // Electron 35+ hands one event with a string level ('debug', 'info',
    // 'warning', 'error') in place of the old positional arguments.
    wc.on('console-message', ({ level, message, lineNumber, sourceId }) => {
      this.emit('console', this.#log(this.console, { level: String(level), message, source: `${sourceId}:${lineNumber}` }));
    });
    // The editor asks about certificates, windows and downloads in its tabs.
    if (this.editorTab) {
      wc.ipc.on('conn:gesture', () => this.#pressed());
      const saving = (_e, item, from) => { if (from === wc) { this.downloadStarted({ url: item.getURL(), file: item.getSavePath() || item.getFilename() }); item.once('done', () => this.downloadEnded()); } };
      const { session } = wc;
      session.on('will-download', saving);
      wc.once('destroyed', () => session.off('will-download', saving));
      return;
    }
    // Refused unless it is a loopback https the person let through.
    wc.on('certificate-error', (e, url, error, _cert, callback) => {
      if (paneSession.certificateAllowed(wc.session, url)) {
        e.preventDefault();
        return callback(true);
      }
      this.note('error', `Certificate error (${error}) for ${url}`);
      callback(false);
    });
    // Told by Chromium which site is asking, and only while the page comes back.
    wc.ipc.on('conn:store', (e) => {
      const kept = this.keptStore;
      e.returnValue = kept && kept.origin === e.senderFrame?.origin ? kept.entries : null;
    });
    this.#guardOpens(wc);
    wc.on('will-navigate', (e, url) => {
      if (!isAllowedUrl(url)) e.preventDefault();
    });
  }

  // Somebody pressed or typed in the page: the agent when one of its calls is
  // running, and otherwise the person.
  #pressed() {
    this.handled = this.docs;
    if (!this.holds) this.person = true;
    this.#touch();
  }

  /* How the pane and every window it opens handle window.open. A scripted
     popup (window.open with features) is a sign-in flow: Google, GitHub and
     the rest report back through window.opener, so it has to be a real window
     that keeps its opener. That holds for a popup's own popups too, so a 2FA
     helper opened from the sign-in window does not replace it. Plain
     target=_blank links open in the pane rather than in a detached window.
     Either takes a press in the page first, and one press opens one. */
  #guardOpens(wc, scripted = () => this.scripted === this.docs) {
    wc.ipc.on('conn:gesture', () => { this.pressedAt = Date.now(); this.#pressed(); });
    wc.setWindowOpenHandler(({ url, disposition }) => {
      if (!isAllowedUrl(url)) return { action: 'deny' };
      const pressed = Date.now() - this.pressedAt < GESTURE_MS;
      this.pressedAt = 0;
      if (!pressed || this.popups.size >= MAX_POPUPS) {
        this.note('warning', `Conn blocked a window this page opened (${url}): ${pressed ? `it has ${MAX_POPUPS} open already` : 'nobody clicked for it'}`);
        return { action: 'deny' };
      }
      if (disposition === 'new-window') {
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            // Read now, not when the pane was made: a popped-out pane lives in
            // another window, and its popups belong in front of that one.
            parent: this.win,
            autoHideMenuBar: true,
            webPreferences: { ...PANE_PREFS, partition: this.partition },
          },
        };
      }
      this.navigate(url).catch(() => {});
      return { action: 'deny' };
    });
    wc.on('did-create-window', (child, { url }) => {
      // Its first page may be on its way already, before any listener below.
      if (isGoogleSignIn(url)) child.webContents.setUserAgent(firefoxUserAgent());
      // A sign-in window belongs to its pane and goes when the pane does.
      this.popups.add(child);
      if (scripted()) this.scriptedPopups.add(child);
      paneSession.own(child.webContents, this);
      child.once('closed', () => { this.popups.delete(child); this.#touch(); });
      disguiseGoogleSignInPage(child.webContents);
      child.webContents.on('will-navigate', (e, url) => { if (!isAllowedUrl(url)) e.preventDefault(); });
      this.#guardOpens(child.webContents, () => this.scriptedPopups.has(child));
    });
  }

  async #attachDebugger() {
    try {
      if (this.editorTab) this.editorTab.attachDebugger();
      else this.wc.debugger.attach('1.3');
      this.debuggerAttached = true;
      await this.wc.debugger.sendCommand('Network.enable');
      if (this.viewport) await this.#emulate();
      else if (this.emulationResetPending) await this.wc.debugger.sendCommand('Emulation.clearDeviceMetricsOverride');
      if (this.emulation || this.emulationResetPending) await this.#applyEmulation();
    } catch (err) {
      this.debuggerAttached = false;
    }
  }

  #onCdp(method, p) {
    if (method === 'Page.screencastFrame') return this.recorder.onFrame(p);
    this.lastActivity = Date.now();
    if (method === 'Network.requestWillBeSent') {
      if (p.type === 'Document') this.lastDocument = { url: p.request.url, method: p.request.method };
      this.pending.add(p.requestId);
      // Chromium does not promise a terminal event for every request: a page
      // torn down mid-flight simply stops reporting. Drop the oldest rather
      // than trust that each entry gets claimed.
      if (this.reqs.size >= MAX_INFLIGHT) {
        const oldest = this.reqs.keys().next().value;
        this.reqs.delete(oldest);
        this.pending.delete(oldest);
      }
      this.reqs.set(p.requestId, { url: p.request.url, method: p.request.method, t: Date.now(), needs: PAGE_WORK.has(p.type), ...(STREAM_TYPES.has(p.type) ? { stream: true } : {}) });
    } else if (method === 'Network.responseReceived') {
      const r = this.reqs.get(p.requestId);
      if (r) {
        r.status = p.response.status;
        r.type = p.type;
        if (p.response.mimeType === 'text/event-stream') r.stream = true;
        if (p.response.status >= 400) {
          this.#log(this.network, { kind: 'http', ...r });
        }
      }
    } else if (method === 'Network.loadingFailed') {
      const r = this.reqs.get(p.requestId) || {};
      this.reqs.delete(p.requestId);
      this.pending.delete(p.requestId);
      if (!p.canceled) {
        this.#log(this.network, { kind: 'failed', url: r.url, method: r.method, error: p.errorText });
      }
    } else if (method === 'Network.loadingFinished') {
      this.reqs.delete(p.requestId);
      this.pending.delete(p.requestId);
    }
  }

  // `t` is when the row was logged, even for a request row, which is built
  // from the request's own entry and its start time.
  #log(list, row) {
    const entry = { ...row, t: Date.now(), n: ++this.seq };
    list.push(entry);
    if (list.length > RING) list.shift();
    return entry;
  }

  // A line from Conn itself in the page's console, so the drawer shows it and
  // browser_console tells the agent why something it tried did not happen.
  note(level, message) {
    if (this.wc.isDestroyed()) return;
    this.emit('console', this.#log(this.console, { level, message, source: 'conn' }));
  }

  downloadStarted({ url, file }) {
    this.downloads++;
    this.downloading++;
    this.lastDownload = { url, file };
    this.note('info', `Downloading ${url} to ${file}`);
  }

  downloadEnded() {
    this.downloading = Math.max(0, this.downloading - 1);
    this.#touch();
  }

  async allowCertificate(url) {
    paneSession.allowCertificate(this.wc.session, url);
    return this.navigate(url);
  }

  // As executeJavaScript does: a page on its way in is waited for.
  async #loaded() {
    const { wc } = this;
    if (!wc.getURL() || wc.isLoadingMainFrame()) await new Promise((r) => wc.once('did-stop-loading', r));
  }

  /* A page whose process is gone answers nothing, and says nothing of it
     either, so whoever asked it would wait for ever. */
  #orGone(asked) {
    const { wc } = this;
    let gone;
    return Promise.race([asked, new Promise((_r, reject) => {
      gone = () => reject(new Error(PAGE_GONE));
      if (wc.isCrashed()) gone();
      else wc.once('render-process-gone', gone);
    })]).finally(() => wc.off('render-process-gone', gone));
  }

  // The helper starts on its first call in a document, numbering its refs on
  // from refBase, and watches the page for settle() from then.
  #inject() { return this.#js('refs').catch(() => {}); } // the page may be gone

  async #js(method, ...args) {
    const r = await this.#orGone(this.#loaded().then(() => askPage(this.wc.mainFrame, { method, args, seed: this.refBase, prefix: '' })));
    if (r.c > this.refBase) this.refBase = r.c;
    if (r.e) throw new Error(r.e);
    return r.v;
  }

  // --- frames from other sites ---------------------------------------------
  // The page's helper cannot see into one, but it has a helper of its own. Its
  // refs start with the frame's id, which says whom to ask.

  #frameOf(target) {
    const id = Number(FRAME_REF.exec(String(target ?? ''))?.[1]);
    if (!id) return null;
    const frame = this.wc.mainFrame.framesInSubtree.find((f) => f.frameTreeNodeId === id);
    if (!frame) throw new Error(`stale ref ${target}: its frame is gone from the page, take a fresh snapshot`);
    return frame;
  }

  async #frameJs(frame, method, args = [], wait = FRAME_WAIT_MS) {
    const id = frame.frameTreeNodeId;
    const r = await within(askPage(frame, { method, args, seed: this.frameRefs.get(id) || 0, prefix: `f${id}` }), wait, 'the frame did not answer');
    if (r.c > (this.frameRefs.get(id) || 0)) this.frameRefs.set(id, r.c);
    if (r.e) throw new Error(r.e);
    return r.v;
  }

  // Asks whichever document a target is in.
  #jsAt(target, method, ...args) {
    const frame = this.#frameOf(target);
    return frame ? this.#frameJs(frame, method, args, 5000) : this.#js(method, ...args);
  }

  // The frame at `path`, indexes down from `from`, as the helper counts them.
  #frameAt(from, path) {
    let frame = from;
    for (const index of path) frame = frame?.frames?.[index];
    return frame || null;
  }

  // Every frame that is not its parent's own site, which the page's script
  // does not already cover.
  #otherFrames() {
    return this.wc.mainFrame.framesInSubtree.filter((f) => f.parent && f.origin !== f.parent.origin && f.origin !== 'null').slice(0, MAX_FRAMES);
  }

  // Where a frame's own viewport starts in the page's.
  async #frameOffset(frame, show) {
    let x = 0;
    let y = 0;
    for (let f = frame; f.parent; f = f.parent) {
      const index = f.parent.frames.findIndex((k) => k.frameTreeNodeId === f.frameTreeNodeId);
      const at = await (f.parent.parent ? this.#frameJs(f.parent, 'framePlace', [[index], !!show]) : this.#js('framePlace', [index], !!show));
      x += at.x;
      y += at.y;
    }
    return { x, y };
  }

  // A target's box in the page's viewport, whichever document it is in.
  async #pointOf(target, show) {
    const p = await this.#jsAt(target, 'point', target, show);
    const frame = this.#frameOf(target);
    if (!frame) return p;
    const o = await this.#frameOffset(frame, true);
    return { ...p, x: p.x + o.x, y: p.y + o.y, rect: { ...p.rect, x: p.rect.x + o.x, y: p.rect.y + o.y }, frame: true };
  }

  // Puts each other-site frame's lines where the outline has it.
  async #withFrames(from, part, read, level = 0) {
    if (!part.frames?.length || level > 2) return part.lines;
    const inside = await Promise.all(part.frames.slice(0, MAX_FRAMES).map(async (f) => {
      const frame = this.#frameAt(from, f.path);
      if (!frame) return [];
      try {
        const sub = await this.#frameJs(frame, ...read(f.depth));
        const lines = await this.#withFrames(frame, sub, read, level + 1);
        return sub.cut ? [...lines, `${'  '.repeat(f.depth)}… more in this frame`] : lines;
      } catch { return []; }
    }));
    const out = [...part.lines];
    for (let i = inside.length - 1; i >= 0; i--) out.splice(part.frames[i].line, 0, ...inside[i]);
    return out;
  }

  // --- what the vault filled ------------------------------------------------

  // The site whose form a target is in, a payment frame's own and not the
  // page's, and whether it is a password field: { origin, password }. The site
  // is Chromium's answer about the frame, never anything the page said.
  async fieldInfo(target) {
    this.#unscripted();
    const info = await this.#jsAt(target, 'fieldInfo', target);
    return { ...info, origin: (this.#frameOf(target) || this.wc.mainFrame).origin };
  }

  // `label` is what the agent sees wherever the value would have shown, and
  // `origin` the site it may go to.
  async fillSecret(target, value, { label, field, origin }) {
    this.#unscripted();
    // Guarded first: a page may show the value the moment it has it.
    this.guard.add(label, field, value);
    await this.#jsAt(target, 'fillSecret', target, value, origin);
  }

  // A code split one character to a box moves on by itself as it is typed.
  async typeSecret(target, value, { label, field, origin }) {
    this.#unscripted();
    this.guard.add(label, field, value);
    await this.#jsAt(target, 'markSecret', target, origin);
    // A page can move the keyboard while it is typed, out of a frame's boxes
    // and into its own.
    const still = async () => {
      let there = await this.#jsAt(target, 'typingSecret');
      for (let f = this.#frameOf(target); there && f?.parent; f = f.parent) {
        const index = f.parent.frames.findIndex((k) => k.frameTreeNodeId === f.frameTreeNodeId);
        there = await (f.parent.parent ? this.#frameJs(f.parent, 'activeFrame') : this.#js('activeFrame')) === index;
      }
      if (!there) throw new Error('the page moved the keyboard away, so the code was not finished');
    };
    await this.type(value, { target, delay: 40, still });
  }

  /* A script the agent ran can wait in the page for a value and hand it back
     in a form scrub() does not know. One goes with its document, but in a
     window the page opened it outlives a reload and can still reach in here. */
  #unscripted() {
    if (this.scripted === this.docs) throw new Error('A script ran on this page, and it could read what the vault puts in. Reload the page, then fill it before running any script on it.');
    if ([...this.popups].some((w) => this.scriptedPopups.has(w))) throw new Error('A script ran on a page that has another window open, and it could read what the vault puts in. Ask the person to close that window, then reload the page.');
  }

  /* Before a tool runs on a page the vault filled. The page is asked whether
     it still holds a value only when that decides something; a document that
     no longer does has its scripts and HTML open to the agent again. */
  async vet(tool, args) {
    if (!this.guard.holding) return;
    const why = this.guard.refuses(tool, args);
    if (!why && tool !== 'screenshot') return;
    let held = false;
    let shown = false;
    try {
      const all = await Promise.all([this.#js('holds', this.guard.values), ...this.#otherFrames().map((f) => this.#frameJs(f, 'holds', [this.guard.values]))]);
      held = all.some((r) => r?.held);
      shown = all.some((r) => r?.shown);
    } catch { held = shown = true; } // a page that will not say is taken to
    if (!held) this.guard.holding = false;
    else if (why) throw new Error(why);
    else if (shown) throw new Error('This page is showing something filled from the vault, so no picture of it was taken. Use a snapshot instead.');
  }

  setBounds(b) {
    this.bounds = b;
    this.box = {
      x: Math.round(b.x), y: Math.round(b.y),
      width: Math.max(0, Math.round(b.width)), height: Math.max(0, Math.round(b.height)),
    };
    if (this.borrowed || this.discarded || this.editorTab) return;
    this.view.setBounds(this.box);
    this.cover?.setBounds(this.box);
    if (this.viewport) this.#emulate().catch(() => {});
  }

  /* A page that has just loaded, or been given another size, can go on drawing
     on a surface of its unscaled size, so in a device frame grown past it the
     right and the bottom stay cut off. Only
     the view changing size makes a new one, and the page, whose own size is
     the emulated one, never hears of it. */
  #refit() {
    if (!this.viewport || !this.visible || this.borrowed || this.discarded || this.editorTab) return;
    this.view.setBounds({ ...this.box, width: Math.max(0, this.box.width - 1) });
    this.view.setBounds(this.box);
  }

  // Any state that goes out is a whole snapshot, so it answers a push still
  // waiting: an error card must not be followed by an older-looking state.
  emit(event, ...args) {
    if (event === 'state' && this.pushTimer) { clearTimeout(this.pushTimer); this.pushTimer = null; }
    return super.emit(event, ...args);
  }

  // The keyboard goes back to `prior`, or to the window's own page when
  // nothing had it. Conn in the background is left there: the keyboard is put
  // right when the person comes back to the window.
  #giveBack(prior) {
    const to = prior && !prior.isDestroyed() ? prior : this.win.webContents;
    if (!to || to.isDestroyed() || to === this.wc) return;
    if (this.win.isFocused() || prior) { to.focus(); return; }
    this.win.once('focus', () => {
      if (!this.wc.isDestroyed() && this.wc.isFocused() && !to.isDestroyed()) to.focus();
    });
  }

  // A discarded tab put in the box is made again at once, so the box is never
  // empty; its page follows when the load lands.
  setVisible(v) {
    const moved = v !== this.visible;
    this.visible = v;
    if (v && this.discarded) this.revive().catch(() => {});
    if (!this.borrowed && !this.discarded && !this.editorTab) this.view.setVisible(v);
    this.cover?.setVisible(v);
    if (v) this.#refit();
    this.#retune();
    // Every tab hears this whenever any of them changes places. Only the one
    // that moved was being used.
    if (moved) this.#touch();
  }

  /* A hidden tab is throttled like a background tab in any browser: timers
     slow to once a second and rAF stops. That is only wrong while something
     needs the page live: the person looking at it, an agent driving it (its
     waits and timers must run at speed), or a screencast. An agent's calls
     come a model round trip apart, so a hold lingers HOLD_GRACE_MS after the
     last call ends rather than dropping between two steps of one task. */
  hold() {
    this.holds += 1;
    // The editor lets go of it when its own tools are closed.
    if (this.editorTab && !this.debuggerAttached) this.#attachDebugger();
    this.#retune();
    this.#touch();
  }

  release() {
    this.holds = Math.max(0, this.holds - 1);
    this.heldUntil = Date.now() + HOLD_GRACE_MS;
    this.#retune();
    this.#touch();
  }

  /* A tab nobody has looked at or driven for DISCARD_AFTER_MS gives its page
     back, the way a browser discards a background tab: the renderer process
     is what a parked tab costs, and a folder of old tabs adds up. The tab
     itself stays, with its id, its place in the strip and its agent, and comes
     back on the url it was on the next time anything needs the page. One
     timer per tab, pushed back by any use, and checked again when it fires. A
     page with something typed in it, one that answered a form and one an agent
     is still on are kept, however long it takes. */
  #touch() {
    if (this.disposed) return;
    this.usedAt = Date.now();
    this.#wait();
  }

  #wait() {
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => this.#idle(), DISCARD_AFTER_MS);
    this.idleTimer.unref?.();
  }

  async #idle() {
    this.idleTimer = null;
    if (this.#discardable()) {
      const { docs } = this;
      const left = await this.#resting();
      // Asked of the page, so it may have been used or gone meanwhile.
      if (left && docs === this.docs && this.#discardable()) { this.#discard(left.store); return; }
    }
    if (!this.disposed && !this.idleTimer) this.#wait();
  }

  /* The agent that opened this tab is done with it. A page that was only read
     comes back as it was, so it need not wait to be let go. One that anybody
     pressed, typed or ran a script in waits like any other tab. */
  rest() {
    if (this.usedAt > this.leftAt) this.leftAt = Date.now();
    if (this.discarded || this.handled === this.docs || this.scripted === this.docs) return;
    this.heldUntil = 0;
    clearTimeout(this.idleTimer);
    this.#idle();
  }

  // Asleep, and unused since a turn ended at least as long ago as a tab is left
  // before it sleeps. A turn that ran longer than that forgot nothing yet.
  get forgotten() { return !!this.discarded && this.leftAt >= this.usedAt && Date.now() - this.leftAt >= DISCARD_AFTER_MS; }

  // Something is going on in it that closing the tab would cut off.
  get occupied() {
    if (this.recorder.recording || this.popups.size || this.downloading) return true;
    try { return !this.discarded && this.wc.isDevToolsOpened(); } catch { return false; }
  }

  // What the page would lose, or null when it must not be let go.
  async #resting() {
    if (!this.wc.getURL()) return { store: null };
    try {
      const { mainFrame } = this.wc;
      const [top, ...rest] = await Promise.all([
        within(this.#js('resting'), FRAME_WAIT_MS, 'the page did not answer'),
        // A frame that does not answer has nothing of ours to ask, as in #withFrames.
        ...mainFrame.framesInSubtree.filter((f) => f !== mainFrame).map((f) => this.#frameJs(f, 'resting').catch(() => null)),
      ]);
      if (top.unsaved || rest.some((r) => r?.unsaved)) return null;
      return { store: top.store && { origin: mainFrame.origin, entries: top.store } };
    } catch { return null; }
  }

  // Anything in doubt keeps the page: a page let go by mistake loses its
  // form and its live state, and one kept costs a process.
  #discardable() {
    if (this.editorTab || this.disposed || this.discarded || this.reviving || this.wc.isDestroyed()) return false;
    if (this.visible || this.borrowed || this.holds > 0 || this.heldUntil > Date.now()) return false;
    if (this.occupied || this.posted || this.inUse()) return false;
    try {
      if (this.wc.isLoading() || this.wc.isCurrentlyAudible()) return false;
    } catch { return false; }
    return true;
  }

  #discard(store = null) {
    const was = this.state();
    // Back and forward come back with the page: the entries and where in them
    // it stood are handed to the new page on revive.
    let history = null;
    try {
      const nav = this.wc.navigationHistory;
      history = { entries: nav.getAllEntries(), index: nav.getActiveIndex() };
    } catch {}
    this.discarded = { ...was, loading: false, recording: false, discarded: true };
    this.discardedHistory = history;
    this.keptStore = store;
    this.#dropView();
    this.emit('state', this.state());
  }

  /* The page again, on the url it was on. Its refs keep counting from where
     they were, so a ref from before the discard reads as stale rather than
     landing on whatever took its number. Console and network start empty:
     what they held was the old page's. Callers that need the page await this;
     two at once share the one load. */
  revive() {
    if (this.reviving) return this.reviving;
    if (!this.discarded || this.disposed) return Promise.resolve();
    const { url } = this.discarded;
    const history = this.discardedHistory;
    this.discarded = null;
    this.discardedHistory = null;
    this.console.length = 0;
    this.network.length = 0;
    this.reqs.clear();
    this.pending.clear();
    this.#makeView();
    this.reviving = this.#restore(history, url)
      .catch(() => {})
      .then(() => { this.reviving = null; this.keptStore = null; this.#touch(); });
    return this.reviving;
  }

  /* The tab on another cookie store, after Keep cookies changed. A session is
     fixed when a page is made, so the page is let go and made again on the
     new one, at the url it was on, the way a discarded tab comes back. */
  rehome(mode) {
    const partition = partitionFor(this.project, mode);
    if (partition === this.partition || this.disposed || this.editorTab) return Promise.resolve();
    if (this.discarded) { this.partition = partition; this.keptStore = null; return Promise.resolve(); }
    const busy = this.reviving || Promise.resolve();
    return busy.then(() => {
      if (this.disposed) return;
      for (const w of this.popups) { try { if (!w.isDestroyed()) w.destroy(); } catch {} }
      this.popups.clear();
      this.recorder.end('closed');
      this.#discard();
      this.partition = partition;
      return this.revive();
    });
  }

  // Cookies copied in from another browser, onto this tab's own store.
  async importCookies(cookies) {
    let ok = 0;
    const failed = [];
    for (const c of cookies) {
      try { await this.wc.session.cookies.set(c); ok++; } catch { failed.push(c.name); }
    }
    return { ok: true, imported: ok, failed: failed.length };
  }

  // The old history if every entry is still one the pane may open, else just
  // the url it was on.
  #restore(history, url) {
    const ok = history?.entries?.length && history.entries.every((e) => isAllowedUrl(e.url))
      && history.index >= 0 && history.index < history.entries.length;
    if (ok) {
      const settled = settle(this.wc);
      return this.wc.navigationHistory.restore({ entries: history.entries, index: history.index })
        .then(() => settled)
        .catch(() => (url && isAllowedUrl(url) ? this.navigate(url) : undefined));
    }
    return url && isAllowedUrl(url) ? this.navigate(url) : Promise.resolve();
  }

  // The view and its page go; the tab object stays. Shared by discard and
  // dispose so a page is let go one way.
  #dropView() {
    clearTimeout(this.retuneTimer);
    clearTimeout(this.pushTimer);
    this.pushTimer = null;
    if (this.editorTab) { this.editorTab.close(); return; }
    try { if (this.debuggerAttached) this.wc.debugger.detach(); } catch {}
    this.debuggerAttached = false;
    try { this.win.contentView.removeChildView(this.view); } catch {}
    try { this.wc.close(); } catch {}
  }

  #retune() {
    if (this.wc.isDestroyed()) return;
    clearTimeout(this.retuneTimer);
    this.retuneTimer = null;
    const grace = this.heldUntil - Date.now();
    const live = this.visible || this.holds > 0 || grace > 0 || this.recorder.recording;
    if (this.throttled === live) {
      this.throttled = !live;
      try { this.wc.setBackgroundThrottling(!live); } catch {}
    }
    if (!this.visible && !this.holds && grace > 0) this.retuneTimer = setTimeout(() => this.#retune(), grace + 50);
  }

  // The project this pane belonged to has closed. A WebContentsView left in the
  // window keeps a renderer process alive and holds the debugger open, and
  // neither of those has anything left to show, so both go.
  dispose() {
    this.disposed = true;
    clearTimeout(this.idleTimer);
    this.recorder.end('closed');
    this.#dropView();
    for (const w of this.popups) { try { if (!w.isDestroyed()) w.destroy(); } catch {} }
    this.popups.clear();
    this.removeAllListeners();
  }

  // A still of the page, for the shell to paint in the pane's place while the
  // real view is hidden. Nothing lands on disk: this is thrown away seconds
  // later, and screenshot() is the one that keeps a file.
  async still() { return (await this.#picture())?.toDataURL() ?? null; }

  async #picture() {
    if (this.discarded) return null;
    try {
      // Cropped to the view: under an emulated viewport the capture comes back
      // at the emulated size, with the scaled page in its corner.
      const { width, height } = this.view.getBounds();
      const img = await this.wc.capturePage({ x: 0, y: 0, width, height });
      return img.isEmpty() ? null : img;
    } catch {
      return null;
    }
  }

  /* A capture through the debugger draws the page unscaled for as long as it
     takes, on screen too, and one of the whole page at its full length: in a
     device frame the page jumped to another size with a gap beside it. A picture of the page as it was
     stands in front of it until it is drawn right again. Only a web view is
     ever drawn above another one, so the picture is a page of its own. */
  async #covered(fn) {
    const picture = this.visible && this.viewport && !this.cover && !this.editorTab ? await this.#picture() : null;
    if (!picture) return fn();
    const parent = this.win.contentView;
    const cover = new WebContentsView({
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, focusOnNavigation: false, backgroundThrottling: false },
    });
    this.cover = cover;
    const wc = cover.webContents;
    try {
      cover.setBackgroundColor('#00000000');
      cover.setBorderRadius(10);
      cover.setBounds(this.box);
      cover.setVisible(this.visible);
      parent.addChildView(cover, parent.children.indexOf(this.view) + 1);
      const drawn = wc.loadURL('about:blank').then(() => wc.executeJavaScript(`(async () => {
        const img = new Image();
        img.style.cssText = 'position:fixed;inset:0;width:100%;height:100%';
        img.src = ${JSON.stringify(picture.toDataURL())};
        await img.decode();
        document.body.append(img);
        await ${TWO_FRAMES};
      })()`)).catch(() => {});
      await Promise.race([drawn, sleep(COVER_MS)]);
      return await fn();
    } finally {
      await Promise.race([this.#js('twoFrames').catch(() => {}), sleep(COVER_MS)]);
      this.cover = null;
      try { parent.removeChildView(cover); } catch { /* window already gone */ }
      if (!wc.isDestroyed()) wc.close();
    }
  }

  // A read: a discarded tab answers from what it remembered, and stays let go.
  state() {
    if (this.discarded) {
      return { ...this.discarded, viewport: this.viewport ? `${this.viewport.width}x${this.viewport.height}` : '', emulation: emulation.summary(this.emulation) };
    }
    return {
      url: this.wc.getURL(),
      title: this.wc.getTitle(),
      loading: this.wc.isLoading(),
      canGoBack: this.wc.navigationHistory.canGoBack(),
      canGoForward: this.wc.navigationHistory.canGoForward(),
      favicon: this.favicon || '',
      // The agent can set this too, and the shell has to draw the frame for it.
      viewport: this.viewport ? `${this.viewport.width}x${this.viewport.height}` : '',
      emulation: emulation.summary(this.emulation),
      recording: this.recorder.recording,
    };
  }

  // --- agent-facing tools -------------------------------------------------

  /* A document that can be used: committed, parsed, and quiet, with nothing
     it needs still on its way. Its pictures may still be coming. Resolves
     false when there was no such moment, and the whole load decides. */
  #usable() {
    let stop;
    const when = new Promise((resolve) => {
      const { wc } = this;
      stop = (v) => { wc.off('did-navigate', committed); wc.off('dom-ready', ready); wc.off('did-fail-load', failed); resolve(v); };
      const failed = (_e, code, _d, _u, main) => { if (main) stop(false); };
      const committed = () => { wc.once('dom-ready', ready); };
      const ready = async () => {
        const until = Date.now() + READY_MS;
        let since = Date.now();
        while (Date.now() < until && !wc.isDestroyed()) {
          if ([...this.reqs.values()].some((r) => r.needs && !r.stream)) since = Date.now();
          else if (Date.now() - since >= READY_QUIET_MS) break;
          await sleep(25);
        }
        if (!wc.isDestroyed()) await this.quiet(until - Date.now());
        stop(!wc.isDestroyed());
      };
      wc.once('did-navigate', committed);
      wc.on('did-fail-load', failed);
    });
    return { when, stop };
  }

  /* `outline`, which an agent's call sets, hands back the page's first lines
     with the load, since reading the page is the next thing it does, and
     answers once the page can be used rather than once its last picture is
     in. Neither applies to a page this machine or network serves: that is the
     person's own app, which the agent knows, and whose load is short. */
  // Once more when the page's process dies on the way, which is seldom the page's doing.
  async navigate(url, opts) {
    for (const last of [false, true]) {
      const { wc } = this;
      let gone;
      const crashed = new Promise((resolve) => wc.once('render-process-gone', gone = () => resolve(PAGE_GONE)));
      const out = await Promise.race([this.#load(url, opts), crashed]).finally(() => wc.off('render-process-gone', gone));
      if (out !== PAGE_GONE) return out;
      if (last) break;
    }
    this.emit('state', { ...this.state(), error: PAGE_GONE, failedUrl: String(url) });
    return { ...this.state(), requested: String(url), error: PAGE_GONE };
  }

  async #load(url, { timeout = 30000, outline = 0, reader = null } = {}) {
    let target;
    try {
      target = normalizeUrl(url, { engine: this.searchEngine() });
    } catch (e) {
      const err = e.message || String(e);
      this.emit('state', { ...this.state(), error: err, failedUrl: String(url) });
      return { ...this.state(), requested: String(url), error: err };
    }
    const done = new Promise((res) => {
      const finish = () => { clearTimeout(t); cleanup(); res(); };
      const fail = (_e, code, desc, _url, isMainFrame) => {
        if (!isMainFrameNavFail(isMainFrame, code)) return;
        clearTimeout(t);
        cleanup();
        res({ error: `${desc} (${code})` });
      };
      const cleanup = () => {
        this.wc.off('did-finish-load', finish);
        this.wc.off('did-fail-load', fail);
      };
      const t = setTimeout(() => { cleanup(); res({ warning: 'load timed out, returning current state' }); }, timeout);
      this.wc.once('did-finish-load', finish);
      this.wc.on('did-fail-load', fail);
    });
    this.console.length = 0;
    this.network.length = 0;
    // These describe the page being left. waitFor({networkIdle}) reads
    // pending.size, so a stale entry here hangs the next wait to its timeout.
    this.reqs.clear();
    this.pending.clear();
    let loadError = null;
    let superseded = false;
    const downloads = this.downloads;
    const web = outline > 0 && !paneSession.isLocalOrigin(target);
    const usable = web ? this.#usable() : null;
    const loaded = this.wc.loadURL(target).catch((e) => {
      // Another navigation started before this one finished, so this load was
      // dropped for it. That is not a page failing to load, and reporting it as
      // one put the error card over the page that did load.
      if (e.errno === ERR_ABORTED || e.code === 'ERR_ABORTED') superseded = true;
      else loadError = e.message;
    });
    const early = web && await Promise.race([loaded.then(() => false), usable.when]);
    usable?.stop(false);
    if (!early) await loaded;
    // A link to a file is dropped as a page load the moment it turns out to
    // be a download, which reads as aborted or failed, and the session's
    // will-download can land a moment after loadURL has already rejected.
    if (loadError || superseded) {
      for (let i = 0; i < 10 && this.downloads === downloads; i++) await sleep(100);
    }
    if (this.downloads !== downloads) {
      return { ...this.state(), requested: target, download: this.lastDownload, note: `downloaded to ${this.lastDownload.file}, the page did not change` };
    }
    if (superseded) return { ...this.state(), requested: target, warning: 'superseded by another navigation' };
    const r = early ? null : await done;
    await this.#inject();
    const out = { ...this.state(), requested: target, ...(early && { loading: false }), ...(loadError ? { error: loadError } : {}), ...(r || {}) };
    if (web && !out.error) out.outline = await this.snapshot({ max: outline, reader }).catch(() => null);
    if (out.error) {
      this.emit('state', { ...this.state(), error: out.error, failedUrl: target });
    }
    return out;
  }

  async back() {
    if (!this.wc.navigationHistory.canGoBack()) return { ...this.state(), note: 'no earlier entry in history' };
    this.wc.navigationHistory.goBack();
    await settle(this.wc);
    return this.state();
  }
  async forward() {
    if (!this.wc.navigationHistory.canGoForward()) return { ...this.state(), note: 'no later entry in history' };
    this.wc.navigationHistory.goForward();
    await settle(this.wc);
    return this.state();
  }
  async reload() { this.wc.reload(); await settle(this.wc); return this.state(); }
  async hardReload() { this.wc.reloadIgnoringCache(); await settle(this.wc); return this.state(); }
  async clearData(kind) {
    const ses = this.wc.session;
    if (kind === 'cache') await ses.clearCache();
    else if (kind === 'cookies') await ses.clearStorageData({ storages: ['cookies'] });
    else if (kind === 'history') {
      this.wc.navigationHistory.clear();
    }
    return { ok: true };
  }
  async stop() { this.wc.stop(); return this.state(); }

  async find(query, max = 20) {
    await this.#settled();
    const cap = Math.max(1, Math.floor(Number(max) || 20));
    const read = () => ['hits', [String(query ?? ''), cap]];
    const part = await this.#js('hits', String(query ?? ''), cap);
    const lines = await this.#withFrames(this.wc.mainFrame, part, read);
    if (!lines.length) return `no element matches ${JSON.stringify(query)}`;
    const shown = lines.slice(0, cap);
    if (part.cut || lines.length > cap) shown.push(`… stopped at ${cap} matches; pass max for more, or narrow the query`);
    return shown.join('\n');
  }

  /* `reader` names who is reading, when it is an agent that keeps what it was
     given: a page it has whole comes back as what changed since. `full` hands
     over all of it again. */
  async snapshot({ max, reader = null, full = false } = {}) {
    await this.#settled();
    const cap = Number(max) || 600;
    const part = await this.#js('outline', { max: cap });
    const all = await this.#withFrames(this.wc.mainFrame, part, (depth) => ['outline', [{ max: Math.min(cap, FRAME_LINES), depth }]]);
    const lines = all.slice(0, cap);
    const cutShort = part.cut || all.length > cap;
    const head = part.head.join('\n');
    const was = reader && this.readers.get(reader);
    // Only a whole page is worth comparing with, and only within its document.
    if (reader) {
      if (cutShort) this.readers.delete(reader);
      else this.readers.set(reader, { doc: this.docs, lines });
    }
    const diff = was && !full && !cutShort && was.doc === this.docs && lines.length ? snapshotDiff(was.lines, lines) : null;
    if (diff) return `${head}\n\n${diff}`;
    return `${head}\n\n${[...(lines.length ? lines : ['(no interactive elements found)']), ...(cutShort ? [`… stopped at ${cap} lines; pass max for more`] : [])].join('\n')}`;
  }

  // A reader that no longer has what it read: a new session, a compacted one.
  forgetReader(prefix) { for (const key of this.readers.keys()) if (key.startsWith(prefix)) this.readers.delete(key); }

  /* Files into a page's file input, by path. The debugger sets them, as a
     file dialog would; the caller has already judged the paths. */
  async upload(target, files) {
    if (this.#frameOf(target)) throw new Error('a file field in a frame from another site cannot be filled; ask the person to add the file there');
    if (!this.debuggerAttached) throw new Error('files cannot be added while DevTools is open on this tab');
    const mark = `conn-${crypto.randomUUID()}`;
    // By ref the button may be what the page shows and the input hidden beside it.
    await this.#js('fileField', target, mark);
    const { result } = await this.wc.debugger.sendCommand('Runtime.evaluate', {
      expression: `(() => { const look = (d) => { const e = d.querySelector('[data-conn-file="${mark}"]'); if (e) return e; for (const f of d.querySelectorAll('iframe')) { try { const h = f.contentDocument && look(f.contentDocument); if (h) return h; } catch {} } return null; }; return look(document); })()`,
    });
    try {
      if (!result?.objectId) throw new Error('that file field is gone from the page, take a fresh snapshot');
      await this.wc.debugger.sendCommand('DOM.setFileInputFiles', { files, objectId: result.objectId });
    } finally {
      await this.#js('fileDone', mark).catch(() => {});
      if (result?.objectId) this.wc.debugger.sendCommand('Runtime.releaseObject', { objectId: result.objectId }).catch(() => {});
    }
    return { ok: true, uploaded: files.map((f) => path.basename(f)) };
  }

  // The defaults are what the conn CLI prints. An agent's tools ask for less
  // (READ in shared/browser-tools.js), and a cut says how much there was.
  async text(max) {
    const cap = Number(max) || 20000;
    const t = await this.#js('text');
    return t.length > cap ? `${cut(t, cap)}\n… truncated at ${cap} of ${t.length} characters; pass max for more` : t;
  }

  async html(max) {
    const cap = Number(max) || 200000;
    const h = await this.#js('html');
    return h.length > cap ? `${cut(h, cap)}\n<!-- truncated at ${cap} of ${h.length} characters; pass max for more -->` : h;
  }

  // Until the page has drawn a frame, Chromium has nothing to hit-test a press
  // against and drops it, though the move before it gets through. A page that
  // has just loaded often has not drawn yet. One the window is about to put in
  // the box draws once it is there, so that wait comes first: waking a tab
  // while the window moves it into the box shifts it under the press. A tab
  // that is still parked after it, such as a subagent's behind the person's,
  // only draws while #awake shows it.
  async click(target, opts = {}) {
    if (!target && !(Number.isFinite(opts.x) && Number.isFinite(opts.y))) throw new Error('click needs a target, or x and y');
    return this.#input('click', () => this.#press(target, opts));
  }

  // A real drag: press at `from`, move there in steps with the button held,
  // release at `to`. Each end is a ref, a selector or { x, y } in the viewport.
  async drag(from, to, { steps = 10 } = {}) {
    return this.#input('drag', async () => {
      const a = await this.#where(from, 'move');
      const b = await this.#where(to);
      const n = Math.max(1, Math.min(100, Math.floor(Number(steps) || 10)));
      // Through the debugger when it is ours: each event is delivered and
      // acknowledged in turn. sendInputEvent's moves wait for a frame, and a
      // hidden tab woken by #awake stops drawing after its first, so every
      // move after the first was lost there.
      const cdp = this.debuggerAttached;
      const send = (type, x, y, buttons) => (cdp
        ? this.wc.debugger.sendCommand('Input.dispatchMouseEvent', { type, ...this.#inView({ x, y }), button: type === 'mouseMoved' && !buttons ? 'none' : 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : 1 })
        : (this.wc.sendInputEvent({ type: { mouseMoved: 'mouseMove', mousePressed: 'mouseDown', mouseReleased: 'mouseUp' }[type], ...this.#inView({ x, y }), button: 'left', clickCount: 1, ...(buttons && type === 'mouseMoved' ? { modifiers: ['leftbuttondown'] } : {}) }), Promise.resolve()));
      // A hidden tab only takes input while it draws, and a woken view stops
      // drawing after one frame. A screencast, acknowledged frame by frame,
      // keeps it drawing for the length of the drag (as a recording does).
      const cast = cdp && !this.visible && !this.recorder.recording;
      const ack = (_e, method, params) => {
        if (method === 'Page.screencastFrame') this.wc.debugger.sendCommand('Page.screencastFrameAck', { sessionId: params.sessionId }).catch(() => {});
      };
      if (cast) {
        this.wc.debugger.on('message', ack);
        await this.wc.debugger.sendCommand('Page.startScreencast', { format: 'jpeg', quality: 10, maxWidth: 64, maxHeight: 64 }).catch(() => {});
      }
      try {
      await send('mouseMoved', a.x, a.y, 0);
      await send('mousePressed', a.x, a.y, 1);
      for (let i = 1; i <= n; i++) {
        const x = Math.round(a.x + ((b.x - a.x) * i) / n);
        const y = Math.round(a.y + ((b.y - a.y) * i) / n);
        await send('mouseMoved', x, y, 1);
        await sleep(16);
      }
      await this.#js('cursor', b.x, b.y, 'click').catch(() => {});
      await send('mouseReleased', b.x, b.y, 0);
      } finally {
        if (cast) {
          await this.wc.debugger.sendCommand('Page.stopScreencast').catch(() => {});
          this.wc.debugger.off('message', ack);
        }
      }
      await sleep(120);
      return { ok: true, dragged: `${label(from)} to ${label(to)}`, from: a, to: b };
    });
  }

  // Mouse input needs a page that has drawn: one that has not drops the
  // event. A tab still parked after the window's own move only draws while
  // #awake shows it.
  async #input(what, fn) {
    this.acting += 1;
    try {
      // A page a peek woke stops drawing when the peek ends, mid-click.
      await this.peeking;
      if (await this.#drawn()) return await fn();
      if (this.visible) throw new Error(`the page has not drawn a frame in 2 s, so the ${what} was not sent`);
      return await this.#awake(async () => {
        if (!await this.#drawn()) throw new Error(`the page has not drawn a frame in 2 s, so the ${what} was not sent`);
        return fn();
      });
    } finally {
      this.acting -= 1;
    }
  }

  // A point in the viewport, from a ref, a selector or { x, y }, with the
  // pointer drawn there when `show` names a kind.
  async #where(at, show) {
    if (at && typeof at === 'object') {
      const x = Math.round(Number(at.x));
      const y = Math.round(Number(at.y));
      if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('a point needs numeric x and y');
      if (show) await this.#js('cursor', x, y, show).catch(() => {});
      return { x, y };
    }
    const p = await this.#pointOf(at, show);
    return { x: Math.round(p.x), y: Math.round(p.y), ...(p.frame && { frame: true }) };
  }

  /* After an action, a short wait for the page to stop changing: up to
     `budget` ms for its DOM to go 150 ms without a mutation. A page that did
     not change since the action returns at once. caused() calls this with
     what is left of its own wait, so the two never add up. */
  async quiet(budget) {
    if (budget <= 0 || this.wc.isDestroyed()) return;
    await this.#js('settle', QUIET_MS, Math.round(budget)).catch(() => {});
  }

  /* The window brings a view into the box over several frames: shown off
     the window's edge, then at no size, then grown to the column, and the
     page inside still reports its old size until it lays out again. A view
     with no size or off the window has no surface to copy ("Current display
     surface not available for capture"), and a page laid out at no size has
     a 1x1 viewport in which every element looks hidden. Calls a model round
     trip apart never met that; a batch's next step does. So a read waits for
     the window to finish: the view parked, or in the box at a real size and
     drawn there once. A parked view draws nothing until #awake shows it. */
  async #settled() {
    const until = Date.now() + 2000;
    while (this.#moving() && Date.now() < until) await sleep(16);
    if (this.visible) await this.#drawn();
  }

  #moving() {
    const b = this.box;
    if (!b.width || !b.height) return true;
    if (!this.visible) return false;
    const [w, h] = this.win.getContentSize();
    return b.x >= w || b.y >= h || b.x + b.width <= 0 || b.y + b.height <= 0;
  }

  #drawn() { return this.#js('drawn', 2000); }

  /* Where a point of the page is in its view, which is what sendInputEvent
     and the debugger both take. A page with a size of its own is drawn scaled
     to the frame, so its button at 857 is at 278 there, and a press sent to
     857 landed far from it. A borrowed view is laid out unscaled (#awake). */
  #inView({ x, y }) {
    const k = this.viewport && !this.borrowed ? this.#scale() : 1;
    return { x: Math.round(x * k), y: Math.round(y * k) };
  }

  #scale() {
    const frame = this.bounds?.width;
    return frame > 0 ? frame / this.viewport.width : 1;
  }

  /* A double or triple click is that many presses, each counting up, the
     way a real mouse sends them: Chromium fires click on each and dblclick on
     the second, and a lone press that says 2 is not a double click to every
     page. Modifiers ride on every event, so shift-click and ctrl-click reach
     the page's handlers with shiftKey and ctrlKey set. */
  async #press(target, { button = 'left', clickCount = 1, modifiers = [], x, y }) {
    const p = await this.#where(target || { x, y }, 'click');
    const base = { ...this.#inView(p), button, modifiers: [...modifiers] };
    const n = Math.max(1, Math.min(3, Math.floor(Number(clickCount) || 1)));
    // A frame from another site is a renderer of its own, which only the
    // debugger's events are routed into.
    if (p.frame && this.debuggerAttached) {
      const bits = modifiers.reduce((sum, m) => sum | (MODIFIER_BITS[m] || 0), 0);
      const send = (type, rest) => this.wc.debugger.sendCommand('Input.dispatchMouseEvent', { type, x: base.x, y: base.y, modifiers: bits, ...rest });
      const frame = this.#frameOf(target);
      await this.#enterFrame(frame, base, bits);
      await this.#frameJs(frame, 'awaitMouse', ['mousedown']);
      for (let i = 1; i <= n; i++) {
        await send('mousePressed', { button, buttons: 1, clickCount: i });
        await send('mouseReleased', { button, buttons: 0, clickCount: i });
      }
      await sleep(60);
      // Said when it did not land, and never pressed again for the agent: a
      // late press and a second one would order twice. A frame that no longer
      // answers has gone where the click sent it.
      const landed = async () => { try { return await this.#frameJs(frame, 'heardMouse'); } catch { return true; } };
      for (let i = 0; !await landed(); i++) {
        if (i >= 20) throw new Error(`the click did not reach ${target}, take a fresh snapshot and try again`);
        await sleep(50);
      }
      return { ok: true, clicked: target || `${p.x},${p.y}`, at: { ...base, x: p.x, y: p.y } };
    }
    this.wc.sendInputEvent({ type: 'mouseMove', ...base });
    for (let i = 1; i <= n; i++) {
      this.wc.sendInputEvent({ type: 'mouseDown', ...base, clickCount: i });
      this.wc.sendInputEvent({ type: 'mouseUp', ...base, clickCount: i });
    }
    await sleep(120);
    return { ok: true, clicked: target || `${p.x},${p.y}`, at: { ...base, ...p } };
  }

  /* Moves the mouse onto a point in another site's frame and waits for the
     frame to hear it. Chromium learns where such a frame is a moment after it
     is drawn, and until then hands the page's own document everything over it:
     the first click after a load went nowhere. */
  async #enterFrame(frame, { x, y }, modifiers = 0) {
    await this.#frameJs(frame, 'awaitMouse', ['mousemove']);
    for (let i = 0; i < 20; i++) {
      await this.wc.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', button: 'none', x: x + (i % 2), y, modifiers });
      await sleep(i < 4 ? 15 : 40);
      if (await this.#frameJs(frame, 'heardMouse')) return;
    }
  }

  async hover(target) {
    return this.#awake(async () => {
      const p = await this.#pointOf(target, 'move');
      if (p.frame && this.debuggerAttached) await this.#enterFrame(this.#frameOf(target), this.#inView(p));
      else this.wc.sendInputEvent({ type: 'mouseMove', ...this.#inView(p) });
      await sleep(80);
      return { ok: true };
    });
  }

  async fill(target, value) { return this.#jsAt(target, 'fill', target, value); }

  // For the step log (step-log.js). A frame from another site cannot say where
  // it sits in the page, so what is in one gets no locator.
  async locate(target, clicking = false) {
    await this.#js('baseline');
    const found = await this.#jsAt(target, 'locate', target, clicking);
    return this.#frameOf(target) ? { secret: found.secret } : found;
  }
  async fresh() { return this.#js('fresh'); }
  async select(target, value) { return this.#jsAt(target, 'select', target, value); }

  async type(text, { target, delay = 12, still = null } = {}) {
    return this.#awake(async () => {
      if (target) await this.#jsAt(target, 'focus', target);
      const inFrame = await this.#focusInFrame();
      for (const ch of String(text)) {
        if (still) await still();
        if (inFrame) await this.#frameKey(ch);
        else this.#sendKey(ch);
        if (delay) await sleep(delay);
      }
      return { ok: true, typed: text.length };
    });
  }

  async press(key, { modifiers = [] } = {}) {
    const parts = String(key).split('+');
    const raw = parts.pop();
    const mods = [...modifiers, ...parts.map((m) => m.toLowerCase().replace('cmd', 'meta').replace('ctrl', 'control'))];
    const keyCode = KEY_ALIASES[raw.toLowerCase()] || raw;
    return this.#awake(async () => {
      if (await this.#focusInFrame()) await this.#frameKey(keyCode, mods);
      else this.#sendKey(keyCode, mods);
      await sleep(80);
      return { ok: true, key: `${mods.join('+')}${mods.length ? '+' : ''}${keyCode}` };
    });
  }

  // Whether the keyboard is in a frame from another site, whose keys, like its
  // clicks, only the debugger can deliver.
  async #focusInFrame() {
    if (!this.debuggerAttached) return false;
    return this.#js('focusInFrame').catch(() => false);
  }

  async #frameKey(keyCode, modifiers = []) {
    const bits = modifiers.reduce((sum, m) => sum | (MODIFIER_BITS[m] || 0), 0);
    const text = bits & ~8 ? '' : keyCode.length === 1 ? keyCode : keyCode === 'Return' ? '\r' : keyCode === 'Space' ? ' ' : '';
    const key = KEY_NAMES[keyCode] || keyCode;
    const code = KEY_CODES[keyCode] || (/^[a-z\d]$/i.test(keyCode) ? keyCode.toUpperCase().charCodeAt(0) : 0);
    const base = { key, modifiers: bits, ...(code && { windowsVirtualKeyCode: code, nativeVirtualKeyCode: code }) };
    await this.wc.debugger.sendCommand('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...base, ...(text && { text, unmodifiedText: text }) });
    await this.wc.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  }

  #sendKey(keyCode, modifiers = []) {
    this.wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
    // Chromium only runs the default action (implicit form submit, text entry)
    // when a char event follows the keydown.
    if (keyCode.length === 1) this.wc.sendInputEvent({ type: 'char', keyCode, modifiers });
    else if (keyCode === 'Return') this.wc.sendInputEvent({ type: 'char', keyCode: '\r', modifiers });
    else if (keyCode === 'Tab') this.wc.sendInputEvent({ type: 'char', keyCode: '\t', modifiers });
    this.wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
  }

  async scroll(dy = 400, dx = 0) { return this.#js('scroll', Number(dy), Number(dx)); }
  async scrollTo(target) { return this.#jsAt(target, 'scrollTo', target); }
  async highlight(target) { return this.#jsAt(target, 'highlight', target); }

  async pick() {
    this.wc.focus(); // the human is about to move the mouse over the pane
    this.picking = true;
    try { return await this.#js('pick'); } finally { this.picking = false; }
  }

  async cancelPick() {
    return this.#js('cancelPick');
  }

  async evaluate(code) {
    await this.#orGone(this.#loaded());
    // The vault may have filled the page while this waited.
    const why = this.guard.refuses('evaluate');
    if (why) throw new Error(why);
    this.scripted = this.docs;
    for (const w of this.popups) this.scriptedPopups.add(w);
    const value = await this.#orGone(this.wc.executeJavaScript(wrapEvaluate(code), true));
    return value === undefined ? null : value;
  }

  async waitFor({ selector, ms, networkIdle, timeout = 10000 } = {}) {
    if (ms) { await sleep(ms); return { ok: true, waited: ms }; }
    if (selector) { await this.#js('waitFor', selector, timeout); return { ok: true, selector }; }
    if (networkIdle !== false) {
      const started = Date.now();
      let quietSince = Date.now();
      while (Date.now() - started < timeout) {
        if (this.pending.size === 0 && !this.wc.isLoading()) {
          if (Date.now() - quietSince > 500) return { ok: true, idle: true };
        } else quietSince = Date.now();
        await sleep(100);
      }
      return { ok: true, idle: false, note: 'timed out waiting for network idle' };
    }
    return { ok: true };
  }

  /* A parked view draws no frames, so there is nothing to copy a screenshot
     from and nothing to hit-test a mouse or key event against, and a tab
     parked behind another is exactly what an agent working off screen drives.
     For the length of one capture or input the view is shown at its own size
     with only its first pixel inside the window's bottom corner, so the
     renderer draws it and nobody sees it. Shown under the pane in the box
     instead, it drew one frame and then stopped as occluded; off the window it
     never drew at all; and shrunk to one pixel, the page heard itself resized
     and stayed one pixel wide once it was parked again.

     The window can move the tab into the box mid-capture. A size it gave the
     view while the override held was lost when the override went. So while the
     view is borrowed the window's moves are only noted, and land once the
     override is gone. */
  async #awake(fn) {
    await this.peeking;
    return this.#lend(fn);
  }

  async #lend(fn) {
    if (this.visible || !this.debuggerAttached) return fn(false);
    // A screencast keeps the view drawing where it is.
    if (this.recorder.recording) return fn(true);
    const { width, height } = this.viewport || this.box;
    this.borrowed = true;
    const { width: right, height: bottom } = this.win.getContentBounds();
    const corner = { ...this.box, x: right - 1, y: bottom - 1 };
    if (this.editorTab) this.editorTab.borrow(corner);
    else {
      this.view.setBounds(corner);
      this.view.setVisible(true);
    }
    try {
      await this.wc.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width, height,
        deviceScaleFactor: this.emulation?.deviceScaleFactor || 0, mobile: !!this.emulation?.mobile });
      return await fn(true);
    } finally {
      await this.#ownSize();
      this.borrowed = false;
      if (this.editorTab) this.editorTab.putBack();
      else {
        this.view.setBounds(this.box);
        this.view.setVisible(this.visible);
      }
    }
  }

  // The size the page has when nothing borrows it.
  async #ownSize() {
    if (this.viewport) await this.#emulate().catch(() => {});
    else await this.wc.debugger.sendCommand('Emulation.clearDeviceMetricsOverride').catch(() => {});
  }

  /* The visible page, or `clip` of it, a box in the page's own pixels. A woken
     view is read through the debugger, which asks the renderer for a frame
     rather than copying one the compositor may not have yet. So is a page with
     a size of its own: the view shows it scaled to the frame, and a copy of the
     view is a 1280 page at 415, with nothing where the page says a box is. */
  async #grab(clip, woken) {
    if (!woken && !(this.viewport && this.debuggerAttached)) return this.wc.capturePage(clip);
    const res = await this.#covered(() => this.wc.debugger.sendCommand('Page.captureScreenshot', { format: 'png' }));
    const image = nativeImage.createFromBuffer(Buffer.from(res.data, 'base64'));
    if (!clip) return image;
    // Cut from the whole, in the picture's pixels, which a device's density
    // makes more of than the page's.
    const { width, height } = image.getSize();
    const k = width / (this.viewport || this.box).width;
    const x = Math.min(width - 1, Math.round(clip.x * k));
    const y = Math.min(height - 1, Math.round(clip.y * k));
    return image.crop({
      x, y,
      width: Math.max(1, Math.min(width - x, Math.round(clip.width * k))),
      height: Math.max(1, Math.min(height - y, Math.round(clip.height * k))),
    });
  }

  /* A small picture of a page nobody has on screen, for the person's chat
     while an agent works on it. It gives way to everything: a tab that is on
     screen, recording, being clicked or typed in, or let go answers null, and
     the agent's next input waits the moment this takes. Nothing lands on disk
     and no agent is sent it. */
  async peek() {
    if (this.disposed || this.discarded || this.reviving || this.wc.isDestroyed()) return null;
    if (this.visible || this.borrowed || this.peeking || this.acting || this.recorder.recording || !this.debuggerAttached) return null;
    // Nobody is looking, and a window that is away may never draw the frame.
    if (!this.win.isVisible() || this.win.isMinimized()) return null;
    if (/^(about:blank)?$/.test(this.wc.getURL())) return null;
    let over;
    this.peeking = new Promise((done) => { over = done; });
    try {
      let capture;
      const shot = await this.#lend(() => {
        capture = this.wc.debugger.sendCommand('Page.captureScreenshot', { format: 'jpeg', quality: PEEK.quality });
        return Promise.race([capture, sleep(PEEK.ms)]);
      });
      // A capture that ends after the wait gives the page back the size it was
      // lent, and nothing else would take that away again.
      if (!shot) capture.catch(() => {}).then(() => { if (!this.borrowed && !this.wc.isDestroyed()) return this.#ownSize(); });
      return shot?.data ? `data:image/jpeg;base64,${shot.data}` : null;
    } catch {
      return null;
    } finally {
      this.peeking = null;
      over();
    }
  }

  // `clip` is a box in the viewport, { x, y, w, h }, for an area picked by hand.
  // The PNG is the whole capture, for people and the screenshot library;
  // `model` is the small JPEG beside it that the agent is actually sent.
  async screenshot({ fullPage = false, target, clip, name, detail } = {}) {
    // The pointer the last action left on the page is for the human watching
    // the pane, not for whoever reads this file.
    await this.#js('cursorHide').catch(() => {});
    // A page is handed over before its pictures are in, and a picture of it
    // is where they matter.
    for (const until = Date.now() + SHOT_LOAD_MS; this.wc.isLoading() && Date.now() < until;) await sleep(50);
    await this.#settled();
    const image = await this.#awake(async (woken) => {
      if (clip) {
        return this.#grab({
          x: Math.max(0, Math.round(clip.x)), y: Math.max(0, Math.round(clip.y)),
          width: Math.max(1, Math.round(clip.w)), height: Math.max(1, Math.round(clip.h)),
        }, woken);
      }
      if (target) {
        const r = (await this.#pointOf(target)).rect;
        return this.#grab({
          x: Math.max(0, Math.round(r.x)), y: Math.max(0, Math.round(r.y)),
          width: Math.round(r.w), height: Math.round(r.h),
        }, woken);
      }
      if (fullPage && this.debuggerAttached) {
        const metrics = await this.wc.debugger.sendCommand('Page.getLayoutMetrics');
        const cs = metrics.cssContentSize || metrics.contentSize;
        const res = await this.#covered(() => this.wc.debugger.sendCommand('Page.captureScreenshot', {
          format: 'png', captureBeyondViewport: true,
          clip: { x: 0, y: 0, width: cs.width, height: Math.min(cs.height, 20000), scale: 1 },
        }));
        return nativeImage.createFromBuffer(Buffer.from(res.data, 'base64'));
      }
      return this.#grab(undefined, woken);
    });
    const file = screenshotFilePath(this.shotDir, name);
    const png = image.toPNG();
    fs.writeFileSync(file, png, { mode: 0o600 });
    const model = modelCopy(png, file, { high: detail === 'high', fullPage: fullPage && !clip && !target });
    this.#pruneShots();
    const size = image.getSize();
    return { path: file, width: size.width, height: size.height, model };
  }

  async record({ action, name, maxSeconds } = {}, { library = false } = {}) {
    if (action === 'start') {
      if (library && !name) name = `conn-recording-${new Date().toLocaleString('sv').replace(/[: ]/g, '-')}`;
      const where = library
        ? { dir: path.join(app.getPath('videos'), 'Conn'), keep: null }
        : { dir: ensurePrivateDir('conn-recordings'), keep: MAX_RECORDINGS, forModel: true };
      return this.recorder.start({ ...where, name, maxSeconds, announce: library });
    }
    if (action === 'stop') return this.recorder.stop();
    throw new Error('record needs action "start" or "stop"');
  }

  // Oldest first, by mtime. Cheap enough to run after each capture: the cap is
  // small and readdir on a flat temp folder is not worth scheduling around.
  // A shot's model copy goes with it.
  #pruneShots() {
    try {
      const files = fs.readdirSync(this.shotDir)
        .filter((f) => f.endsWith('.png'))
        .map((f) => {
          const full = path.join(this.shotDir, f);
          try { return { full, at: fs.statSync(full).mtimeMs }; } catch { return null; }
        })
        .filter(Boolean);
      if (files.length <= MAX_SHOTS) return;
      files.sort((a, b) => a.at - b.at);
      for (const { full } of files.slice(0, files.length - MAX_SHOTS)) {
        try { fs.unlinkSync(full); } catch {}
        try { fs.unlinkSync(modelPath(full)); } catch {}
      }
    } catch {}
  }

  /* The view is the device frame the shell drew, in window pixels: shrunk to
     fit the pane and grown by the shell's zoom. The page lays out at the size
     asked for either way, so it is scaled to the frame, or a desktop size
     comes out cropped and a phone size leaves a gutter. */
  async #emulate() {
    const { width, height } = this.viewport;
    // The editor draws the frame, and scales the page to it.
    if (this.editorTab) {
      const { deviceScaleFactor, mobile, userAgent } = this.emulation || {};
      return this.editorTab.emulate({ width, height, mobile: !!mobile, ...(deviceScaleFactor && { deviceScaleFactor }), ...(userAgent && { userAgent }) });
    }
    const scale = this.#scale();
    await this.wc.debugger.sendCommand('Emulation.setDeviceMetricsOverride', {
      width, height, deviceScaleFactor: this.emulation?.deviceScaleFactor || 0, mobile: !!this.emulation?.mobile, scale,
    });
    this.#refit();
  }

  async #applyEmulation() {
    for (const [method, args] of emulation.overrides(this.emulation)) await this.wc.debugger.sendCommand(method, args);
    this.emulationResetPending = false;
  }

  async setViewport(width, height, options = {}) {
    if (!this.debuggerAttached) return { error: 'debugger not attached' };
    const previous = this.emulation;
    const previousViewport = this.viewport;
    const next = emulation.configure(previous, { ...options,
      ...(width !== undefined ? { width } : {}), ...(height !== undefined ? { height } : {}),
    }, this.box);
    this.emulation = next;
    this.viewport = { width: next.width, height: next.height };
    try {
      await this.#emulate();
      await this.#applyEmulation();
      if (!this.editorTab) this.wc.setUserAgent(next.userAgent || app.userAgentFallback);
    } catch (error) {
      this.emulation = previous;
      this.viewport = previousViewport;
      this.emulationResetPending = true;
      // A failed protocol call must not leave a partly applied environment.
      if (this.viewport) await this.#emulate().catch(() => {});
      else await this.wc.debugger.sendCommand('Emulation.clearDeviceMetricsOverride').catch(() => {});
      await this.#applyEmulation().catch(() => {});
      throw error;
    }
    this.emit('state', this.state());
    return { ok: true, width: next.width, height: next.height, emulation: emulation.summary(next) };
  }

  async clearViewport() {
    this.viewport = null;
    this.emulation = null;
    this.emulationResetPending = true;
    if (this.editorTab) await this.editorTab.emulate(undefined);
    else this.wc.setUserAgent(app.userAgentFallback);
    this.emit('state', this.state());
    if (!this.debuggerAttached) return { ok: true };
    if (!this.editorTab) await this.wc.debugger.sendCommand('Emulation.clearDeviceMetricsOverride');
    await this.#applyEmulation();
    return { ok: true };
  }

  consoleLog({ level, limit = 50 } = {}) {
    let list = this.console;
    if (level) list = list.filter((c) => c.level === level);
    return list.slice(-limit);
  }

  networkLog({ limit = 50 } = {}) { return this.network.slice(-limit); }

  /* An action's report: the console errors and warnings and the failed
     requests the page logged in its window, as rows, for the action's own
     result. The window opens where the last report closed, so each row is
     told once, and one that came between two actions is told by the second,
     its time saying it came before that action began (`since`). The first
     report on a pane starts at its action. After the beat, requests the
     action set off get up to SETTLE_MS to finish, so a click whose fetch
     fails says so; with none in flight it returns then. */
  async caused(since, { settle = false } = {}) {
    await sleep(BEAT_MS);
    const until = Date.now() + SETTLE_MS;
    const busy = () => [...this.reqs.values()].some((r) => r.t >= since && !r.stream);
    if (busy()) {
      while (busy() && Date.now() < until) await sleep(50);
      await sleep(50); // a page's own catch logs a beat after the failure
    }
    if (settle) await this.quiet(until - Date.now());
    const told = this.reported;
    const fresh = (r) => (told === null ? r.t >= since : r.n > told);
    const rows = [
      ...this.console.filter((c) => fresh(c) && (c.level === 'error' || c.level === 'warning') && !ELECTRON_SOURCE.test(String(c.source || '')))
        .map((c) => ({ kind: 'console', level: c.level, text: c.message, source: c.source, t: c.t, n: c.n })),
      ...this.network.filter(fresh).map((r) => (r.kind === 'navigation-failed'
        ? { kind: 'request', page: true, status: `${r.desc} (${r.code})`, text: r.url, t: r.t, n: r.n }
        : { kind: 'request', status: r.status || r.error, method: r.method, text: r.url, t: r.t, n: r.n })),
    ].sort((a, b) => a.n - b.n);
    const from = told === null ? since : this.reportedAt;
    this.reported = this.seq;
    this.reportedAt = Date.now();
    return { from, since, until: this.reportedAt, rows };
  }

  // Docked under the page, or in a window of its own.
  toggleDevTools(detached = false) {
    if (this.wc.isDevToolsOpened()) this.wc.closeDevTools();
    else this.#openDevTools(detached);
    return { open: this.wc.isDevToolsOpened() };
  }

  // DevTools cannot change dock while open, so it is closed and opened again.
  // Opening it from inside devtools-closed does nothing, so the reopen waits a
  // tick. The devtools-closed handler takes the debugger back first, and
  // opening gives it up again.
  redockDevTools(detached) {
    if (this.wc.isDestroyed() || !this.wc.isDevToolsOpened()) return;
    this.wc.once('devtools-closed', () => setTimeout(() => {
      if (!this.wc.isDestroyed()) this.#openDevTools(detached);
    }, 0));
    this.wc.closeDevTools();
  }

  #openDevTools(detached) {
    if (this.debuggerAttached) { try { this.wc.debugger.detach(); } catch {} this.debuggerAttached = false; }
    this.wc.openDevTools({ mode: detached ? 'detach' : 'bottom' });
  }

  // Which window the view is painted in. A page moved into a window of its own
  // keeps its tab, its history and its debugger; only the parent changes.
  moveTo(win) {
    if (win === this.win) return;
    if (!this.discarded) { try { this.win.contentView.removeChildView(this.view); } catch {} }
    this.win = win;
    // A discarded page is made in whichever window it is in when it comes back.
    if (!this.discarded) win.contentView.addChildView(this.view);
    // Open sign-in windows follow the pane, or they sit behind the window it
    // moved to.
    for (const w of this.popups) { try { if (!w.isDestroyed()) w.setParentWindow(win); } catch {} }
  }
}

// Whether code is a single expression can't be guessed from its shape (an
// arrow function has a `=>` but is still one expression; `const x = 1` has
// neither `return` nor `=>` but is a statement). Ask a real parser instead:
// `new Function` throws a SyntaxError for the expression form without running
// anything, so the wrong guess never reaches the page. Code that already uses
// `return` keeps working: wrapping it as an expression is itself a syntax
// error, which is exactly what sends it down the statement path.
//
// The closing wrapper always goes on its own line: code ending in a `//`
// comment (`document.title // x`) would otherwise swallow whatever came next
// on the same line, `) })()` included, into the comment.
function wrapEvaluate(code) {
  const asExpression = `(async () => { return (${code}\n) })()`;
  try {
    new Function(`return ${asExpression}`); // eslint-disable-line no-new-func
    return asExpression;
  } catch {
    return `(async () => { ${code}\n})()`;
  }
}

// The copy of a screenshot the agent is sent, encoded once here so the stdio
// MCP server, which has no nativeImage, only has to read a file. Decoded from
// the PNG rather than resized off the capture, so the sizes are the file's own
// pixels whatever the display's scale factor.
const SHOT_QUALITY = 78;
// The chat's picture of a working page: how good, and how long it may take.
const PEEK = { quality: 55, ms: 1500 };
const modelPath = (png) => png.replace(/\.png$/, '.sent.jpg');

function modelCopy(png, file, opts) {
  const flat = nativeImage.createFromBuffer(png);
  const { width, height } = flat.getSize();
  const fit = modelFit(width, height, opts);
  let img = fit.cropped ? flat.crop({ x: 0, y: 0, width, height: fit.cropHeight }) : flat;
  if (fit.width !== width) img = img.resize({ width: fit.width, height: fit.height, quality: 'good' });
  const out = modelPath(file);
  fs.writeFileSync(out, img.toJPEG(SHOT_QUALITY), { mode: 0o600 });
  return { path: out, width: fit.width, height: fit.height, mime: 'image/jpeg', ...(fit.cropped ? { cropped: true } : {}) };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// One end of a drag, as the result names it.
const label = (at) => (at && typeof at === 'object' ? `${Math.round(at.x)},${Math.round(at.y)}` : String(at));
const settle = (wc) => new Promise((res) => {
  const t = setTimeout(res, 8000);
  wc.once('did-stop-loading', () => { clearTimeout(t); res(); });
});

// What the address bar shows under a half-typed phrase. Fetched here rather
// than in the window, whose content policy keeps it off the network, and on
// the default session so a search engine never sees the pane's cookies. Any
// failure is an empty list: suggestions are a nicety, never an error.
const SUGGEST_MAX = 6;
const SUGGEST_TIMEOUT_MS = 1500;

async function searchSuggestions(query, engine) {
  const q = String(query || '').trim();
  if (!q || q.length > 200) return [];
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), SUGGEST_TIMEOUT_MS);
  try {
    const { suggest, parse } = engineOf(engine);
    const res = await net.fetch(suggest(q), { signal: ctrl.signal, credentials: 'omit' });
    if (!res.ok || res.status === 204) return [];
    const list = parse(JSON.parse(await res.text()));
    return list.filter((v) => typeof v === 'string' && v).slice(0, SUGGEST_MAX);
  } catch {
    return [];
  } finally {
    clearTimeout(t);
  }
}

module.exports = { searchSuggestions, BrowserPane, normalizeUrl, isAllowedUrl, partitionFor, COOKIE_MODES, wrapEvaluate, chromeUserAgent, firefoxUserAgent, asFirefox, modelCopy };
