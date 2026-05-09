"""In-memory registry of active and recently-finished runs.

A "run" wraps one POST /api/runs request: a list of `ExperimentConfig`s, each
producing N games. The runner pushes incremental state into this registry as
games progress, and websocket subscribers receive every event via per-client
asyncio.Queues.

Capped at 50 stored runs; the oldest *completed* run is evicted when the cap
is exceeded so we never drop something the UI is actively watching.
"""

from __future__ import annotations

import asyncio
import uuid
from collections import OrderedDict
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any

MAX_STORED_RUNS = 50


@dataclass
class GameState:
    game_id: int | None = None
    seed: int | None = None
    status: str = "pending"   # pending | running | completed | errored
    current_board: list[list[int]] | None = None
    score: int = 0
    max_tile: int = 0
    num_moves: int = 0
    ended_reason: str | None = None
    error: str | None = None

    def to_dict(self) -> dict:
        return {
            "game_id": self.game_id,
            "seed": self.seed,
            "status": self.status,
            "current_board": self.current_board,
            "score": self.score,
            "max_tile": self.max_tile,
            "num_moves": self.num_moves,
            "ended_reason": self.ended_reason,
            "error": self.error,
        }


@dataclass
class ExperimentState:
    experiment_id: int | None
    name: str
    model: str
    n_games: int
    games: list[GameState] = field(default_factory=list)

    def to_dict(self) -> dict:
        return {
            "experiment_id": self.experiment_id,
            "name": self.name,
            "model": self.model,
            "games": [g.to_dict() for g in self.games],
        }


@dataclass
class RunState:
    run_id: str
    status: str  # running | completed | cancelled | errored
    started_at: str
    ended_at: str | None = None
    experiments: list[ExperimentState] = field(default_factory=list)
    task: asyncio.Task | None = None
    subscribers: list[asyncio.Queue] = field(default_factory=list)

    def summary(self) -> dict:
        return {
            "run_id": self.run_id,
            "status": self.status,
            "started_at": self.started_at,
            "ended_at": self.ended_at,
            "experiments": [
                {
                    "experiment_id": e.experiment_id,
                    "name": e.name,
                    "model": e.model,
                    "n_games": e.n_games,
                }
                for e in self.experiments
            ],
        }

    def snapshot(self) -> dict:
        return {
            "run_id": self.run_id,
            "status": self.status,
            "started_at": self.started_at,
            "ended_at": self.ended_at,
            "experiments": [e.to_dict() for e in self.experiments],
        }


# OrderedDict so we can pop the oldest completed run on eviction.
_RUNS: "OrderedDict[str, RunState]" = OrderedDict()


def create_run(experiment_summaries: list[dict]) -> str:
    """Register a new run (status=running, no task yet) and return its uuid.

    Each summary dict must carry `name`, `model`, and `n_games`. Game placeholders
    are seeded immediately so the snapshot is non-empty before the runner inserts
    anything in SQLite.
    """
    run_id = str(uuid.uuid4())
    experiments = [
        ExperimentState(
            experiment_id=None,
            name=s["name"],
            model=s["model"],
            n_games=s["n_games"],
            games=[GameState() for _ in range(s["n_games"])],
        )
        for s in experiment_summaries
    ]
    state = RunState(
        run_id=run_id,
        status="running",
        started_at=datetime.now(UTC).isoformat(),
        experiments=experiments,
    )
    _RUNS[run_id] = state
    _evict_if_needed()
    return run_id


def _evict_if_needed() -> None:
    if len(_RUNS) <= MAX_STORED_RUNS:
        return
    # Evict the oldest *finished* run (don't kill anything in flight).
    for rid, st in list(_RUNS.items()):
        if st.status != "running":
            del _RUNS[rid]
            if len(_RUNS) <= MAX_STORED_RUNS:
                return


def get_run(run_id: str) -> dict | None:
    st = _RUNS.get(run_id)
    return st.snapshot() if st else None


def list_runs() -> list[dict]:
    # Most recent first.
    return [st.summary() for st in reversed(_RUNS.values())]


def set_run_task(run_id: str, task: asyncio.Task) -> None:
    if run_id in _RUNS:
        _RUNS[run_id].task = task


def set_run_status(run_id: str, status: str) -> None:
    st = _RUNS.get(run_id)
    if not st:
        return
    st.status = status
    if status in {"completed", "cancelled", "errored"} and st.ended_at is None:
        st.ended_at = datetime.now(UTC).isoformat()


def set_experiment_id(run_id: str, experiment_index: int, experiment_id: int) -> None:
    st = _RUNS.get(run_id)
    if not st or experiment_index >= len(st.experiments):
        return
    st.experiments[experiment_index].experiment_id = experiment_id


def _find_game(run_id: str, game_id: int) -> GameState | None:
    st = _RUNS.get(run_id)
    if not st:
        return None
    for exp in st.experiments:
        for g in exp.games:
            if g.game_id == game_id:
                return g
    return None


def assign_game_id(run_id: str, experiment_index: int, game_index: int,
                   game_id: int, seed: int | None) -> None:
    """Bind a SQLite game id to the next pending placeholder slot."""
    st = _RUNS.get(run_id)
    if not st:
        return
    exp = st.experiments[experiment_index]
    if game_index >= len(exp.games):
        return
    g = exp.games[game_index]
    g.game_id = game_id
    g.seed = seed


def update_game_state(run_id: str, game_id: int, **fields: Any) -> None:
    g = _find_game(run_id, game_id)
    if not g:
        return
    for k, v in fields.items():
        if hasattr(g, k):
            setattr(g, k, v)


def attach_subscriber(run_id: str) -> asyncio.Queue:
    queue: asyncio.Queue = asyncio.Queue()
    st = _RUNS.get(run_id)
    if st:
        st.subscribers.append(queue)
    return queue


def detach_subscriber(run_id: str, queue: asyncio.Queue) -> None:
    st = _RUNS.get(run_id)
    if not st:
        return
    try:
        st.subscribers.remove(queue)
    except ValueError:
        pass


async def broadcast(run_id: str, event: dict) -> None:
    st = _RUNS.get(run_id)
    if not st:
        return
    for q in list(st.subscribers):
        await q.put(event)


def cancel_run(run_id: str) -> bool:
    st = _RUNS.get(run_id)
    if not st:
        return False
    if st.task and not st.task.done():
        st.task.cancel()
    return True


def reset() -> None:
    """Test helper: wipe the registry."""
    _RUNS.clear()
