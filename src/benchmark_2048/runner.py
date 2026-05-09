"""Run an experiment (N games of one configuration) and persist results.

Two entry points:
  - `run_experiment(cfg)`: original sync API used by the YAML CLI path.
  - `run_experiment_async(cfg, parallelism=N, on_*=...)`: concurrent runner
    used by the FastAPI websocket path. Inserts a placeholder game row at
    game start (so live events can reference a real id) and updates it at
    game end. Calls async callbacks so the API can broadcast events.
"""

from __future__ import annotations

import asyncio
from typing import Awaitable, Callable

from .config import ExperimentConfig
from .llm import LLMClient
from .player import GameRecord, MoveRecord, play_game, play_game_async
from . import storage


OnGameStart = Callable[[int, "int | None", list[list[int]]], Awaitable[None]]
OnMove = Callable[[int, MoveRecord], Awaitable[None]]
OnGameEnd = Callable[[int, GameRecord], Awaitable[None]]


def run_experiment(cfg: ExperimentConfig, db_path=None) -> int:
    """Sync runner used by the CLI. Returns experiment_id."""
    client = LLMClient(
        model=cfg.model,
        thinking=cfg.thinking,
        temperature=cfg.temperature,
        max_tokens=cfg.max_tokens,
    )
    with storage.connect(db_path) as conn:
        experiment_id = storage.insert_experiment(
            conn,
            name=cfg.name,
            model=cfg.model,
            thinking=cfg.thinking,
            temperature=cfg.temperature,
            max_tokens=cfg.max_tokens,
            system_prompt=cfg.system_prompt,
            fingerprint=cfg.fingerprint(),
            history_n=cfg.history_n,
        )
        for k in range(cfg.n_games):
            seed = (cfg.seed_base + k) if cfg.seed_base is not None else None
            print(f"  game {k + 1}/{cfg.n_games} (seed={seed}) ... ", end="", flush=True)
            record = play_game(
                client, cfg.system_prompt, seed=seed, history_n=cfg.history_n,
            )
            game_id = storage.insert_game(
                conn,
                experiment_id=experiment_id,
                seed=seed,
                final_score=record.final_score,
                max_tile=record.max_tile,
                num_moves=record.num_moves,
                reached_2048=record.reached_2048,
                total_prompt_tokens=record.total_prompt_tokens,
                total_completion_tokens=record.total_completion_tokens,
                total_cost_usd=record.total_cost_usd,
                total_latency_ms=record.total_latency_ms,
                ended_reason=record.ended_reason,
            )
            for m in record.moves:
                storage.insert_move(
                    conn,
                    game_id=game_id,
                    move_index=m.move_index,
                    direction=m.direction,
                    illegal=m.illegal,
                    score_after=m.score_after,
                    board_after=m.board_after,
                    latency_ms=m.latency_ms,
                    tool_args=m.tool_args,
                )
            conn.commit()
            print(
                f"score={record.final_score} max_tile={record.max_tile} "
                f"moves={record.num_moves} reason={record.ended_reason}"
            )
    return experiment_id


