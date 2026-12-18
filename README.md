# CarPlay Hub

**All your iPhone apps, one tap away — and on the car screen.** A web app (installable PWA) for iOS that:
1. gives you a **one-tap launcher for every iPhone app** (URL-scheme shortcuts, editable),
2. **discovers your car's CarPlay / AirPlay receiver** (head units, CarPlay AI boxes, AirPlay displays) and bridges to it, and
3. ships the **wired CarPlay `usbmuxd` sink** — plus the three practical routes to put *arbitrary* apps on the car display.

> **The honest CarPlay reality first.** Apple only lets CarPlay-approved apps (audio, navigation, communication, EV charging, parking, food ordering…) onto the car screen; a web app cannot change that, and there is no public API to inject arbitrary apps into CarPlay. **What this project does** is give you the launcher + the receiver/AirPlay bridge + the wired sink, and lay out the three real ways people run any app on the car screen:
> 1. **Jailbreak bridge** — a CarBridge-class tweak lifts CarPlay's allow-list so all installed apps appear (needs a jailbroken iPhone, compatible iOS version; voids warranty / lowers security).
> 2. **CarPlay AI box / Android head unit** — plug-in boxes (Carlinkit Tbox, Ottocast, Magic Box class) run Android apps on the car display and often expose an AirPlay receiver or cast target; point the hub at the box.
> 3. **AirPlay-capable car display** — aftermarket displays / rear-seat screens / docks that accept AirPlay; set the display as the target and route any app's audio/video there.
>
> CarPlay Hub cannot "crack" CarPlay by itself; it is the launcher + controller around whatever unlock route your setup allows. Use third-party unlocks at your own risk and in line with local law.

---

## Run it on your **iPhone** (no laptop needed)

**Live app:** https://digi-worm.github.io/carplay-hub/ — open it in **Safari on the iPhone** → Share → **Add to Home Screen** → **Add**. Launch it from the Home Screen: it runs standalone, full-screen, and **offline** (service worker caches the shell; app shortcuts live in `localStorage`).

* **On the phone only:** the CarPlay **app launcher** (23 tiles + add/edit/remove), the **unlock guide** and your saved shortcuts all work with no computer, no server.
* **Optional hub host** (computer / Raspberry Pi / car AI box) adds: receiver discovery, the AirPlay bridge, the wired CarPlay sink, routes and live logs. Two ways to connect it:
  * open the app from the hub's own address (`http://<hub-ip>:8799` → Add to Home Screen), or
  * run the hub behind HTTPS (Cloudflare Tunnel / ngrok / Tailscale / reverse proxy) and paste that URL in **Settings → Hub host URL**.
  * (An HTTPS-installed app cannot call a plain-`http://` hub — browser mixed-content rule. HTTPS hub or install from the hub address.)
* **Not on GitHub Pages?** Serve `public/` from any static host / the hub itself: `./deploy-pages.sh` republishes the Pages build; `npm start` serves the hub + PWA on `:8799`.

> A truly native App Store / CarPlay app is a different thing: Apple requires a CarPlay entitlement for a native CarPlay app (and only for approved categories). The web app on your Home Screen is the no-Mac, no-signing, no-App-Store way to get the launcher + guide onto the phone; the unlock routes above are what put arbitrary apps on the car screen.

---

## What works today (verified in this repo)

| Capability | Status |
|---|---|
| **CarPlay app launcher** — 23 preset app tiles (YouTube, Netflix, Spotify, Maps, Waze, WhatsApp, TikTok, …), tap → opens the app on the iPhone via URL scheme; add/edit/remove custom apps; persisted in `localStorage` | ✅ works (`public/app.js`; verified rendered + click wiring) |
| **CarPlay status strip** — wired iPhone (usbmuxd), discovered car receiver/head unit, active car target | ✅ works |
| **CarPlay unlock guide** — the three routes above, with trade-offs and reality check | ✅ in the CarPlay tab |
| **CarPlay / AirPlay receiver discovery** — mDNS: `_carplay._tcp`, `_airplay._tcp`, `_raop._tcp`, `_googlecast._tcp`; manual IP:port add; reachability probe | ✅ works — found a real Sony HT-A7000 + Cast/Smart-TV devices on the LAN |
| **AirPlay destination bridge** — mDNS publish (`_airplay._tcp` + `_raop._tcp`), RTSP :7000, HTTP :5000, pair-verify (`strict`/`relaxed`/`spoof`), session tracking | ✅ works — answered `OPTIONS`, `GET /server-info`, `POST /pair-verify`, `SETUP`; mDNS name changes propagate |
| **Wired CarPlay sink (usbmuxd)** — enumerate iPhones, attach/detach iAP2/CarPlay pipe `0x1203` | ✅ protocol implemented; graceful "usbmuxd not reachable" when absent; **not tested on a real iPhone/head unit here** |
| **Tap-to-target routing** — tap a car receiver card → active target; routes stored; probe | ✅ UI/API work |
| Control room PWA (dark iOS-style, 6 sections, live WebSocket, service worker, maskable icons) | ✅ installable on Home Screen |
| REST API + `/ws` events | ✅ works |
| macOS `.app` wrapper (`macos/build.sh` → `dist/CarPlay Hub.app`) | ✅ builds, plist validated |

