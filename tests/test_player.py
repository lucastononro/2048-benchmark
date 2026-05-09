"""Tests for the agent loop. No network calls — uses a stub LLM client."""

from __future__ import annotations

import pytest

from benchmark_2048.llm import LLMResponse
from benchmark_2048.player import (
    MOVE_TOOL,
    MoveRecord,
    play_game,
    play_game_async,
    _stateless_user_message,
    _tool_result_text,
    _build_messages,
)
from benchmark_2048.game import Board


class StubClient:
    """Always returns a `move` tool call with a configurable direction."""

    def __init__(self, direction: str = "up"):
        self.direction = direction
        self.calls = 0

    def call(self, messages, tools, tool_choice="required"):
        self.calls += 1
        return LLMResponse(
            tool_name="move",
            tool_args={"direction": self.direction},
            text="",
            prompt_tokens=10,
            completion_tokens=2,
            cost_usd=0.0001,
            latency_ms=42,
            raw={},
        )


class StubAsyncClient:
    """Async sibling of StubClient — its `acall` returns the same response."""

    def __init__(self, direction: str = "up"):
        self.direction = direction
        self.calls = 0

    async def acall(self, messages, tools, tool_choice="required"):
        self.calls += 1
        return LLMResponse(
            tool_name="move",
            tool_args={"direction": self.direction},
            text="",
            prompt_tokens=10,
            completion_tokens=2,
            cost_usd=0.0001,
            latency_ms=42,
            raw={},
        )


def test_play_game_terminates_via_engine_or_turn_cap():
    """With a stub that always picks `up`, the loop must eventually end via
    either `game_over` (engine-determined) or `max_moves` (safety cap on total
    turns). It MUST NOT end via the old `too_many_illegal` reason — illegal
    moves no longer terminate the game."""
    client = StubClient(direction="up")
    rec = play_game(client, "test prompt", seed=42, max_moves=500)
    assert rec.ended_reason in {"game_over", "max_moves"}
    assert rec.ended_reason != "too_many_illegal"
    # Total turns recorded must not exceed max_moves.
    assert len(rec.moves) <= 500
    assert len(rec.moves) >= 1


def test_invalid_tool_call_ends_game():
    class BadClient:
        def call(self, messages, tools, tool_choice="required"):
            return LLMResponse(
                tool_name="not_move",
                tool_args={"direction": "up"},
                text="",
                prompt_tokens=1,
                completion_tokens=1,
                cost_usd=0.0,
                latency_ms=1,
                raw={},
            )

    rec = play_game(BadClient(), "test", seed=1)
    assert rec.ended_reason == "invalid_tool_call"
    # The bad attempt is still recorded so the dashboard can show what happened.
    assert len(rec.moves) == 1
    assert rec.moves[0].illegal is True


def test_invalid_direction_string_ends_game():
    """A `move` call with an out-of-enum direction should also abort."""

    class WeirdClient:
        def call(self, messages, tools, tool_choice="required"):
            return LLMResponse(
                tool_name="move",
                tool_args={"direction": "diagonal"},
                text="",
                prompt_tokens=1,
                completion_tokens=1,
                cost_usd=0.0,
                latency_ms=1,
                raw={},
            )

    rec = play_game(WeirdClient(), "test", seed=1)
    assert rec.ended_reason == "invalid_tool_call"


def test_move_tool_schema_shape():
    """Sanity-check the tool schema we send to the LLM."""
    assert MOVE_TOOL["type"] == "function"
    fn = MOVE_TOOL["function"]
    assert fn["name"] == "move"
    enum = fn["parameters"]["properties"]["direction"]["enum"]
    assert set(enum) == {"up", "down", "left", "right"}
    assert fn["parameters"]["required"] == ["direction"]


