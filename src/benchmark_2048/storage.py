import json
import sqlite3
from contextlib import contextmanager
from datetime import datetime, UTC
from pathlib import Path

# Anchor the default DB path to the repo root (two levels above this file:
# src/benchmark_2048/storage.py -> repo root). This makes the path stable
# regardless of the process's current working directory — important because
# `uv run benchmark2048 serve` may be invoked from any subdirectory.
_REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_DB_PATH = _REPO_ROOT / "results" / "benchmark.db"

SCHEMA = """
CREATE TABLE IF NOT EXISTS experiments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    model TEXT NOT NULL,
    thinking_json TEXT,
    temperature REAL,
    max_tokens INTEGER,
    system_prompt TEXT,
    fingerprint TEXT NOT NULL,
    started_at TEXT NOT NULL,
    history_n INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS games (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    experiment_id INTEGER NOT NULL REFERENCES experiments(id),
    seed INTEGER,
    final_score INTEGER NOT NULL,
    max_tile INTEGER NOT NULL,
    num_moves INTEGER NOT NULL,
    reached_2048 INTEGER NOT NULL,
    total_prompt_tokens INTEGER NOT NULL DEFAULT 0,
    total_completion_tokens INTEGER NOT NULL DEFAULT 0,
    total_cost_usd REAL NOT NULL DEFAULT 0,
    total_latency_ms INTEGER NOT NULL DEFAULT 0,
    ended_reason TEXT NOT NULL,
    finished_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS moves (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    game_id INTEGER NOT NULL REFERENCES games(id),
    move_index INTEGER NOT NULL,
    direction TEXT NOT NULL,
    illegal INTEGER NOT NULL,
    score_after INTEGER NOT NULL,
    board_after_json TEXT NOT NULL,
    latency_ms INTEGER NOT NULL,
    tool_args_json TEXT
);

CREATE INDEX IF NOT EXISTS idx_games_experiment ON games(experiment_id);
CREATE INDEX IF NOT EXISTS idx_moves_game ON moves(game_id);
"""


def _migrate(conn: sqlite3.Connection) -> None:
    """Idempotent column-additions for DBs created by older code paths."""
    cur = conn.execute("PRAGMA table_info(experiments)")
    cols = {row[1] for row in cur.fetchall()}
    if "history_n" not in cols:
        conn.execute("ALTER TABLE experiments ADD COLUMN history_n INTEGER NOT NULL DEFAULT 0")


@contextmanager
def connect(db_path: Path | None = None):
    # Resolve the default lazily so tests can monkeypatch DEFAULT_DB_PATH.
    if db_path is None:
        db_path = DEFAULT_DB_PATH
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(db_path)
    conn.row_factory = sqlite3.Row
    try:
        conn.executescript(SCHEMA)
        _migrate(conn)
        yield conn
        conn.commit()
    finally:
        conn.close()


