"""Drives the Linux installer window for scripts/setup-check.mjs.

    xvfb-run python3 setup-window-drive.py <repo> <scratch> [shots]

It serves a fake release, puts a fake pkexec and dpkg-query on PATH, and clicks
the window's own buttons. The "Just me" install runs the real install.sh on a
fake AppImage. With a third argument it saves a picture of every state there.
Prints one PASS line per thing it saw, and exits 1 at the first it did not.
"""
import hashlib
import http.server
import importlib.util
import json
import os
import re
import stat
import sys
import threading
import time

sys.dont_write_bytecode = True  # the window is imported from the repo
REPO, SCRATCH = os.path.abspath(sys.argv[1]), os.path.abspath(sys.argv[2])
SHOTS = os.path.abspath(sys.argv[3]) if len(sys.argv) > 3 else None
HOME, BIN = f'{SCRATCH}/home', f'{SCRATCH}/bin'
for d in (HOME, BIN, *([SHOTS] if SHOTS else [])):
    os.makedirs(d, exist_ok=True)


def script(path, body):
    with open(path, 'w', encoding='utf8') as f:
        f.write('#!/bin/sh\n' + body)
    os.chmod(path, 0o755)


# pkexec says what it was asked to run and exits as told. dpkg-query knows no conn.
script(f'{BIN}/pkexec', f'echo "$@" >> {SCRATCH}/pkexec.log\necho "> Installing the package"\nexit $(cat {SCRATCH}/pkexec.code)\n')
script(f'{BIN}/dpkg-query', f'cat {SCRATCH}/dpkg 2>/dev/null\n')
script(f'{BIN}/ldd', 'exit 0\n')
for tool in ('apt-get', 'dpkg'):
    script(f'{BIN}/{tool}', 'exit 0\n')

APPIMAGE = b'''#!/bin/sh
mkdir -p squashfs-root/resources
printf '#!/bin/sh\\necho "$@" > "$HOME/opened"\\n' > squashfs-root/conn
chmod 755 squashfs-root/conn
exit 0
''' + b'#' * 3_000_000
DEB = b'deb' * 1_000_000
FILES = {'conn-9.9.9-amd64.deb': DEB, 'conn-9.9.9-x86_64.AppImage': APPIMAGE,
         'conn-9.9.9-x64.exe': b'x', 'conn-setup.exe': b'x'}
server = {'pace': 0.0, 'cut': 0, 'down': False, 'damage': False, 'bare': False, 'ranges': []}


class Release(http.server.BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_GET(self):
        if server['down']:
            return self.send_error(503)
        if self.path == '/latest':
            body = json.dumps({'tag_name': 'v9.9.9', 'assets': [
                {'name': n, 'size': len(b), 'browser_download_url': f'{URL}/{n}',
                 'digest': None if server['bare'] else 'sha256:' + ('0' * 64 if server['damage'] else hashlib.sha256(b).hexdigest())}
                for n, b in FILES.items()]}).encode()
            self.send_response(200)
            self.end_headers()
            return self.wfile.write(body)
        body = FILES[self.path[1:]]
        asked = self.headers.get('Range')
        server['ranges'].append(asked)
        at = int(re.match(r'bytes=(\d+)-', asked).group(1)) if asked else 0
        self.send_response(206 if asked else 200)
        self.send_header('Content-Length', str(len(body) - at))
        self.end_headers()
        end = server['cut'] or len(body)
        try:
            for i in range(at, end, 100_000):
                self.wfile.write(body[i:min(i + 100_000, end)])
                time.sleep(server['pace'])
        except OSError:
            pass  # the window cancelled


httpd = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Release)
URL = f'http://127.0.0.1:{httpd.server_port}'
threading.Thread(target=httpd.serve_forever, daemon=True).start()

