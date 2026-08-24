"""Frame source: GStreamer (nvargus) pipeline via OpenCV, webcam fallback.

Handles reopen-with-backoff — nvargus can wedge after a crash and needs the
client side to retry (and sometimes `sudo systemctl restart nvargus-daemon`
on the host side).
"""

from __future__ import annotations

import logging
import time
from typing import Optional, Tuple

import cv2
import numpy as np

from .config import CameraConfig

log = logging.getLogger(__name__)

_REOPEN_BACKOFFS = [1.0, 2.0, 5.0, 10.0]


def _has_gstreamer() -> bool:
    info = cv2.getBuildInformation()
    if "GStreamer:" not in info:
        return False
    # Line looks like "  GStreamer:                   YES (1.20.3)"
    return "YES" in info.split("GStreamer:")[1].splitlines()[0]


class Camera:
    def __init__(self, cfg: CameraConfig):
        self.cfg = cfg
        self.cap: Optional[cv2.VideoCapture] = None
        self._reopen_attempt = 0
        if cfg.pipeline and not _has_gstreamer():
            raise RuntimeError(
                "A GStreamer pipeline is configured but this OpenCV build lacks "
                "GStreamer support. On Jetson, use the system OpenCV from JetPack "
                "(do not pip-install opencv-python)."
            )

    def open(self) -> bool:
        self.release()
        if self.cfg.pipeline:
            log.info("Opening GStreamer pipeline: %s", self.cfg.pipeline)
            cap = cv2.VideoCapture(self.cfg.pipeline, cv2.CAP_GSTREAMER)
            if cap.isOpened():
                self.cap = cap
                self._reopen_attempt = 0
                return True
            log.warning("GStreamer pipeline failed to open")
            cap.release()
        if self.cfg.fallback_device is not None:
            log.info("Opening fallback device %s", self.cfg.fallback_device)
            cap = cv2.VideoCapture(self.cfg.fallback_device)
            if cap.isOpened():
                cap.set(cv2.CAP_PROP_FRAME_WIDTH, self.cfg.width)
                cap.set(cv2.CAP_PROP_FRAME_HEIGHT, self.cfg.height)
                cap.set(cv2.CAP_PROP_FPS, self.cfg.fps)
                self.cap = cap
                self._reopen_attempt = 0
                return True
            cap.release()
        log.error("No camera could be opened")
        return False

    def read(self) -> Tuple[bool, Optional[np.ndarray], float]:
        """Returns (ok, frame_bgr, t_monotonic). Reopens with backoff on failure."""
        if self.cap is None or not self.cap.isOpened():
            self._backoff_reopen()
            if self.cap is None:
                return False, None, time.monotonic()
        ok, frame = self.cap.read()
        t = time.monotonic()
        if not ok or frame is None:
            log.warning("Frame read failed; will reopen")
            self.release()
            return False, None, t
        return True, frame, t

    def _backoff_reopen(self) -> None:
        delay = _REOPEN_BACKOFFS[min(self._reopen_attempt, len(_REOPEN_BACKOFFS) - 1)]
        self._reopen_attempt += 1
        log.info("Reopening camera in %.1fs (attempt %d)", delay, self._reopen_attempt)
        time.sleep(delay)
        self.open()

    def release(self) -> None:
        if self.cap is not None:
            self.cap.release()
            self.cap = None