def insert_experiment(conn, *, name: str, model: str, thinking: dict | None,
                      temperature: float, max_tokens: int, system_prompt: str,
                      fingerprint: str, history_n: int = 0) -> int:
    cur = conn.execute(
        """INSERT INTO experiments
           (name, model, thinking_json, temperature, max_tokens, system_prompt,
            fingerprint, started_at, history_n)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        (name, model, json.dumps(thinking) if thinking else None, temperature, max_tokens,
         system_prompt, fingerprint, datetime.now(UTC).isoformat(), history_n),
    )
    return cur.lastrowid


def insert_game(conn, *, experiment_id: int, seed: int | None, final_score: int,
                max_tile: int, num_moves: int, reached_2048: bool,
                total_prompt_tokens: int, total_completion_tokens: int,
                total_cost_usd: float, total_latency_ms: int,
                ended_reason: str) -> int:
    cur = conn.execute(
        """INSERT INTO games
           (experiment_id, seed, final_score, max_tile, num_moves, reached_2048,
            total_prompt_tokens, total_completion_tokens, total_cost_usd,
            total_latency_ms, ended_reason, finished_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        (experiment_id, seed, final_score, max_tile, num_moves, int(reached_2048),
         total_prompt_tokens, total_completion_tokens, total_cost_usd,
         total_latency_ms, ended_reason, datetime.now(UTC).isoformat()),
    )
    return cur.lastrowid


def insert_game_pending(conn, *, experiment_id: int, seed: int | None) -> int:
    """Insert a placeholder game row at game start so live streaming has an id.

    The runner later calls `update_game` to fill in the real totals + final
    state once the game finishes.
    """
    cur = conn.execute(
        """INSERT INTO games
           (experiment_id, seed, final_score, max_tile, num_moves, reached_2048,
            total_prompt_tokens, total_completion_tokens, total_cost_usd,
            total_latency_ms, ended_reason, finished_at)
           VALUES (?, ?, 0, 0, 0, 0, 0, 0, 0.0, 0, 'running', ?)""",
        (experiment_id, seed, datetime.now(UTC).isoformat()),
    )
    return cur.lastrowid


def update_game(conn, *, game_id: int, final_score: int, max_tile: int,
                num_moves: int, reached_2048: bool,
                total_prompt_tokens: int, total_completion_tokens: int,
                total_cost_usd: float, total_latency_ms: int,
                ended_reason: str) -> None:
    """Finalize a game row that was inserted as 'running' via insert_game_pending."""
    conn.execute(
        """UPDATE games
              SET final_score=?, max_tile=?, num_moves=?, reached_2048=?,
                  total_prompt_tokens=?, total_completion_tokens=?,
                  total_cost_usd=?, total_latency_ms=?, ended_reason=?,
                  finished_at=?
            WHERE id=?""",
        (final_score, max_tile, num_moves, int(reached_2048),
         total_prompt_tokens, total_completion_tokens, total_cost_usd,
         total_latency_ms, ended_reason, datetime.now(UTC).isoformat(), game_id),
    )


def insert_move(conn, *, game_id: int, move_index: int, direction: str,
                illegal: bool, score_after: int, board_after: list[list[int]],
                latency_ms: int, tool_args: dict | None) -> None:
    conn.execute(
        """INSERT INTO moves
           (game_id, move_index, direction, illegal, score_after,
            board_after_json, latency_ms, tool_args_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
        (game_id, move_index, direction, int(illegal), score_after,
         json.dumps(board_after), latency_ms,
         json.dumps(tool_args) if tool_args is not None else None),
    )


def query_leaderboard(conn) -> list[dict]:
    """Aggregate per (model, thinking_json, history_n). Returns rows with avg
    + std dev of score and max_tile, win_rate, and totals. Computes std dev
    in Python because SQLite lacks a portable STDDEV without extensions."""
    rows = conn.execute("""
        SELECT e.id AS experiment_id, e.name, e.model, e.thinking_json,
               e.temperature, e.max_tokens, e.fingerprint, e.history_n,
               g.final_score, g.max_tile, g.num_moves, g.reached_2048,
               g.total_cost_usd, g.total_latency_ms
          FROM games g
          JOIN experiments e ON e.id = g.experiment_id
    """).fetchall()

    from collections import defaultdict
    import statistics
    buckets: dict[tuple, list[dict]] = defaultdict(list)
    meta: dict[tuple, dict] = {}
    for r in rows:
        key = (r["model"], r["thinking_json"] or "", r["history_n"] or 0)
        buckets[key].append(dict(r))
        meta[key] = {
            "model": r["model"],
            "thinking_json": r["thinking_json"],
            "name": r["name"],
            "temperature": r["temperature"],
            "max_tokens": r["max_tokens"],
            "history_n": r["history_n"] or 0,
            "fingerprint": r["fingerprint"],
        }

    out = []
    for key, games in buckets.items():
        scores = [g["final_score"] for g in games]
        max_tiles = [g["max_tile"] for g in games]
        out.append({
            **meta[key],
            "n_games": len(games),
            "avg_score": statistics.fmean(scores),
            "std_score": statistics.pstdev(scores) if len(scores) > 1 else 0.0,
            "avg_max_tile": statistics.fmean(max_tiles),
            "std_max_tile": statistics.pstdev(max_tiles) if len(max_tiles) > 1 else 0.0,
            "win_rate": sum(g["reached_2048"] for g in games) / len(games),
            "avg_moves": statistics.fmean(g["num_moves"] for g in games),
            "total_cost_usd": sum(g["total_cost_usd"] for g in games),
            "avg_latency_ms": statistics.fmean(g["total_latency_ms"] for g in games),
        })
    out.sort(key=lambda r: r["avg_score"], reverse=True)
    return out


def query_recent_games(conn, limit: int = 50) -> list[dict]:
    rows = conn.execute("""
        SELECT g.id, g.experiment_id, e.name AS experiment_name, e.model,
               g.seed, g.final_score, g.max_tile, g.num_moves,
               g.reached_2048, g.total_cost_usd, g.ended_reason, g.finished_at
          FROM games g
          JOIN experiments e ON e.id = g.experiment_id
         ORDER BY g.id DESC
         LIMIT ?
    """, (limit,)).fetchall()
    return [dict(r) for r in rows]


def query_game_moves(conn, game_id: int) -> list[dict]:
    rows = conn.execute("""
        SELECT move_index, direction, illegal, score_after, board_after_json,
               latency_ms, tool_args_json
          FROM moves WHERE game_id = ? ORDER BY move_index
    """, (game_id,)).fetchall()
    return [dict(r) for r in rows]