### What is *not* claimed

* **Arbitrary apps on CarPlay without one of the three routes** — Apple's allow-list is enforced by iOS; this app does not bypass it (jailbreak tweak / AI box / AirPlay display do).
* **Audio/stream forwarding from the bridge to a third-party receiver** — the hub receives an AirPlay session and records the target; re-emitting a live stream to another AirPlay receiver needs an AirPlay *sender* (RAOP/Blast), which is the next milestone. The tap-to-target model, probe and sink are wired for it.
* **Real CarPlay transport** — the wired sink opens the iAP2/CarPlay pipe and registers the hub as a target; actual head-unit behaviour depends on iOS/head-unit firmware.
* **iOS screen mirroring of apps** — iOS only offers system mirroring to receivers implementing Apple's video protocol; the hub is an AirPlay/RTSP destination (apps' AirPlay output works).
* **Third-party unlock compatibility** — CarBridge-class tweaks, AI boxes and AirPlay displays are third-party; check iOS/head-unit compatibility before relying on them.

---

## Quick start

### A) Phone only (recommended)
Install from <https://digi-worm.github.io/carplay-hub/> on the iPhone Home Screen. Nothing else runs; the launcher + unlock guide work offline. Add a hub host later in Settings if you want discovery/bridge/sink.

### B) Full hub + PWA (laptop / Raspberry Pi / box)
Requirements: **Node.js ≥ 20** (tested on 24), same Wi‑Fi/LAN as the iPhone and the car receiver. Linux or macOS (Windows works for the UI/discovery; usbmuxd path differs).

```bash
cd carplay-hub
npm install
npm start
# -> UI/API: http://localhost:8799
# -> mDNS:   _airplay._tcp "CarPlay Hub" :7000
```

On the **iPhone**: Safari → `http://<your-machine-ip>:8799` → Share → **Add to Home Screen**. It launches full-screen like a native app.

### The flow (what "tap an icon → it's on the car" means in practice)

1. **Open CarPlay Hub from the Home Screen.**
2. **Tap the app tile** you want (e.g. YouTube). The iPhone opens that app via its URL scheme. The launcher stays one tap away.
3. **Car screen**: for the app to *appear on the car display*, your setup needs one of the three routes — jailbreak bridge (all apps), AI box (Android apps / AirPlay), or AirPlay display. Pick the matching receiver in **Receivers** → **Set target**; the hub shows the active car target in the CarPlay strip.
4. **Wired option**: plug the iPhone into the car/computer; **Scan USB** in the CarPlay tab; **Attach sink** (needs `usbmuxd`). The sink opens the iAP2/CarPlay pipe and registers the hub as a receiver target.
5. **AirPlay bridge**: if your car display/AI box exposes AirPlay, the hub advertises itself as an AirPlay destination; on iPhone tap AirPlay in any app → **CarPlay Hub** → the session is routed to the car target.

Ports: **8799** UI/API · **7000** RTSP (AirPlay) · **5000** HTTP (receiver info) · **3689** DCP/MDTM · **5353/UDP** mDNS.

> Port **7000** may clash with another AirPlay daemon (shairport-sync, uxplay, …); stop it or set `RTSP_PORT`/`HTTP_PORT` in Settings or env.

### Environment variables

| Var | Default | Meaning |
|---|---|---|
| `PORT` | `8799` | UI/API port |
| `HOST` | `0.0.0.0` | bind address |
| `RECEIVER_NAME` | `CarPlay Hub` | name shown in the iPhone AirPlay list |
| `PAIR_VERIFY_POLICY` | `relaxed` | `strict` \| `relaxed` \| `spoof` |
| `ADVERTISE` | `1` | `0` disables mDNS advertising |
| `RTSP_PORT` | `7000` | AirPlay RTSP port |
| `HTTP_PORT` | `5000` | receiver HTTP port |
| `USBMUXD_SOCKET` | `/var/run/usbmuxd` | usbmuxd socket for the CarPlay sink |

---

## Architecture

