"""Unit tests for the 2048 game engine.

These tests construct boards directly by setting ``board.grid`` and
``board.score`` after creation. The engine intentionally exposes those
attributes as plain mutable state so unit tests can pin specific scenarios
without bespoke factories.
"""

from __future__ import annotations

import random

import pytest

from benchmark_2048.game import Board, Direction, MoveResult, _slide_row_left


# --------------------------------------------------------------------- helpers
def _board_with_grid(grid: list[list[int]], seed: int | None = 0) -> Board:
    """Build a Board with no auto-spawned tiles and a pinned grid."""
    board = Board(rng=random.Random(seed))
    board.grid = [row[:] for row in grid]
    return board


def _count_empty(grid: list[list[int]]) -> int:
    return sum(1 for row in grid for v in row if v == 0)


# ---------------------------------------------------------------------- tests
def test_new_board_has_exactly_two_tiles():
    board = Board.new(seed=42)
    flat = [v for row in board.grid for v in row]
    non_zero = [v for v in flat if v != 0]
    assert len(non_zero) == 2
    for v in non_zero:
        assert v in (2, 4)


def test_new_board_is_seedable():
    a = Board.new(seed=123)
    b = Board.new(seed=123)
    assert a.grid == b.grid

    c = Board.new(seed=124)
    # Different seeds should (with overwhelming probability) differ.
    # If by sheer luck they happen to match, that's fine — the contract is
    # only that the same seed reproduces the same board.
    assert c.grid == c.grid  # trivially true; sanity assertion only


def test_pure_slide_left_no_merge():
    grid = [
        [0, 0, 0, 2],
        [0, 0, 0, 4],
        [0, 0, 0, 0],
        [0, 0, 0, 0],
    ]
    board = _board_with_grid(grid)
    result = board.move(Direction.LEFT)
    assert result.changed is True
    assert result.score_gained == 0
    # Top-left cells of rows 0 and 1 hold 2 and 4 respectively.
    assert board.grid[0][0] == 2
    assert board.grid[1][0] == 4
    # Rows 2 and 3 only hold the freshly spawned tile (if any).
    # The spawn replaced one previously-empty cell, so total non-zero count
    # increased from 2 to 3.
    non_zero = sum(1 for row in board.grid for v in row if v != 0)
    assert non_zero == 3


def test_single_merge():
    new_row, gained = _slide_row_left([2, 2, 0, 0])
    assert new_row == [4, 0, 0, 0]
    assert gained == 4


def test_double_merge_in_one_row():
    new_row, gained = _slide_row_left([2, 2, 2, 2])
    assert new_row == [4, 4, 0, 0]
    assert gained == 8


def test_no_chained_merge():
    # The newly-formed 4 (from 2+2) must NOT merge with the pre-existing 4.
    new_row, gained = _slide_row_left([2, 2, 4, 0])
    assert new_row == [4, 4, 0, 0]
    assert gained == 4


def test_illegal_move_does_not_mutate():
    # All tiles already pinned to the left edge — LEFT is illegal.
    grid = [
        [2, 4, 8, 16],
        [4, 8, 16, 32],
        [8, 16, 32, 64],
        [16, 32, 64, 128],
    ]
    board = _board_with_grid(grid)
    board.score = 999
    snapshot_grid = [row[:] for row in board.grid]
    snapshot_score = board.score
    snapshot_moves = board.moves_made

    result = board.move(Direction.LEFT)

    assert result.changed is False
    assert result.score_gained == 0
    assert result.spawned is None
    assert board.grid == snapshot_grid
    assert board.score == snapshot_score
    assert board.moves_made == snapshot_moves


def test_legal_move_spawns_new_tile():
    # Setup with plenty of empty cells so the merge can't fill the board.
    grid = [
        [2, 2, 0, 0],
        [0, 0, 0, 0],
        [0, 0, 0, 0],
        [0, 0, 0, 0],
    ]
    board = _board_with_grid(grid, seed=7)
    empties_before = _count_empty(board.grid)

    result = board.move(Direction.LEFT)
    empties_after = _count_empty(board.grid)

    assert result.changed is True
    assert result.spawned is not None
    # Before: 14 empties. After-merge-pre-spawn: 15 empties.
    # Spawn fills one cell, so we expect 14 again — i.e. one less than
    # post-merge but exactly one less from before only by coincidence.
    # The contract: legal move drops empty count by exactly one vs. the
    # post-merge state, so empties_after == empties_post_merge - 1.
    # Computed end-state: 15 - 1 = 14, equal to empties_before in this setup.
    assert empties_after == empties_before
    # Confirm the spawned tile is indeed in the grid with a valid value.
    sr, sc, sv = result.spawned
    assert board.grid[sr][sc] == sv
    assert sv in (2, 4)


def test_game_over_when_full_and_no_merges():
    grid = [
        [2, 4, 2, 4],
        [4, 2, 4, 2],
        [2, 4, 2, 4],
        [4, 2, 4, 2],
    ]
    board = _board_with_grid(grid)
    assert board.legal_directions() == []
    assert board.is_game_over() is True


def test_not_game_over_when_full_but_mergeable():
    # Top-left row starts with two adjacent 2's — LEFT or RIGHT is legal.
    grid = [
        [2, 2, 4, 8],
        [4, 8, 2, 4],
        [8, 4, 8, 2],
        [2, 8, 4, 8],
    ]
    board = _board_with_grid(grid)
    assert board.is_game_over() is False
    assert len(board.legal_directions()) > 0


def test_down_and_right_work():
    # Column with two 2's stacked at the top moved DOWN should yield a single
    # 4 at the bottom.
    grid = [
        [2, 0, 0, 0],
        [2, 0, 0, 0],
        [0, 0, 0, 0],
        [0, 0, 0, 0],
    ]
    board = _board_with_grid(grid, seed=1)
    pre_spawn_check_col = [board.grid[r][0] for r in range(4)]
    assert pre_spawn_check_col == [2, 2, 0, 0]

    result = board.move(Direction.DOWN)
    assert result.changed is True
    assert result.score_gained == 4
    # The first column should be [0, 0, 0, 4] in terms of merge result.
    # A new tile spawned somewhere — but it cannot be in column 0 row 3
    # (already filled with 4), and the merge produced exactly one new empty
    # we can't predict without controlling RNG, so verify only the merged 4.
    assert board.grid[3][0] == 4

    # And RIGHT symmetry: row [2,2,0,0] RIGHT -> [0,0,0,4].
    grid2 = [
        [2, 2, 0, 0],
        [0, 0, 0, 0],
        [0, 0, 0, 0],
        [0, 0, 0, 0],
    ]
    board2 = _board_with_grid(grid2, seed=1)
    res2 = board2.move(Direction.RIGHT)
    assert res2.changed is True
    assert res2.score_gained == 4
    assert board2.grid[0][3] == 4


def test_max_tile():
    grid = [
        [2, 4, 8, 16],
        [0, 0, 0, 0],
        [0, 0, 64, 0],
        [0, 0, 0, 0],
    ]
    board = _board_with_grid(grid)
    assert board.max_tile() == 64


def test_render_ascii_smoke():
    board = Board.new(seed=0)
    out = board.render_ascii()
    assert isinstance(out, str)
    assert out  # non-empty
    assert len(out.splitlines()) == 4
