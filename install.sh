#!/bin/sh
# One command to put Conn on a Linux machine:
#
#   curl -fsSL https://raw.githubusercontent.com/umarbashirr/Conn/main/install.sh | sh
#
# It asks GitHub for the newest release over the public API, so there is no gh
# CLI to install and no account to log into. Debian and Ubuntu get the .deb,
# because that build sets up Chromium's setuid sandbox helper. Every other
# distro gets the AppImage unpacked into /opt/conn, which lands in the layout
# the .deb produces: same binary path, same `conn` on PATH, same desktop
# entry, same sandbox. Without root it all goes under ~/.local instead.
#
# With no flags on a desktop, it opens the installer window instead, from
# setup/linux/conn-setup.py. The window hands its download back to this file
# with --file. Any flag, or --terminal, keeps it all in the terminal.
#
# The app ships this file and runs it with --file to install an update it has
# already downloaded, so there is one set of install steps rather than two.
#
# Flags, when piping:  ... | sh -s -- --user
set -eu

REPO=umarbashirr/Conn
API=https://api.github.com/repos/$REPO/releases

VERSION=
LOCAL=
SHA256=
KIND=auto
NEEDS_SHA=no
FORCE=no
MODIFY_PATH=yes
ACTION=install
WINDOW=no
if [ $# = 0 ] && [ -z "${CONN_INSTALL_TERMINAL:-}" ]; then WINDOW=yes; fi

# Colour only for a person: the app and the window read this output too.
ORANGE= BOLD= DIM= OFF=
if [ -t 1 ] && [ -z "${NO_COLOR:-}" ] && [ "${TERM:-dumb}" != dumb ]; then
  ORANGE=$(printf '\033[38;5;202m') BOLD=$(printf '\033[1m')
  DIM=$(printf '\033[2m') OFF=$(printf '\033[0m')
fi

say()  { printf '%s\n' "$*"; }
step() { printf '\n%s>%s %s%s%s\n' "$ORANGE" "$OFF" "$BOLD" "$*" "$OFF"; }
warn() { printf 'conn: %s\n' "$*" >&2; }
die()  { warn "$*"; exit 1; }
have() { command -v "$1" >/dev/null 2>&1; }

usage() {
  cat <<EOF
Install Conn.

  curl -fsSL https://raw.githubusercontent.com/$REPO/main/install.sh | sh

Options:
  --user             install under ~/.local, no root, no password
  --system           unpack the AppImage into /opt even where a .deb would fit
  --deb              install the .deb (Debian, Ubuntu, and their relatives)
  --version X.Y.Z    install that release instead of the newest one
  --file PATH        install a .deb or AppImage already on disk
  --sha256 HASH      with --file: refuse the file unless it has this SHA-256
  --force            reinstall even if this version is already here
  --no-modify-path   do not touch shell startup files
  --terminal         install here in the terminal, without the window
  --uninstall        remove Conn
  -h, --help         this
EOF
}

while [ $# -gt 0 ]; do
  case $1 in
    --user)           KIND=user ;;
    --system)         KIND=system ;;
    --deb)            KIND=deb ;;
    --version)        VERSION=${2:-}; shift ;;
    --version=*)      VERSION=${1#*=} ;;
    --file)           LOCAL=${2:-}; shift ;;
    --file=*)         LOCAL=${1#*=} ;;
    --sha256)         SHA256=${2:-}; NEEDS_SHA=yes; shift ;;
    --sha256=*)       SHA256=${1#*=}; NEEDS_SHA=yes ;;
    --force)          FORCE=yes ;;
    --no-modify-path) MODIFY_PATH=no ;;
    --terminal)       WINDOW=no ;;
    --uninstall)      ACTION=uninstall ;;
    -h|--help)        usage; exit 0 ;;
    *)                die "unknown option $1 (try --help)" ;;
  esac
  shift
done

if [ "$(uname -s)" != Linux ]; then
  die "this installer is for Linux. On macOS or Windows, take the build from https://github.com/$REPO/releases/latest"
fi

# ---------------------------------------------------------------- fetching

fetch() {
  if have curl; then curl -fsSL "$1"
  elif have wget; then wget -qO- "$1"
  else die "need curl or wget"
  fi
}

