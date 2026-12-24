#!/bin/sh
# Starts Conn on Linux, with Chromium's sandbox on wherever it can be.
#
# This is the one place that decides it. scripts/launch.js, cli/conn.js and
# install.sh ask the same file:
#   linux-sandbox-wrapper.sh --sandbox-check [path to chrome-sandbox]
# exits 0 when the sandbox can be on.
DIR=$(cd "$(dirname "$0")" && pwd)
BASE=$(basename "$0")
REAL="$DIR/$BASE.real"

sandbox_can_be_on() {
  # The helper works when it is root's and setuid. In an AppImage, or installed
  # without root, it is not.
  if [ -f "$1" ] && [ -u "$1" ] && [ "$(stat -c %u "$1" 2>/dev/null)" = 0 ]; then return 0; fi
  # Chromium needs no helper where any user may make namespaces. AppArmor can
  # allow that to unshare and refuse it to Conn, so its switch is read first.
  [ "$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null)" != 1 ] || return 1
  unshare --user --map-root-user --pid --net --fork true >/dev/null 2>&1
}

if [ "$1" = --sandbox-check ]; then
  sandbox_can_be_on "${2:-$DIR/chrome-sandbox}"
  exit
fi

if [ -n "$ELECTRON_RUN_AS_NODE" ]; then
  exec "$REAL" "$@"
fi

for arg in "$@"; do
  if [ "$arg" = "--no-sandbox" ]; then
    exec "$REAL" "$@"
  fi
done

# Chromium aborts when it can use neither.
if sandbox_can_be_on "$DIR/chrome-sandbox"; then
  exec "$REAL" "$@"
fi
exec "$REAL" --no-sandbox "$@"
