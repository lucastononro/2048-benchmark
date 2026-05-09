# 2048 LLM Benchmark

Pit LLMs against 2048 via tool-calling. Each turn the model sees the 4x4 grid
and must call a `move(direction=...)` tool. Results land in SQLite and are
served by a FastAPI backend with a React frontend.

## Quickstart

```bash
# 1. Install dependencies
uv sync

# 2. Set the provider API key(s) you want to benchmark
export ANTHROPIC_API_KEY=sk-ant-...
export OPENAI_API_KEY=sk-...
export GEMINI_API_KEY=...

# 3. Run the example experiments from the CLI (writes to results/benchmark.db)
uv run benchmark2048 run experiments.example.yaml
```

`uv sync` is enough — `pyproject.toml` declares the `benchmark2048` console
script, plus `litellm`, `fastapi`, `uvicorn`, `pydantic`, `pyyaml`, and
`python-multipart`.

## Run the web app

1. Build the frontend (one-time, requires `pnpm`):

   ```bash
   cd web && pnpm install && pnpm build
   ```

2. Start the server:

   ```bash
   uv run benchmark2048 serve
   ```

3. Open <http://127.0.0.1:8000>.

The single-port deployment serves the API at `/api/*` and the built React
bundle from `web/dist/` at `/`. Frontend routes are SPA-routed (any non-`/api`
URL without a file extension falls back to `index.html`).

### Frontend dev mode

```bash
cd web && pnpm dev
```

Vite proxies `/api` and `/api/.../stream` (websocket) to the backend on
`127.0.0.1:8000`, so run `uv run benchmark2048 serve` in another terminal.

## Provider env vars

`litellm` routes by the `provider/model` prefix. Set the corresponding key:

| Provider prefix | Env var             | Example model                       |
|-----------------|---------------------|-------------------------------------|
| `anthropic/`    | `ANTHROPIC_API_KEY` | `anthropic/claude-opus-4-7`         |
| `openai/`       | `OPENAI_API_KEY`    | `openai/gpt-4o`                     |
| `gemini/`       | `GEMINI_API_KEY`    | `gemini/gemini-2.0-flash`           |
| `xai/`          | `XAI_API_KEY`       | `xai/grok-2-latest`                 |
| `mistral/`      | `MISTRAL_API_KEY`   | `mistral/mistral-large-latest`      |
| `groq/`         | `GROQ_API_KEY`      | `groq/llama-3.3-70b-versatile`      |

For anything else, see the
[LiteLLM provider matrix](https://docs.litellm.ai/docs/providers).

## Configuring experiments

A YAML file lists one or more experiments. Each entry maps onto
`ExperimentConfig`. See [`experiments.example.yaml`](./experiments.example.yaml)
for a working starter. Recognized keys:

| Key             | Default                  | Notes                                            |
|-----------------|--------------------------|--------------------------------------------------|
| `name`          | required                 | Human label, shown in the dashboard.             |
| `model`         | required                 | LiteLLM model string (`provider/name`).          |
| `thinking`      | `null`                   | Provider-specific thinking config (see below).   |
| `temperature`   | `1.0`                    |                                                  |
| `max_tokens`    | `1024`                   | Bump well above the thinking budget.             |
| `system_prompt` | `DEFAULT_SYSTEM_PROMPT`  | Override to test prompt variants.                |
| `n_games`       | `5`                      | Games to play per experiment.                    |
| `seed_base`     | `null`                   | If set, game `k` is seeded with `seed_base + k`. |

### Extended thinking

The `thinking` field is forwarded straight to LiteLLM, so use the shape your
provider expects:

- **Anthropic** (Claude 3.7+ / 4.x):
  `thinking: {type: enabled, budget_tokens: 4000}`
- **Gemini 2.5 thinking models** (LiteLLM pass-through):
  `thinking: {thinking_config: {thinking_budget: 4000}}`
- **OpenAI o-series** (LiteLLM pass-through):
  `thinking: {reasoning_effort: medium}`

When you enable thinking, set `max_tokens` higher than the thinking budget
(e.g. budget 4000 → `max_tokens: 6000`) so there's headroom for the actual
tool call.

### Reproducibility

Setting `seed_base: 0` means game 0 uses seed `0`, game 1 uses seed `1`, etc.
This pins the engine's tile-spawn RNG; the LLM is still nondeterministic
unless `temperature: 0` and the provider supports deterministic decoding.
Leave `seed_base` unset to draw fresh entropy each game.

## How a game runs

Each turn the agent loop:

1. Builds a user message containing the current grid as a 4x4 matrix, the
   score, max tile, move count, and the list of currently legal directions.
2. Calls the model with `tool_choice="required"` and a single `move` tool.
3. Applies the move on the engine.
4. Records the move (direction, illegal flag, score, board snapshot, latency,
   tokens, cost) into SQLite.

The loop ends when one of these `ended_reason` values fires:

- `game_over` — no legal directions remain.
- `max_moves` — `Board.moves_made` hit the cap (default 2000).
- `too_many_illegal` — 5 consecutive illegal moves (model spinning).
- `invalid_tool_call` — model returned a non-`move` tool or a direction
  outside `{up, down, left, right}`.

## Reading the leaderboard

Per `(model, thinking_json)` configuration:

- **score (avg ± std)** — final-score mean and population std dev across
  games. Final score is the engine's standard 2048 score (sum of merged
  values).
- **max tile (avg ± std)** — highest tile reached per game, averaged.
- **win rate** — fraction of games that reached the 2048 tile.
- **avg moves** — mean legal-move count per game.
- **cost USD** — total cost across all games in this configuration.

The Runs view in the React app lists the latest 200 games and lets you
expand any row to inspect its move-by-move trajectory.

## Running tests

```bash
uv run pytest
```

The player tests use a stub `LLMClient` and never touch the network.