os.environ.update(HOME=HOME, XDG_CACHE_HOME=f'{SCRATCH}/cache', SHELL='/bin/sh', TMPDIR=SCRATCH,
                  PATH=f'{BIN}:{os.environ["PATH"]}', CONN_SETUP_API=f'{URL}/latest', CONN_SETUP_SCRIPT=f'{REPO}/install.sh')
spec = importlib.util.spec_from_file_location('conn_setup', f'{REPO}/setup/linux/conn-setup.py')
setup = importlib.util.module_from_spec(spec)
spec.loader.exec_module(setup)
# A machine that really has Conn in /opt must not change what this sees.
setup.SYSTEM_DIR = f'{SCRATCH}/opt'

from gi.repository import GLib, Graphene, Gtk  # noqa: E402

css = Gtk.CssProvider()
Gtk.init()
try:
    css.load_from_data(setup.CSS.encode())
except TypeError:
    css.load_from_data(setup.CSS.encode(), -1)
Gtk.StyleContext.add_provider_for_display(setup.Gdk.Display.get_default(), css, 600)
app = Gtk.Application(application_id='dev.conn.setuptest', flags=setup.Gio.ApplicationFlags.NON_UNIQUE)
app.register()
loop = GLib.MainContext.default()


def spin(seconds):
    until = time.monotonic() + seconds
    while time.monotonic() < until:
        while loop.iteration(False):
            pass
        time.sleep(0.004)


def wait(win, title, limit=20):
    until = time.monotonic() + limit
    while win.heading.get_label() != title or not (win.main.get_sensitive() or win.busy):
        if time.monotonic() > until:
            sys.exit(f'FAIL waited for "{title}", still at "{win.heading.get_label()}": {win.sub.get_label()}')
        spin(0.02)


def shot(win, name):
    if not SHOTS:
        return
    spin(0.35)
    paintable = Gtk.WidgetPaintable.new(win)
    w, h = win.get_width(), win.get_height()
    node = None
    while node is None:  # until the window has drawn a frame
        spin(0.05)
        snap = Gtk.Snapshot()
        snap.scale(2, 2)
        paintable.snapshot(snap, w, h)
        node = snap.to_node()
    win.get_native().get_renderer().render_texture(
        node, Graphene.Rect().init(0, 0, w * 2, h * 2)).save_to_png(f'{SHOTS}/{name}.png')


def ok(name, true, detail=''):
    if not true:
        sys.exit(f'FAIL {name}: {detail}')
    print(f'PASS {name}')


def opened():
    win = setup.Window(app)
    win.present()
    return win


def write(name, text):
    with open(f'{SCRATCH}/{name}', 'w', encoding='utf8') as f:
        f.write(text)


def text_of(path):
    return setup.read(path)


# A fresh computer, for everyone.
write('pkexec.code', '0')
win = opened()
shot(win, '0-looking')
wait(win, 'Install Conn')
ok('fresh: asks who it is for', win.choices.get_visible() and win.scope == 'system')
ok('fresh: names the .deb size', '3 MB' in win.foot.get_label(), win.foot.get_label())
shot(win, '1-install')

server['pace'] = 0.05
win.main.emit('clicked')
wait(win, 'Downloading')
spin(0.8)
ok('download: shows progress', 0 < win.bar.get_fraction() < 1 and 'MB/s' in win.sub.get_label(), win.sub.get_label())
shot(win, '2-downloading')
win.other.emit('clicked')
wait(win, 'Install Conn')
kept = os.path.getsize(f'{SCRATCH}/cache/conn-setup/conn-9.9.9-amd64.deb.part')
ok('cancel: goes back and keeps what it has', 0 < kept < len(DEB), kept)

server['pace'] = 0.0
win.main.emit('clicked')
wait(win, 'Conn is ready')
ok('resume: carries on from there', server['ranges'][-1] == f'bytes={kept}-', server['ranges'])
asked = text_of(f'{SCRATCH}/pkexec.log')
ok('everyone: root runs install.sh on the .deb',
   asked == f'/bin/sh {REPO}/install.sh --file {SCRATCH}/cache/conn-setup/conn-9.9.9-amd64.deb'
            f' --sha256 {hashlib.sha256(DEB).hexdigest()}', asked)
