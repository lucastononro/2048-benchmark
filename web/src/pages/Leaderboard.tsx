import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  api,
  type GameDetail,
  type GameSummary,
  type LeaderboardRow,
} from "../api";
import { Board } from "../components/Board";
import { Button } from "../components/Button";
import { Spinner } from "../components/Spinner";
import { Toast } from "../components/Toast";
import { formatMoney, formatNumber } from "../lib/format";

type SortKey =
  | "name"
  | "model"
  | "history_n"
  | "n_games"
  | "avg_score"
  | "avg_max_tile"
  | "win_rate"
  | "avg_moves"
  | "total_cost_usd";

type SortState = { key: SortKey; dir: "asc" | "desc" };

const COLUMN_TOOLTIPS: Record<SortKey | "thinking", string> = {
  name: "Experiment name as configured at submission time.",
  model: "Provider/model identifier used for the experiment.",
  thinking: "Extended-thinking / reasoning configuration (if any).",
  history_n:
    "Conversation-history rounds the LLM saw per turn. 0 = stateless prompt; N≥1 = real agent loop with the last N (assistant call + tool result) pairs in context.",
  n_games: "Number of completed games included in the aggregate.",
  avg_score:
    "Mean final 2048 score across the experiment's games (± standard deviation).",
  avg_max_tile: "Mean of each game's largest tile reached (± standard deviation).",
  win_rate: "Fraction of games that produced at least one 2048 tile.",
  avg_moves: "Mean number of moves the model played per game.",
  total_cost_usd: "Sum of API cost across all games in this experiment.",
};

const RANK_MEDALS = ["🥇", "🥈", "🥉"];

function truncate(s: string | null, n: number): string {
  if (!s) return "—";
  return s.length <= n ? s : s.slice(0, n - 1) + "…";
}

