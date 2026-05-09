"""Agent loop: drive a single 2048 game with an LLM via tool-calling.

One game = many turns. Each turn we render the board state, force the model to
emit a `move(direction=...)` tool call, apply that move on the engine, and
record the outcome.

Two prompting modes, controlled by `history_n`:

  * `history_n == 0` (stateless): each turn we send a fresh
    `[system, user(current_board)]` prompt. The user message includes a brief
    "your previous move was illegal" notice when applicable, so the model has
    SOME feedback — but no continuity across turns.
  * `history_n >= 1` (real agent loop): we maintain a growing chat:
    `[system, user(initial_board), assistant(call), tool(result), assistant(call), tool(result), ...]`
    and trim the assistant/tool pairs to the most recent `history_n` rounds
    each turn. The tool result tells the model exactly what happened
    (legal/illegal, board after, legal directions, score gained, game-over flag).

Termination policy: the game ends ONLY when the engine reports `is_game_over()`
(deterministic — no legal direction would change the board). `max_moves` is a
safety cap on total turns (legal + illegal) that healthy play won't hit. A
malformed tool call is the only other exit and represents a broken LLM.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from typing import Awaitable, Callable

from .game import Board, Direction
from .llm import LLMClient


MOVE_TOOL = {
    "type": "function",
    "function": {
        "name": "move",
        "description": "Slide all tiles in the given direction.",
        "parameters": {
            "type": "object",
            "properties": {
                "direction": {
                    "type": "string",
                    "enum": ["up", "down", "left", "right"],
                    "description": "Which way to slide all tiles.",
                }
            },
            "required": ["direction"],
            "additionalProperties": False,
        },
    },
}

VALID_DIRECTIONS = {"up", "down", "left", "right"}


@dataclass
class MoveRecord:
    move_index: int
    direction: str          # what the LLM said (may not be a real Direction if it hallucinated)
    illegal: bool           # didn't change the board
    score_after: int
    board_after: list[list[int]]
    latency_ms: int
    tool_args: dict | None
    prompt_tokens: int
    completion_tokens: int
    cost_usd: float


@dataclass
class GameRecord:
    seed: int | None
    final_score: int
    max_tile: int
    num_moves: int          # legal moves only (matches Board.moves_made)
    reached_2048: bool
    total_prompt_tokens: int
    total_completion_tokens: int
    total_cost_usd: float
    total_latency_ms: int
    ended_reason: str       # "game_over" | "max_moves" | "invalid_tool_call"
    moves: list[MoveRecord] = field(default_factory=list)


# Async callback aliases used by the websocket-streaming runner.
OnStart = Callable[[list[list[int]], "int | None"], Awaitable[None]]
OnMove = Callable[["MoveRecord"], Awaitable[None]]


# ---------------------------------------------------------------- prompting helpers


def _format_grid(grid: list[list[int]]) -> str:
    """Render the grid as a Python-literal-looking 4x4 matrix."""
    rows = [
        "[" + ", ".join(f"{v:>4}" if v else f"{0:>4}" for v in row).strip() + "]"
        for row in grid
    ]
    if not rows:
        return "[]"
    if len(rows) == 1:
        return "[" + rows[0] + "]"
    body = ",\n ".join(rows)
    return "[" + body + "]"


def _board_summary(board: Board) -> str:
    legal = [d.value for d in board.legal_directions()]
    return (
        "Board (4x4 matrix, 0 = empty):\n"
        f"{_format_grid(board.grid)}\n"
        f"Score: {board.score}\n"
        f"Max tile: {board.max_tile()}\n"
        f"Moves so far: {board.moves_made}\n"
        f"Legal directions: {legal}"
    )


def _initial_user_message(board: Board) -> str:
    return (
        "We're starting a new 2048 game. Here is the initial state.\n\n"
        + _board_summary(board)
        + "\n\nMake your first move with the `move` tool."
    )


def _stateless_user_message(board: Board, last_illegal: str | None) -> str:
    """Per-turn fresh prompt used when history_n == 0."""
    msg = "Current state:\n\n" + _board_summary(board) + "\n\nPick your next move."
    if last_illegal is not None:
        msg = (
            f"NOTE: your previous attempt `{last_illegal}` was rejected as "
            f"illegal -- it would not change the board, so no tiles moved, no "
            f"merge happened, and no new tile spawned. Pick a different "
            f"direction from the legal set this time.\n\n"
            + msg
        )
    return msg


def _tool_result_text(board: Board, direction: str, illegal: bool, score_gained: int) -> str:
    """Tool-result message used in agent-loop mode (history_n >= 1)."""
    if illegal:
        return (
            f"Illegal move: `{direction}` would not change the board. "
            f"No tiles slid or merged. Score and turn count unchanged. "
            f"Pick a direction from the legal list below.\n\n"
            + _board_summary(board)
        )
    over_note = (
        "\n\nGame over: no direction would change the board." if board.is_game_over() else ""
    )
    return (
        f"Move `{direction}` applied. +{score_gained} points.\n\n"
        + _board_summary(board)
        + over_note
    )


def _build_assistant_msg(resp) -> dict:
    """Reconstruct the assistant message with its tool call, for replay in history."""
    return {
        "role": "assistant",
        "content": resp.text or "",
        "tool_calls": [{
            "id": resp.tool_call_id or "call_local_0",
            "type": "function",
            "function": {
                "name": resp.tool_name or "move",
                "arguments": json.dumps(resp.tool_args or {}),
            },
        }],
    }


def _build_tool_msg(tool_call_id: str | None, content: str) -> dict:
    return {
        "role": "tool",
        "tool_call_id": tool_call_id or "call_local_0",
        "name": "move",
        "content": content,
    }


def _build_messages(
    *,
    system_prompt: str,
    history_n: int,
    initial_user_msg: str,
    history_pairs: list[tuple[dict, dict]],
    board: Board,
    last_illegal: str | None,
) -> list[dict]:
    """Assemble the message list to send to the LLM for the current turn."""
    if history_n <= 0:
        # Stateless: fresh per-turn user message.
        return [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": _stateless_user_message(board, last_illegal)},
        ]
    # Agent loop: system + initial user + last N (assistant, tool) pairs.
    messages: list[dict] = [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": initial_user_msg},
    ]
    for asst, tool in history_pairs[-history_n:]:
        messages.append(asst)
        messages.append(tool)
    return messages


# -------------------------------------------------------------- sync agent loop


def play_game(
    client: LLMClient,
    system_prompt: str,
    seed: int | None = None,
    max_moves: int = 5000,
    history_n: int = 0,
) -> GameRecord:
    """Play one game with `client` driving the agent.

    See module docstring for `history_n` semantics. Termination is
    engine-determined; illegal moves do NOT end the game.
    """
    board = Board.new(seed=seed)

    moves: list[MoveRecord] = []
    total_prompt_tokens = 0
    total_completion_tokens = 0
    total_cost_usd = 0.0
    total_latency_ms = 0
    ended_reason: str | None = None
    move_index = 0

    history_pairs: list[tuple[dict, dict]] = []
    initial_user_msg = _initial_user_message(board)
    last_illegal: str | None = None

    while True:
        if board.is_game_over():
            ended_reason = "game_over"
            break
        if move_index >= max_moves:
            ended_reason = "max_moves"
            break

        messages = _build_messages(
            system_prompt=system_prompt,
            history_n=history_n,
            initial_user_msg=initial_user_msg,
            history_pairs=history_pairs,
            board=board,
            last_illegal=last_illegal,
        )

        resp = client.call(messages, tools=[MOVE_TOOL], tool_choice="required")

        total_prompt_tokens += resp.prompt_tokens or 0
        total_completion_tokens += resp.completion_tokens or 0
        total_cost_usd += resp.cost_usd or 0.0
        total_latency_ms += resp.latency_ms or 0

        tool_args = resp.tool_args if isinstance(resp.tool_args, dict) else None
        direction_str = (tool_args or {}).get("direction") if tool_args else None

        if resp.tool_name != "move" or not isinstance(direction_str, str) \
                or direction_str not in VALID_DIRECTIONS:
            moves.append(MoveRecord(
                move_index=move_index,
                direction=str(direction_str) if direction_str is not None else "",
                illegal=True,
                score_after=board.score,
                board_after=board.as_matrix(),
                latency_ms=resp.latency_ms or 0,
                tool_args=tool_args,
                prompt_tokens=resp.prompt_tokens or 0,
                completion_tokens=resp.completion_tokens or 0,
                cost_usd=resp.cost_usd or 0.0,
            ))
            ended_reason = "invalid_tool_call"
            break

        # Apply the move on the engine. Illegal moves are recorded but do
        # not end the game -- the engine alone decides termination.
        score_before = board.score
        result = board.move(Direction(direction_str))
        score_gained = board.score - score_before

        # Update agent-loop history (no-op if history_n == 0 since unused).
        if history_n > 0:
            asst_msg = _build_assistant_msg(resp)
            tool_msg = _build_tool_msg(
                resp.tool_call_id,
                _tool_result_text(
                    board, direction_str,
                    illegal=not result.changed,
                    score_gained=score_gained,
                ),
            )
            history_pairs.append((asst_msg, tool_msg))

        # Stateless-mode flag for the next user message.
        last_illegal = direction_str if not result.changed else None

        moves.append(MoveRecord(
            move_index=move_index,
            direction=direction_str,
            illegal=not result.changed,
            score_after=board.score,
            board_after=board.as_matrix(),
            latency_ms=resp.latency_ms or 0,
            tool_args=tool_args,
            prompt_tokens=resp.prompt_tokens or 0,
            completion_tokens=resp.completion_tokens or 0,
            cost_usd=resp.cost_usd or 0.0,
        ))
        move_index += 1

    assert ended_reason is not None
    max_tile = board.max_tile()
    return GameRecord(
        seed=seed,
        final_score=board.score,
        max_tile=max_tile,
        num_moves=board.moves_made,
        reached_2048=max_tile >= 2048,
        total_prompt_tokens=total_prompt_tokens,
        total_completion_tokens=total_completion_tokens,
        total_cost_usd=total_cost_usd,
        total_latency_ms=total_latency_ms,
        ended_reason=ended_reason,
        moves=moves,
    )


# ------------------------------------------------------------- async agent loop


async def play_game_async(
    client: LLMClient,
    system_prompt: str,
    seed: int | None = None,
    max_moves: int = 5000,
    history_n: int = 0,
    on_start: OnStart | None = None,
    on_move: OnMove | None = None,
) -> GameRecord:
    """Async equivalent of `play_game` -- same termination + history semantics.

    Uses `client.acall(...)` so multiple games can be driven concurrently. Two
    optional async callbacks let the runner stream progress to a websocket:
      - `on_start(board, seed)` fires once after the initial board is created.
      - `on_move(record)` fires after every appended `MoveRecord`.
    """
    board = Board.new(seed=seed)

    if on_start is not None:
        await on_start(board.as_matrix(), seed)

    moves: list[MoveRecord] = []
    total_prompt_tokens = 0
    total_completion_tokens = 0
    total_cost_usd = 0.0
    total_latency_ms = 0
    ended_reason: str | None = None
    move_index = 0

    history_pairs: list[tuple[dict, dict]] = []
    initial_user_msg = _initial_user_message(board)
    last_illegal: str | None = None

    while True:
        if board.is_game_over():
            ended_reason = "game_over"
            break
        if move_index >= max_moves:
            ended_reason = "max_moves"
            break

        messages = _build_messages(
            system_prompt=system_prompt,
            history_n=history_n,
            initial_user_msg=initial_user_msg,
            history_pairs=history_pairs,
            board=board,
            last_illegal=last_illegal,
        )

        resp = await client.acall(messages, tools=[MOVE_TOOL], tool_choice="required")

        total_prompt_tokens += resp.prompt_tokens or 0
        total_completion_tokens += resp.completion_tokens or 0
        total_cost_usd += resp.cost_usd or 0.0
        total_latency_ms += resp.latency_ms or 0

        tool_args = resp.tool_args if isinstance(resp.tool_args, dict) else None
        direction_str = (tool_args or {}).get("direction") if tool_args else None

        if resp.tool_name != "move" or not isinstance(direction_str, str) \
                or direction_str not in VALID_DIRECTIONS:
            bad = MoveRecord(
                move_index=move_index,
                direction=str(direction_str) if direction_str is not None else "",
                illegal=True,
                score_after=board.score,
                board_after=board.as_matrix(),
                latency_ms=resp.latency_ms or 0,
                tool_args=tool_args,
                prompt_tokens=resp.prompt_tokens or 0,
                completion_tokens=resp.completion_tokens or 0,
                cost_usd=resp.cost_usd or 0.0,
            )
            moves.append(bad)
            if on_move is not None:
                await on_move(bad)
            ended_reason = "invalid_tool_call"
            break

        # Illegal moves do not end the game -- the engine alone decides.
        score_before = board.score
        result = board.move(Direction(direction_str))
        score_gained = board.score - score_before

        if history_n > 0:
            asst_msg = _build_assistant_msg(resp)
            tool_msg = _build_tool_msg(
                resp.tool_call_id,
                _tool_result_text(
                    board, direction_str,
                    illegal=not result.changed,
                    score_gained=score_gained,
                ),
            )
            history_pairs.append((asst_msg, tool_msg))

        last_illegal = direction_str if not result.changed else None

        rec = MoveRecord(
            move_index=move_index,
            direction=direction_str,
            illegal=not result.changed,
            score_after=board.score,
            board_after=board.as_matrix(),
            latency_ms=resp.latency_ms or 0,
            tool_args=tool_args,
            prompt_tokens=resp.prompt_tokens or 0,
            completion_tokens=resp.completion_tokens or 0,
            cost_usd=resp.cost_usd or 0.0,
        )
        moves.append(rec)
        if on_move is not None:
            await on_move(rec)
        move_index += 1

    assert ended_reason is not None
    max_tile = board.max_tile()
    return GameRecord(
        seed=seed,
        final_score=board.score,
        max_tile=max_tile,
        num_moves=board.moves_made,
        reached_2048=max_tile >= 2048,
        total_prompt_tokens=total_prompt_tokens,
        total_completion_tokens=total_completion_tokens,
        total_cost_usd=total_cost_usd,
        total_latency_ms=total_latency_ms,
        ended_reason=ended_reason,
        moves=moves,
    )
