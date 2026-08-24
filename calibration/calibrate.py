"""Projector-camera calibration: 4-corner click on a captured still.

Run on the Jetson with the projector as the display:

    python -m calibration.calibrate --config config/config.json

Flow (single-display safe — everything happens fullscreen on the projector):
  1. A black field with 4 labeled crosshair targets is projected, inset at
     normalized (0.08, 0.08) ... (0.08, 0.92) to survive overscan/keystone.
     A live camera thumbnail sits in the corner so you can confirm all four
     targets are inside the camera frame.
  2. SPACE grabs a still (while the pattern is lit); the window switches to
     showing that still.
  3. Click the four projected targets in order 1 -> 2 -> 3 -> 4
     (top-left, top-right, bottom-right, bottom-left). A 4x magnifier inset
     follows the cursor for accuracy. U = undo last click, R = retake still.
  4. S saves config/homography.json; a verification grid is then projected
     with the camera view warped through the new homography — misalignment
     is visually obvious. Q quits.

The homography maps camera PIXELS -> projector NORMALIZED coords, which is
exactly what the pose service consumes.
"""

from __future__ import annotations

import argparse
import json
import logging
from datetime import datetime, timezone
from pathlib import Path

import cv2
import numpy as np

import sys

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from pose_service.camera import Camera  # noqa: E402
from pose_service.config import load_config  # noqa: E402

log = logging.getLogger(__name__)

WINDOW = "calibration"
# Normalized target positions, clockwise from top-left.
SCREEN_POINTS = [(0.08, 0.08), (0.92, 0.08), (0.92, 0.92), (0.08, 0.92)]


def draw_crosshair(img, x, y, label, color=(255, 255, 255)):
    cv2.line(img, (x - 30, y), (x + 30, y), color, 2)
    cv2.line(img, (x, y - 30), (x, y + 30), color, 2)
    cv2.circle(img, (x, y), 12, color, 2)
    cv2.putText(img, label, (x + 18, y - 18), cv2.FONT_HERSHEY_SIMPLEX, 1.2, color, 2)


def make_pattern(w, h, thumbnail=None):
    img = np.zeros((h, w, 3), dtype=np.uint8)
    for idx, (nx, ny) in enumerate(SCREEN_POINTS):
        draw_crosshair(img, int(nx * w), int(ny * h), str(idx + 1))
    cv2.putText(
        img, "Aim camera so all 4 targets are visible, then press SPACE",
        (int(0.15 * w), int(0.5 * h)), cv2.FONT_HERSHEY_SIMPLEX, 0.9, (140, 140, 140), 2,
    )
    if thumbnail is not None:
        th = int(h * 0.22)
        tw = int(thumbnail.shape[1] * th / thumbnail.shape[0])
        small = cv2.resize(thumbnail, (tw, th))
        img[h - th - 20 : h - 20, 20 : 20 + tw] = small
        cv2.rectangle(img, (20, h - th - 20), (20 + tw, h - 20), (80, 80, 80), 1)
    return img


def magnified_view(still, clicks, cursor, w, h):
    """The captured still scaled to the projector, click markers, magnifier."""
    view = cv2.resize(still, (w, h))
    sx = still.shape[1] / w
    sy = still.shape[0] / h
    for idx, (cx, cy) in enumerate(clicks):
        draw_crosshair(view, int(cx / sx), int(cy / sy), str(idx + 1), (0, 255, 120))
    nxt = len(clicks) + 1
    cv2.putText(
        view,
        f"Click target {nxt}/4  (U undo, R retake, S save when done, Q quit)"
        if nxt <= 4 else "All 4 clicked - press S to save (U undo, R retake, Q quit)",
        (30, 40), cv2.FONT_HERSHEY_SIMPLEX, 0.9, (0, 220, 255), 2,
    )
    if cursor is not None:
        mx, my = cursor
        px, py = int(mx * sx), int(my * sy)
        r = 40
        x0, x1 = max(px - r, 0), min(px + r, still.shape[1])
        y0, y1 = max(py - r, 0), min(py + r, still.shape[0])
        patch = still[y0:y1, x0:x1]
        if patch.size:
            mag = cv2.resize(patch, (r * 8, r * 8), interpolation=cv2.INTER_NEAREST)
            cv2.line(mag, (r * 4 - 10, r * 4), (r * 4 + 10, r * 4), (0, 255, 255), 1)
            cv2.line(mag, (r * 4, r * 4 - 10), (r * 4, r * 4 + 10), (0, 255, 255), 1)
            mh, mw = mag.shape[:2]
            ox = 30 if mx > w / 2 else w - mw - 30
            oy = 80
            view[oy : oy + mh, ox : ox + mw] = mag
            cv2.rectangle(view, (ox, oy), (ox + mw, oy + mh), (0, 220, 255), 1)
    return view


