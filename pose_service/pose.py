"""YOLO pose wrapper: lazy TensorRT export on first run, PyTorch fallback.

Inference uses Ultralytics `.track()` so people keep stable IDs across
frames (ByteTrack). Returns plain data (no ultralytics types leak out).
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from pathlib import Path
from typing import List, Optional

import numpy as np

from .config import ModelConfig, TrackingConfig

log = logging.getLogger(__name__)


@dataclass
class Person:
    track_id: Optional[int]
    score: float
    keypoints_xy: np.ndarray    # (17, 2) camera pixels
    keypoints_conf: np.ndarray  # (17,)


class PoseModel:
    def __init__(self, model_cfg: ModelConfig, tracking_cfg: TrackingConfig):
        self.cfg = model_cfg
        self.tracking_cfg = tracking_cfg
        self.backend = "pytorch"
        self.model = self._load()

    def _load(self):
        from ultralytics import YOLO

        engine = Path(self.cfg.engine)
        if self.cfg.use_tensorrt:
            if not engine.exists():
                log.warning(
                    "TensorRT engine %s not found — exporting now. "
                    "This can take 10+ minutes on first boot; close Chromium "
                    "to free memory during export.", engine,
                )
                try:
                    exported = YOLO(self.cfg.weights).export(
                        format="engine", half=True, imgsz=self.cfg.imgsz, device=0
                    )
                    exported_path = Path(exported)
                    if exported_path != engine:
                        engine.parent.mkdir(parents=True, exist_ok=True)
                        exported_path.replace(engine)
                except Exception:
                    log.exception("TensorRT export failed — using PyTorch weights")
            if engine.exists():
                try:
                    model = YOLO(str(engine))
                    self.backend = "tensorrt"
                    log.info("Loaded TensorRT engine %s", engine)
                    return model
                except Exception:
                    log.exception("Failed to load engine — using PyTorch weights")

        model = YOLO(self.cfg.weights)
        log.info("Loaded PyTorch weights %s", self.cfg.weights)
        return model

    def infer(self, frame_bgr: np.ndarray) -> List[Person]:
        results = self.model.track(
            frame_bgr,
            persist=True,
            tracker=self.tracking_cfg.tracker,
            conf=self.cfg.conf,
            imgsz=self.cfg.imgsz,
            verbose=False,
        )
        result = results[0]
        people: List[Person] = []
        if result.keypoints is None or result.boxes is None or len(result.boxes) == 0:
            return people

        kp_xy = result.keypoints.xy.cpu().numpy()          # (n, 17, 2)
        kp_conf = (
            result.keypoints.conf.cpu().numpy()
            if result.keypoints.conf is not None
            else np.ones(kp_xy.shape[:2], dtype=np.float32)
        )
        box_conf = result.boxes.conf.cpu().numpy()
        ids = (
            result.boxes.id.cpu().numpy().astype(int)
            if result.boxes.id is not None
            else [None] * len(box_conf)
        )

        order = np.argsort(-box_conf)[: self.cfg.max_people]
        for i in order:
            people.append(
                Person(
                    track_id=None if ids[i] is None else int(ids[i]),
                    score=float(box_conf[i]),
                    keypoints_xy=kp_xy[i],
                    keypoints_conf=kp_conf[i],
                )
            )
        return people