```
 iPhone (Home Screen PWA)                         This machine (CarPlay Hub)                      Car
 ┌─────────────────────┐   tap app tile / URL    ┌──────────────────────────────────┐  mDNS  ┌──────────────┐
 │ CarPlay Hub launcher │ ─────────────────────▶ │ server.mjs  REST + /ws + PWA      │ ◀────▶ │ CarPlay head │
 │ 23 app shortcuts     │   opens app via scheme  │                                  │        │ unit / AI box│
 │ CarPlay status strip │                         │ AirPlay bridge (lib/airplay-*)    │        │ / AirPlay    │
 │ unlock guide         │   AirPlay icon in any   │  :7000 RTSP · :5000 HTTP         │        │ display      │
 └─────────────────────┘   app → "CarPlay Hub"   │  _airplay._tcp + _raop._tcp      │        └──────────────┘
          │                 ─────────────────────▶ │  sessions → live list             │
          │   wired USB (usbmuxd)                   │                                  │
          └───────────────────────────────────────▶│ CarPlaySink  iAP2 pipe 0x1203    │
                                                  │ Discovery  _carplay/_airplay/_raop│
                                                  └──────────────────────────────────┘
```

* **Launcher** (`public/app.js`): preset + custom app tiles; tapping sets `window.location.href = scheme` (e.g. `youtube://`, `nflx://`, `waze://`); stored in `localStorage` (`carplayhub.apps.v2`); edit mode removes tiles; add-app form. A `storage` listener syncs across tabs.
* **Discovery** (`lib/discovery.mjs`): bonjour browsers for `airplay`, `raop`, `carplay`, `googlecast`; merges duplicates; online/offline; manual receivers. The hub's own records are filtered from the Receivers list.
* **AirPlay bridge** (`lib/airplay-server.mjs`): publishes `_airplay._tcp` (features `0x54A57862,0x54000000`, `srcvers=414.36`, `model=CarPlayHub`, empty `pk:`) + a `_raop._tcp` record; RTSP/HTTP/DCP servers; `OPTIONS`, `/server-info`, `/fp-setup`, `/pair-verify` (strict/relaxed/spoof), `SETUP`, `ANNOUNCE`/`RECORD`, `FLUSH`, `TEARDOWN`, feedback/volume, `/photo/capture`; session byte/duration tracking.
* **CarPlay sink** (`lib/carplaysink.mjs`): usbmuxd plist framing (`ListDevices`, `ReceiveBytes`); enumerates devices; attaches pipe `0x1203`; logs every step.
* **Server** (`server.mjs`): REST + WebSocket + static PWA hosting + snapshots; in-memory config/state.
* **PWA**: manifest (`CarPlay Hub`, standalone, maskable icons), service worker (`carplay-hub-v1`), safe-area layout, install prompt.

### REST API

| Method & path | Body / notes |
|---|---|
| `GET /api/state` | snapshot: config, receivers, carplayDevices, hubSessions, routes, stats |
| `GET /api/receivers` | discovered receivers (own hub filtered) |
| `POST /api/scan` | USB scan (mDNS refreshes continuously); returns `devices` |
| `POST /api/receiver` | `{ name, address: "ip:7000", kind }` add manual receiver |
| `DELETE /api/receiver` | `{ id }` |
| `POST /api/receiver/probe` | `{ address: "ip:port" }` → `{ reachable, ms, error }` |
| `POST /api/route` | `{ target: "<receiver-id>", label }`; label `__target__` = active car target |
| `DELETE /api/route` | `{ id }` |
| `POST /api/carplay/attach` | `{ deviceId, port? }` |
| `POST /api/carplay/detach` | — |
| `GET /api/config` / `POST /api/config` | `{ receiverName, pairVerifyPolicy, advertise, rtspPort, httpPort }` |
| `POST /api/hub/restart` | restarts the AirPlay bridge, re-publishes mDNS |
| `GET /api/hub/sessions` | live sessions |

WebSocket `/ws`: `hello`, `state` (5 s), `receiver`, `log`, `hub-session-end`, `route`, `route-delete`, `carplay-devices`, `carplay-detach`.

### macOS app bundle

```bash
./macos/build.sh
# -> dist/CarPlay Hub.app  (wraps node server.mjs, opens the UI, declares Bonjour services)
open "dist/CarPlay Hub.app"
```

`Info.plist` declares `NSLocalNetworkUsageDescription` + `NSBonjourServices` (`_airplay._tcp`, `_raop._tcp`, `_carplay._tcp`, `_googlecast._tcp`). Unsigned: right-click → Open on first launch (or sign/notarize). `node` must be on `PATH`.

## Project layout

