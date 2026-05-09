// Typed API helpers for the LLM-vs-2048 benchmark backend.

export type ModelEntry = {
  id: string;
  label: string;
  thinking: boolean;
};

export type ProviderModels = {
  provider: string;
  /** Legacy plain list of LiteLLM ids — kept for backward compat. */
  models: string[];
  /** Richer per-model metadata. May be missing on very old backends. */
  entries?: ModelEntry[];
};

export type LeaderboardRow = {
  name: string;
  model: string;
  thinking_json: string | null;
  history_n: number;
  n_games: number;
  avg_score: number;
  std_score: number;
  avg_max_tile: number;
  std_max_tile: number;
  win_rate: number;
  avg_moves: number;
  total_cost_usd: number;
  fingerprint: string;
  [key: string]: unknown;
};

export type GameSummary = {
  id: number;
  experiment_id: number;
  experiment_name: string;
  model: string;
  seed: number | null;
  final_score: number;
  max_tile: number;
  num_moves: number;
  reached_2048: boolean;
  total_cost_usd: number;
  ended_reason: string | null;
  finished_at: string | null;
};

export type MoveRecord = {
  move_index: number;
  direction: string;
  illegal: boolean;
  score_after: number;
  board_after: number[][];
  latency_ms: number;
  tool_args: unknown;
};

export type GameDetail = {
  game: GameSummary & Record<string, unknown>;
  moves: MoveRecord[];
};

export type ConfigIn = {
  name: string;
  model: string;
  thinking: object | null;
  temperature: number;
  max_tokens: number;
  system_prompt?: string;
  n_games: number;
  seed_base: number | null;
  /** How many prior (assistant_call, tool_result) rounds the LLM sees per
   *  turn. 0 = stateless (fresh prompt every turn, with a brief
   *  illegal-move flag if applicable). >=1 = real agent loop with trimmed
   *  history. Folded into the experiment's fingerprint, so different N
   *  values group separately on the leaderboard. */
  history_n: number;
};

export type RunCreateResponse = {
  run_id: string;
  experiments: { name: string; model: string; n_games: number }[];
};

export type GameState = {
  game_id: number | null;
  seed: number | null;
  status: "pending" | "running" | "completed" | "errored";
  current_board: number[][] | null;
  score: number;
  max_tile: number;
  num_moves: number;
  ended_reason: string | null;
  error: string | null;
};

export type ExperimentState = {
  experiment_id: number;
  name: string;
  model: string;
  thinking?: object | null;
  games: GameState[];
};

export type RunStatus =
  | "pending"
  | "running"
  | "completed"
  | "cancelled"
  | "errored";

export type RunSnapshot = {
  run_id: string;
  status: RunStatus;
  started_at?: string | null;
  ended_at?: string | null;
  experiments: ExperimentState[];
};

export type RunListItem = {
  run_id: string;
  status: RunStatus;
  started_at: string | null;
  ended_at: string | null;
  experiments: { name: string; model: string; n_games: number }[];
};

export type WSEvent =
  | { type: "snapshot"; run_id: string; status: RunStatus; experiments: ExperimentState[] }
  | { type: "game_started"; game_id: number; seed: number | null; board: number[][]; experiment_id?: number }
  | {
      type: "move";
      game_id: number;
      move_index: number;
      direction: string;
      illegal: boolean;
      score_after: number;
      max_tile: number;
      board_after: number[][];
      latency_ms: number;
    }
  | {
      type: "game_ended";
      game_id: number;
      ended_reason: string;
      final_score: number;
      max_tile: number;
      num_moves: number;
    }
  | { type: "run_ended"; run_id: string; status: RunStatus }
  | { type: "error"; message: string };

const API_BASE = "/api";

async function jsonFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    let detail: string;
    try {
      detail = await res.text();
    } catch {
      detail = res.statusText;
    }
    throw new Error(`HTTP ${res.status}: ${detail || res.statusText}`);
  }
  return (await res.json()) as T;
}

export const api = {
  health: () => jsonFetch<{ status: string }>(`${API_BASE}/health`),
  models: () => jsonFetch<ProviderModels[]>(`${API_BASE}/models`),
  leaderboard: () => jsonFetch<LeaderboardRow[]>(`${API_BASE}/leaderboard`),
  games: (limit = 50) =>
    jsonFetch<GameSummary[]>(`${API_BASE}/games?limit=${limit}`),
  game: (gameId: number) =>
    jsonFetch<GameDetail>(`${API_BASE}/games/${gameId}`),
  createRun: (configs: ConfigIn[], parallelism: number) =>
    jsonFetch<RunCreateResponse>(`${API_BASE}/runs`, {
      method: "POST",
      body: JSON.stringify({ configs, parallelism }),
    }),
  listRuns: () => jsonFetch<RunListItem[]>(`${API_BASE}/runs`),
  getRun: (runId: string) =>
    jsonFetch<RunSnapshot>(`${API_BASE}/runs/${runId}`),
  stopRun: (runId: string) =>
    jsonFetch<{ run_id: string; status: string }>(
      `${API_BASE}/runs/${runId}/stop`,
      { method: "POST" }
    ),
};

export function buildWSUrl(runId: string): string {
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${window.location.host}${API_BASE}/runs/${runId}/stream`;
}
