#!/usr/bin/env bash
# One-time Jetson Orin Nano setup for the installation (JetPack 6.x).
# Idempotent — safe to re-run.
set -euo pipefail

echo "== apt packages =="
sudo apt update
sudo apt install -y python3-pip chromium-browser unclutter x11-xserver-utils curl

echo "== PyTorch for Jetson =="
# The generic PyPI torch wheel has no CUDA on Jetson. Install NVIDIA's
# JetPack 6 wheel instead — see https://developer.nvidia.com/embedded/downloads
# or the jetson-ai-lab pip index, e.g.:
#   pip3 install torch --index-url https://pypi.jetson-ai-lab.dev/jp6/cu126
if python3 -c "import torch; assert torch.cuda.is_available()" 2>/dev/null; then
  echo "torch with CUDA already present"
else
  echo "!! Install the NVIDIA Jetson torch wheel manually (see comment above),"
  echo "!! then re-run this script. Continuing with remaining setup..."
fi

echo "== Python packages =="
# NOTE: no opencv-python here on purpose — JetPack's system OpenCV has the
# GStreamer support the nvargus pipeline needs; the pip wheel does not.
pip3 install ultralytics aiohttp numpy

echo "== Sanity checks =="
python3 - <<'EOF'
import cv2
info = cv2.getBuildInformation()
print("OpenCV:", cv2.__version__)
gst = info.split("GStreamer:")[1].splitlines()[0] if "GStreamer:" in info else "unknown"
ok = "YES" in gst
print("GStreamer support:", gst.strip())
if not ok:
    print("!! This OpenCV lacks GStreamer — the pose service will refuse the nvargus")
    print("!! pipeline. Remove any pip-installed opencv-python and use the system cv2.")
EOF
python3 -c "import tensorrt; print('TensorRT:', tensorrt.__version__)" \
  || echo "!! python3 tensorrt bindings missing (apt install python3-libnvinfer) — TRT export will fall back to PyTorch"

echo "== CSI camera test (3s) =="
timeout 10 gst-launch-1.0 nvarguscamerasrc num-buffers=90 ! fakesink \
  && echo "nvargus camera OK" \
  || echo "!! nvargus test failed — check the ribbon cable and try: sudo systemctl restart nvargus-daemon"

echo
echo "Recommended for the installation (max performance):"
echo "  sudo nvpmodel -m 0 && sudo jetson_clocks"
echo
echo "Next steps:"
echo "  1. python -m calibration.calibrate --config config/config.json"
echo "  2. scripts/run.sh"