```
carplay-hub/
├── server.mjs                 # REST + WebSocket + static server
├── lib/
│   ├── airplay-server.mjs     # AirPlay/AirTunes receiver (bridge transport): RTSP 7000, HTTP 5000, mDNS
│   ├── discovery.mjs          # mDNS browsing: airplay, raop, carplay, cast
│   ├── carplaysink.mjs        # usbmuxd plist client + CarPlay/iAP2 pipe sink
│   └── util.mjs               # ids, base32, pair-verify helpers, event bus
├── public/
│   ├── index.html · styles.css · app.js     # CarPlay launcher + control room
│   ├── manifest.webmanifest · sw.js
│   └── icons/ (svg, 192, 512, maskable, make-icons.sh)
├── macos/build.sh             # builds "CarPlay Hub.app"
├── deploy-pages.sh            # publishes public/ to https://digi-worm.github.io/carplay-hub/
├── screenshot-carplay.png     # rendered UI (OCR-checked: tiles, unlock cards)
└── package.json
```

**Published PWA:** https://digi-worm.github.io/carplay-hub/ (GitHub repo `Digi-Worm/carplay-hub`, static branch).

## Verified in this build session

* **On-device / offline mode**: serving `public/` statically (no `/api`) — and the deployed GitHub Pages build — renders 24 tiles (23 apps + Add), pill **On-device**, footer `on-device mode · 23 app shortcuts · hub optional`, the on-device note, and **no JS errors**; service worker registers. Deployed URL verified `HTTP 200` with all assets (manifest, sw.js, app.js, styles, icons).
* **CarPlay refactor**: headless-Chrome render shows the CarPlay tab first with 23 app tiles, status strip, three unlock cards and the wired sink; no JS errors; app launcher click/add/remove logic syntax-checked and render-tested. Screenshot + OCR check: [`screenshot-carplay.png`](screenshot-carplay.png) (tiles YouTube, Netflix, Spotify, Music, Maps, Waze, Google Maps, WhatsApp, Messages, Phone… visible).
* **AirPlay bridge**: `OPTIONS`, `GET /server-info`, `POST /pair-verify`, `SETUP` answered on :7000; `_airplay._tcp` + `_raop._tcp` published, self-browsable; rename → restart → new name visible over mDNS.
* **Discovery**: real Sony **HT-A7000** soundbar + Google Cast device + Smart TV found on the LAN.
* **API/WS**: add/remove manual receiver, set target/route, probe, config save + restart, WebSocket `hello`/`receiver`/`log` events, `usbmuxd` missing → graceful log.
* **CarPlay sink**: protocol code + scan path; no `usbmuxd`/iPhone on this host, so attach is untested against real hardware.
* **macOS bundle**: builds `dist/CarPlay Hub.app`; `Info.plist` parses; launcher syntax-checked; not run on macOS.

## Security / risks

* **On the phone:** the launcher stores shortcuts in the browser's `localStorage` (per app install; no account). Showcase the unlock guide only; jailbreaking / third-party boxes are the user's decision.
* The UI/API has **no authentication**; bind to your LAN only (`HOST=127.0.0.1` or a reverse proxy with auth). Do not expose port 8799 to the internet.
* The AirPlay bridge is intentionally permissive (empty `pk:` + `relaxed` pair-verify) so any sender can connect without pairing keys — use `PAIR_VERIFY_POLICY=strict` if you want a verify request. **Do not run on untrusted networks.**
* The CarPlay sink only reads via usbmuxd and logs; it does not modify the phone.
* **Unlock routes are third-party and at your own risk**: jailbreaking voids warranty, weakens security and may break banking/DRM apps; aftermarket AI boxes and displays are unvetted hardware; CarPlay allow-list bypass may violate Apple's terms and local law. The hub does not perform the bypass itself.
* URL schemes are app/version-specific; a wrong scheme simply does nothing. Use **Edit** to fix, or **Add app** with the correct scheme.

## Roadmap

1. **AirPlay sender engine** — re-emit the bridge's RTSP/audio session to the target (RAOP key + RTP) so hub→car forwarding is real; the route/target model + probe are ready.
2. **Better car-unit detection** — identify CarPlay head units / AI boxes (mDNS `_carplay`, OUI/name heuristics) and suggest the right unlock route.
3. **iOS Shortcuts / deep links** — richer launch actions (app + navigation target + media).
4. **Auth** — API token + LAN-only binding.
5. **mDNS reflector** — browse receivers on a different VLAN (Avahi reflector / unicast DNS-SD).

## License / status

Internal research/utility project. CarPlay, AirPlay and iOS are Apple trademarks; this project is not affiliated with Apple or Omnissa. For personal use; review the security notes and the third-party-unlock risks before using anything here.
