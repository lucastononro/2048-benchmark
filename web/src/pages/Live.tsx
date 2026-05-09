import { useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import { api } from "../api";
import { Button } from "../components/Button";
import { GameCard } from "../components/GameCard";
import { StatusBadge } from "../components/StatusBadge";
import { Spinner, BouncingDots } from "../components/Spinner";
import { Toast } from "../components/Toast";
import { useRunStream } from "../ws";
import { formatMoney } from "../lib/format";

export default function Live() {
  const { runId } = useParams<{ runId: string }>();
  const { snapshot, connected, error } = useRunStream(runId);
  const [stopError, setStopError] = useState<string | null>(null);
  const [stopping, setStopping] = useState(false);
  const [streamWarningDismissed, setStreamWarningDismissed] = useState<string | null>(
    null
  );

  const stats = useMemo(() => {
    if (!snapshot) {
      return { running: 0, completed: 0, queued: 0, errored: 0, totalCost: 0 };
    }
    let running = 0;
    let completed = 0;
    let queued = 0;
    let errored = 0;
    let totalCost = 0;
    for (const exp of snapshot.experiments) {
      for (const g of exp.games) {
        if (g.status === "running") running++;
        else if (g.status === "completed") completed++;
        else if (g.status === "errored") errored++;
        else queued++;
        const cost = (g as Record<string, unknown>).total_cost_usd;
        if (typeof cost === "number" && Number.isFinite(cost)) totalCost += cost;
      }
    }
    return { running, completed, queued, errored, totalCost };
  }, [snapshot]);

  if (!runId) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-6">
        <p className="text-slate-700">No run id supplied.</p>
      </div>
    );
  }

  const handleStop = async () => {
    if (!runId) return;
    setStopping(true);
    setStopError(null);
    try {
      await api.stopRun(runId);
    } catch (e: unknown) {
      setStopError(e instanceof Error ? e.message : String(e));
    } finally {
      setStopping(false);
    }
  };

  const totalGames = snapshot
    ? snapshot.experiments.reduce((acc, e) => acc + e.games.length, 0)
    : 0;
  const hasAnyBoard = snapshot
    ? snapshot.experiments.some((e) => e.games.some((g) => g.current_board !== null))
    : false;
  const stoppable =
    snapshot && !["completed", "cancelled", "errored"].includes(snapshot.status);

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <header className="mb-6 flex flex-wrap items-start justify-between gap-4 rounded-xl border border-slate-200 bg-white/80 p-5 shadow-soft backdrop-blur-sm">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-bold tracking-tight text-slate-900">Run</h1>
            <code className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-700">
              {runId}
            </code>
            {snapshot && <StatusBadge status={snapshot.status} />}
            <span
              className={`inline-flex items-center gap-1 text-xs font-medium ${
                connected ? "text-emerald-600" : "text-amber-600"
              }`}
              title={connected ? "WebSocket connected" : "WebSocket disconnected"}
            >
              <span
                aria-hidden="true"
                className={`inline-block h-1.5 w-1.5 rounded-full ${
                  connected ? "bg-emerald-500 animate-pulse" : "bg-amber-500"
                }`}
              />
              {connected ? "live" : "offline"}
            </span>
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {totalGames} game{totalGames === 1 ? "" : "s"} planned
          </div>
        </div>
        <Button
          variant="danger"
          onClick={handleStop}
          disabled={stopping || !stoppable}
          leftIcon={
            stopping ? <Spinner size={14} className="text-white" /> : <span>■</span>
          }
        >
          {stopping ? "Stopping…" : "Stop"}
        </Button>
      </header>

      {snapshot && (
        <div className="mb-6 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-slate-200 bg-white/80 px-4 py-3 text-sm text-slate-700 shadow-soft backdrop-blur-sm">
          <Pill color="amber">{stats.running} running</Pill>
          <Pill color="emerald">{stats.completed} completed</Pill>
          <Pill color="slate">{stats.queued} queued</Pill>
          {stats.errored > 0 && <Pill color="rose">{stats.errored} errored</Pill>}
          <span className="ml-auto text-xs text-slate-500">
            total cost:{" "}
            <span className="font-mono tabular-nums text-slate-900">
              {formatMoney(stats.totalCost, 4)}
            </span>
          </span>
        </div>
      )}

      {error && error !== streamWarningDismissed && (
        <Toast
          variant="warning"
          message={`Stream warning: ${error}`}
          onDismiss={() => setStreamWarningDismissed(error)}
          className="mb-3"
        />
      )}
      {stopError && (
        <Toast
          variant="error"
          message={`Stop failed: ${stopError}`}
          onDismiss={() => setStopError(null)}
          className="mb-3"
        />
      )}

      {!snapshot && !error && (
        <div className="flex items-center gap-2 text-sm text-slate-500">
          <Spinner size={14} />
          Connecting and loading run state…
        </div>
      )}

      {snapshot && totalGames === 0 && (
        <EmptyWaiting message="Waiting for the first game to start…" />
      )}
      {snapshot && totalGames > 0 && !hasAnyBoard && (
        <EmptyWaiting message="Waiting for the first move…" />
      )}

      {snapshot && hasAnyBoard && (
        <div className="space-y-10">
          {snapshot.experiments.map((exp) => (
            <section key={exp.experiment_id ?? exp.name}>
              <header className="sticky top-[57px] z-10 -mx-4 mb-4 border-b border-slate-200/70 bg-gradient-to-b from-white/95 to-white/70 px-4 py-3 backdrop-blur-md sm:-mx-6 sm:px-6">
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <h2 className="text-base font-bold tracking-tight text-slate-900">
                    {exp.name}
                  </h2>
                  <span className="font-mono text-xs text-slate-500">{exp.model}</span>
                  {exp.thinking && (
                    <code className="rounded bg-amber-100 px-2 py-0.5 font-mono text-[10px] text-amber-900">
                      🧠 {JSON.stringify(exp.thinking)}
                    </code>
                  )}
                </div>
              </header>
              <div
                className="grid gap-4"
                style={{ gridTemplateColumns: "repeat(auto-fit, minmax(290px, 1fr))" }}
              >
                {exp.games.map((g, i) => (
                  <GameCard key={g.game_id ?? `${exp.experiment_id}-${i}`} game={g} />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

function Pill({
  children,
  color,
}: {
  children: React.ReactNode;
  color: "emerald" | "slate" | "amber" | "rose";
}) {
  const styles = {
    emerald: "bg-emerald-100 text-emerald-900 ring-emerald-200",
    slate: "bg-slate-100 text-slate-700 ring-slate-200",
    amber: "bg-amber-100 text-amber-900 ring-amber-200",
    rose: "bg-rose-100 text-rose-900 ring-rose-200",
  } as const;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset ${styles[color]}`}
    >
      {children}
    </span>
  );
}

function EmptyWaiting({ message }: { message: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-slate-300 bg-white/70 py-16 text-center text-slate-600 shadow-soft">
      <BouncingDots />
      <div className="text-sm">{message}</div>
    </div>
  );
}
