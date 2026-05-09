"""2048 game engine.

Implements the classic 2048 mechanics on a 4x4 grid:
- Tiles slide in the chosen direction.
- Equal adjacent tiles merge once per move into a tile of double value.
- Each legal move spawns one new tile (90% '2', 10% '4') in a random empty cell.

The board exposes helpers used by the benchmarking harness (max_tile,
legal_directions, render_ascii, to_dict). Tests may set ``board.grid`` and
``board.score`` directly to set up specific scenarios — this is intentional and
the engine treats those attributes as plain mutable state.
"""

from __future__ import annotations

import copy
import random
from dataclasses import dataclass, field
from enum import StrEnum

GRID_SIZE = 4
SPAWN_FOUR_PROBABILITY = 0.1  # tile is 4 with 10% chance, otherwise 2


class Direction(StrEnum):
    UP = "up"
    DOWN = "down"
    LEFT = "left"
    RIGHT = "right"


@dataclass
class MoveResult:
    changed: bool  # False = illegal/no-op move
    score_gained: int  # sum of merged-tile values this move
    spawned: tuple[int, int, int] | None  # (row, col, value) of new tile, or None


def _slide_row_left(row: list[int]) -> tuple[list[int], int]:
    """Slide a single row left, performing at most one merge per tile.

    Returns (new_row, score_gained). Algorithm:
        1. Drop zeros (compact non-empty tiles to the left).
        2. Walk left-to-right; when two adjacent tiles are equal, merge them
           into one tile of double value, advance past the merged pair.
        3. Drop zeros again and pad with zeros to length GRID_SIZE.
    Each tile is merged at most once: ``[2, 2, 2, 2] -> [4, 4, 0, 0]``.
    """
    # Step 1: compact non-zero values to the left.
    compacted = [v for v in row if v != 0]

    # Step 2: merge adjacent equal pairs once.
    merged: list[int] = []
    score_gained = 0
    i = 0
    while i < len(compacted):
        if i + 1 < len(compacted) and compacted[i] == compacted[i + 1]:
            new_val = compacted[i] * 2
            merged.append(new_val)
            score_gained += new_val
            i += 2  # skip the partner — it has already been consumed
        else:
            merged.append(compacted[i])
            i += 1

    # Step 3: pad with zeros to grid width.
    merged.extend([0] * (GRID_SIZE - len(merged)))
    return merged, score_gained


@dataclass
class Board:
    grid: list[list[int]] = field(
        default_factory=lambda: [[0] * GRID_SIZE for _ in range(GRID_SIZE)]
    )
    score: int = 0
    moves_made: int = 0  # counts only legal moves
    rng: random.Random = field(default_factory=random.Random)

    # ------------------------------------------------------------------ ctor
    @classmethod
    def new(cls, seed: int | None = None) -> "Board":
        """Create a fresh board and spawn the two initial tiles."""
        board = cls(rng=random.Random(seed))
        board._spawn_tile()
        board._spawn_tile()
        return board

    # --------------------------------------------------------------- public
    def move(self, direction: Direction) -> MoveResult:
        new_grid, score_gained = self._simulate(self.grid, direction)
        if new_grid == self.grid:
            # Illegal / no-op move: do not mutate, do not spawn, do not count.
            return MoveResult(changed=False, score_gained=0, spawned=None)

        self.grid = new_grid
        self.score += score_gained
        self.moves_made += 1
        spawned = self._spawn_tile()
        return MoveResult(changed=True, score_gained=score_gained, spawned=spawned)

    def is_game_over(self) -> bool:
        return len(self.legal_directions()) == 0

    def max_tile(self) -> int:
        return max(v for row in self.grid for v in row)

    def as_matrix(self) -> list[list[int]]:
        """Deep copy of the grid so the caller can't mutate engine state."""
        return [row[:] for row in self.grid]

    def render_ascii(self) -> str:
        """Pretty 4x4 ASCII rendering with right-aligned cells, '.' for empty."""
        # Width based on the largest tile currently on the board (min width 4).
        max_val = max((v for row in self.grid for v in row), default=0)
        cell_width = max(4, len(str(max_val)))
        lines: list[str] = []
        for row in self.grid:
            cells = [
                ("." if v == 0 else str(v)).rjust(cell_width) for v in row
            ]
            lines.append(" ".join(cells))
        return "\n".join(lines)

    def to_dict(self) -> dict:
        """Serializable dict used by the storage layer."""
        return {
            "grid": [row[:] for row in self.grid],
            "score": self.score,
            "moves_made": self.moves_made,
        }

    def legal_directions(self) -> list[Direction]:
        """List of directions whose application would change the board."""
        legal: list[Direction] = []
        for direction in Direction:
            new_grid, _ = self._simulate(self.grid, direction)
            if new_grid != self.grid:
                legal.append(direction)
        return legal

    # -------------------------------------------------------------- helpers
    @staticmethod
    def _simulate(
        grid: list[list[int]], direction: Direction
    ) -> tuple[list[list[int]], int]:
        """Return (new_grid, score_gained) for applying ``direction`` to ``grid``.

        We reduce all four directions to "slide left" by transposing/reversing,
        sliding, then undoing the transform. This guarantees one source of truth
        for the merge rule (``_slide_row_left``).
        """
        working = copy.deepcopy(grid)

        if direction is Direction.LEFT:
            rows = working
            transform_back = lambda rs: rs  # noqa: E731
        elif direction is Direction.RIGHT:
            rows = [list(reversed(r)) for r in working]
            transform_back = lambda rs: [list(reversed(r)) for r in rs]  # noqa: E731
        elif direction is Direction.UP:
            # Transpose: columns become rows, then slide left == slide up.
            rows = [list(col) for col in zip(*working)]
            transform_back = lambda rs: [list(col) for col in zip(*rs)]  # noqa: E731
        elif direction is Direction.DOWN:
            # Transpose then reverse each row so "left" maps to "down".
            transposed = [list(col) for col in zip(*working)]
            rows = [list(reversed(r)) for r in transposed]

            def transform_back(rs: list[list[int]]) -> list[list[int]]:
                un_reversed = [list(reversed(r)) for r in rs]
                return [list(col) for col in zip(*un_reversed)]
        else:  # pragma: no cover — exhaustive over StrEnum
            raise ValueError(f"Unknown direction: {direction!r}")

        new_rows: list[list[int]] = []
        total_gained = 0
        for r in rows:
            slid, gained = _slide_row_left(r)
            new_rows.append(slid)
            total_gained += gained

        new_grid = transform_back(new_rows)
        return new_grid, total_gained

    def _empty_cells(self) -> list[tuple[int, int]]:
        return [
            (r, c)
            for r in range(GRID_SIZE)
            for c in range(GRID_SIZE)
            if self.grid[r][c] == 0
        ]

    def _spawn_tile(self) -> tuple[int, int, int] | None:
        """Spawn a new tile (2 with 90%, 4 with 10%) in a random empty cell."""
        empties = self._empty_cells()
        if not empties:
            return None
        r, c = self.rng.choice(empties)
        value = 4 if self.rng.random() < SPAWN_FOUR_PROBABILITY else 2
        self.grid[r][c] = value
        return (r, c, value)