download() {
  if have curl; then curl -fL --progress-bar "$1"
  else wget -O - "$1"
  fi
}

# Stops unless FILE is the file GitHub lists.
verify() {
  [ -n "$SHA256" ] || die "GitHub lists no checksum for this file, so nothing was installed"
  if have sha256sum; then GOT=$($SUDO sha256sum "$FILE")
  elif have shasum; then GOT=$($SUDO shasum -a 256 "$FILE")
  else die "need sha256sum or shasum to check the download"
  fi
  if [ "${GOT%% *}" != "$SHA256" ]; then
    die "the download is cut off, or not the file GitHub lists for this release, so nothing was installed"
  fi
}

# The curl one-liner always fetches this file from main. The bytes it installs
# belong to a release. Run that release's copy so the script and the binary
# are the same tag. A tag from before this pin has no such check and just installs.
if [ -z "${CONN_INSTALL_FROM_TAG:-}" ] && [ -z "$LOCAL" ] && [ "$ACTION" = install ]; then
  if [ -n "$VERSION" ]; then
    JSON=$(fetch "$API/tags/v${VERSION#v}") || die "there is no release v${VERSION#v}"
  else
    JSON=$(fetch "$API/latest") || die "could not reach GitHub. Are you online?"
  fi
  TAG=$(printf '%s\n' "$JSON" | grep -m1 '"tag_name"' | sed 's/.*: *"//; s/".*//') || true
  [ -n "$TAG" ] || die "GitHub answered with a release that has no tag"
  PINDIR=$(mktemp -d "${TMPDIR:-/tmp}/conn-install-pin.XXXXXX")
  PIN=$PINDIR/install.sh
  if fetch "https://raw.githubusercontent.com/$REPO/$TAG/install.sh" > "$PIN" \
     && head -n 1 "$PIN" | grep -q '^#!/bin/sh'; then
    export CONN_INSTALL_FROM_TAG=$TAG
    # Reading the flags used them up, so they are put back for that copy. It
    # may be older than --terminal, which would stop it, so that one goes in
    # the environment.
    set --
    if [ "$KIND" != auto ]; then set -- "$@" "--$KIND"; fi
    if [ -n "$VERSION" ]; then set -- "$@" --version "$VERSION"; fi
    if [ "$FORCE" = yes ]; then set -- "$@" --force; fi
    if [ "$MODIFY_PATH" = no ]; then set -- "$@" --no-modify-path; fi
    if [ "$WINDOW" = no ]; then export CONN_INSTALL_TERMINAL=1; fi
    sh "$PIN" "$@" || status=$?
    status=${status:-0}
    rm -rf "$PINDIR"
    exit "$status"
  fi
  rm -rf "$PINDIR"
fi

# ----------------------------------------------------------------- hello

# On a desktop this machine's own screen can show, with someone at the
# terminal. Over ssh a window would open on nobody's screen, or a slow one.
on_desktop() {
  [ -t 1 ] && [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ] && [ -z "${SSH_CONNECTION:-}" ] \
    && [ "$(id -u)" != 0 ] && have python3
}

# This file on disk, for the window to run with --file. Piped in, there is no
# file and $0 is the shell, so only the copy pinned above gets a window.
if [ "$WINDOW" = yes ] && [ -n "${CONN_INSTALL_FROM_TAG:-}" ] && [ -f "$0" ] && on_desktop; then
  WINPY=$(dirname "$0")/conn-setup.py
  if fetch "https://raw.githubusercontent.com/$REPO/$CONN_INSTALL_FROM_TAG/setup/linux/conn-setup.py" > "$WINPY" 2>/dev/null; then
    say "Opening the Conn installer. To stay in the terminal, add: -s -- --terminal"
    status=0
    CONN_SETUP_SCRIPT=$0 python3 -I "$WINPY" 2>/dev/null || status=$?
    # 3 is a machine with no GTK 4 to draw it with. Anything else but success
    # is a window that broke. Both carry on here.
    if [ "$status" = 0 ]; then exit 0; fi
    say "The window could not open, so this carries on here."
  fi
fi

