"""aiohttp app: serves the static frontend, the /ws broadcast, and /health."""

from __future__ import annotations

import asyncio
import logging
from typing import Optional, Set

from aiohttp import web, WSMsgType

from .config import Config, project_root

log = logging.getLogger(__name__)


class LatestValueMailbox:
    """Holds only the newest packet; stale values are silently replaced so
    clients always receive the freshest state (never a backlog)."""

    def __init__(self):
        self._event = asyncio.Event()
        self._value: Optional[str] = None

    def set(self, value: str) -> None:
        self._value = value
        self._event.set()

    async def get(self) -> str:
        await self._event.wait()
        self._event.clear()
        return self._value


class AppState:
    def __init__(self):
        self.mailbox = LatestValueMailbox()
        self.clients: Set[web.WebSocketResponse] = set()
        self.stats = {"fps": 0.0, "model": "none", "camera": "none"}


def build_app(cfg: Config, state: AppState) -> web.Application:
    app = web.Application()
    frontend = project_root() / "frontend"

    async def index(_request):
        return web.FileResponse(frontend / "index.html")

    async def health(_request):
        return web.json_response(
            {
                "status": "ok",
                "fps": round(state.stats["fps"], 1),
                "clients": len(state.clients),
                "model": state.stats["model"],
                "camera": state.stats["camera"],
            }
        )

    async def websocket(request):
        ws = web.WebSocketResponse(heartbeat=10)
        await ws.prepare(request)
        state.clients.add(ws)
        log.info("WS client connected (%d total)", len(state.clients))
        try:
            async for msg in ws:
                if msg.type in (WSMsgType.ERROR, WSMsgType.CLOSE):
                    break
        finally:
            state.clients.discard(ws)
            log.info("WS client disconnected (%d total)", len(state.clients))
        return ws

    app.router.add_get("/", index)
    app.router.add_get("/health", health)
    app.router.add_get(cfg.server.ws_path, websocket)
    app.router.add_static("/js/", frontend / "js")
    return app


async def broadcast_loop(state: AppState) -> None:
    while True:
        packet = await state.mailbox.get()
        dead = []
        for ws in state.clients:
            try:
                await ws.send_str(packet)
            except Exception:
                dead.append(ws)
        for ws in dead:
            state.clients.discard(ws)
