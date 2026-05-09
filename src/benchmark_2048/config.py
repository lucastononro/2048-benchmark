from dataclasses import dataclass, field
import hashlib
import json

DEFAULT_SYSTEM_PROMPT = """You are an expert 2048 player. The game is played on a 4x4 grid.

Goal
- Phase 1: build the 2048 tile by merging matching tiles. This is the classic win condition.
- Phase 2 (after 2048): keep playing. Your real objective is to maximise both the highest-value tile on the board (4096, 8192, ...) and your total score. Reaching 2048 does NOT end the game; the engine keeps the game going as long as a legal move exists.

Mechanics
- Each turn you choose a single direction: up, down, left, or right.
- All tiles slide in that direction simultaneously, as far as they can go.
- When two adjacent tiles of equal value collide during a slide, they merge into one tile of double the value (e.g. 8 + 8 -> 16). The merged value is added to your score.
- Each tile may merge AT MOST ONCE per move. Example: a row [2, 2, 2, 2] moved LEFT becomes [4, 4, 0, 0], NOT [8, 0, 0, 0].
- After every legal move, exactly one new tile spawns in a random empty cell -- value 2 (90% probability) or 4 (10%).

Legal vs illegal moves
- A move is legal if it changes the board (something slid or something merged).
- A move is illegal if the board would be unchanged. An illegal move does nothing: no merge, no spawn, no score change. You will simply be asked again. Avoid illegal moves -- they are wasted LLM calls.
- Each turn you will be told exactly which directions are currently legal. Always pick from that set.

Game over (the only termination)
- The game ends ONLY when no direction would change the board -- i.e., the board is full AND no two horizontally or vertically adjacent tiles share a value. This is decided by the engine. You cannot end the game early or forfeit. Reaching 2048, 4096, etc. does not end the game.

Strategy hints
- Anchor your highest tile in a corner and never move it out of that corner.
- Build a monotonic chain along the edge containing your highest tile so merges cascade naturally.
- Prefer moves that preserve a well-formed corner. Avoid moves that scramble the row or column holding your largest tile.
- Don't let the board fill up with mismatched small tiles -- keep empty cells available so you have room to manoeuvre.

Each turn you'll receive: the 4x4 grid as a matrix (0 = empty), the current score, the highest tile so far, the move count, and the list of legal directions. Call the `move` tool with one direction."""


@dataclass(frozen=True)
class ExperimentConfig:
    name: str
    model: str
    thinking: dict | None = None
    temperature: float = 1.0
    max_tokens: int = 1024
    system_prompt: str = DEFAULT_SYSTEM_PROMPT
    n_games: int = 5
    seed_base: int | None = None
    # How many prior (assistant_call, tool_result) rounds to keep in the chat
    # history each turn. 0 = stateless: build a fresh user prompt with the
    # current board every turn (no agent memory). >=1 = real agent loop:
    # accumulate assistant + tool messages and trim to the last N rounds.
    # Different history_n values count as different experiments (folded into
    # the fingerprint).
    history_n: int = 0

    def fingerprint(self) -> str:
        payload = {
            "model": self.model,
            "thinking": self.thinking,
            "temperature": self.temperature,
            "max_tokens": self.max_tokens,
            "system_prompt": self.system_prompt,
            "history_n": self.history_n,
        }
        blob = json.dumps(payload, sort_keys=True, default=str)
        return hashlib.sha256(blob.encode()).hexdigest()[:16]
