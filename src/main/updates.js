'use strict';
// Three questions the settings page asks, and one it asks on launch: is there a
// newer Conn, and is there a newer CLI than the one the agent runs, for either
// of the two CLIs it can drive.
//
// There is no auto-updater here on purpose. Conn ships as a .deb and an
// AppImage; electron-updater can only replace an AppImage in place, and a .deb
// has to go through the system's package manager either way. So this fetches
// the release, downloads the asset that matches how the app was installed, and
// hands the file to whatever the desktop uses to install packages. The last
// step is the person's, which is also the only step that needs their password.
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const path = require('path');
const https = require('https');
const { trustSystemSoon, notTrusted } = require('./system-ca');
const { EventEmitter } = require('events');
const { execFile } = require('child_process');

const { DIR } = require('./projects');
const { compareVersions, probeVersion, claudeBinary } = require('./driver');
const { probeVersion: probeCodexVersion, codexBinary } = require('./codex-driver');
const { cursorBinary, probeVersion: probeCursorVersion } = require('./providers/cursor');
const { grokBinary, probeVersion: probeGrokVersion } = require('./providers/grok');
const { opencodeBinary, probeVersion: probeOpencodeVersion } = require('./providers/opencode');
const { copilotBinary, probeVersion: probeCopilotVersion } = require('./providers/copilot');

const CACHE = path.join(DIR, 'update-check.json');
const REQUEST_TIMEOUT_MS = 15000;
const CLAUDE_PACKAGE = '@anthropic-ai/claude-code';
const CODEX_PACKAGE = '@openai/codex';
const COPILOT_PACKAGE = '@github/copilot';

// By full path, so nothing earlier on this person's PATH can stand in for what
// asks for the password or runs after it. NixOS keeps pkexec somewhere else.
const SH = '/bin/sh';
const PKEXECS = ['/usr/bin/pkexec', '/run/wrappers/bin/pkexec'];

// GitHub sends the release JSON from api.github.com and the asset bytes from a
// signed URL on another host, so every request here has to be prepared to be
// told to go somewhere else.
//
// The Accept header is per-host and not a formality: npm answers 406 to
// GitHub's vendor type, which is a silent "no update for you" if it is sent
// everywhere.
function fetchJson(url, { redirects = 5, accept = 'application/json' } = {}) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      headers: { accept, 'user-agent': 'conn-update-check' },
    }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects > 0) {
        res.resume();
        return resolve(fetchJson(new URL(res.headers.location, url).toString(), { redirects: redirects - 1, accept }));
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`${res.statusCode} from ${new URL(url).host}`));
      }
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { if (body.length < 2_000_000) body += d; });
      res.on('end', () => {
        try { resolve(JSON.parse(body)); } catch (e) { reject(e); }
      });
    });
    req.setTimeout(REQUEST_TIMEOUT_MS, () => req.destroy(new Error('timed out')));
    req.on('error', reject);
  });
}

/* The newest release's version, from where its web page redirects to. GitHub's
   API answers an address 60 times an hour, shared by everyone behind it; this
   page has no such limit, so it is the one asked often. */
function latestTag(slug) {
  return new Promise((resolve, reject) => {
    const req = https.get(`https://github.com/${slug}/releases/latest`, { headers: { 'user-agent': 'conn-update-check' } }, (res) => {
      res.resume();
      resolve(/\/releases\/tag\/v(\d+\.\d+\.\d+)$/.exec(res.headers.location || '')?.[1] || null);
    });
    req.setTimeout(REQUEST_TIMEOUT_MS, () => req.destroy(new Error('timed out')));
    req.on('error', reject);
  });
}

// owner/repo out of whatever package.json says, so this file has no address of
// its own to go stale.
function repoSlug() {
  let pkg = {};
  try { pkg = require('../../package.json'); } catch {}
  const raw = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url || '';
  const m = String(raw).match(/github\.com[/:]([^/]+)\/([^/.]+)/);
  return m ? `${m[1]}/${m[2]}` : null;
}

// install.sh --user lands under ~/.local/lib/conn. System tree installs land
// under /opt/conn. Both leave .conn-version; the path is what separates them.
function isUserTreeDir(dir) {
  const marker = path.join('.local', 'lib', 'conn');
  if (dir === path.join(os.homedir(), marker)) return true;
  return dir === marker || dir.endsWith(path.sep + marker);
}

