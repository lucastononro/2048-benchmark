"""FastAPI app: serves the React frontend, the REST API, and the live websocket.

Endpoints (all prefixed `/api`):
  - GET  /health                       -> {"status": "ok"}
  - GET  /models                       -> suggested model strings per provider
  - GET  /leaderboard                  -> aggregated stats per (model, thinking)
  - GET  /games?limit=200              -> recent game rows
  - GET  /games/{game_id}              -> {game, moves} with parsed boards
  - POST /runs                         -> start an async run, returns run_id
  - GET  /runs                         -> list of tracked runs (active + recent)
  - GET  /runs/{run_id}                -> full run snapshot
  - POST /runs/{run_id}/stop           -> cancel
  - WS   /runs/{run_id}/stream         -> live event stream (snapshot + events)

If `web/dist/` exists at process start, the built React app is mounted at `/`
with an SPA fallback (any non-`/api`, non-file-extension GET returns
`index.html`).
"""

from __future__ import annotations

import asyncio
import json
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import runs as runs_mod
from . import storage
from .config import DEFAULT_SYSTEM_PROMPT, ExperimentConfig
from .models_catalog import MODELS_CATALOG
from .player import GameRecord, MoveRecord
from .runner import run_experiment_async


app = FastAPI(title="2048 LLM Benchmark")


# ---------------------------------------------------------------- request bodies


class ConfigIn(BaseModel):
    name: str
    model: str
    thinking: dict | None = None
    temperature: float = 1.0
    max_tokens: int = 1024
    system_prompt: str = DEFAULT_SYSTEM_PROMPT
    n_games: int = 5
    seed_base: int | None = None
    history_n: int = 0


class StartRunIn(BaseModel):
    configs: list[ConfigIn] = Field(min_length=1)
    parallelism: int = 5


# ----------------------------------------------------------------------- helpers


def _max_tile(board: list[list[int]]) -> int:
    if not board:
        return 0
    return max((max(row) if row else 0) for row in board)


# ------------------------------------------------------------------------- REST


@app.get("/api/health")
async def health() -> dict:
    return {"status": "ok"}


@app.get("/api/models")
async def models() -> list[dict]:
    return MODELS_CATALOG


@app.get("/api/leaderboard")
async def leaderboard() -> list[dict]:
    with storage.connect() as conn:
        return storage.query_leaderboard(conn)


@app.get("/api/games")
async def games(limit: int = 200) -> list[dict]:
    with storage.connect() as conn:
        return storage.query_recent_games(conn, limit=limit)


@app.get("/api/games/{game_id}")
async def game(game_id: int) -> dict:
    with storage.connect() as conn:
        recent = storage.query_recent_games(conn, limit=10000)
        match = next((g for g in recent if g["id"] == game_id), None)
        if not match:
            raise HTTPException(status_code=404, detail="game not found")
        moves = storage.query_game_moves(conn, game_id)
    parsed_moves: list[dict] = []
    for m in moves:
        m = dict(m)
        m["board_after"] = json.loads(m.pop("board_after_json"))
        ta = m.pop("tool_args_json")
        m["tool_args"] = json.loads(ta) if ta else None
        parsed_moves.append(m)
    return {"game": match, "moves": parsed_moves}


@app.post("/api/runs")
async def start_run(body: StartRunIn) -> dict:
    summaries = [
        {"name": c.name, "model": c.model, "n_games": c.n_games}
        for c in body.configs
    ]
    run_id = runs_mod.create_run(summaries)
    task = asyncio.create_task(_drive_run(run_id, body))
    runs_mod.set_run_task(run_id, task)
    snapshot = runs_mod.get_run(run_id) or {}
    return {"run_id": run_id, "experiments": snapshot.get("experiments", [])}


@app.get("/api/runs")
async def list_runs() -> list[dict]:
    return runs_mod.list_runs()


@app.get("/api/runs/{run_id}")
async def get_run(run_id: str) -> dict:
    snap = runs_mod.get_run(run_id)
    if not snap:
        raise HTTPException(status_code=404, detail="run not found")
    return snap


@app.post("/api/runs/{run_id}/stop")
async def stop_run(run_id: str) -> dict:
    if not runs_mod.cancel_run(run_id):
        raise HTTPException(status_code=404, detail="run not found")
    return {"run_id": run_id, "status": "cancelled"}


# --------------------------------------------------------------------- websocket


@app.websocket("/api/runs/{run_id}/stream")
async def ws_stream(ws: WebSocket, run_id: str) -> None:
    await ws.accept()
    snap = runs_mod.get_run(run_id)
    if not snap:
        await ws.close(code=1008)
        return
    await ws.send_json({"type": "snapshot", **snap})

    queue = runs_mod.attach_subscriber(run_id)
    try:
        while True:
            event = await queue.get()
            await ws.send_json(event)
            if event.get("type") == "run_ended":
                break
    except WebSocketDisconnect:
        pass
    except Exception:
        # Don't crash the broadcast worker on a transient ws error.
        pass
    finally:
        runs_mod.detach_subscriber(run_id, queue)
        try:
            await ws.close()
        except Exception:
            pass


