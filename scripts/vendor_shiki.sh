#!/usr/bin/env bash
# Rebuild Resources/ui/shiki/shiki.js from the entry point below.
# Shiki is vendored, not a runtime dependency of the app: the bundle below is
# checked in and shipped inside Lattice.app, so the editor works offline.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENTRY="$ROOT_DIR/scripts/shiki-entry.js"
OUT="$ROOT_DIR/Resources/ui/shiki/shiki.js"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

# Keep npm's cache and config inside TMP_DIR: ~/.npm is not always writable, and
# esbuild is installed here too so npx never touches the user's cache.
NPM_FLAGS="--no-audit --no-fund --loglevel=silent --cache $TMP_DIR/.npm-cache --userconfig $TMP_DIR/.npmrc"
cd "$TMP_DIR"
echo "==> Installing shiki in $TMP_DIR"
npm init -y >/dev/null
npm install $NPM_FLAGS shiki@1.29.2 esbuild@0.28.2

cd "$ROOT_DIR"
echo "==> Bundling $ENTRY -> $OUT"
# node_modules lives in TMP_DIR, so esbuild resolves through NODE_PATH.
NODE_PATH="$TMP_DIR/node_modules" "$TMP_DIR/node_modules/.bin/esbuild" "$ENTRY" \
    --bundle --format=iife --target=es2020 --minify \
    --outfile="$OUT" --log-level=warning

echo "==> Done ($(du -h "$OUT" | cut -f1))"