// How this copy got onto the machine, which decides both which asset to fetch
// and what to do with it once it is here.
function installKind() {
  if (process.env.APPIMAGE) return 'appimage';
  let packaged = false;
  try { packaged = require('electron').app.isPackaged; } catch {}
  if (!packaged) return 'dev';
  if (process.platform === 'darwin') return 'dmg';
  // The Store updates its own copy, so that one never looks for a newer Conn.
  if (process.platform === 'win32') return process.windowsStore ? 'store' : 'nsis';
  // install.sh unpacks the AppImage into /opt (or ~/.local) and leaves this
  // marker behind. Without it this copy would look like a .deb and try to
  // update itself with a package manager the machine does not have.
  try {
    const root = path.dirname(process.execPath);
    if (fs.existsSync(path.join(root, '.conn-version'))) {
      return isUserTreeDir(root) ? 'tree-user' : 'tree';
    }
  } catch {}
  return 'deb';
}

// The installer ships inside the app so an unpacked install can update itself
// with the same steps that put it there.
function installerScript() {
  const candidates = [
    path.join(process.resourcesPath || '', 'app.asar.unpacked', 'install.sh'),
    path.join(__dirname, '..', '..', 'install.sh'),
  ];
  return candidates.find((p) => { try { return fs.existsSync(p); } catch { return false; } }) || null;
}

// Pure description of how a tree update should be invoked. Kept separate from
// install() so a repro can assert argv and privilege without running pkexec.
function planTreeInstall(file, sha256) {
  const script = installerScript();
  if (!script) return { error: 'missing-installer' };
  const kind = installKind();
  const resolved = path.resolve(file);
  if (kind === 'tree-user') {
    return { asRoot: false, argv: [SH, script, '--user', '--file', resolved, '--sha256', sha256] };
  }
  if (kind === 'tree') {
    return { asRoot: true, argv: [SH, script, '--file', resolved, '--sha256', sha256] };
  }
  return { error: `not-a-tree:${kind}` };
}

const EXT = {
  appimage: '.appimage',
  tree: '.appimage',
  'tree-user': '.appimage',
  deb: '.deb',
  dmg: '.dmg',
  nsis: '.exe',
};
const ARCH_WORDS = {
  x64: ['x86_64', 'amd64', 'x64'],
  arm64: ['arm64', 'aarch64'],
};

// Releases have been named pba-* and are now named conn-*, so match on the
// extension and the architecture rather than on whatever the product was called
// the day it was built.
function pickAsset(assets, kind) {
  const ext = EXT[kind];
  if (!ext) return null;
  const candidates = assets.filter((a) => a.name.toLowerCase().endsWith(ext));
  if (candidates.length <= 1) return candidates[0] || null;
  const words = ARCH_WORDS[process.arch] || [process.arch];
  return candidates.find((a) => words.some((w) => a.name.toLowerCase().includes(w))) || candidates[0];
}

// GitHub hashes every file it is given and lists the result with it.
const sha256Of = (asset) => String(asset.digest || '').match(/^sha256:([0-9a-f]{64})$/i)?.[1].toLowerCase() || null;

function fileSha256(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    fs.createReadStream(file).on('error', reject).on('data', (d) => hash.update(d)).on('end', () => resolve(hash.digest('hex')));
  });
}
const matches = async (file, sha256) => (await fileSha256(file).catch(() => null)) === sha256;

// The parts of a GitHub release the Updates page, the toast and the what's new
// dialog read. A release with no asset for this install is still worth
// reporting; it just cannot be downloaded from here.
function releaseFrom(rel, kind) {
  const asset = pickAsset(rel.assets || [], kind);
  return {
    latest: String(rel.tag_name || '').replace(/^v/, '') || null,
    name: rel.name || rel.tag_name || null,
    notes: String(rel.body || '').slice(0, 4000) || null,
    publishedAt: rel.published_at || null,
    page: rel.html_url || null,
    asset: asset ? { name: path.basename(asset.name), url: asset.browser_download_url, size: asset.size, sha256: sha256Of(asset) } : null,
  };
}

