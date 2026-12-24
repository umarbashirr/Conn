#!/usr/bin/env python3
"""The Conn installer window for Linux.

install.sh opens this when it runs in a terminal on a desktop. The window asks
who the install is for, downloads the release and checks it. The install itself
is install.sh again, with --file, so there is one set of install steps.

It needs only what GNOME ships: Python, PyGObject and GTK 4. It does not use
cairo, because PyGObject's cairo half is a separate package that a stock Ubuntu
does not have. Exit code 3 means a window cannot open here, and install.sh then
carries on in the terminal.

setup/windows is the same window for Windows. The words and the bot match.
"""
import hashlib
import json
import math
import os
import platform
import shutil
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request

NO_WINDOW = 3

try:
    import gi
    gi.require_version('Gtk', '4.0')
    gi.require_version('Gdk', '4.0')
    gi.require_version('GdkPixbuf', '2.0')
    gi.require_version('Graphene', '1.0')
    gi.require_version('Gsk', '4.0')
    from gi.repository import Gdk, GdkPixbuf, Gio, GLib, Graphene, Gsk, Gtk
except (ImportError, ValueError):
    sys.exit(NO_WINDOW)

REPO = 'umarbashirr/Conn'
API = os.environ.get('CONN_SETUP_API', f'https://api.github.com/repos/{REPO}/releases/latest')
PAGE = f'https://github.com/{REPO}/releases/latest'
CACHE = os.path.join(os.environ.get('XDG_CACHE_HOME') or os.path.expanduser('~/.cache'), 'conn-setup')
SCRIPT = os.environ.get('CONN_SETUP_SCRIPT') or os.path.join(
    os.path.dirname(os.path.abspath(__file__)), '..', '..', 'install.sh')

SYSTEM_DIR = '/opt/conn'
USER_DIR = os.path.expanduser('~/.local/lib/conn')
ARCH_WORDS = {'x86_64': ('x86_64', 'amd64', 'x64'), 'aarch64': ('aarch64', 'arm64')}


# ------------------------------------------------------------- the release

class Problem(Exception):
    """Something to tell the person, in words they can use."""


class Cancelled(Exception):
    pass


def get(url, headers=None):
    req = urllib.request.Request(url, headers={'User-Agent': 'conn-setup', **(headers or {})})
    return urllib.request.urlopen(req, timeout=30)


def latest_release():
    try:
        with get(API) as res:
            data = json.load(res)
    except (OSError, ValueError) as e:
        raise Problem('Could not reach GitHub. Check your connection and try again.') from e
    return {'version': str(data.get('tag_name') or '').lstrip('v'), 'assets': data.get('assets') or []}


def pick(assets, ext):
    """The asset with this extension for this machine, never by product name."""
    words = ARCH_WORDS.get(platform.machine(), (platform.machine(),))
    for a in assets:
        name = a['name'].lower()
        if name.endswith(ext) and any(w in name for w in words):
            return a
    return None


def fetch(asset, progress, cancelled):
    """Download to the cache, carrying on from where an earlier try stopped."""
    want = asset.get('digest') or ''
    if not want.startswith('sha256:'):
        raise Problem('GitHub lists no checksum for this file, so it was not installed. Try again later.')
    os.makedirs(CACHE, mode=0o700, exist_ok=True)
    path = os.path.join(CACHE, os.path.basename(asset['name']))
    part = path + '.part'
    size = asset['size']
    have = os.path.getsize(part) if os.path.exists(part) else 0
    if have > size:
        os.remove(part)
        have = 0
    if shutil.disk_usage(CACHE).free < size - have:
        raise Problem(f'There is not enough free space. The download needs {mb(size)} MB.')

    if have < size:
        try:
            with get(asset['browser_download_url'], {'Range': f'bytes={have}-'} if have else None) as res:
                if have and res.status != 206:
                    have = 0
                with open(part, 'ab' if have else 'wb') as out:
                    while chunk := res.read(256 * 1024):
                        if cancelled():
                            raise Cancelled
                        out.write(chunk)
                        have += len(chunk)
                        progress(have, size)
        except OSError as e:
            raise Problem('The download stopped. Try again and it carries on from here.') from e
        if have != size:
            raise Problem('The download stopped. Try again and it carries on from here.')

    progress(None, None)
    sha = hashlib.sha256()
    with open(part, 'rb') as f:
        while chunk := f.read(1024 * 1024):
            sha.update(chunk)
    if sha.hexdigest() != want[7:]:
        os.remove(part)
        raise Problem('The download arrived damaged, so it was thrown away. Try again.')
    os.replace(part, path)
    return path


