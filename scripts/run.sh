#!/usr/bin/env bash
# Production launch on the Jetson: pose service + Chromium kiosk on the
# projector. Ctrl-C (or killing this script) tears both down.
set -euo pipefail
cd "$(dirname "$0")/.."

URL="http://localhost:8000"
mkdir -p logs

echo "Starting pose service (logs/pose.log)..."
python3 -m pose_service --config config/config.json >> logs/pose.log 2>&1 &
POSE_PID=$!
trap 'kill $POSE_PID 2>/dev/null || true' EXIT INT TERM

# First boot may be exporting the TensorRT engine — that can take 10+ min.
echo "Waiting for $URL/health (first boot may take a while: TensorRT export)..."
for i in $(seq 1 600); do
  if curl -sf "$URL/health" > /dev/null 2>&1; then
    echo "Pose service is up."
    break
  fi
  if ! kill -0 $POSE_PID 2>/dev/null; then
    echo "Pose service exited — check logs/pose.log" >&2
    tail -20 logs/pose.log >&2 || true
    exit 1
  fi
  sleep 1
done

exec scripts/kiosk.sh "$URL/?dye=720"