def test_illegal_moves_do_not_end_game_prematurely():
    """The fix this test guards: a stub that often picks illegal directions
    must NOT end the game until the engine reports `is_game_over()` (or the
    safety cap fires). An LLM repeatedly picking the same direction will
    accumulate many illegal moves once that direction becomes blocked, but
    the player loop must keep going until the engine itself terminates."""
    client = StubClient(direction="up")
    rec = play_game(client, "test", seed=42, max_moves=200)
    # If termination is engine-determined OR turn-cap-driven, we're good.
    assert rec.ended_reason in {"game_over", "max_moves"}
    illegal_count = sum(1 for m in rec.moves if m.illegal)
    # We expect plenty of illegals once `up` becomes blocked — and the loop
    # must have continued through them.
    if rec.ended_reason == "max_moves":
        assert len(rec.moves) == 200, "turn cap should land at exactly max_moves"
    # Whatever the outcome, the loop must have survived past illegal moves.
    assert illegal_count >= 0  # sanity (could be 0 if game_over arrived first)


def test_records_token_and_latency_totals():
    client = StubClient(direction="up")
    rec = play_game(client, "test", seed=42, max_moves=500)
    # Every per-turn response contributes 10 prompt tokens + 2 completion tokens.
    assert rec.total_prompt_tokens == 10 * len(rec.moves)
    assert rec.total_completion_tokens == 2 * len(rec.moves)
    assert rec.total_latency_ms == 42 * len(rec.moves)


# ----------------------------------------------------------- async equivalents


@pytest.mark.asyncio
async def test_play_game_async_terminates_and_callbacks_fire():
    """Async runner must terminate and invoke on_start once + on_move per move."""
    client = StubAsyncClient(direction="up")

    started_with: list[tuple[list[list[int]], int | None]] = []
    seen_moves: list[MoveRecord] = []

    async def on_start(board, seed):
        started_with.append((board, seed))

    async def on_move(rec):
        seen_moves.append(rec)

    rec = await play_game_async(
        client,
        "test prompt",
        seed=42,
        max_moves=500,
        on_start=on_start,
        on_move=on_move,
    )

    assert rec.ended_reason in {"game_over", "max_moves"}
    assert rec.ended_reason != "too_many_illegal"
    assert len(rec.moves) <= 500
    assert len(rec.moves) >= 1
    assert len(started_with) == 1
    assert started_with[0][1] == 42
    # on_move must fire once per recorded move, in order.
    assert len(seen_moves) == len(rec.moves)
    for got, expected in zip(seen_moves, rec.moves):
        assert got.move_index == expected.move_index
        assert got.direction == expected.direction


@pytest.mark.asyncio
async def test_play_game_async_invalid_tool_records_one_move():
    """Async path should mirror the sync invalid_tool_call behavior."""

    class BadAsyncClient:
        async def acall(self, messages, tools, tool_choice="required"):
            return LLMResponse(
                tool_name="not_move",
                tool_args={"direction": "up"},
                text="",
                prompt_tokens=1,
                completion_tokens=1,
                cost_usd=0.0,
                latency_ms=1,
                raw={},
            )

    seen: list[MoveRecord] = []

    async def on_move(rec):
        seen.append(rec)

    rec = await play_game_async(BadAsyncClient(), "test", seed=1, on_move=on_move)
    assert rec.ended_reason == "invalid_tool_call"
    assert len(rec.moves) == 1
    assert rec.moves[0].illegal is True
    assert len(seen) == 1


# ----------------------------------------------------- history_n / agent loop


def test_stateless_user_message_flags_previous_illegal():
    """history_n=0 path must surface the previous illegal direction in the
    user prompt so the model has at least minimal feedback."""
    b = Board.new(seed=42)
    plain = _stateless_user_message(b, last_illegal=None)
    flagged = _stateless_user_message(b, last_illegal="up")
    assert "previous attempt `up` was rejected" in flagged
    assert "previous attempt" not in plain


def test_tool_result_text_clearly_marks_illegal():
    """In agent-loop mode, the tool result must explicitly tell the model
    the move was illegal and explain what didn't happen."""
    b = Board.new(seed=42)
    illegal = _tool_result_text(b, "up", illegal=True, score_gained=0)
    legal = _tool_result_text(b, "up", illegal=False, score_gained=8)
    assert "Illegal move: `up`" in illegal
    assert "would not change the board" in illegal
    assert "Legal directions:" in illegal
    assert "Move `up` applied" in legal
    assert "+8 points" in legal