if [ -t 1 ] && [ "$ACTION" = install ] && [ -z "$LOCAL" ]; then
  # Conn's bot, from src/shared/conn-mark.js, in half blocks.
  E="${OFF}${BOLD}"
  printf '\n%s        ●%s\n        │\n' "$ORANGE" "$OFF"
  printf '%s  ▗▄▄▄▄▄▄▄▄▄▄▄▖%s\n' "$ORANGE" "$OFF"
  printf '%s  ▐█%s  ●   ●  %s█▌%s   %sConn%s\n' "$ORANGE" "$E" "$OFF$ORANGE" "$OFF" "$BOLD" "$OFF"
  printf '%s  ▐█%s   ╰─╯   %s█▌%s   %sA team of agents on your machine.%s\n' "$ORANGE" "$E" "$OFF$ORANGE" "$OFF" "$DIM" "$OFF"
  printf '%s  ▝▀▀▀▀▀▀▀▀▜█▛▘%s\n%s            ▀▙%s\n\n' "$ORANGE" "$OFF" "$ORANGE" "$OFF"

  # A copy that is here already is the one to update. Otherwise ask, and at the
  # terminal: piped in, stdin is this script.
  if [ "$KIND" != auto ] || [ -e /opt/conn ] || [ -e /usr/bin/conn ]; then :
  elif [ -e "$HOME/.local/lib/conn" ]; then KIND=user
  elif [ "$(id -u)" != 0 ] && have sudo && ( : < /dev/tty ) 2>/dev/null; then
    say "Who is it for?"
    say "  ${BOLD}1${OFF}  Everyone on this computer. Asks for your password."
    say "  ${BOLD}2${OFF}  Just me. No password, but on some systems Chromium then runs without its sandbox."
    printf '%s>%s 1 or 2, Enter for 1: ' "$ORANGE" "$OFF"
    WHO=
    read -r WHO < /dev/tty || true
    if [ "$WHO" = 2 ]; then KIND=user; fi
  fi
fi

# ------------------------------------------------------------------- root
#
# Asked for once, up front, rather than in the middle of a 250MB download.
SUDO=
ROOT=no
if [ "$(id -u)" = 0 ]; then
  ROOT=yes
elif [ "$KIND" != user ] && have sudo; then
  say "Conn installs system-wide, so this asks for your password once."
  if sudo -v 2>/dev/null; then
    SUDO=sudo
    ROOT=yes
  else
    warn "no root here, so this goes under ~/.local instead"
  fi
fi

PREFIX=/opt/conn
BIN=/usr/bin/conn
DESKTOP=/usr/share/applications/conn.desktop
ICON=/usr/share/icons/hicolor/512x512/apps/conn.png
# --user always means ~/.local, even if this shell somehow has root. Otherwise a
# mistaken elevation during an update would plant a second copy in /opt.
if [ "$KIND" = user ] || [ "$ROOT" = no ]; then
  PREFIX=$HOME/.local/lib/conn
  BIN=$HOME/.local/bin/conn
  DESKTOP=$HOME/.local/share/applications/conn.desktop
  ICON=$HOME/.local/share/icons/hicolor/512x512/apps/conn.png
fi

# --------------------------------------------------------------- uninstall

if [ "$ACTION" = uninstall ]; then
  step "Removing Conn"
  # The system copy needs root to go; the one under ~/.local never does. Asking
  # for a password to delete files in a home directory would be theatre.
  if [ "$ROOT" = yes ]; then
    if have dpkg-query && dpkg-query -W -f='${Status}' conn 2>/dev/null | grep -q 'install ok'; then
      $SUDO env DEBIAN_FRONTEND=noninteractive apt-get remove -y conn
    fi
    for p in /opt/conn /usr/bin/conn /usr/share/applications/conn.desktop \
             /usr/share/icons/hicolor/512x512/apps/conn.png; do
      if [ -e "$p" ]; then $SUDO rm -rf "$p"; fi
    done
  elif [ -e /opt/conn ] || [ -e /usr/bin/conn ]; then
    warn "there is a system-wide Conn in /opt, and this run has no root to remove it"
  fi
  rm -rf "$HOME/.local/lib/conn" "$HOME/.local/bin/conn" \
         "$HOME/.local/share/applications/conn.desktop" \
         "$HOME/.local/share/icons/hicolor/512x512/apps/conn.png"
  say "Gone. ~/.conn still holds your settings and open-project state; delete it too if you want none of it back."
  exit 0
