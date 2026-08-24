"""Configuration loading: dataclasses with defaults, JSON deep-merge."""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Optional


@dataclass
class CameraConfig:
    pipeline: Optional[str] = None
    width: int = 1280
    height: int = 720
    fps: int = 30
    fallback_device: Optional[int] = None


@dataclass
class ModelConfig:
    weights: str = "models/yolo26n-pose.pt"
    engine: str = "models/yolo26n-pose.engine"
    use_tensorrt: bool = True
    imgsz: int = 640
    conf: float = 0.35
    kp_conf_min: float = 0.35
    max_people: int = 6


@dataclass
class TrackingConfig:
    tracker: str = "bytetrack.yaml"
    velocity_ema_alpha: float = 0.5
    max_speed: float = 3.0
    teleport_dist: float = 0.3
    stale_after_s: float = 1.0


@dataclass
class ServerConfig:
    host: str = "0.0.0.0"
    http_port: int = 8000
    ws_path: str = "/ws"


@dataclass
class Config:
    camera: CameraConfig = field(default_factory=CameraConfig)
    model: ModelConfig = field(default_factory=ModelConfig)
    tracking: TrackingConfig = field(default_factory=TrackingConfig)
    server: ServerConfig = field(default_factory=ServerConfig)
    homography_file: str = "config/homography.json"


def _deep_merge(base: dict, override: dict) -> dict:
    out = dict(base)
    for key, value in override.items():
        if isinstance(value, dict) and isinstance(out.get(key), dict):
            out[key] = _deep_merge(out[key], value)
        else:
            out[key] = value
    return out


def _apply(dc: Any, data: dict) -> None:
    for key, value in data.items():
        if key.startswith("_") or not hasattr(dc, key):
            continue
        current = getattr(dc, key)
        if hasattr(current, "__dataclass_fields__") and isinstance(value, dict):
            _apply(current, value)
        else:
            setattr(dc, key, value)


def load_config(paths: list[str]) -> Config:
    """Load one or more JSON config files, merged left-to-right."""
    merged: dict = {}
    for path in paths:
        with open(path, "r", encoding="utf-8") as f:
            merged = _deep_merge(merged, json.load(f))
    cfg = Config()
    _apply(cfg, merged)
    return cfg


def project_root() -> Path:
    return Path(__file__).resolve().parent.parent
