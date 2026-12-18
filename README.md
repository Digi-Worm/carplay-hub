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