fi

# ----------------------------------------------------------------- install

install_deb() {
  step "Installing the package"
  if $SUDO env DEBIAN_FRONTEND=noninteractive apt-get install -y "$FILE"; then return 0; fi
  # apt older than 1.1 will not take a path, and a dependency it cannot see yet
  # leaves dpkg half done. Both of those end in the same place.
  $SUDO dpkg -i "$FILE" || true
  $SUDO env DEBIAN_FRONTEND=noninteractive apt-get -f install -y
}

# The AppImage unpacks itself with its own runtime, so this works on a machine
# with no FUSE, and what comes out is the tree the .deb puts in /opt.
install_tree() {
  # dpkg would go on believing it owns /opt/conn while these files sit on top
  # of its own, so the package goes first when there is one.
  if [ "$ROOT" = yes ] && have dpkg-query \
     && dpkg-query -W -f='${Status}' conn 2>/dev/null | grep -q 'install ok'; then
    step "Removing the conn package first"
    $SUDO env DEBIAN_FRONTEND=noninteractive apt-get remove -y conn || true
  fi

  step "Unpacking"
  $SUDO chmod 755 "$FILE"
  $SUDO sh -c 'cd "$1" && "$2" --appimage-extract >/dev/null' sh "$TMP" "$FILE" || die "could not unpack the AppImage"
  SRC=$TMP/squashfs-root
  $SUDO test -x "$SRC/conn" || die "the AppImage did not hold what was expected"
  printf '%s' "$LATEST" | $SUDO tee "$SRC/.conn-version" >/dev/null

  step "Installing to $PREFIX"
  $SUDO rm -rf "$PREFIX.old"
  if [ -d "$PREFIX" ]; then $SUDO mv "$PREFIX" "$PREFIX.old"; fi
  $SUDO mkdir -p "$(dirname "$PREFIX")"
  $SUDO mv "$SRC" "$PREFIX"
  # squashfs carries its own modes, and some of those directories come out
  # readable only by whoever unpacked them.
  $SUDO chmod -R a+rX,go-w "$PREFIX"
  if [ "$ROOT" = yes ]; then
    $SUDO chown -R root:root "$PREFIX"
    # Chromium aborts unless its sandbox helper is root-owned and setuid, which
    # is the one part of this only root can arrange.
    if [ -f "$PREFIX/chrome-sandbox" ]; then $SUDO chmod 4755 "$PREFIX/chrome-sandbox"; fi
  fi

  # The CLI runs on the app's own Node, so a machine with no node installed
  # still gets a working `conn`.
  $SUDO mkdir -p "$(dirname "$BIN")"
  printf '#!/usr/bin/env sh\nELECTRON_RUN_AS_NODE=1 exec "%s/conn" \\\n  "%s/resources/app.asar.unpacked/cli/conn.js" "$@"\n' \
    "$PREFIX" "$PREFIX" | $SUDO tee "$BIN" >/dev/null
  $SUDO chmod 755 "$BIN"

  $SUDO mkdir -p "$(dirname "$DESKTOP")" "$(dirname "$ICON")"
  $SUDO cp "$PREFIX/usr/share/icons/hicolor/512x512/apps/conn.png" "$ICON" 2>/dev/null || true
  printf '%s\n' \
    '[Desktop Entry]' \
    'Name=Conn' \
    'Comment=A terminal with an agent and a browser it can drive' \
    "Exec=$PREFIX/conn %U" \
    "Icon=$ICON" \
    'Terminal=false' \
    'Type=Application' \
    'StartupWMClass=conn' \
    'Keywords=terminal;agent;browser;preview;claude;' \
    'Categories=Development;TerminalEmulator;' | $SUDO tee "$DESKTOP" >/dev/null
  $SUDO chmod 644 "$DESKTOP"
  if have update-desktop-database; then
    $SUDO update-desktop-database "$(dirname "$DESKTOP")" 2>/dev/null || true
  fi
  $SUDO rm -rf "$PREFIX.old"
}

# ------------------------------------------------------------- loose ends