# ------------------------------------------------------------ this machine

def read(path):
    try:
        with open(path, encoding='utf8') as f:
            return f.read().strip()
    except OSError:
        return ''


def deb_version():
    try:
        out = subprocess.run(['dpkg-query', '-W', '-f=${Status}|${Version}', 'conn'],
                             capture_output=True, text=True).stdout
    except OSError:
        return ''
    status, _, version = out.partition('|')
    return version if 'install ok installed' in status else ''


def installed():
    """(version, 'system' or 'user') of the copy already here, or None."""
    version = deb_version() or read(f'{SYSTEM_DIR}/.conn-version')
    if version:
        return version, 'system'
    version = read(f'{USER_DIR}/.conn-version')
    return (version, 'user') if version else None


def system_ext():
    return '.deb' if shutil.which('apt-get') and shutil.which('dpkg') else '.appimage'


def install_command(scope, file, digest):
    # install.sh checks again, on a copy nobody can change after that.
    given = ['--file', file, '--sha256', digest[7:]]
    if scope == 'user':
        return ['/bin/sh', SCRIPT, '--user', *given]
    return ['pkexec', '/bin/sh', os.path.abspath(SCRIPT), *given]


def open_command(scope):
    # Without root there is no setuid sandbox helper, and Chromium will not
    # start unless it is told. install.sh writes the same into the menu entry.
    return [f'{USER_DIR}/conn', '--no-sandbox'] if scope == 'user' else [f'{SYSTEM_DIR}/conn']


# ------------------------------------------------------------------ the bot
#
# The geometry is src/shared/conn-mark.js; scripts/setup-check.mjs keeps the
# two the same. The body is drawn once from SVG and the eyes move over it.

VIEW = (-5, -11, 74)
ORANGE = '#ff5a1f'
INK = '#15140f'
BODY = 'M21 7h22c11.5 0 19 7.5 19 19v11c0 8-3.8 14-10 17 .6 3.4 2.4 6 5.4 7.8-6.6.7-12.4-1.6-16-5.8H21C9.5 56 2 48.5 2 37V26C2 14.5 9.5 7 21 7Z'
ANTENNA = 'M32 9V-3'
MOUTHS = {
    'idle': 'M27 44q5 4.6 10 0',
    'happy': 'M25.5 42.5q6.5 7.5 13 0',
    'sad': 'M27 47q5 -4.6 10 0',
}
EYES = (21.5, 42.5)
DRAWN = 720


def body_texture(mouth):
    x, y, s = VIEW
    eyes = ''.join(f'<ellipse cx="{e}" cy="29" rx="8" ry="9.4" fill="#fff"/>' for e in EYES)
    svg = (f'<svg xmlns="http://www.w3.org/2000/svg" width="{DRAWN}" height="{DRAWN}" viewBox="{x} {y} {s} {s}">'
           f'<path d="{ANTENNA}" stroke="{INK}" stroke-width="5" stroke-linecap="round"/>'
           f'<path d="{BODY}" fill="{ORANGE}"/>{eyes}'
           f'<path d="{MOUTHS[mouth]}" fill="none" stroke="{INK}" stroke-width="2.8" stroke-linecap="round"/></svg>')
    stream = Gio.MemoryInputStream.new_from_bytes(GLib.Bytes.new(svg.encode()))
    return Gdk.Texture.new_for_pixbuf(GdkPixbuf.Pixbuf.new_from_stream(stream, None))


