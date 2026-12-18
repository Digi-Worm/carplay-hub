#!/usr/bin/env bash
# ============================================================================
# Publish the static PWA (public/) to GitHub Pages at
#   https://digi-worm.github.io/carplay-hub/
#
# The Pages site is the phone-installable app: it runs standalone/offline on
# the iPhone (launcher + unlock guide), with the hub host optional. Only the
# contents of public/ + .nojekyll are pushed to the `main` branch.
#
# Usage:  ./deploy-pages.sh
# Requires: gh authenticated (repo scope) as the repo owner.
# ============================================================================
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="${PAGES_REPO:-Digi-Worm/carplay-hub}"          # owner/name
BRANCH="${PAGES_BRANCH:-main}"
TMP="$(mktemp -d /tmp/carplay-pages-XXXXXX)"
trap 'rm -rf "$TMP"' EXIT

cp -R "$HERE/public/." "$TMP/"
touch "$TMP/.nojekyll"      # serve files verbatim (no Jekyll)
cat > "$TMP/README.md" <<'MD'
# CarPlay Hub — static PWA

This branch is the **installable web app** served at
<https://digi-worm.github.io/carplay-hub/> — open it in **Safari on the iPhone**
→ Share → **Add to Home Screen**. It runs standalone/offline: the all-app
CarPlay launcher and the CarPlay unlock guide work with no hub. Receiver
discovery / the AirPlay bridge / the wired usbmuxd sink need the optional hub
host (run it on a computer or box; set its URL in Settings, or install the app
from the hub's own address).

Source + hub server + docs live in the project (see `carplay-hub/` in the
research workspace). Built by `carplay-hub/deploy-pages.sh`.
MD

cd "$TMP"
git init -q -b "$BRANCH"
git add -A
git -c user.name="Digi-Worm" -c user.email="digi-worm@users.noreply.github.com" \
    commit -q -m "Deploy CarPlay Hub PWA (static, offline-first)"
if gh repo view "$REPO" >/dev/null 2>&1; then
  gh repo set-default "$REPO" >/dev/null 2>&1 || true
  git remote add origin "https://github.com/$REPO.git"
  git push -q --force origin "$BRANCH"
else
  gh repo create "$REPO" --public --source=. --push \
     --description "CarPlay Hub — iPhone app launcher + CarPlay unlock guide + AirPlay bridge (PWA)"
fi
echo "[+] Pushed public/ to $REPO#$BRANCH"
echo "    Pages URL: https://$(echo "$REPO" | cut -d/ -f1 | tr '[:upper:]' '[:lower:]').github.io/$(echo "$REPO" | cut -d/ -f2)/"
echo "    (GitHub Pages rebuilds in ~30-60 s; check the URL, then Add to Home Screen on iPhone.)"