finish() {
  # ~/.local/bin is on PATH on most desktops and on none of the small images.
  if [ "$KIND" = user ] && [ "$MODIFY_PATH" = yes ]; then
    case ":$PATH:" in
      *":$HOME/.local/bin:"*) ;;
      *)
        case "${SHELL:-}" in
          */zsh)  RC=$HOME/.zshrc ;;
          */bash) RC=$HOME/.bashrc ;;
          *)      RC=$HOME/.profile ;;
        esac
        if ! grep -qs 'added by the conn installer' "$RC"; then
          printf '\n# added by the conn installer\nexport PATH="$HOME/.local/bin:$PATH"\n' >> "$RC"
          say "Put ~/.local/bin on PATH in $RC. Open a new terminal, or run: export PATH=\"\$HOME/.local/bin:\$PATH\""
        fi
        ;;
    esac
  fi

  # A missing shared library shows up as a wordless crash at launch, so say which.
  BINARY=$PREFIX/conn
  if [ "$KIND" = deb ]; then BINARY=/opt/conn/conn; fi
  MISSING=$(ldd "$BINARY" 2>/dev/null | awk '/not found/ {print $1}' | sort -u | tr '\n' ' ') || true
  if [ -n "${MISSING% }" ]; then
    warn "these libraries are missing: ${MISSING% }"
    if have dnf; then
      warn "try: sudo dnf install nss atk at-spi2-atk cups-libs libdrm mesa-libgbm gtk3 alsa-lib libsecret libnotify libXScrnSaver"
    elif have pacman; then
      warn "try: sudo pacman -S --needed nss atk at-spi2-atk libcups libdrm mesa gtk3 alsa-lib libsecret libnotify libxss"
    elif have zypper; then
      warn "try: sudo zypper install mozilla-nss libatk-1_0-0 cups-libs libdrm2 libgbm1 gtk3 libasound2 libsecret-1-0 libnotify4"
    fi
  fi

  # Asked of the app's own launcher, which is what decides it at every start.
  if [ "$KIND" = user ] && grep -qs sandbox-check "$BINARY" && ! "$BINARY" --sandbox-check; then
    warn "installed without root, and this system does not let Conn make user namespaces, so Chromium runs without its sandbox."
    warn "run this installer again where sudo works to get the sandboxed install."
  fi

  step "Conn $LATEST is installed"
  cat <<EOF

  ${BOLD}conn .${OFF}            open the folder you are in
  ${BOLD}conn ~/code/shop${OFF}  open another one
  ${BOLD}conn go 3000${OFF}      point the preview at a port