const currentVersion = () => {
  try { return require('electron').app.getVersion(); } catch {}
  try { return require('../../package.json').version; } catch { return '0.0.0'; }
};

// Whether the running process is stale, named after the shape the renderer
// needs to decide it: what this process is (`running`), what is on disk now
// (`installed`), how this copy got here (`kind`), and whether disk has pulled
// ahead (`ready`). `ready` is the only field a caller should branch on;
// `installed` can be null (nothing to compare) without it being an error.
function restartInfoFor(kind, installed, running) {
  const ready = !!(installed && compareVersions(installed, running) > 0);
  return { running, installed, kind, ready };
}

// install.sh writes .conn-version into the tree before install() below hands
// off to it, so a --user or system tree update leaves a marker this process
// can read with no privilege. Read fresh each call: the whole point is to see
// past what this process was launched with.
function readTreeVersion(root) {
  try { return fs.readFileSync(path.join(root, '.conn-version'), 'utf8').trim() || null; } catch { return null; }
}

// dpkg answers the same question for a .deb, whether apt got there through
// Conn's own Install button or a `sudo apt upgrade` run in a terminal while
// Conn was already open.
function dpkgVersion(pkg) {
  return new Promise((resolve) => {
    execFile('dpkg-query', ['-W', '-f=${Version}', pkg], (err, stdout) => {
      resolve(err ? null : (String(stdout || '').trim() || null));
    });
  });
}

// AppImage and dev have no marker to poll: swapping an AppImage is the person
// launching a different file (already a fresh process with the new version,
// no restart prompt needed), and a dev checkout is not "installed" anywhere.
// Restart detection only applies to the two kinds an update can land under a
// process that is still running.
async function installedVersion(kind) {
  if (kind === 'tree' || kind === 'tree-user') return readTreeVersion(path.dirname(process.execPath));
  if (kind === 'deb') return dpkgVersion('conn');
  return null;
}

// One cached CLI, read the way the settings page wants it. Both CLIs answer the
// same three questions, so they get the same four fields and the tab does not
// have to know which one it is drawing.
function cliFor(cached) {
  const c = cached || {};
  const running = c.path ? { path: c.path, version: c.version || null } : null;
  const behind = !!(c.latest && running?.version && compareVersions(c.latest, running.version) > 0);
  return { ...c, running, behind, missing: !running };
}

const readCache = () => { try { return JSON.parse(fs.readFileSync(CACHE, 'utf8')); } catch { return null; } };

function writeCache(data) {
  try {
    fs.mkdirSync(path.dirname(CACHE), { recursive: true });
    fs.writeFileSync(CACHE, JSON.stringify(data, null, 2));
  } catch {}
  return data;
}

class Updates extends EventEmitter {
  constructor() {
    super();
    this.cache = readCache() || {};
    // The version that wrote the cache, read before this process's own check
    // replaces it. For an install that predates the what's new dialog, it is
    // the only record of which version ran before this one.
    this.ranBefore = this.cache.app?.current || null;
    this.downloading = null;
    // What download() fetched and checked, and the only thing install() runs.
    this.file = null;
    this.restart = restartInfoFor(installKind(), null, currentVersion());
  }

  current({ refresh = true } = {}) {
    if (refresh) this.check().catch(() => {});
    return this.snapshot();
  }

  // `current` and `behind` are about this process, so they are worked out here
  // rather than read from a cache that the previous version may have written.
  snapshot() {
    const current = currentVersion();
    // An ordinary install beside the Store copy shares this cache, and what it
    // found is not for the Store copy.
    const latest = (installKind() !== 'store' && this.cache.app?.latest) || null;
    return {
      app: { ...this.cache.app, current, latest, behind: !!latest && compareVersions(latest, current) > 0 },
      claude: this.claudeFor(),
      codex: this.codexFor(),
      cursor: this.cursorFor(),
      grok: this.grokFor(),
      opencode: this.opencodeFor(),
      copilot: this.copilotFor(),
      kind: installKind(),
      checkedAt: this.cache.checkedAt || null,
      error: this.cache.error || null,
      downloading: this.downloading,
      restart: this.restart,
    };
  }