def verification_view(still, H, w, h):
    """Project a grid; overlay the camera still warped through H."""
    # Warp camera pixels into projector-normalized space scaled to the window.
    scale = np.array([[w, 0, 0], [0, h, 0], [0, 0, 1]], dtype=np.float64)
    warped = cv2.warpPerspective(still, scale @ H, (w, h))
    view = (warped * 0.55).astype(np.uint8)
    for i in range(1, 10):
        x = int(w * i / 10)
        y = int(h * i / 10)
        cv2.line(view, (x, 0), (x, h), (0, 90, 90), 1)
        cv2.line(view, (0, y), (w, y), (0, 90, 90), 1)
    for nx, ny in SCREEN_POINTS:
        draw_crosshair(view, int(nx * w), int(ny * h), "", (0, 255, 120))
    cv2.putText(
        view,
        "Verification: warped camera view should align with the grid/targets. "
        "S accept, R redo, Q quit",
        (30, 40), cv2.FONT_HERSHEY_SIMPLEX, 0.8, (0, 220, 255), 2,
    )
    return view


def main() -> None:
    parser = argparse.ArgumentParser(description="Projector-camera calibration")
    parser.add_argument("--config", nargs="+", default=["config/config.json"])
    parser.add_argument("--width", type=int, default=1920, help="projector width")
    parser.add_argument("--height", type=int, default=1080, help="projector height")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")

    cfg = load_config(args.config)
    camera = Camera(cfg.camera)
    if not camera.open():
        raise SystemExit("Could not open camera — check the pipeline in config.json")

    w, h = args.width, args.height
    cv2.namedWindow(WINDOW, cv2.WINDOW_NORMAL)
    cv2.setWindowProperty(WINDOW, cv2.WND_PROP_FULLSCREEN, cv2.WINDOW_FULLSCREEN)

    mode = "pattern"  # pattern -> clicking -> verify
    still = None
    clicks: list[tuple[float, float]] = []
    cursor = None
    H = None

    def on_mouse(event, mx, my, _flags, _param):
        nonlocal cursor, clicks
        cursor = (mx, my)
        if mode == "clicking" and event == cv2.EVENT_LBUTTONDOWN and len(clicks) < 4:
            sx = still.shape[1] / w
            sy = still.shape[0] / h
            clicks.append((mx * sx, my * sy))

    cv2.setMouseCallback(WINDOW, on_mouse)

    while True:
        if mode == "pattern":
            ok, frame, _ = camera.read()
            cv2.imshow(WINDOW, make_pattern(w, h, frame if ok else None))
        elif mode == "clicking":
            cv2.imshow(WINDOW, magnified_view(still, clicks, cursor, w, h))
        elif mode == "verify":
            cv2.imshow(WINDOW, verification_view(still, H, w, h))

        key = cv2.waitKey(30) & 0xFF
        if key in (ord("q"), 27):
            break
        if mode == "pattern" and key == ord(" "):
            ok, frame, _ = camera.read()
            if ok:
                still = frame.copy()
                clicks = []
                mode = "clicking"
        elif mode == "clicking":
            if key == ord("u") and clicks:
                clicks.pop()
            elif key == ord("r"):
                mode = "pattern"
            elif key == ord("s") and len(clicks) == 4:
                H = cv2.getPerspectiveTransform(
                    np.float32(clicks), np.float32(SCREEN_POINTS)
                ).astype(np.float64)
                mode = "verify"
        elif mode == "verify":
            if key == ord("r"):
                mode = "pattern"
            elif key == ord("s"):
                out = {
                    "created": datetime.now(timezone.utc).isoformat(),
                    "camera_resolution": [still.shape[1], still.shape[0]],
                    "screen_points": SCREEN_POINTS,
                    "camera_points": [[round(x, 2), round(y, 2)] for x, y in clicks],
                    "homography": H.tolist(),
                }
                path = Path(cfg.homography_file)
                path.parent.mkdir(parents=True, exist_ok=True)
                with open(path, "w", encoding="utf-8") as f:
                    json.dump(out, f, indent=2)
                log.info("Saved %s", path)
                break

    camera.release()
    cv2.destroyAllWindows()


if __name__ == "__main__":
    main()
