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

echo "==> Compiling Swift sources (${#SWIFT_FILES[@]} files) for arm64 (Apple silicon), macOS 13.0+..."
# Apple silicon only: a single arm64 slice, so there is no x86_64 code or
# universal-binary lipo step to pay for.
# -Osize: smallest code for a UI-bound editor (no CPU-bound loops where -O
# would win). Whole-module optimization + LTO lets the linker see all Swift
# files at once, -dead_strip drops unreachable code, and no_exported_symbols
# tells the linker an app executable needs no exported symbols, so more dead
# code can go. Explicit -target stamps the deployment version as macOS 13.0
# instead of the build machine's macOS version. strip removes symbol and debug
# tables before codesigning below.
swiftc -Osize \
    -whole-module-optimization \
    -lto=llvm-full \
    -target "arm64-apple-macos13.0" \
    -framework Cocoa \
    -framework WebKit \
    -Xlinker -dead_strip \
    -Xlinker -no_exported_symbols \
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