  // Re-reads the on-disk marker for this install kind and compares it against
  // what this process is running. Called after a hand-off this process drove
  // (where the marker is written synchronously before install() returns) and
  // on window focus (to catch an update that landed some other way). Emits
  // 'changed' only when the answer actually moves, so a caller polling this on
  // every focus does not re-render on every no-op check.
  async checkRestart() {
    const kind = installKind();
    const installed = await installedVersion(kind);
    const next = restartInfoFor(kind, installed, currentVersion());
    const moved = next.ready !== this.restart.ready || next.installed !== this.restart.installed;
    this.restart = next;
    if (moved) this.emit('changed', this.snapshot());
    return next;
  }

  async check() {
    if (this.inflight) return this.inflight;
    this.inflight = this.#check().finally(() => { this.inflight = null; });
    return this.inflight;
  }

  /* Conn alone, without starting every agent CLI to ask its version, so it can
     be asked often. The release itself is read only when there is a new one. A
     failure leaves what is known as it is. */
  async checkConn() {
    await this.inflight?.catch(() => {});
    const slug = repoSlug();
    const tag = slug && await latestTag(slug);
    // A release can be out minutes before its files are, so one without an
    // installer for this system is read again.
    if (tag && (tag !== this.cache.app?.latest || !this.cache.app.asset)) {
      const { value, error } = await this.#checkApp();
      if (!error) this.cache = writeCache({ ...this.cache, app: value });
    }
    const snap = this.snapshot();
    this.emit('changed', snap);
    return snap;
  }

