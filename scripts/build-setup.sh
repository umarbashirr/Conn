#!/usr/bin/env bash
# conn-setup.exe, the installer window for Windows (setup/windows). Takes the
# directory to put it in, dist/ by default.
#
# It is .NET Framework code, which the .NET SDK builds on any system. With no
# dotnet here, the build runs in Microsoft's SDK image.
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
OUT=${1:-$ROOT/dist}
mkdir -p "$OUT"
OUT=$(cd "$OUT" && pwd)
VERSION=$(cd "$ROOT" && node -p "require('./package.json').version")

# Built from a copy, so obj/ and bin/ stay out of the repo.
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
cp -r "$ROOT/setup/windows" "$TMP/src"

if command -v dotnet >/dev/null 2>&1; then
  dotnet build "$TMP/src" -c Release -nologo -v quiet -p:Version="$VERSION" -o "$TMP/out"
else
  # As root, because .NET cannot make its locks for a user the image does not
  # know. The files go back to whoever ran this at the end, built or not.
  docker run --rm -e DOTNET_CLI_TELEMETRY_OPTOUT=1 -v "$TMP":/work mcr.microsoft.com/dotnet/sdk:8.0 sh -c "
    dotnet build /work/src -c Release -nologo -v quiet -p:Version=$VERSION -o /work/out
    status=\$?
    chown -R $(id -u):$(id -g) /work
    exit \$status"
fi

cp "$TMP/out/conn-setup.exe" "$OUT/conn-setup.exe"
echo "built $OUT/conn-setup.exe"
