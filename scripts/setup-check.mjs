/* The installer: the Linux window, install.sh around it, and what the Windows
   window has to agree with. The windows draw the bot from their own copy of
   the mark, so the copies are held to src/shared/conn-mark.js here. The Linux
   window is driven for real on a display nobody sees, when this computer has
   GTK 4. The Windows one needs Windows: build it with npm run dist:setup. */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const read = (file) => fs.readFileSync(file, 'utf8');
const pass = (name) => console.log(`PASS ${name}`);
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-setup-check-'));

const WINDOW = path.join(ROOT, 'setup', 'linux', 'conn-setup.py');
const XAML = path.join(ROOT, 'setup', 'windows', 'Window.xaml');
const PROGRAM = path.join(ROOT, 'setup', 'windows', 'Program.cs');
const INSTALL = path.join(ROOT, 'install.sh');
const DRIVE = path.join(ROOT, 'scripts', 'fixtures', 'setup-window-drive.py');
const SITE = path.join(ROOT, 'site', 'download.js');

function sameMark() {
  const mark = require(path.join(ROOT, 'src', 'shared', 'conn-mark.js'));
  const [py, xaml, cs] = [WINDOW, XAML, PROGRAM].map(read);
  for (const part of ['BODY', 'ANTENNA', 'SMILE', 'ORANGE', 'INK']) {
    assert.ok(py.includes(`'${mark[part]}'`), `the Linux window's ${part} is not conn-mark.js's`);
    assert.ok(xaml.includes(`"${mark[part]}"`), `the Windows window's ${part} is not conn-mark.js's`);
  }
  assert.ok(cs.includes(`"${mark.SMILE}"`), 'the Windows window goes back to another smile');
  pass('both windows draw the same bot as the app');
}

