"""Smoke tests for the FastAPI app. Never hit a real LLM provider — we
monkeypatch `litellm.acompletion` to return a canned tool-call response.
"""

from __future__ import annotations

import asyncio
from pathlib import Path
from types import SimpleNamespace

import httpx
import pytest

from benchmark_2048 import api as api_mod
from benchmark_2048 import runs as runs_mod
from benchmark_2048 import storage


@pytest.fixture(autouse=True)
def _reset_runs_registry():
    runs_mod.reset()
    yield
    runs_mod.reset()


@pytest.fixture
def temp_db(tmp_path, monkeypatch):
    """Point the storage layer at a temp SQLite DB for test isolation."""
    db = tmp_path / "test.db"
    monkeypatch.setattr(storage, "DEFAULT_DB_PATH", db)
    return db


def _client() -> httpx.AsyncClient:
    transport = httpx.ASGITransport(app=api_mod.app)
    return httpx.AsyncClient(transport=transport, base_url="http://test")


@pytest.mark.asyncio
async def test_health_ok():
    async with _client() as c:
        r = await c.get("/api/health")
    assert r.status_code == 200
    assert r.json() == {"status": "ok"}


@pytest.mark.asyncio
async def test_models_returns_catalog():
    async with _client() as c:
        r = await c.get("/api/models")
    assert r.status_code == 200
    body = r.json()
    assert isinstance(body, list)
    providers = {entry["provider"] for entry in body}
    assert "anthropic" in providers
    assert "openai" in providers
    # Each entry has a non-empty list of model strings.
    for entry in body:
        assert isinstance(entry["models"], list) and entry["models"]


@pytest.mark.asyncio
async def test_leaderboard_empty(temp_db):
    async with _client() as c:
        r = await c.get("/api/leaderboard")
    assert r.status_code == 200
    assert r.json() == []


@pytest.mark.asyncio
async def test_games_empty(temp_db):
    async with _client() as c:
        r = await c.get("/api/games")
    assert r.status_code == 200
    assert r.json() == []


@pytest.mark.asyncio
async def test_game_404(temp_db):
    async with _client() as c:
        r = await c.get("/api/games/9999")
    assert r.status_code == 404


def _make_canned_acompletion(direction: str = "up"):
    """Return an async function suitable for monkeypatching litellm.acompletion."""

    async def _acompletion(**kwargs):
        # Build a response shape compatible with our LLMClient._parse_response.
        tool_call = SimpleNamespace(
            function=SimpleNamespace(
                name="move",
                arguments=f'{{"direction": "{direction}"}}',
            )
        )
        message = SimpleNamespace(content="", tool_calls=[tool_call])
        choice = SimpleNamespace(message=message)
        usage = SimpleNamespace(prompt_tokens=1, completion_tokens=1)
        resp = SimpleNamespace(
            choices=[choice],
            usage=usage,
            _hidden_params={"response_cost": 0.0},
        )
        # Make model_dump() resolve to {} so our parser's try/except hits raw={}.
        resp.model_dump = lambda: {}
        return resp

    return _acompletion


@pytest.mark.asyncio
async def test_post_runs_creates_and_lists(temp_db, monkeypatch):
    """Starting a run returns a run_id, and GET /api/runs/{id} reflects it.

    We don't wait for the background task to finish; we just verify the run is
    created and reachable.
    """
    import litellm
    monkeypatch.setattr(litellm, "acompletion", _make_canned_acompletion("up"))

    payload = {
        "configs": [{
            "name": "smoke",
            "model": "stub/stub-model",
            "n_games": 1,
            "seed_base": 0,
            "max_tokens": 64,
        }],
        "parallelism": 1,
    }

    async with _client() as c:
        r = await c.post("/api/runs", json=payload)
        assert r.status_code == 200, r.text
        data = r.json()
        run_id = data["run_id"]
        assert isinstance(run_id, str) and run_id

        # Snapshot reachable.
        r2 = await c.get(f"/api/runs/{run_id}")
        assert r2.status_code == 200
        snap = r2.json()
        assert snap["run_id"] == run_id
        assert snap["status"] in {"running", "completed", "errored", "cancelled"}
        assert len(snap["experiments"]) == 1
        assert snap["experiments"][0]["name"] == "smoke"

        # Listed in /api/runs.
        r3 = await c.get("/api/runs")
        assert r3.status_code == 200
        ids = {row["run_id"] for row in r3.json()}
        assert run_id in ids

    # Best-effort: cancel any still-running task so it doesn't leak into other tests.
    runs_mod.cancel_run(run_id)
    # Give the cancellation a moment to propagate; any errors are ignored.
    for _ in range(10):
        snap = runs_mod.get_run(run_id)
        if not snap or snap["status"] != "running":
            break
        await asyncio.sleep(0.05)


@pytest.mark.asyncio
async def test_get_unknown_run_404(temp_db):
    async with _client() as c:
        r = await c.get("/api/runs/does-not-exist")
    assert r.status_code == 404


@pytest.mark.asyncio
async def test_stop_unknown_run_404(temp_db):
    async with _client() as c:
        r = await c.post("/api/runs/does-not-exist/stop")
    assert r.status_code == 404