def rgba(text):
    c = Gdk.RGBA()
    c.parse(text)
    return c


class Bot(Gtk.Widget):
    """Conn's bot. It watches the pointer, blinks, and hops when it is done."""

    def __init__(self, size):
        super().__init__()
        self.size = size
        self.set_size_request(size, size)
        self.textures = {m: body_texture(m) for m in MOUTHS}
        self.mood = 'idle'
        self.busy = False
        self.look = [0.0, 0.0]      # where the pupils are, -1 to 1
        self.target = [0.0, 0.0]    # where they are going
        self.hop_at = 0.0
        self.colors = {k: rgba(k) for k in (ORANGE, INK, '#ffffff')}
        self.moves = Gtk.Settings.get_default().get_property('gtk-enable-animations')
        if self.moves:
            self.add_tick_callback(self.tick)

    def set_mood(self, mood, busy=False):
        self.mood, self.busy = mood, busy
        if mood == 'happy':
            self.hop_at = time.monotonic()
        self.queue_draw()

    def look_at(self, x, y):
        far = max(1.0, math.hypot(x, y))
        self.target = [x / far, y / far]
        if not self.moves:
            self.look = list(self.target)
            self.queue_draw()

    def tick(self, *_):
        for i in (0, 1):
            self.look[i] += (self.target[i] - self.look[i]) * 0.16
        self.queue_draw()
        return GLib.SOURCE_CONTINUE

    def do_measure(self, *_):
        return self.size, self.size, -1, -1

    def dot(self, snap, cx, cy, rx, ry, color):
        r = Gsk.RoundedRect()
        box = Graphene.Rect().init(cx - rx, cy - ry, rx * 2, ry * 2)
        corner = Graphene.Size().init(rx, ry)
        r.init(box, corner, corner, corner, corner)
        snap.push_rounded_clip(r)
        snap.append_color(self.colors[color], box)
        snap.pop()

    def do_snapshot(self, snap):
        now = time.monotonic() if self.moves else 0.0
        x, y, s = VIEW
        snap.save()
        hop = now - self.hop_at
        if self.moves and self.mood == 'happy' and hop < 0.9:
            snap.translate(Graphene.Point().init(0, -abs(math.sin(hop / 0.9 * 2 * math.pi)) * 16 * (1 - hop / 0.9)))
        elif self.busy and self.moves:
            snap.translate(Graphene.Point().init(0, math.sin(now * 3) * 2.5))
        snap.scale(self.size / s, self.size / s)
        snap.translate(Graphene.Point().init(-x, -y))
        snap.append_texture(self.textures[self.mood], Graphene.Rect().init(x, y, s, s))
        # The antenna's light beats while there is work going on.
        beat = 6 + (math.sin(now * 6) * 0.9 if self.busy and self.moves else 0)
        self.dot(snap, 32, -4.6, beat, beat, ORANGE)
        dx, dy = self.look[0] * 1.8, self.look[1] * 2.6
        blink = self.moves and now % 4.2 < 0.13
        for e in EYES:
            if blink:
                self.dot(snap, e, 29, 8.4, 9.8, ORANGE)
                snap.append_color(self.colors[INK], Graphene.Rect().init(e - 6, 28.2, 12, 1.8))
            else:
                self.dot(snap, e + 0.9 + dx, 30 + dy, 5.4, 5.4, INK)
                self.dot(snap, e + 2.9 + dx, 27.4 + dy, 1.9, 1.9, '#ffffff')
        snap.restore()


# --------------------------------------------------------------- the window

