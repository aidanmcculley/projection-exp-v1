"""Per-(person, keypoint) velocity estimation in projector-normalized space.

EMA smoothing, a teleport guard (ID swaps / detection jumps reset velocity
instead of producing a huge spike), stale-track GC, and a nearest-centroid
ID fallback for when Ultralytics tracking returns no IDs.
"""

from __future__ import annotations

import time
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Tuple

import numpy as np

from .config import TrackingConfig


@dataclass
class _KpState:
    x: float
    y: float
    vx: float = 0.0
    vy: float = 0.0
    t: float = 0.0


@dataclass
class _TrackState:
    keypoints: Dict[int, _KpState] = field(default_factory=dict)
    centroid: Tuple[float, float] = (0.0, 0.0)
    last_seen: float = 0.0


class VelocityTracker:
    def __init__(self, cfg: TrackingConfig):
        self.cfg = cfg
        self.tracks: Dict[int, _TrackState] = {}
        # Negative so fallback IDs can never collide with Ultralytics track IDs.
        self._next_fallback_id = -1

    def update(
        self,
        people: List[Tuple[Optional[int], np.ndarray, np.ndarray]],
        t: float,
    ) -> List[Tuple[int, List[Tuple[int, float, float, float, float, float]]]]:
        """people: [(track_id | None, kp_norm (17,2), kp_conf (17,))].

        Returns [(id, [(kp_index, x, y, vx, vy, conf), ...])]. Velocities in
        normalized units/second. Caller has already filtered by confidence
        upstream or passes conf through for schema filtering.
        """
        people = self._assign_ids(people)
        out = []
        for track_id, kp_norm, kp_conf in people:
            state = self.tracks.setdefault(track_id, _TrackState())
            state.last_seen = t
            valid = kp_conf > 0
            if valid.any():
                state.centroid = (
                    float(kp_norm[valid, 0].mean()),
                    float(kp_norm[valid, 1].mean()),
                )
            kps = []
            for i in range(kp_norm.shape[0]):
                conf = float(kp_conf[i])
                x, y = float(kp_norm[i, 0]), float(kp_norm[i, 1])
                prev = state.keypoints.get(i)
                vx = vy = 0.0
                if prev is not None:
                    dt = max(t - prev.t, 1e-3)
                    dist = ((x - prev.x) ** 2 + (y - prev.y) ** 2) ** 0.5
                    if dist <= self.cfg.teleport_dist:
                        a = self.cfg.velocity_ema_alpha
                        vx = a * ((x - prev.x) / dt) + (1 - a) * prev.vx
                        vy = a * ((y - prev.y) / dt) + (1 - a) * prev.vy
                        speed = (vx * vx + vy * vy) ** 0.5
                        if speed > self.cfg.max_speed:
                            scale = self.cfg.max_speed / speed
                            vx *= scale
                            vy *= scale
                state.keypoints[i] = _KpState(x, y, vx, vy, t)
                kps.append((i, x, y, vx, vy, conf))
            out.append((track_id, kps))
        self._gc(t)
        return out

    def _assign_ids(self, people):
        """Fill in missing track IDs by nearest-centroid matching.

        Preserves input order — callers rely on output[i] corresponding to
        people[i] (e.g. to re-associate detection scores).
        """
        if all(p[0] is not None for p in people):
            return people

        used = {p[0] for p in people if p[0] is not None}
        candidates = {
            tid: s.centroid for tid, s in self.tracks.items() if tid not in used
        }
        resolved = []
        for track_id, kp_norm, kp_conf in people:
            if track_id is not None:
                resolved.append((track_id, kp_norm, kp_conf))
                continue
            valid = kp_conf > 0
            if valid.any():
                cx = float(kp_norm[valid, 0].mean())
                cy = float(kp_norm[valid, 1].mean())
            else:
                cx = cy = 0.5
            best_id, best_d = None, 0.15
            for tid, (tx, ty) in candidates.items():
                d = ((cx - tx) ** 2 + (cy - ty) ** 2) ** 0.5
                if d < best_d:
                    best_id, best_d = tid, d
            if best_id is None:
                best_id = self._next_fallback_id
                self._next_fallback_id -= 1
            candidates.pop(best_id, None)
            resolved.append((best_id, kp_norm, kp_conf))
        return resolved

    def _gc(self, t: float) -> None:
        stale = [
            tid for tid, s in self.tracks.items()
            if t - s.last_seen > self.cfg.stale_after_s
        ]
        for tid in stale:
            del self.tracks[tid]
