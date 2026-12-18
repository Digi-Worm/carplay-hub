#!/usr/bin/env bash
# ============================================================================
# Build "CarPlay Hub.app" — a macOS wrapper that runs the Node hub server,
# opens the control room, and declares Bonjour/local-network usage so macOS
# prompts correctly for mDNS + AirPlay discovery.
#
# Usage:  ./macos/build.sh
# Output: dist/CarPlay Hub.app
#
# Requirements on the build machine: bash, node (runtime), optional iconutil
# + sips for the .icns. The app is unsigned; right-click -> Open on first run
# or sign/notarize for distribution.
# ============================================================================
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
DIST="$ROOT/dist"
APP="$DIST/CarPlay Hub.app"
CONTENTS="$APP/Contents"
RES="$CONTENTS/Resources"
APPDIR="$RES/app"

rm -rf "$APP"
mkdir -p "$CONTENTS/MacOS" "$APPDIR"

# --- payload: server + lib + public + runtime deps -------------------------
cp "$ROOT/server.mjs" "$ROOT/package.json" "$APPDIR/"
cp -R "$ROOT/lib" "$APPDIR/lib"
cp -R "$ROOT/public" "$APPDIR/public"
if [ -d "$ROOT/node_modules" ]; then
  cp -R "$ROOT/node_modules" "$APPDIR/node_modules"
else
  echo "[!] node_modules missing — run 'npm install' in $ROOT first." >&2
fi

# --- icon (optional .icns; PNG always copied) ------------------------------
cp "$ROOT/public/icons/icon-512.png" "$RES/icon-512.png" 2>/dev/null || true
if command -v iconutil >/dev/null 2>&1 && command -v sips >/dev/null 2>&1; then
  ICONSET="$DIST/AppIcon.iconset"
  rm -rf "$ICONSET"; mkdir -p "$ICONSET"
  for s in 16 32 128 256 512; do
    sips -z "$s" "$s" "$ROOT/public/icons/icon-512.png" --out "$ICONSET/icon_${s}x${s}.png" >/dev/null 2>&1 || true
    d=$((s * 2))
    sips -z "$d" "$d" "$ROOT/public/icons/icon-512.png" --out "$ICONSET/icon_${s}x${s}@2x.png" >/dev/null 2>&1 || true
  done
  iconutil -c icns "$ICONSET" -o "$RES/AppIcon.icns" 2>/dev/null || true
  rm -rf "$ICONSET"
fi

# --- Info.plist --------------------------------------------------------------
cat > "$CONTENTS/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>CarPlay Hub</string>
  <key>CFBundleDisplayName</key><string>CarPlay Hub</string>
  <key>CFBundleIdentifier</key><string>local.carplayhub.controlroom</string>
  <key>CFBundleVersion</key><string>1.0.0</string>
  <key>CFBundleShortVersionString</key><string>1.0.0</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleExecutable</key><string>CarPlayHub</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>LSMinimumSystemVersion</key><string>11.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSLocalNetworkUsageDescription</key>
  <string>CarPlay Hub launches your iPhone apps from one tap and discovers CarPlay / AirPlay receivers (head units, AI boxes, TVs) on your local network. It also advertises this Mac as an AirPlay destination for the bridge.</string>
  <key>NSBonjourServices</key>
  <array>
    <string>_airplay._tcp</string>
    <string>_raop._tcp</string>
    <string>_carplay._tcp</string>
    <string>_googlecast._tcp</string>
  </array>
  <key>NSAppleEventsUsageDescription</key>
  <string>CarPlay Hub opens the control room in your default browser.</string>
</dict>
</plist>
PLIST

# --- launcher ----------------------------------------------------------------
cat > "$CONTENTS/MacOS/CarPlayHub" <<'LAUNCHER'
#!/bin/bash
# CarPlay Hub launcher: start the node server, open the UI, keep running.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
APP="$HERE/../Resources/app"
cd "$APP" || exit 1

# GUI apps get a minimal PATH; find a Node runtime the user installed.
NODE=""
for cand in "$(command -v node 2>/dev/null || true)" \
            /opt/homebrew/bin/node /usr/local/bin/node "$HOME/.nvm/versions/node"/*/bin/node; do
  if [ -n "$cand" ] && [ -x "$cand" ]; then NODE="$cand"; break; fi
done
if [ -z "$NODE" ]; then
  osascript -e 'display alert "CarPlay Hub" message "Node.js 20+ was not found. Install it from nodejs.org or Homebrew (brew install node), then reopen CarPlay Hub."' >/dev/null 2>&1 || true
  exit 1
fi

PORT="${PORT:-8799}"
export HOST="${HOST:-0.0.0.0}"

# Start the hub; open the UI once it is listening.
"$NODE" server.mjs >>"$HOME/Library/Logs/CarPlayHub.log" 2>&1 &
SERVER_PID=$!
trap 'kill "$SERVER_PID" 2>/dev/null' EXIT

for _ in $(seq 1 40); do
  if (echo >/dev/tcp/127.0.0.1/"$PORT") >/dev/null 2>&1; then break; fi
  sleep 0.15
done
open "http://127.0.0.1:$PORT/" >/dev/null 2>&1 || true

wait "$SERVER_PID"
LAUNCHER
chmod +x "$CONTENTS/MacOS/CarPlayHub"

# --- ad-hoc sign if available (keeps Gatekeeper/AMFI happier locally) --------
if command -v codesign >/dev/null 2>&1; then
  codesign --force --deep --sign - "$APP" >/dev/null 2>&1 || true
fi

echo "[+] Built: $APP"
echo "    Open it with:  open \"$APP\""
echo "    Logs:          ~/Library/Logs/CarPlayHub.log"
echo "    Note: unsigned app — right-click -> Open on first launch."
