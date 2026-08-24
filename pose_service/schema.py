"""Packet construction. One JSON text frame per camera frame:

{
  "t": 1724529600123,          # wall-clock ms
  "seq": 4471,
  "fps": 28.4,                 # measured inference fps
  "people": [
    {"id": 3, "score": 0.87,
     "kp": [{"i": 9, "x": 0.412, "y": 0.633, "vx": 0.85, "vy": -0.12, "c": 0.94}, ...]}
  ]
}

`i` is the COCO keypoint index (0 nose ... 16 right ankle). Coordinates are
projector-normalized (0,0 = top-left). Keypoints below `kp_conf_min` are
omitted, so `kp` is sparse and keyed by `i`. Floats are rounded to 4dp to
keep packets ~1-2 KB. Encoding is isolated here so a binary format could
swap in without touching other modules.
"""

from __future__ import annotations

import json
import time
from typing import List, Tuple


def build_packet(
    seq: int,
    fps: float,
    people: List[Tuple[int, List[Tuple[int, float, float, float, float, float]]]],
    scores: dict,
    kp_conf_min: float,
) -> str:
    payload = {
        "t": int(time.time() * 1000),
        "seq": seq,
        "fps": round(fps, 1),
        "people": [
            {
                "id": track_id,
                "score": round(scores.get(track_id, 0.0), 2),
                "kp": [
                    {
                        "i": i,
                        "x": round(x, 4),
                        "y": round(y, 4),
                        "vx": round(vx, 4),
                        "vy": round(vy, 4),
                        "c": round(c, 2),
                    }
                    for (i, x, y, vx, vy, c) in kps
                    if c >= kp_conf_min
                ],
            }
            for track_id, kps in people
        ],
    }
    return json.dumps(payload, separators=(",", ":"))