async def run_experiment_async(
    cfg: ExperimentConfig,
    *,
    db_path=None,
    parallelism: int = 1,
    on_experiment_start: Callable[[int], Awaitable[None]] | None = None,
    on_game_pending: Callable[[int, int, int | None], Awaitable[None]] | None = None,
    on_game_start: OnGameStart | None = None,
    on_move: OnMove | None = None,
    on_game_end: OnGameEnd | None = None,
) -> int:
    """Async runner that drives `cfg.n_games` games concurrently.

    Returns experiment_id once every game has finished (or errored). SQLite
    writes from concurrent games are serialized via an asyncio.Lock — fine
    because writes are tiny and the bottleneck is the LLM call.

    Callbacks (all optional, all awaited):
      - on_experiment_start(experiment_id) once the experiments row exists.
      - on_game_pending(game_index, game_id, seed) once a placeholder row has
        an id (so the API can bind it to the run-state placeholder slot).
      - on_game_start(game_id, seed, board) once Board.new() runs.
      - on_move(game_id, MoveRecord) for every move appended.
      - on_game_end(game_id, GameRecord) once a game finishes (success or
        invalid_tool_call etc).
    """
    client = LLMClient(
        model=cfg.model,
        thinking=cfg.thinking,
        temperature=cfg.temperature,
        max_tokens=cfg.max_tokens,
    )

    write_lock = asyncio.Lock()

    # We hold the connection open for the duration of the run so all games
    # share one transaction context. Writes are serialized through write_lock.
    with storage.connect(db_path) as conn:
        experiment_id = storage.insert_experiment(
            conn,
            name=cfg.name,
            model=cfg.model,
            thinking=cfg.thinking,
            temperature=cfg.temperature,
            max_tokens=cfg.max_tokens,
            system_prompt=cfg.system_prompt,
            fingerprint=cfg.fingerprint(),
            history_n=cfg.history_n,
        )
        conn.commit()

        if on_experiment_start is not None:
            await on_experiment_start(experiment_id)

        # Pre-allocate placeholder rows up front so each game has an id before
        # the LLM call begins — this matters because on_game_start needs to
        # broadcast {game_id, board} *before* any move is applied.
        game_meta: list[tuple[int, int | None]] = []  # [(game_id, seed), ...]
        for k in range(cfg.n_games):
            seed = (cfg.seed_base + k) if cfg.seed_base is not None else None
            gid = storage.insert_game_pending(
                conn, experiment_id=experiment_id, seed=seed
            )
            conn.commit()
            game_meta.append((gid, seed))
            if on_game_pending is not None:
                await on_game_pending(k, gid, seed)

        sem = asyncio.Semaphore(max(1, parallelism))

        async def _run_one(game_index: int) -> None:
            game_id, seed = game_meta[game_index]
            async with sem:
                async def _on_start(board, s):
                    if on_game_start is not None:
                        await on_game_start(game_id, s, board)

                async def _on_move(rec):
                    if on_move is not None:
                        await on_move(game_id, rec)

                try:
                    record = await play_game_async(
                        client,
                        cfg.system_prompt,
                        seed=seed,
                        history_n=cfg.history_n,
                        on_start=_on_start,
                        on_move=_on_move,
                    )
                except asyncio.CancelledError:
                    # Mark as errored in storage so the row isn't left "running".
                    async with write_lock:
                        storage.update_game(
                            conn,
                            game_id=game_id,
                            final_score=0,
                            max_tile=0,
                            num_moves=0,
                            reached_2048=False,
                            total_prompt_tokens=0,
                            total_completion_tokens=0,
                            total_cost_usd=0.0,
                            total_latency_ms=0,
                            ended_reason="cancelled",
                        )
                        conn.commit()
                    raise

                # Persist final state under the lock.
                async with write_lock:
                    storage.update_game(
                        conn,
                        game_id=game_id,
                        final_score=record.final_score,
                        max_tile=record.max_tile,
                        num_moves=record.num_moves,
                        reached_2048=record.reached_2048,
                        total_prompt_tokens=record.total_prompt_tokens,
                        total_completion_tokens=record.total_completion_tokens,
                        total_cost_usd=record.total_cost_usd,
                        total_latency_ms=record.total_latency_ms,
                        ended_reason=record.ended_reason,
                    )
                    for m in record.moves:
                        storage.insert_move(
                            conn,
                            game_id=game_id,
                            move_index=m.move_index,
                            direction=m.direction,
                            illegal=m.illegal,
                            score_after=m.score_after,
                            board_after=m.board_after,
                            latency_ms=m.latency_ms,
                            tool_args=m.tool_args,
                        )
                    conn.commit()

                if on_game_end is not None:
                    await on_game_end(game_id, record)

        await asyncio.gather(*(_run_one(k) for k in range(cfg.n_games)))

    return experiment_id