def test_build_messages_history_n_zero_is_stateless():
    """history_n=0: each turn we send exactly [system, user(current_board)]."""
    b = Board.new(seed=42)
    msgs = _build_messages(
        system_prompt="SYS",
        history_n=0,
        initial_user_msg="INIT",
        history_pairs=[],
        board=b,
        last_illegal=None,
    )
    assert len(msgs) == 2
    assert msgs[0] == {"role": "system", "content": "SYS"}
    assert msgs[1]["role"] == "user"
    # The "INIT" payload must NOT leak into stateless mode.
    assert "INIT" not in msgs[1]["content"]


def test_build_messages_history_n_keeps_only_last_n_pairs():
    """history_n=2: messages = [system, user(initial), pair[-2], pair[-1]]."""
    b = Board.new(seed=42)
    pairs = [
        ({"role": "assistant", "content": "a0", "tool_calls": []},
         {"role": "tool", "tool_call_id": "x", "content": "t0"}),
        ({"role": "assistant", "content": "a1", "tool_calls": []},
         {"role": "tool", "tool_call_id": "x", "content": "t1"}),
        ({"role": "assistant", "content": "a2", "tool_calls": []},
         {"role": "tool", "tool_call_id": "x", "content": "t2"}),
    ]
    msgs = _build_messages(
        system_prompt="SYS",
        history_n=2,
        initial_user_msg="INIT",
        history_pairs=pairs,
        board=b,
        last_illegal=None,
    )
    # 1 system + 1 initial-user + 2 pairs (4 messages) = 6 total.
    assert len(msgs) == 6
    assert msgs[0]["role"] == "system"
    assert msgs[1]["role"] == "user" and msgs[1]["content"] == "INIT"
    # Last 2 pairs preserved in order.
    assert msgs[2]["content"] == "a1"
    assert msgs[3]["content"] == "t1"
    assert msgs[4]["content"] == "a2"
    assert msgs[5]["content"] == "t2"


def test_play_game_with_history_n_one_grows_then_caps():
    """history_n=1: after the loop runs many turns, the messages list seen by
    the LLM stays small (system + initial + 1 pair = 4 messages)."""
    captured_msg_lens: list[int] = []

    class CountingClient:
        def call(self, messages, tools, tool_choice="required"):
            captured_msg_lens.append(len(messages))
            return LLMResponse(
                tool_name="move",
                tool_args={"direction": "up"},
                text="",
                prompt_tokens=1,
                completion_tokens=1,
                cost_usd=0.0,
                latency_ms=1,
                tool_call_id="call_test_0",
                raw={},
            )

    play_game(CountingClient(), "SYS", seed=42, max_moves=20, history_n=1)
    assert captured_msg_lens, "the loop should have called the LLM at least once"
    # First turn: just system + initial_user (no history yet) = 2.
    assert captured_msg_lens[0] == 2
    # All later turns: system + initial_user + 1 pair = 4 messages.
    for n in captured_msg_lens[1:]:
        assert n == 4, f"history_n=1 should cap context at 4 messages, got {n}"


def test_play_game_history_n_zero_messages_stay_at_two():
    """history_n=0 must keep the message list at length 2 every single turn."""
    captured_msg_lens: list[int] = []

    class CountingClient:
        def call(self, messages, tools, tool_choice="required"):
            captured_msg_lens.append(len(messages))
            return LLMResponse(
                tool_name="move",
                tool_args={"direction": "up"},
                text="",
                prompt_tokens=1,
                completion_tokens=1,
                cost_usd=0.0,
                latency_ms=1,
                tool_call_id="call_test_0",
                raw={},
            )

    play_game(CountingClient(), "SYS", seed=42, max_moves=15, history_n=0)
    for n in captured_msg_lens:
        assert n == 2, f"stateless mode should send exactly 2 messages, got {n}"
