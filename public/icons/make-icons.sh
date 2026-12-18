#!/usr/bin/env bash
# Generate PWA icons (192, 512, maskable-512) from icon.svg using ImageMagick.
set -euo pipefail
cd "$(dirname "$0")"

SVG=icon.svg

magick -background none -density 384 "$SVG" -resize 512x512 icon-512.png
magick -background none -density 384 "$SVG" -resize 192x192 icon-192.png

# Maskable: same glyph on a solid tile with safe-zone padding.
magick \( -size 512x512 xc:'#0b0e14' \) \
  \( -background none -density 384 "$SVG" -resize 358x358 \) \
  -gravity center -composite maskable-512.png

ls -la icon-*.png