The agent runs the claude on your PATH, with the login you already have. If
\`claude --version\` answers in your terminal, the panel works. If nothing is
there yet: npm install -g @anthropic-ai/claude-code
EOF
}

# Everything from the download on happens in here. With root it is root's own
# folder, so nobody can change a file between the check and the install, or put
# one among those that become root's.
scratch() {
  # /tmp is a RAM disk on many systems and unpacking needs about a gigabyte.
  BASE=${TMPDIR:-/var/tmp}
  if [ "$ROOT" = yes ]; then BASE=/var/tmp; fi
  TMP=$($SUDO mktemp -d "$BASE/conn-install.XXXXXX")
  trap '$SUDO rm -rf "$TMP"' EXIT
  trap 'exit 1' INT TERM
  # Readable, because apt reads a package as a user of its own.
  $SUDO chmod 755 "$TMP"
}

# ------------------------------------------------------ a file already here
#
# How the app installs an update it has already downloaded: same steps, no
# second trip to GitHub.

if [ -n "$LOCAL" ]; then
  [ -f "$LOCAL" ] || die "no such file: $LOCAL"
  case "$(printf '%s' "$LOCAL" | tr 'A-Z' 'a-z')" in
    *.deb)      KIND=deb ;;
    *.appimage) if [ "$KIND" = auto ] || [ "$KIND" = deb ]; then KIND=system; fi ;;
    *) die "$LOCAL is neither a .deb nor an AppImage" ;;
  esac
  if [ "$KIND" != user ] && [ "$ROOT" = no ]; then die "installing $LOCAL needs root"; fi
  LATEST=$(basename "$LOCAL" | sed -n 's/^[^0-9]*\([0-9][0-9.]*[0-9]\).*/\1/p')
  [ -n "$LATEST" ] || LATEST=unknown
  scratch
  # Copied first, so what was checked is what gets installed: the file belongs
  # to whoever downloaded it, and they can still change it.
  FILE=$TMP/$(basename "$LOCAL")
  $SUDO cp -- "$LOCAL" "$FILE" || die "could not read $LOCAL"
  # Checked before anyone may read it: root may have followed a link put there
  # since, to a file of its own.
  if [ "$NEEDS_SHA" = yes ]; then verify; fi
  $SUDO chmod 644 "$FILE"
  say "Installing Conn $LATEST from $LOCAL"
  case $KIND in
    deb) install_deb ;;
    *)   install_tree ;;
  esac
  finish
  exit 0
fi

# ------------------------------------------------------- release and asset

case "$(uname -m)" in
  x86_64|amd64)  ARCH_WORDS='x86_64 amd64 x64' ;;
  aarch64|arm64) ARCH_WORDS='aarch64 arm64' ;;
  *) die "no build for $(uname -m)" ;;
esac

if [ "$KIND" = auto ]; then
  if [ "$ROOT" = yes ] && have dpkg && have apt-get; then KIND=deb
  elif [ "$ROOT" = yes ]; then KIND=system
  else KIND=user
  fi
fi
if [ "$KIND" = deb ] && ! have apt-get; then die "--deb needs apt-get; try --system"; fi
if [ "$KIND" != user ] && [ "$ROOT" = no ]; then die "--$KIND needs root; try --user"; fi

step "Looking up the release"
if [ -n "$VERSION" ]; then
  JSON=$(fetch "$API/tags/v${VERSION#v}") || die "there is no release v${VERSION#v}"
else
  JSON=$(fetch "$API/latest") || die "could not reach GitHub. Are you online?"
fi

TAG=$(printf '%s\n' "$JSON" | grep -m1 '"tag_name"' | sed 's/.*: *"//; s/".*//') || true
[ -n "$TAG" ] || die "GitHub answered with a release that has no tag"
LATEST=${TAG#v}
URLS=$(printf '%s\n' "$JSON" | grep '"browser_download_url"' | sed 's/.*: *"//; s/".*//') || true

# Releases were once named pba-* and are now conn-*, so the asset is found by
# its extension and the architecture in its name, never by the product name.
pick() {
  want=$1
  for u in $URLS; do
    name=$(printf '%s' "${u##*/}" | tr 'A-Z' 'a-z')
    case "$name" in *"$want") ;; *) continue ;; esac
    for w in $ARCH_WORDS; do
      case "$name" in *"$w"*) printf '%s' "$u"; return 0 ;; esac
    done
  done
  return 1
}

if [ "$KIND" = deb ]; then WANT=.deb; else WANT=.appimage; fi
ASSET=$(pick "$WANT") || die "release $TAG has no $WANT build for $(uname -m)"
say "Conn $LATEST, $(basename "$ASSET")"

# Already here? A quarter of a gigabyte is worth one version check first.
if [ "$FORCE" = no ]; then
  if [ "$KIND" = deb ] && have dpkg-query; then
    HERE=$(dpkg-query -W -f='${Version}' conn 2>/dev/null || true)
  else
    HERE=$(cat "$PREFIX/.conn-version" 2>/dev/null || true)
  fi
  if [ "$HERE" = "$LATEST" ]; then
    say "Already on $LATEST. Nothing to do, and --force if you disagree."
    exit 0
  fi
fi

# In GitHub's answer each file's digest comes before its address. Read any
# other way round, the hash is the wrong one and the check below refuses.
SHA256=$(printf '%s\n' "$JSON" | awk -v url="\"$ASSET\"" '
  /"digest"/ { sha = $2; gsub(/[",]|sha256:/, "", sha) }
  /"browser_download_url"/ { if (index($0, url)) { print sha; exit } sha = "" }') || true
[ "$SHA256" != null ] || SHA256=

scratch
FILE=$TMP/$(basename "$ASSET")

step "Downloading"
download "$ASSET" | $SUDO tee "$FILE" >/dev/null || die "the download failed"
verify
$SUDO chmod 644 "$FILE"

case $KIND in
  deb) install_deb ;;
  *)   install_tree ;;
esac

finish