# ---------------------------------------------------------------- run driver


async def _drive_run(run_id: str, body: StartRunIn) -> None:
    """Background task: run each config sequentially, stream events to subs.

    Runs within one config are concurrent (bounded by `parallelism`); configs
    themselves are sequential so the leaderboard order matches the request.
    """
    try:
        for exp_index, cfg_in in enumerate(body.configs):
            cfg = ExperimentConfig(**cfg_in.model_dump())

            async def on_experiment_start(experiment_id: int, _idx=exp_index) -> None:
                runs_mod.set_experiment_id(run_id, _idx, experiment_id)

            async def on_game_pending(
                game_index: int, game_id: int, seed: int | None,
                _idx=exp_index,
            ) -> None:
                runs_mod.assign_game_id(run_id, _idx, game_index, game_id, seed)

            async def on_game_start(
                game_id: int, seed: int | None, board: list[list[int]],
            ) -> None:
                runs_mod.update_game_state(
                    run_id, game_id,
                    status="running",
                    current_board=board,
                    score=0,
                    max_tile=_max_tile(board),
                    num_moves=0,
                )
                await runs_mod.broadcast(run_id, {
                    "type": "game_started",
                    "game_id": game_id,
                    "experiment_id": runs_mod.get_run(run_id)["experiments"][exp_index]["experiment_id"],
                    "seed": seed,
                    "board": board,
                })

            async def on_move(game_id: int, m: MoveRecord) -> None:
                mt = _max_tile(m.board_after)
                runs_mod.update_game_state(
                    run_id, game_id,
                    current_board=m.board_after,
                    score=m.score_after,
                    max_tile=mt,
                    num_moves=m.move_index + 1,
                )
                await runs_mod.broadcast(run_id, {
                    "type": "move",
                    "game_id": game_id,
                    "move_index": m.move_index,
                    "direction": m.direction,
                    "illegal": m.illegal,
                    "score_after": m.score_after,
                    "max_tile": mt,
                    "board_after": m.board_after,
                    "latency_ms": m.latency_ms,
                })

            async def on_game_end(game_id: int, rec: GameRecord) -> None:
                runs_mod.update_game_state(
                    run_id, game_id,
                    status="completed",
                    ended_reason=rec.ended_reason,
                    score=rec.final_score,
                    max_tile=rec.max_tile,
                    num_moves=rec.num_moves,
                )
                await runs_mod.broadcast(run_id, {
                    "type": "game_ended",
                    "game_id": game_id,
                    "ended_reason": rec.ended_reason,
                    "final_score": rec.final_score,
                    "max_tile": rec.max_tile,
                    "num_moves": rec.num_moves,
                })

            await run_experiment_async(
                cfg,
                parallelism=body.parallelism,
                on_experiment_start=on_experiment_start,
                on_game_pending=on_game_pending,
                on_game_start=on_game_start,
                on_move=on_move,
                on_game_end=on_game_end,
            )

        runs_mod.set_run_status(run_id, "completed")
    except asyncio.CancelledError:
        runs_mod.set_run_status(run_id, "cancelled")
    except Exception as e:
        runs_mod.set_run_status(run_id, "errored")
        await runs_mod.broadcast(run_id, {"type": "error", "message": str(e)})
    finally:
        snap = runs_mod.get_run(run_id) or {}
        await runs_mod.broadcast(run_id, {
            "type": "run_ended",
            "run_id": run_id,
            "status": snap.get("status", "errored"),
        })


# ---------------------------------------------------------------- static serving


# Resolve `web/dist/` relative to the repo root: src/benchmark_2048/api.py ->
# parents[2] is the repo root.
_DIST = Path(__file__).resolve().parents[2] / "web" / "dist"

if _DIST.exists():
    app.mount("/assets", StaticFiles(directory=str(_DIST / "assets")), name="assets") \
        if (_DIST / "assets").exists() else None

    @app.get("/")
    async def _index() -> FileResponse:
        return FileResponse(str(_DIST / "index.html"))

    @app.exception_handler(404)
    async def _spa_fallback(request: Request, exc: HTTPException) -> JSONResponse | FileResponse:
        path = request.url.path
        if path.startswith("/api"):
            return JSONResponse({"detail": exc.detail}, status_code=404)
        # Files (anything with an extension) get a real 404; everything else
        # falls back to index.html so the React router can handle the route.
        if "." in path.rsplit("/", 1)[-1]:
            return JSONResponse({"detail": exc.detail}, status_code=404)
        index = _DIST / "index.html"
        if index.exists():
            return FileResponse(str(index))
        return JSONResponse({"detail": exc.detail}, status_code=404)