  async #check() {
    const [app, claude, codex, cursor, grok, opencode, copilot] = await Promise.all([
      this.#checkApp(), this.#checkClaude(), this.#checkCodex(),
      this.#checkCursor(), this.#checkGrok(), this.#checkOpencode(), this.#checkCopilot(),
    ]);
    this.cache = writeCache({
      // Offline is no reason to forget a release already found.
      app: app.error && this.cache.app?.latest ? this.cache.app : app.value,
      claude: claude.value,
      codex: codex.value,
      cursor: cursor.value,
      grok: grok.value,
      opencode: opencode.value,
      copilot: copilot.value,
      checkedAt: Date.now(),
      error: app.error || claude.error || codex.error || cursor.error || grok.error || opencode.error || copilot.error || null,
    });
    const snap = this.snapshot();
    this.emit('changed', snap);
    return snap;
  }

  async #checkApp() {
    const current = currentVersion();
    const kind = installKind();
    if (kind === 'store') return { value: { current, latest: null }, error: null };
    const slug = repoSlug();
    if (!slug) {
      return { value: { current, latest: null }, error: 'No repository is set in package.json.' };
    }

    try {
      await trustSystemSoon();
      const rel = await fetchJson(`https://api.github.com/repos/${slug}/releases/latest`, {
        accept: 'application/vnd.github+json',
      });
      return { value: { current, ...releaseFrom(rel, kind) }, error: null };
    } catch (e) {
      return {
        value: { current, latest: null },
        error: notTrusted(e)
          ? "Could not check for updates. Something on this computer or its network, such as an antivirus or a company's filter, opens secure connections with a certificate this computer does not trust. New versions are also at useconn.dev."
          : `Could not reach GitHub: ${e.message}`,
      };
    }
  }

  // The running version's release, the first launch after it replaced an
  // older one. `seen` is the last version whose notes were dismissed; with
  // none recorded, the version that wrote the cache stands in for it. With
  // neither, this is a fresh install, and there is nothing it is new since.
  async whatsNew(seen) {
    const current = currentVersion();
    const before = seen || this.ranBefore;
    if (!before || compareVersions(current, before) <= 0) return null;
    let rel = this.cache.app;
    if (rel?.latest !== current) {
      const slug = repoSlug();
      if (!slug) return null;
      rel = releaseFrom(await fetchJson(`https://api.github.com/repos/${slug}/releases/tags/v${current}`, {
        accept: 'application/vnd.github+json',
      }), installKind());
    }
    return { version: current, name: rel.name, notes: rel.notes, publishedAt: rel.publishedAt, page: rel.page };
  }

  // The CLI belongs to the person now, not to the release. So a newer one on
  // npm is something they can go and get today, and something worth saying.
  async #checkClaude() {
    const bin = claudeBinary();

    const [version, latest] = await Promise.all([
      bin ? probeVersion(bin) : null,
      fetchJson(`https://registry.npmjs.org/${CLAUDE_PACKAGE}/latest`)
        .then((j) => j.version || null)
        .catch(() => null),
    ]);

    return { value: { path: bin, version, latest }, error: null };
  }

  // The same again for the other CLI. Nobody has to have this one, so a missing
  // codex is not an error to report anywhere; it is a row the Updates tab draws
  // as an offer rather than a warning.
  async #checkCodex() {
    const bin = codexBinary();

    const [version, latest] = await Promise.all([
      bin ? probeCodexVersion(bin) : null,
      fetchJson(`https://registry.npmjs.org/${CODEX_PACKAGE}/latest`)
        .then((j) => j.version || null)
        .catch(() => null),
    ]);

    return { value: { path: bin, version, latest }, error: null };
  }

  async #checkCursor() {
    const bin = cursorBinary();
    const version = bin ? await probeCursorVersion(bin) : null;
    return { value: { path: bin, version, latest: null }, error: null };
  }

  async #checkGrok() {
    const bin = grokBinary();
    const version = bin ? await probeGrokVersion(bin) : null;
    return { value: { path: bin, version, latest: null }, error: null };
  }

  async #checkOpencode() {
    const bin = opencodeBinary();
    const version = bin ? await probeOpencodeVersion(bin) : null;
    return { value: { path: bin, version, latest: null }, error: null };
  }

  async #checkCopilot() {
    const bin = copilotBinary();
    const [version, latest] = await Promise.all([
      bin ? probeCopilotVersion(bin) : null,
      fetchJson(`https://registry.npmjs.org/${COPILOT_PACKAGE}/latest`)
        .then((j) => j.version || null)
        .catch(() => null),
    ]);
    return { value: { path: bin, version, latest }, error: null };
  }

  // What the settings page and the launch toast read. `missing` is the one that
  // matters: no claude means no chat, and the app has nothing to fall back on.
  claudeFor() {
    return cliFor(this.cache.claude);
  }

  // Same fields, so the tab draws the two rows with one component. `missing`
  // reads differently here: the app still has claude, so this is a CLI the
  // person has not installed rather than one that has gone.
  codexFor() {
    return cliFor(this.cache.codex);
  }

  cursorFor() {
    return cliFor(this.cache.cursor);
  }

  grokFor() {
    return cliFor(this.cache.grok);
  }

  opencodeFor() {
    return cliFor(this.cache.opencode);
  }

  copilotFor() {
    return cliFor(this.cache.copilot);
  }

  // Streams the asset into a folder of Conn's own, reporting progress as it
  // goes. Downloads is no place for it: any website can put a file there under
  // the name of the next release. A finished file with the right SHA-256 is
  // reused rather than pulled again: these are a quarter of a gigabyte.
  async download(onProgress) {
    if (this.downloading) throw new Error('A download is already running.');
    this.file = null;
    this.downloading = { name: '', received: 0, total: 0, done: false };
    let asset;
    let part;
    try {
      // Asked again now, so the checksum comes from GitHub and not from a cache
      // on disk, which may also be from a version that did not keep it.
      const { value, error } = await this.#checkApp();
      if (error) throw new Error(error);
      this.cache.app = value;
      asset = value.asset;
      if (!asset?.url) throw new Error('This release has no file for how Conn was installed.');
      if (!asset.sha256) throw new Error('GitHub lists no checksum for this file, so Conn will not install it. Try again later, or see the release page.');

      const dir = updatesDir();
      const target = path.join(dir, asset.name);
      for (const name of fs.readdirSync(dir)) if (name !== asset.name) fs.rmSync(path.join(dir, name), { recursive: true, force: true });
      if (await matches(target, asset.sha256)) {
        this.file = { path: target, sha256: asset.sha256 };
        return { path: target, reused: true };
      }

      part = `${target}.part`;
      await pipe(asset.url, part, (received) => {
        this.downloading = { name: asset.name, received, total: asset.size, done: false };
        onProgress?.(this.downloading);
      });
      if (!await matches(part, asset.sha256)) throw new Error(MISMATCH);
      fs.rmSync(target, { recursive: true, force: true });
      fs.renameSync(part, target);
      this.file = { path: target, sha256: asset.sha256 };
      onProgress?.({ name: asset.name, received: asset.size, total: asset.size, done: true });
      return { path: target, reused: false };
    } catch (e) {
      if (part) fs.rmSync(part, { force: true });
      onProgress?.({ name: asset?.name || '', received: 0, total: asset?.size || 0, done: true, error: e.message });
      throw e;
    } finally {
      this.downloading = null;
    }
  }

  // An AppImage is just a file: putting it in Downloads and showing it there is
  // more honest than pretending we replaced the running one.
  //
  // A .deb needs root, and Conn does not have it. Handing the file to the
  // desktop's default handler used to be the polite way to ask for it, but on
  // Ubuntu 24.04 that handler is App Center, which matches the package name,
  // sees the copy you are running, greys out its own button and stops. Every
  // upgrade dead-ended there, which is to say it dead-ended for exactly the
  // people the update flow is for.
  //
  // pkexec puts the same question to polkit instead. The prompt is still the
  // system's and Conn still never sees the password, but apt-get on the other
  // side of it can actually replace an installed package. Desktops without
  // pkexec keep the old handoff, because it is still better than nothing.
  //
  // The file is hashed again here, since it may have waited for days. The two
  // installs that run as root hash it once more on root's side, on a copy only
  // root can write, so changing it while the password prompt is up is no use.
  async install() {
    if (!this.file) return { error: 'nothing downloaded yet', again: true };
    const { app, shell } = require('electron');
    const { path: file, sha256 } = this.file;
    if (!await matches(file, sha256)) {
      this.file = null;
      fs.rmSync(file, { recursive: true, force: true });
      return { error: MISMATCH, again: true };
    }
    const kind = installKind();
    if (kind === 'appimage') {
      const shown = path.join(app.getPath('downloads'), path.basename(file));
      try {
        // Removed first, so a link left under that name is not written through.
        fs.rmSync(shown, { force: true });
        fs.copyFileSync(file, shown, fs.constants.COPYFILE_EXCL);
      } catch (e) {
        return { error: `Could not put the AppImage in Downloads: ${e.message}` };
      }
      // An AppImage arrives without the bit that lets anyone run it.
      try { fs.chmodSync(shown, 0o755); } catch {}
      shell.showItemInFolder(shown);
      return { ok: true, action: 'revealed' };
    }

    // An unpacked install has no package manager behind it, so the update runs
    // the installer that made it, on the file already downloaded. A --user tree
    // must stay under ~/.local; pkexec without --user plants a second copy in /opt.
    if (kind === 'tree' || kind === 'tree-user') {
      const plan = planTreeInstall(file, sha256);
      if (plan.error === 'missing-installer') {
        return { error: 'This copy is missing its installer. Reinstall from the command on the release page.' };
      }
      if (plan.asRoot) {
        if (!pkexecPath()) {
          return { error: 'Replacing /opt/conn needs root. In a terminal: sudo ' + plan.argv.join(' ') };
        }
        const res = await runAsRoot(plan.argv);
        if (res.code === 126) return { error: 'The password prompt was dismissed, so nothing was installed.' };
        if (res.code !== 0) return { error: lastSaid(res) };
        await this.checkRestart();
        return { ok: true, action: 'installed' };
      }
      const res = await runAsUser(plan.argv);
      if (res.code !== 0) return { error: lastSaid(res) };
      await this.checkRestart();
      return { ok: true, action: 'installed' };
    }

    const handOff = () => { shell.openPath(file); return { ok: true, action: 'opened' }; };
    if (!pkexecPath()) return handOff();

    const res = await aptInstall(file, sha256);
    // 127 is pkexec failing to run at all, which on a desktop usually means no
    // authentication agent is listening. Nothing was asked, so ask the old way.
    if (res.code === 127) return handOff();
    if (res.code === 126) return { error: 'The password prompt was dismissed, so nothing was installed.' };
    if (res.code !== 0) return { error: aptError(res) };
    await this.checkRestart();
    return { ok: true, action: 'installed' };
  }
}