CSS = '''
window.conn { background: #fbf9f6; color: #312b26; font-family: Inter, "Adwaita Sans", Cantarell, Ubuntu, sans-serif; }
.conn .stage { background: #efe9dd; padding: 0 22px 26px; }
.conn .bubble { background: #fbf9f6; border-radius: 16px; padding: 11px 15px; font-size: 14px; color: #312b26; }
.conn .side { padding: 0 36px 32px 38px; }
.conn .title { font-size: 28px; font-weight: 650; letter-spacing: -0.6px; }
.conn .sub { font-size: 15px; color: rgba(49,43,38,.74); }
.conn .command { font-family: "JetBrains Mono", "Ubuntu Mono", monospace; font-size: 14px; }
.conn .does { font-size: 14px; color: rgba(49,43,38,.74); }
.conn .foot { font-size: 13px; color: rgba(49,43,38,.68); }
.conn button.main, .conn button.quiet { min-height: 42px; padding: 0 22px; border-radius: 11px; font-size: 15px;
  font-weight: 600; border: none; box-shadow: none; text-shadow: none; background-image: none; }
.conn button.main { background-color: #c93f09; color: #fff; }
.conn button.main:hover { background-color: #b53706; }
.conn button.main:disabled { background-color: #e6ded1; color: rgba(49,43,38,.68); opacity: 1; }
.conn button.quiet { background-color: transparent; color: #312b26; border: 1px solid rgba(49,43,38,.2); }
.conn button.quiet:hover { background-color: rgba(49,43,38,.08); }
.conn button.choice { padding: 11px 15px; border-radius: 12px; border: 1px solid rgba(49,43,38,.18); box-shadow: none;
  background-image: none; background-color: transparent; color: #312b26; font-weight: 400; }
.conn button.choice:hover { background-color: rgba(49,43,38,.04); }
.conn button.choice:checked { border-color: #c93f09; background-color: rgba(255,90,31,.09); }
.conn button.choice .name { font-size: 15px; font-weight: 600; }
.conn button.choice .what { font-size: 13px; color: rgba(49,43,38,.72); }
.conn button:focus-visible { outline: 2px solid #c93f09; outline-offset: 2px; }
.conn progressbar trough { min-height: 8px; border-radius: 4px; background: #e6ded1; border: none; }
.conn progressbar progress { min-height: 8px; border-radius: 4px; background: #ff5a1f; border: none; }
.conn windowcontrols { min-height: 44px; }
.conn windowcontrols button { color: #312b26; }
'''


# What to try first, on screen while there is a wait to read it in.
FIRST = (
    ('conn .', 'open the folder you are in'),
    ('conn ~/code/shop', 'open another one'),
    ('conn go 3000', 'point the browser at a port'),
)


def mb(size):
    return round(size / 1e6)


def label(text='', css=None, wrap=True, **props):
    w = Gtk.Label(label=text, xalign=0, wrap=wrap, **props)
    if css:
        w.add_css_class(css)
    return w


def left(seconds):
    if seconds < 60:
        return f'{max(1, round(seconds))} s left'
    return f'{round(seconds / 60)} min left'


