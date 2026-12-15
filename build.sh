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

echo "==> Compiling Swift sources (${#SWIFT_FILES[@]} files) for arm64 + x86_64, macOS 13.0+..."
# -Osize + strip: smallest binary for a UI-bound editor (no CPU-bound loops
# where -O would win). Strip runs before codesigning below.
# Explicit -target per arch: without it swiftc stamps the binary with the
# build machine's macOS version (e.g. 27.2) and host arch only, so the app
# would refuse to open on anything older or on Intel Macs despite
# LSMinimumSystemVersion claiming 13.0. lipo merges the two slices.
SLICE_DIR="$(mktemp -d)"
trap 'rm -rf "$SLICE_DIR"' EXIT
for ARCH in arm64 x86_64; do
    swiftc -Osize \
        -target "$ARCH-apple-macos13.0" \
        -framework Cocoa \
        -framework WebKit \
        -o "$SLICE_DIR/Lattice-$ARCH" \
        "${SWIFT_FILES[@]}"
done
lipo -create "$SLICE_DIR/Lattice-arm64" "$SLICE_DIR/Lattice-x86_64" -output "$MACOS_DIR/Lattice"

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
    # No silent swallow: a failed copy here ships an app with no UI.
    cp -R "$ROOT_DIR/Resources/ui/"* "$UI_DEST_DIR/"
else
    echo "Error: $ROOT_DIR/Resources/ui not found" >&2
    exit 1
fi

# Ad-hoc sign bundle when codesign is available. A signing failure must
# fail the build rather than ship an unsigned, Gatekeeper-blocked app.
if command -v codesign >/dev/null 2>&1; then
    codesign --force --deep --sign - "$APP_DIR"
fi

touch "$APP_DIR"
echo "==> Build complete: $APP_DIR"
