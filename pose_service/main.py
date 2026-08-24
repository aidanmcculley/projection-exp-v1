"""Wiring: capture+inference thread <-> asyncio broadcast loop.

The heavy blocking work (cv2 capture, YOLO inference) runs in a daemon
thread; it publishes each finished packet into the asyncio loop via
call_soon_threadsafe on a latest-value mailbox. The aiohttp loop serves the
frontend and pushes the newest packet to every websocket client.
"""

from __future__ import annotations

import asyncio
import logging
import threading
import time

from aiohttp import web

from .camera import Camera
from .config import Config
from .mapping import Mapper
from .pose import PoseModel
from .schema import build_packet
from .server import AppState, broadcast_loop, build_app
from .tracker import VelocityTracker

log = logging.getLogger(__name__)


def capture_loop(
    cfg: Config,
    state: AppState,
    loop: asyncio.AbstractEventLoop,
    stop: threading.Event,
) -> None:
    camera = Camera(cfg.camera)
    camera.open()
    state.stats["camera"] = "gstreamer" if cfg.camera.pipeline else "webcam"

    model = PoseModel(cfg.model, cfg.tracking)
    state.stats["model"] = model.backend

    mapper = Mapper(cfg.homography_file, cfg.camera.width, cfg.camera.height)
    tracker = VelocityTracker(cfg.tracking)

    seq = 0
    fps = 0.0
    last_t = time.monotonic()

    while not stop.is_set():
        ok, frame, t = camera.read()
        if not ok:
            continue

        people_raw = model.infer(frame)

        people_norm = []
        scores = {}
        for person in people_raw:
            kp_norm = mapper.apply(person.keypoints_xy)
            people_norm.append((person.track_id, kp_norm, person.keypoints_conf))

        tracked = tracker.update(people_norm, t)
        # Re-associate scores by resolved track id (order is preserved).
        for (track_id, _kps), person in zip(tracked, people_raw):
            scores[track_id] = person.score

        dt = max(t - last_t, 1e-3)
        last_t = t
        fps = 0.9 * fps + 0.1 * (1.0 / dt) if fps else 1.0 / dt
        state.stats["fps"] = fps

        packet = build_packet(seq, fps, tracked, scores, cfg.model.kp_conf_min)
        seq += 1
        loop.call_soon_threadsafe(state.mailbox.set, packet)

    camera.release()


async def run(cfg: Config) -> None:
    state = AppState()
    loop = asyncio.get_running_loop()
    stop = threading.Event()

    thread = threading.Thread(
        target=capture_loop, args=(cfg, state, loop, stop), daemon=True, name="capture"
    )
    thread.start()

    app = build_app(cfg, state)
    runner = web.AppRunner(app)
    await runner.setup()
    site = web.TCPSite(runner, cfg.server.host, cfg.server.http_port)
    await site.start()
    log.info(
        "Serving on http://%s:%d (ws %s)",
        cfg.server.host, cfg.server.http_port, cfg.server.ws_path,
    )

    try:
        await broadcast_loop(state)
    finally:
        stop.set()
        await runner.cleanup()
