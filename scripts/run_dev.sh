#!/usr/bin/env bash
# Laptop development launch: webcam + PyTorch model + identity homography.
# Open http://localhost:8000 in any browser.
#
# Frontend-only mode (no Python needed at all):
#   cd frontend && python3 -m http.server 8080
#   then open http://localhost:8080/?fake=1
set -euo pipefail
cd "$(dirname "$0")/.."

exec python3 -m pose_service --config config/config.json config/config.laptop.json "$@"