// A release now carries two .exe files. Everything that picks one has to take
// the right one, and the updaters already out there cannot be changed.
function rightExe() {
  const assets = ['conn-setup.exe', 'conn-9.9.9-x64.exe', 'conn-9.9.9-amd64.deb']
    .map((name) => ({ name, browser_download_url: `https://x/${name}`, size: 70_000 }));
  const { pickAsset } = require(path.join(ROOT, 'src', 'main', 'updates.js'));
  for (const list of [assets, [...assets].reverse()]) assert.equal(pickAsset(list, 'nsis').name, 'conn-9.9.9-x64.exe');
  pass('an update still takes the full installer');

  const body = read(SITE).replace(/^\(\(\) => \{/, '').replace(/const key = platformOf[\s\S]*$/, 'out = { parseRelease, mb };');
  const page = { document: { querySelector: () => null, querySelectorAll: () => [], addEventListener() {} }, out: null };
  vm.runInNewContext(body, page);
  const exe = (list) => page.out.parseRelease({ tag_name: 'v9.9.9', assets: list }).files.exe.name;
  assert.equal(exe(assets), 'conn-setup.exe');
  assert.equal(exe(assets.slice(1)), 'conn-9.9.9-x64.exe');
  assert.equal(page.out.mb(69_632), '70 KB');
  assert.equal(page.out.mb(389_062_984), '389 MB');
  pass('the site offers the window, or the full installer in an older release');
}

// ------------------------------------------------------- install.sh in a terminal

const bin = path.join(scratch, 'bin');
fs.mkdirSync(bin);
const tool = (name, body) => fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
const APPIMAGE = path.join(scratch, 'app');
fs.writeFileSync(APPIMAGE, '#!/bin/sh\nmkdir -p squashfs-root\nprintf "#!/bin/sh\\n" > squashfs-root/conn\nchmod 755 squashfs-root/conn\n');
const DIGEST = createHash('sha256').update(fs.readFileSync(APPIMAGE)).digest('hex');
tool('curl', `out= url=
while [ $# -gt 0 ]; do case $1 in -o) out=$2; shift ;; http*) url=$1 ;; esac; shift; done
case $url in
  */releases/latest|*/releases/tags/*) printf '{\\n"tag_name": "v9.9.9",\\n"digest": "sha256:${DIGEST}",\\n"browser_download_url": "https://x/conn-9.9.9-x86_64.AppImage"\\n}\\n' ;;
  */install.sh) if [ -n "$PINNED" ]; then printf '#!/bin/sh\necho "got: $*"\n'; else cat '${INSTALL}'; fi ;;
  */setup/linux/conn-setup.py) echo window ;;
  *.AppImage) cp '${APPIMAGE}' "$out" ;;
  *) exit 22 ;;
esac`);
tool('sudo', `echo "$@" >> '${scratch}/sudo.log'; exit 1`);
tool('uname', 'case $1 in -m) echo x86_64 ;; *) echo Linux ;; esac');
tool('ldd', 'exit 0');
tool('python3', `echo "$2 $CONN_SETUP_SCRIPT" >> "$HOME/window.log"; cat "$2" >> "$HOME/window.log"; exit \${WINDOW_EXIT:-0}`);

// Piped in the way the one-liner does it, at a real terminal (script makes
// one), typing `keys` when it asks.
let homes = 0;
function terminal(args, { keys = '', env = {}, tty = true } = {}) {
  const home = path.join(scratch, `home${homes += 1}`);
  fs.mkdirSync(home);
  const line = `cat '${INSTALL}' | sh -s -- ${args}`.replace(/ -s -- $/, '');
  const full = { ...process.env, HOME: home, PATH: `${bin}:${process.env.PATH}`, TERM: 'xterm-256color', SHELL: '/bin/sh', TMPDIR: scratch, ...env };
  for (const name of ['CONN_INSTALL_FROM_TAG', 'SSH_CONNECTION', 'WAYLAND_DISPLAY', 'NO_COLOR', ...(env.DISPLAY ? [] : ['DISPLAY'])]) delete full[name];
  Object.assign(full, env);
  return new Promise((done) => {
    const child = tty ? spawn('script', ['-qec', line, '/dev/null'], { env: full }) : spawn('sh', ['-c', line], { env: full });
    let out = '';
    let typed = false;
    for (const stream of [child.stdout, child.stderr]) {
      stream.on('data', (d) => {
        out += d;
        if (!typed && out.includes('Enter for 1')) { typed = true; child.stdin.write(keys); }
      });
    }
    const timer = setTimeout(() => child.kill('SIGKILL'), 30_000);
    child.on('close', (code) => {
      clearTimeout(timer);
      const log = path.join(home, 'window.log');
      done({
        code, out, asked: out.includes('Who is it for?'), window: fs.existsSync(log) ? read(log) : '',
        installed: fs.existsSync(path.join(home, '.local/lib/conn/conn')),
      });
    });
  });
}

async function inTerminal() {
  if (process.getuid() === 0 || spawnSync('script', ['--version']).error) return console.log('SKIP install.sh in a terminal: needs script(1) and a user who is not root');
  const DISPLAY = ':99';
  // On a computer that has Conn it updates that copy without asking. Here the
  // fake sudo then says no, which ends in the same place as answering 2.
  const already = ['/opt/conn', '/usr/bin/conn'].some((p) => fs.existsSync(p));
  const [desktop, broken, none, ssh, flag, quiet, stay, flags] = await Promise.all([
    terminal('', { env: { DISPLAY } }),
    terminal('', { env: { DISPLAY, WINDOW_EXIT: '3' }, keys: '2\n' }),
    terminal('', { keys: '2\n' }),
    terminal('', { env: { DISPLAY, SSH_CONNECTION: '1' }, keys: '2\n' }),
    terminal('--user', { env: { DISPLAY } }),
    terminal('--user', { tty: false }),
    terminal('--terminal', { env: { DISPLAY }, keys: '2\n' }),
    terminal('--user --version 1.2.3 --force --no-modify-path', { tty: false, env: { PINNED: '1' } }),
  ]);
  assert.match(desktop.window, /conn-setup\.py \S+install\.sh\nwindow/, desktop.out);
  assert.ok(!desktop.asked && !desktop.installed, 'the window does the rest');
  pass('on a desktop the one-liner opens the window');
  for (const [name, r] of Object.entries({ broken, none, ssh, stay })) {
    assert.ok(r.asked === !already && r.installed && r.code === 0, `${name}: ${r.out}`);
    assert.match(r.out, /\u001b\[38;5;202m/, `${name} has no colour`);
  }
  assert.ok(broken.window && !none.window && !ssh.window && !stay.window);
  pass('with no window to open, it asks and installs in the terminal');
  assert.ok(flag.installed && !flag.asked && !flag.window, flag.out);
  pass('a flag means no window and no questions');
  assert.match(flags.out, /^got: --user --version 1\.2\.3 --force --no-modify-path$/m);
  pass("the release's own copy gets the flags");
  assert.ok(quiet.installed && quiet.code === 0, quiet.out);
  assert.ok(!quiet.out.includes('\u001b['), 'colour codes in piped output');
  assert.match(quiet.out, /^> Installing to /m);
  pass('with nobody at a terminal it says what it always said');
  if (!already) assert.ok(!fs.existsSync(path.join(scratch, 'sudo.log')), 'Just me asked for root');
}

// ------------------------------------------------------- the window itself

function window() {
  const has = spawnSync('python3', ['-c', 'import gi; gi.require_version("Gtk", "4.0"); from gi.repository import Gtk']).status === 0
    && !spawnSync('xvfb-run', ['--help']).error;
  if (!has) return console.log('SKIP the Linux window: needs GTK 4 for Python, and xvfb-run');
  const dir = path.join(scratch, 'window');
  fs.mkdirSync(dir);
  const env = { ...process.env, GDK_BACKEND: 'x11', GSK_RENDERER: 'cairo' };
  delete env.WAYLAND_DISPLAY;
  const run = spawnSync('xvfb-run', ['-a', '-s', '-screen 0 1280x900x24', 'python3', DRIVE, ROOT, dir, ...process.argv.slice(2)],
    { env, encoding: 'utf8', timeout: 120_000 });
  process.stdout.write(run.stdout);
  assert.equal(run.status, 0, `the window failed\n${run.stdout}\n${run.stderr}`);
}

try {
  sameMark();
  rightExe();
  await inTerminal();
  window();
} finally { fs.rmSync(scratch, { recursive: true, force: true }); }
