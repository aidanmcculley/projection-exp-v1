#!/usr/bin/env bash
# Chromium fullscreen kiosk on the projector output.
# Verify hardware WebGL2 first: open chrome://gpu — "WebGL2: Hardware
# accelerated" is a go/no-go for the installation (snap Chromium sometimes
# falls back to software rendering; --use-gl=egl usually fixes it on Jetson).
set -euo pipefail

URL="${1:-http://localhost:8000}"
BROWSER="$(command -v chromium-browser || command -v chromium || true)"
if [ -z "$BROWSER" ]; then
  echo "chromium not found — install with: sudo apt install chromium-browser" >&2
  exit 1
fi

# Keep the display awake for the installation.
xset s off -dpms 2>/dev/null || true
command -v unclutter >/dev/null && unclutter -idle 0 -root &

exec "$BROWSER" \
  --kiosk "--app=$URL" \
  --use-gl=egl \
  --ignore-gpu-blocklist \
  --enable-gpu-rasterization \
  --enable-zero-copy \
  --noerrdialogs \
  --disable-infobars \
  --disable-session-crashed-bubble \
  --autoplay-policy=no-user-gesture-required \
  --user-data-dir=/tmp/kiosk-profile
