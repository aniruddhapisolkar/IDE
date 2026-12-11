#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$ROOT_DIR/Lattice.app"
CONTENTS_DIR="$APP_DIR/Contents"
MACOS_DIR="$CONTENTS_DIR/MacOS"
RESOURCES_DIR="$CONTENTS_DIR/Resources"
UI_DEST_DIR="$RESOURCES_DIR/ui"

shopt -s nullglob
SWIFT_FILES=("$ROOT_DIR"/Sources/*.swift)
shopt -u nullglob

if [ ${#SWIFT_FILES[@]} -eq 0 ]; then
    echo "Error: No Swift source files found in $ROOT_DIR/Sources/" >&2
    exit 1
fi

echo "==> Preparing bundle structure at $APP_DIR"
rm -rf "$APP_DIR"
mkdir -p "$MACOS_DIR" "$UI_DEST_DIR"

echo "==> Compiling Swift sources (${#SWIFT_FILES[@]} files)..."
# -Osize + strip: smallest binary for a UI-bound editor (no CPU-bound loops
# where -O would win). Strip runs before codesigning below.
swiftc -Osize \
    -framework Cocoa \
    -framework WebKit \
    -o "$MACOS_DIR/Lattice" \
    "${SWIFT_FILES[@]}"

if command -v strip >/dev/null 2>&1; then
    strip "$MACOS_DIR/Lattice" 2>/dev/null || true
fi

echo "==> Copying Info.plist and resources..."
cp "$ROOT_DIR/Info.plist" "$CONTENTS_DIR/Info.plist"
printf 'APPL????' > "$CONTENTS_DIR/PkgInfo"

if [ -f "$ROOT_DIR/Resources/Lattice.icns" ]; then
    cp "$ROOT_DIR/Resources/Lattice.icns" "$RESOURCES_DIR/Lattice.icns"
else
    echo "Warning: $ROOT_DIR/Resources/Lattice.icns not found" >&2
fi

if [ -d "$ROOT_DIR/Resources/ui" ]; then
    cp -R "$ROOT_DIR/Resources/ui/"* "$UI_DEST_DIR/" 2>/dev/null || true
fi

# Ad-hoc sign bundle when codesign is available
if command -v codesign >/dev/null 2>&1; then
    codesign --force --deep --sign - "$APP_DIR" >/dev/null 2>&1 || true
fi

touch "$APP_DIR"
echo "==> Build complete: $APP_DIR"
