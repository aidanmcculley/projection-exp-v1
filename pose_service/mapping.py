"""Homography: camera pixel coords -> projector normalized coords (0..1).

Falls back to plain normalization by camera resolution when no calibration
file exists (dev mode) — with a loud warning, since alignment will be wrong
on a real installation.
"""

from __future__ import annotations

import json
import logging
from pathlib import Path

import numpy as np

log = logging.getLogger(__name__)


class Mapper:
    def __init__(self, homography_file: str, camera_width: int, camera_height: int):
        self.H: np.ndarray | None = None
        self.camera_width = camera_width
        self.camera_height = camera_height
        path = Path(homography_file)
        if path.exists():
            with open(path, "r", encoding="utf-8") as f:
                data = json.load(f)
            self.H = np.array(data["homography"], dtype=np.float64)
            res = data.get("camera_resolution")
            if res and (res[0] != camera_width or res[1] != camera_height):
                log.warning(
                    "Calibration was done at %sx%s but camera runs at %dx%d — "
                    "recalibrate or fix the config resolution.",
                    res[0], res[1], camera_width, camera_height,
                )
            log.info("Loaded homography from %s", path)
        else:
            log.warning(
                "No homography file at %s — using identity mapping (camera-normalized "
                "coords). Run `python -m calibration.calibrate` before installing.",
                path,
            )

    def apply(self, points_px: np.ndarray) -> np.ndarray:
        """(n, 2) camera pixels -> (n, 2) projector-normalized. Not clamped."""
        if len(points_px) == 0:
            return points_px.reshape(0, 2)
        if self.H is None:
            out = points_px.astype(np.float64).copy()
            out[:, 0] /= self.camera_width
            out[:, 1] /= self.camera_height
            return out
        pts = np.hstack([points_px.astype(np.float64), np.ones((len(points_px), 1))])
        mapped = pts @ self.H.T
        return mapped[:, :2] / mapped[:, 2:3]