const MISMATCH = 'The download is not the file GitHub lists for this release, so nothing was installed. Download it again.';

// Conn's own, readable by nobody else, and made again if it is anything but a
// plain folder.
function updatesDir() {
  const dir = path.join(require('electron').app.getPath('userData'), 'updates');
  try { if (!fs.lstatSync(dir).isDirectory()) fs.rmSync(dir); } catch {}
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700);
  return dir;
}

const pkexecPath = () => PKEXECS.find((p) => { try { fs.accessSync(p, fs.constants.X_OK); return true; } catch { return false; } });

// polkit asks for the password; nothing here ever sees it.
function runAsRoot(argv) {
  return new Promise((resolve) => {
    execFile(
      pkexecPath(),
      argv,
      { maxBuffer: 8 * 1024 * 1024 },
      (err, stdout, stderr) => resolve({ code: err ? (err.code ?? 1) : 0, stdout, stderr }),
    );
  });
}

function runAsUser(argv) {
  const [cmd, ...args] = argv;
  return new Promise((resolve) => {
    execFile(
      cmd,
      args,
      { env: { ...process.env }, maxBuffer: 8 * 1024 * 1024 },
      (err, stdout, stderr) => resolve({ code: err ? (err.code ?? 1) : 0, stdout, stderr }),
    );
  });
}