ok('done: the download is cleaned up', not os.path.exists(f'{SCRATCH}/cache/conn-setup'))
shot(win, '4-ready')
win.close()

# The password prompt closed, then no way to ask at all.
write('pkexec.code', '126')
win = opened()
wait(win, 'Install Conn')
win.main.emit('clicked')
wait(win, "That didn't work")
ok('prompt closed: says so', 'prompt was closed' in win.sub.get_label(), win.sub.get_label())
shot(win, '5-failed')
write('pkexec.code', '127')
win.main.emit('clicked')
spin(0.1)
wait(win, "That didn't work")
ok('no prompt here: points at Just me', 'Just me' in win.sub.get_label(), win.sub.get_label())
win.main.emit('clicked')
wait(win, 'Install Conn')

# Just me, with the real install.sh.
win.scopes['user'].set_active(True)
ok('just me: no root, the AppImage', win.asset('user')['name'].endswith('.AppImage') and win.scope == 'user')
shot(win, '1b-just-me')
win.main.emit('clicked')
wait(win, 'Conn is ready')
ok('just me: installed under ~/.local', text_of(f'{HOME}/.local/lib/conn/.conn-version') == '9.9.9')
ok('just me: menu entry and command', os.path.exists(f'{HOME}/.local/share/applications/conn.desktop')
   and os.stat(f'{HOME}/.local/bin/conn').st_mode & stat.S_IXUSR)
win.main.emit('clicked')
spin(0.5)
ok('open: starts the copy it installed', os.path.exists(f'{HOME}/opened') and text_of(f'{HOME}/opened') == '', text_of(f'{HOME}/opened'))

# The same version, then an older one.
win = opened()
wait(win, 'Conn is up to date')
ok('up to date: offers to open it', win.main.get_label() == 'Open Conn')
shot(win, '6-up-to-date')
win.close()
with open(f'{HOME}/.local/lib/conn/.conn-version', 'w', encoding='utf8') as f:
    f.write('1.0.0')
win = opened()
wait(win, 'Update Conn')
ok('update: stays where it was installed', win.scope == 'user' and not win.choices.get_visible())
shot(win, '7-update')

# A connection that drops, then a file that arrives damaged.
server['cut'] = 1_000_000
win.main.emit('clicked')
wait(win, "That didn't work")
ok('dropped: says it carries on', 'carries on from here' in win.sub.get_label(), win.sub.get_label())
server['cut'] = 0
win.main.emit('clicked')
wait(win, 'Conn is ready')
ok('dropped: the retry finishes it', server['ranges'][-1] == 'bytes=1000000-', server['ranges'][-1])
win.close()
server['damage'] = True
win = opened()
wait(win, 'Conn is up to date')
win.other.emit('clicked')
wait(win, "That didn't work")
ok('damaged: refused and thrown away', 'damaged' in win.sub.get_label() and not os.listdir(f'{SCRATCH}/cache/conn-setup'))
win.close()

# A release GitHub gives no checksum for.
server.update(damage=False, bare=True)
win = opened()
wait(win, 'Conn is up to date')
win.other.emit('clicked')
wait(win, "That didn't work")
ok('no checksum: refused', 'no checksum' in win.sub.get_label(), win.sub.get_label())
win.close()

# No network, and closing the window in the middle of a download.
server.update(bare=False, down=True)
win = opened()
wait(win, "That didn't work")
ok('offline: says so', 'Could not reach GitHub' in win.sub.get_label())
server.update(down=False, pace=0.05)
win.main.emit('clicked')
wait(win, 'Conn is up to date')
win.other.emit('clicked')
wait(win, 'Downloading')
spin(0.3)
win.close()
spin(0.6)
ok('closed mid-download: stops and goes', not win.get_visible() and not win.busy)