class Window(Gtk.ApplicationWindow):
    def __init__(self, app):
        super().__init__(application=app, title='Install Conn', resizable=False)
        self.set_default_size(740, 450)
        self.add_css_class('conn')
        self.set_titlebar(Gtk.Box(visible=False))
        self.release = None
        self.here = None
        self.scope = 'system'
        self.stop = False
        self.busy = False
        self.quitting = False
        self.result = 'Nothing was installed.'

        self.bot = Bot(196)
        self.bot.set_halign(Gtk.Align.CENTER)
        # Room for two lines, so a longer one does not push the bot down.
        self.bubble = label(css='bubble', justify=Gtk.Justification.CENTER, valign=Gtk.Align.END,
                            max_width_chars=22, natural_wrap_mode=Gtk.NaturalWrapMode.NONE)
        self.bubble.set_xalign(0.5)
        stage = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=14, width_request=268)
        stage.add_css_class('stage')
        stage.append(Gtk.WindowControls(side=Gtk.PackType.START, halign=Gtk.Align.START, height_request=44))
        stage.append(Gtk.Box(vexpand=True))
        said = Gtk.Box(height_request=60, halign=Gtk.Align.CENTER)
        said.append(self.bubble)
        stage.append(said)
        stage.append(self.bot)
        stage.append(Gtk.Box(vexpand=True))

        self.heading = label(css='title')
        self.sub = label(css='sub', max_width_chars=44)
        self.choices = self.make_choices()
        self.bar = Gtk.ProgressBar(margin_top=10)
        self.first = self.make_first()
        self.foot = label(css='foot')
        self.main = Gtk.Button(css_classes=['main'])
        self.other = Gtk.Button(css_classes=['quiet'])
        self.main.connect('clicked', lambda *_: self.on_main())
        self.other.connect('clicked', lambda *_: self.on_other())
        buttons = Gtk.Box(spacing=8)
        buttons.append(self.main)
        buttons.append(self.other)

        text = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=10)
        for w in (self.heading, self.sub, self.choices, self.bar, self.first):
            text.append(w)
        side = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=16, hexpand=True)
        side.add_css_class('side')
        side.append(Gtk.WindowControls(side=Gtk.PackType.END, halign=Gtk.Align.END, height_request=44))
        side.append(text)
        side.append(Gtk.Box(vexpand=True))
        side.append(self.foot)
        side.append(buttons)

        root = Gtk.Box(width_request=724, height_request=430)
        root.append(stage)
        root.append(side)
        self.set_child(Gtk.WindowHandle(child=root))

        motion = Gtk.EventControllerMotion()
        motion.connect('motion', self.on_motion)
        self.add_controller(motion)
        self.connect('close-request', self.on_close)
        self.look_up()

    def make_first(self):
        grid = Gtk.Grid(column_spacing=16, row_spacing=8, margin_top=16)
        for row, (command, does) in enumerate(FIRST):
            grid.attach(label(command, 'command', wrap=False), 0, row, 1, 1)
            grid.attach(label(does, 'does', wrap=False), 1, row, 1, 1)
        return grid

    def make_choices(self):
        box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=8, margin_top=8)
        self.scopes = {}
        for scope, name, what in (
            ('system', 'Everyone on this computer', 'Asks for your password. Best for most people.'),
            ('user', 'Just me', 'No password, but Chromium runs without its sandbox.'),
        ):
            inner = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=2)
            inner.append(label(name, 'name'))
            inner.append(label(what, 'what'))
            button = Gtk.ToggleButton(child=inner, css_classes=['choice'])
            if self.scopes:
                button.set_group(self.scopes['system'])
            button.connect('toggled', self.on_scope, scope)
            self.scopes[scope] = button
            box.append(button)
        return box

    # What is on screen, all of it, so no state can leave something behind.
    def show_state(self, title, sub, say, main=None, other=None, choices=False, bar=False, first=False, foot='',
                   mood='idle', busy=False, enabled=True):
        self.heading.set_label(title)
        self.sub.set_label(sub)
        self.bubble.set_label(say)
        self.choices.set_visible(choices)
        self.bar.set_visible(bar)
        self.first.set_visible(first)
        self.foot.set_label(foot)
        self.foot.set_visible(bool(foot))
        self.bot.set_mood(mood, busy)
        for button, does in ((self.main, main), (self.other, other)):
            button.set_visible(bool(does))
            if does:
                button.set_label(does[0])
        self.on_main = main[1] if main else lambda: None
        self.on_other = other[1] if other else lambda: None
        self.main.set_sensitive(enabled)
        if main and enabled:
            self.main.grab_focus()

    def in_background(self, work, then):
        """Run work off the UI thread, then hand its result, or its error, back."""
        def run():
            try:
                result, error = work(), None
            except Cancelled:
                result, error = None, 'cancelled'
            except Problem as e:
                result, error = None, str(e)
            except Exception as e:  # noqa: BLE001 - shown to the person, not swallowed
                result, error = None, f'{type(e).__name__}: {e}'
            GLib.idle_add(lambda: then(result, error) and False)
        threading.Thread(target=run, daemon=True).start()

    # ------------------------------------------------------------- the steps

    def look_up(self):
        self.show_state('Install Conn', 'A team of agents on your machine, with a browser they can drive.',
                        "Hi, I'm Conn.", main=('Looking up the release', lambda: None), enabled=False)
        self.in_background(lambda: (latest_release(), installed()), self.on_release)

    def on_release(self, found, error):
        if error:
            return self.failed(error, self.look_up)
        self.release, self.here = found
        if not self.asset('system') and not self.asset('user'):
            return self.failed(f"This release has no build for {platform.machine()}.", self.look_up)
        if self.here:
            self.scope = self.here[1]
        elif not shutil.which('pkexec') or not self.asset('system'):
            self.scope = 'user'
        self.scopes['system'].set_sensitive(bool(shutil.which('pkexec') and self.asset('system')))
        self.scopes[self.scope].set_active(True)
        self.ready()

    def asset(self, scope):
        return pick(self.release['assets'], '.appimage' if scope == 'user' else system_ext())

    def size_line(self):
        asset = self.asset(self.scope)
        return f"Version {self.release['version']}, {mb(asset['size'])} MB download" if asset else ''

    def ready(self):
        version = self.release['version']
        if not self.here:
            self.show_state('Install Conn', 'A team of agents on your machine, with a browser they can drive.',
                            "Hi, I'm Conn. Who should I move in for?", main=('Install', self.start),
                            choices=True, foot=self.size_line())
        elif self.here[0] == version:
            self.show_state('Conn is up to date', f'Version {version} is already on this computer.',
                            "I'm already here!", main=('Open Conn', self.open_conn),
                            other=('Install again', self.start), first=True, mood='happy')
        else:
            self.show_state('Update Conn', f'You have version {self.here[0]}. Your chats and settings stay.',
                            "I've learned some new things.", main=('Update', self.start), foot=self.size_line())

    def on_scope(self, button, scope):
        if button.get_active():
            self.scope = scope
            if self.release:
                self.foot.set_label(self.size_line())

    def start(self):
        self.stop = False
        self.busy = True
        asset = self.asset(self.scope)
        self.bar.set_fraction(0)
        self.show_state('Downloading', 'Starting', "On my way. You can keep working.",
                        other=('Cancel', self.cancel), bar=True, first=True, busy=True)
        started = {'at': time.monotonic(), 'have': None, 'shown': 0.0}

        def progress(have, size):
            now = time.monotonic()
            if have is None:
                GLib.idle_add(self.checking)
                return
            if started['have'] is None:
                started['have'] = have
            if now - started['shown'] < 0.1 and have != size:
                return
            started['shown'] = now
            speed = (have - started['have']) / max(0.001, now - started['at'])
            GLib.idle_add(self.on_progress, have, size, speed)

        self.in_background(lambda: fetch(asset, progress, lambda: self.stop), self.on_file)

    def on_progress(self, have, size, speed):
        if self.stop:
            return
        self.bar.set_fraction(have / size)
        words = f'{mb(have)} of {mb(size)} MB'
        if speed > 1e4:
            words += f', {speed / 1e6:.1f} MB/s, {left((size - have) / speed)}'
        self.sub.set_label(words)
        self.bot.look_at(1, 0.1 + 0.2 * have / size)

    def checking(self):
        self.sub.set_label('Checking the file')
        self.other.set_visible(False)

    def cancel(self):
        self.stop = True

    def on_file(self, file, error):
        self.busy = False
        if self.quitting:
            return self.close()
        if error == 'cancelled':
            return self.ready()
        if error:
            return self.failed(error, self.start)
        self.busy = True
        words = 'Your system will ask for your password.' if self.scope == 'system' else 'This takes a moment.'
        self.show_state('Installing', words, 'Unpacking my things.', bar=True, first=True, busy=True)
        self.pulse = GLib.timeout_add(60, lambda: self.bar.pulse() or True)
        self.in_background(lambda: self.run_install(file), lambda r, e: self.on_installed(file, r, e))

    def run_install(self, file):
        """install.sh's exit code and the last thing it said was wrong."""
        proc = subprocess.Popen(install_command(self.scope, file, self.asset(self.scope)['digest']), stdin=subprocess.DEVNULL,
                                stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, errors='replace')
        said, last = '', ''
        for line in proc.stdout:
            line = line.strip()
            if line.startswith('> '):
                GLib.idle_add(self.sub.set_label, line[2:])
            elif line.startswith(('conn: ', 'E: ')):
                said = line.split(': ', 1)[1]
            last = line or last
        return proc.wait(), said or last

    def on_installed(self, file, result, error):
        self.busy = False
        GLib.source_remove(self.pulse)
        code, said = result or (1, error)
        # pkexec: 126 is a dismissed prompt, 127 is nothing there to ask with.
        if self.scope == 'system' and code == 126:
            return self.failed('The password prompt was closed, so nothing was installed.', lambda: self.on_file(file, None))
        if self.scope == 'system' and code == 127:
            return self.failed('This desktop could not ask for your password. Go back and choose Just me.', self.ready)
        if code != 0:
            return self.failed(said or 'The install stopped and did not say why.', lambda: self.on_file(file, None))
        shutil.rmtree(CACHE, ignore_errors=True)
        self.result = f"Conn {self.release['version']} is installed. Type `conn .` to open the folder you are in."
        self.show_state('Conn is ready', 'Find it with your apps, or use it from a new terminal.',
                        "I'm in! Let's build something.", main=('Open Conn', self.open_conn),
                        other=('Close', self.close), first=True, mood='happy')

    def open_conn(self):
        subprocess.Popen(open_command(self.scope), start_new_session=True, cwd=os.path.expanduser('~'),
                         stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        if self.here and self.here[0] == self.release['version']:
            self.result = ''
        self.close()

    def failed(self, why, again):
        self.show_state("That didn't work", why, 'Hmm. Shall we try that again?', main=('Try again', again),
                        other=('Get it from GitHub', lambda: Gio.AppInfo.launch_default_for_uri(PAGE, None)), mood='sad')

    # ------------------------------------------------------------ the window

    def on_motion(self, _controller, x, y):
        ok, at = self.bot.compute_bounds(self)
        if ok:
            self.bot.look_at((x - at.get_x() - at.get_width() / 2) / 260, (y - at.get_y() - at.get_height() / 2) / 160)

    def on_close(self, *_):
        # Closing during a download stops it. An install that has started is
        # left to finish, since half of one is worse than either.
        if self.busy and self.other.get_visible():
            self.quitting = self.stop = True
        elif self.busy:
            self.sub.set_label('Nearly there. This window can close when the install is done.')
        return self.busy


def main():
    if not Gtk.init_check():
        return NO_WINDOW
    try:
        body_texture('idle')
    except GLib.Error:  # no SVG support here
        return NO_WINDOW
    css = Gtk.CssProvider()
    try:
        css.load_from_data(CSS.encode())
    except TypeError:  # GTK before 4.8 also wants the length
        css.load_from_data(CSS.encode(), -1)
    Gtk.StyleContext.add_provider_for_display(
        Gdk.Display.get_default(), css, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION)
    app = Gtk.Application(application_id='dev.conn.setup', flags=Gio.ApplicationFlags.NON_UNIQUE)
    windows = []

    def activate(_):
        windows.append(Window(app))
        windows[0].present()

    app.connect('activate', activate)
    app.run([])
    if windows and windows[0].result:
        print(windows[0].result)
    return 0


if __name__ == '__main__':
    sys.exit(main())