// Runs as root. The file belongs to this person, so it is copied to a folder
// only root can write, and the copy is what gets checked and installed. It is
// readable only once it has passed, since the path may by then lead to a file
// of root's. apt reads packages as a user of its own.
const APT_INSTALL = `set -eu
PATH=/usr/sbin:/usr/bin:/sbin:/bin DEBIAN_FRONTEND=noninteractive
export PATH DEBIAN_FRONTEND
dir=$(mktemp -d /var/tmp/conn-update.XXXXXX)
trap 'rm -rf "$dir"' EXIT
trap 'exit 1' HUP INT TERM
cp -- "$1" "$dir/conn.deb"
echo "$2  $dir/conn.deb" | sha256sum -c >/dev/null 2>&1 || { echo "E: $3" >&2; exit 1; }
chmod 755 "$dir"
chmod 644 "$dir/conn.deb"
/usr/bin/apt-get install -y "$dir/conn.deb"`;
const aptInstall = (file, sha256) => runAsRoot([SH, '-c', APT_INSTALL, 'conn-update', path.resolve(file), sha256, MISMATCH]);

// apt says what went wrong on its E: lines and pads the rest with progress.
const aptError = ({ stderr, stdout }) => {
  const lines = `${stderr || ''}\n${stdout || ''}`.split('\n').map((l) => l.trim()).filter(Boolean);
  const said = lines.filter((l) => l.startsWith('E:'));
  return (said.length ? said : lines.slice(-1)).join(' ') || 'The installer failed and said nothing about why.';
};

// install.sh prefixes what it has to say with `conn:`, and pads the rest with
// progress it wrote for a terminal nobody is looking at.
const lastSaid = ({ stderr, stdout }) => {
  const lines = `${stderr || ''}\n${stdout || ''}`.split('\n').map((l) => l.trim()).filter(Boolean);
  const said = lines.filter((l) => l.startsWith('conn:'));
  return (said.length ? said.slice(-1) : lines.slice(-1)).join(' ') || 'The installer failed and said nothing about why.';
};

function pipe(url, dest, onProgress, redirects = 5) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'user-agent': 'conn-update-check' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects > 0) {
        res.resume();
        return resolve(pipe(new URL(res.headers.location, url).toString(), dest, onProgress, redirects - 1));
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`${res.statusCode} while downloading`));
      }

      let received = 0;
      let lastReport = 0;
      const out = fs.createWriteStream(dest);
      res.on('data', (chunk) => {
        received += chunk.length;
        // Ten times a second is plenty for a progress bar and keeps a
        // quarter-gigabyte download from flooding the IPC channel.
        const now = Date.now();
        if (now - lastReport > 100) { lastReport = now; onProgress(received); }
      });
      res.pipe(out);
      out.on('error', reject);
      out.on('finish', () => { onProgress(received); resolve(); });
      res.on('error', reject);
    });
    req.setTimeout(REQUEST_TIMEOUT_MS, () => req.destroy(new Error('timed out')));
    req.on('error', reject);
  });
}

module.exports = {
  Updates,
  installKind,
  installerScript,
  planTreeInstall,
  repoSlug,
  pickAsset,
  currentVersion,
  installedVersion,
  restartInfoFor,
};
