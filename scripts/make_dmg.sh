#!/usr/bin/env bash
# Builds Lattice.app and packages it as Lattice.dmg (drag-to-Applications image).
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_DIR="$ROOT_DIR/Lattice.app"
DMG_PATH="$ROOT_DIR/Lattice.dmg"
STAGE_DIR="$ROOT_DIR/.dmg-stage"

# Always clean the staging folder, even when hdiutil fails or the script is
# interrupted part-way through.
trap 'rm -rf "$STAGE_DIR"' EXIT

"$ROOT_DIR/build.sh"

if [ ! -d "$APP_DIR" ]; then
    echo "Error: $APP_DIR was not built" >&2
    exit 1
fi

echo "==> Staging disk image"
rm -rf "$STAGE_DIR"
mkdir -p "$STAGE_DIR"
cp -R "$APP_DIR" "$STAGE_DIR/Lattice.app"
ln -s /Applications "$STAGE_DIR/Applications"

rm -f "$DMG_PATH"
hdiutil create \
    -volname "Lattice" \
    -srcfolder "$STAGE_DIR" \
    -fs HFS+ \
    -format UDZO \
    -ov \
    "$DMG_PATH" >/dev/null

rm -rf "$STAGE_DIR"
echo "==> Disk image ready: $DMG_PATH ($(du -h "$DMG_PATH" | cut -f1))"