export default function Leaderboard() {
  const navigate = useNavigate();
  const [rows, setRows] = useState<LeaderboardRow[] | null>(null);
  const [rowsError, setRowsError] = useState<string | null>(null);
  const [games, setGames] = useState<GameSummary[] | null>(null);
  const [gamesError, setGamesError] = useState<string | null>(null);
  const [sort, setSort] = useState<SortState>({ key: "avg_score", dir: "desc" });
  const [openGameId, setOpenGameId] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .leaderboard()
      .then((r) => !cancelled && setRows(r))
      .catch(
        (e: unknown) =>
          !cancelled && setRowsError(e instanceof Error ? e.message : String(e))
      );
    api
      .games(50)
      .then((g) => !cancelled && setGames(g))
      .catch(
        (e: unknown) =>
          !cancelled && setGamesError(e instanceof Error ? e.message : String(e))
      );
    return () => {
      cancelled = true;
    };
  }, []);

  const sorted = useMemo(() => {
    if (!rows) return null;
    const copy = [...rows];
    copy.sort((a, b) => {
      const av = a[sort.key];
      const bv = b[sort.key];
      if (typeof av === "number" && typeof bv === "number") {
        return sort.dir === "asc" ? av - bv : bv - av;
      }
      const as = String(av ?? "");
      const bs = String(bv ?? "");
      return sort.dir === "asc" ? as.localeCompare(bs) : bs.localeCompare(as);
    });
    return copy;
  }, [rows, sort]);

  const toggleSort = (key: SortKey) => {
    setSort((s) =>
      s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: "desc" }
    );
  };

  const headerCell = (
    label: string,
    key: SortKey,
    align: "left" | "right" = "left"
  ) => (
    <th
      className={`cursor-pointer select-none px-3 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500 transition-colors hover:text-slate-900 ${
        align === "right" ? "text-right" : "text-left"
      }`}
      onClick={() => toggleSort(key)}
      title={COLUMN_TOOLTIPS[key]}
    >
      <span className="inline-flex items-center gap-1">
        {label}
        {sort.key === key && (
          <span className="text-[9px] text-amber-600">
            {sort.dir === "asc" ? "▲" : "▼"}
          </span>
        )}
      </span>
    </th>
  );

  const showRanks = sort.key === "avg_score" && sort.dir === "desc";

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 sm:py-10">
      <header className="mb-6">
        <h1 className="text-3xl font-bold tracking-tight text-slate-900">
          Leaderboard
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Aggregate results across all completed experiments.
        </p>
      </header>

      {rowsError && (
        <Toast
          variant="error"
          message={`Failed to load leaderboard: ${rowsError}`}
          onDismiss={() => setRowsError(null)}
          className="mb-4"
        />
      )}

      {!sorted && !rowsError && (
        <div className="flex items-center gap-2 py-4 text-sm text-slate-500">
          <Spinner size={14} /> Loading leaderboard…
        </div>
      )}

      {sorted && sorted.length === 0 && !rowsError && (
        <div className="mb-8 flex flex-col items-center justify-center gap-4 rounded-xl border border-dashed border-slate-300 bg-white/70 py-16 text-center shadow-soft">
          <div className="text-sm text-slate-600">
            No results yet. Run a few benchmarks to populate the leaderboard.
          </div>
          <Button variant="primary" onClick={() => navigate("/")}>
            ← Configure a run
          </Button>
        </div>
      )}

      {sorted && sorted.length > 0 && (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white/80 shadow-soft backdrop-blur-sm">
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm tabular-nums">
              <thead className="bg-slate-50/80">
                <tr>
                  {showRanks && (
                    <th className="w-10 px-3 py-2.5 text-left text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      #
                    </th>
                  )}
                  {headerCell("Name", "name")}
                  {headerCell("Model", "model")}
                  <th
                    className="px-3 py-2.5 text-left text-[11px] font-semibold uppercase tracking-wider text-slate-500"
                    title={COLUMN_TOOLTIPS.thinking}
                  >
                    Thinking
                  </th>
                  {headerCell("History (N)", "history_n", "right")}
                  {headerCell("Games", "n_games", "right")}
                  {headerCell("Score (avg ± std)", "avg_score", "right")}
                  {headerCell("Max tile (avg ± std)", "avg_max_tile", "right")}
                  {headerCell("Win %", "win_rate", "right")}
                  {headerCell("Avg moves", "avg_moves", "right")}
                  {headerCell("Cost (USD)", "total_cost_usd", "right")}
                </tr>
              </thead>
              <tbody>
                {sorted.map((row, idx) => {
                  const medal = RANK_MEDALS[idx];
                  return (
                    <tr
                      key={`${row.fingerprint}-${row.name}`}
                      className={[
                        "border-t border-slate-100 transition-colors hover:bg-amber-50/40",
                        idx % 2 === 1 ? "bg-slate-50/40" : "",
                      ].join(" ")}
                    >
                      {showRanks && (
                        <td className="px-3 py-2.5 font-semibold text-slate-700">
                          {medal ?? <span className="text-slate-400">{idx + 1}</span>}
                        </td>
                      )}
                      <td className="px-3 py-2.5 font-semibold text-slate-900">
                        {row.name}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-xs text-slate-600">
                        {row.model}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11px] text-slate-500">
                        {truncate(row.thinking_json, 32)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-slate-700">
                        {row.history_n === 0 ? (
                          <span className="text-slate-400">stateless</span>
                        ) : (
                          formatNumber(row.history_n)
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right text-slate-700">
                        {formatNumber(row.n_games)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-slate-900">
                        <span className="font-semibold">
                          {formatNumber(row.avg_score, 0)}
                        </span>
                        <span className="text-slate-400"> ± {formatNumber(row.std_score, 0)}</span>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-slate-900">
                        <span className="font-semibold">
                          {formatNumber(row.avg_max_tile, 0)}
                        </span>
                        <span className="text-slate-400">
                          {" "}
                          ± {formatNumber(row.std_max_tile, 0)}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-slate-900">
                        {formatNumber((row.win_rate ?? 0) * 100, 1)}%
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-slate-700">
                        {formatNumber(row.avg_moves, 1)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-slate-700">
                        {formatMoney(row.total_cost_usd)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <header className="mt-12 mb-4">
        <h2 className="text-xl font-bold tracking-tight text-slate-900">
          Recent games
        </h2>
        <p className="mt-1 text-xs text-slate-500">
          Click any row to inspect the game's trajectory.
        </p>
      </header>

      {gamesError && (
        <Toast
          variant="error"
          message={`Failed to load recent games: ${gamesError}`}
          onDismiss={() => setGamesError(null)}
          className="mb-4"
        />
      )}

      {!games && !gamesError && (
        <div className="flex items-center gap-2 py-4 text-sm text-slate-500">
          <Spinner size={14} /> Loading games…
        </div>
      )}

      {games && games.length > 0 && (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white/80 shadow-soft backdrop-blur-sm">
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm tabular-nums">
              <thead className="bg-slate-50/80">
                <tr>
                  <th className="px-3 py-2.5 text-left text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    ID
                  </th>
                  <th className="px-3 py-2.5 text-left text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Experiment
                  </th>
                  <th className="px-3 py-2.5 text-left text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Model
                  </th>
                  <th className="px-3 py-2.5 text-right text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Seed
                  </th>
                  <th className="px-3 py-2.5 text-right text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Score
                  </th>
                  <th className="px-3 py-2.5 text-right text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Max tile
                  </th>
                  <th className="px-3 py-2.5 text-right text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Moves
                  </th>
                  <th className="px-3 py-2.5 text-left text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Ended
                  </th>
                  <th className="px-3 py-2.5 text-right text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Cost
                  </th>
                </tr>
              </thead>
              <tbody>
                {games.map((g, idx) => (
                  <tr
                    key={g.id}
                    className={[
                      "cursor-pointer border-t border-slate-100 transition-colors hover:bg-amber-50/40",
                      idx % 2 === 1 ? "bg-slate-50/40" : "",
                    ].join(" ")}
                    onClick={() => setOpenGameId(g.id)}
                  >
                    <td className="px-3 py-2.5 font-mono text-xs text-slate-500">
                      #{g.id}
                    </td>
                    <td className="px-3 py-2.5 font-medium text-slate-800">
                      {g.experiment_name}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-xs text-slate-600">
                      {g.model}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-slate-600">
                      {g.seed ?? "—"}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono font-semibold text-slate-900">
                      {formatNumber(g.final_score)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-slate-900">
                      {formatNumber(g.max_tile)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-slate-700">
                      {formatNumber(g.num_moves)}
                    </td>
                    <td className="px-3 py-2.5 text-xs text-slate-500">
                      {g.ended_reason ?? "—"}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-slate-700">
                      {formatMoney(g.total_cost_usd)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {games && games.length === 0 && !gamesError && (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white/70 py-8 text-center text-sm text-slate-500 shadow-soft">
          No games yet.
        </div>
      )}

      {openGameId != null && (
        <GameTrajectoryModal gameId={openGameId} onClose={() => setOpenGameId(null)} />
      )}
    </div>
  );
}

type ModalProps = { gameId: number; onClose: () => void };

function GameTrajectoryModal({ gameId, onClose }: ModalProps) {
  const [detail, setDetail] = useState<GameDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setDetail(null);
    setError(null);
    api
      .game(gameId)
      .then((d) => !cancelled && setDetail(d))
      .catch(
        (e: unknown) => !cancelled && setError(e instanceof Error ? e.message : String(e))
      );
    return () => {
      cancelled = true;
    };
  }, [gameId]);

  const frames = useMemo(() => {
    if (!detail) return [];
    const moves = detail.moves;
    if (moves.length === 0) return [];
    const target = 20;
    if (moves.length <= target) return moves;
    const stride = moves.length / target;
    const out: typeof moves = [];
    for (let i = 0; i < target; i++) {
      out.push(moves[Math.min(moves.length - 1, Math.floor(i * stride))]);
    }
    if (out[out.length - 1] !== moves[moves.length - 1])
      out.push(moves[moves.length - 1]);
    return out;
  }, [detail]);

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="max-h-[90vh] w-full max-w-5xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-lg font-bold tracking-tight text-slate-900">
            Game #{gameId}
          </h3>
          <Button size="sm" variant="secondary" onClick={onClose}>
            Close
          </Button>
        </div>
        {error && <Toast variant="error" message={error} onDismiss={() => setError(null)} />}
        {!detail && !error && (
          <div className="flex items-center gap-2 text-sm text-slate-500">
            <Spinner size={14} /> Loading game trajectory…
          </div>
        )}
        {detail && (
          <>
            <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Field label="Model" value={detail.game.model} />
              <Field label="Seed" value={detail.game.seed ?? "—"} />
              <Field
                label="Final score"
                value={formatNumber(detail.game.final_score)}
              />
              <Field label="Max tile" value={formatNumber(detail.game.max_tile)} />
              <Field label="Moves" value={formatNumber(detail.game.num_moves)} />
              <Field
                label="Reached 2048"
                value={detail.game.reached_2048 ? "yes" : "no"}
              />
              <Field label="Ended" value={detail.game.ended_reason ?? "—"} />
              <Field label="Cost" value={formatMoney(detail.game.total_cost_usd)} />
            </div>
            <div
              className="grid gap-4"
              style={{ gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))" }}
            >
              {frames.map((m, idx) => (
                <div
                  key={idx}
                  className="rounded-lg border border-slate-200 bg-slate-50/70 p-2"
                >
                  <div className="mb-1 text-[11px] text-slate-500">
                    move {m.move_index} · {m.direction}
                    {m.illegal ? " (illegal)" : ""}
                  </div>
                  <Board grid={m.board_after} size={170} />
                  <div className="mt-1 text-[11px] text-slate-500">
                    score {formatNumber(m.score_after)}
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function Field({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-lg border border-slate-100 bg-slate-50/60 p-2">
      <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
        {label}
      </div>
      <div className="mt-0.5 truncate font-mono text-sm text-slate-900">{value}</div>
    </div>
  );
}
