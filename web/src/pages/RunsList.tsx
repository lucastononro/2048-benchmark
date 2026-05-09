import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, type RunListItem } from "../api";
import { Button } from "../components/Button";
import { StatusBadge } from "../components/StatusBadge";
import { Spinner } from "../components/Spinner";
import { Toast } from "../components/Toast";
import { formatRelative } from "../lib/format";

export default function RunsList() {
  const navigate = useNavigate();
  const [runs, setRuns] = useState<RunListItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = () =>
      api
        .listRuns()
        .then((r) => !cancelled && setRuns(r))
        .catch(
          (e: unknown) =>
            !cancelled && setError(e instanceof Error ? e.message : String(e))
        );
    load();
    const t = setInterval(load, 5000);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, []);

  const sorted = useMemo(() => {
    if (!runs) return null;
    const copy = [...runs];
    copy.sort((a, b) => {
      const at = a.started_at ? Date.parse(a.started_at) : 0;
      const bt = b.started_at ? Date.parse(b.started_at) : 0;
      return bt - at;
    });
    return copy;
  }, [runs]);

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6 sm:py-10">
      <header className="mb-6">
        <h1 className="text-3xl font-bold tracking-tight text-slate-900">Runs</h1>
        <p className="mt-1 text-sm text-slate-600">
          Every benchmark you've kicked off, newest first.
        </p>
      </header>

      {error && (
        <Toast
          variant="error"
          message={error}
          onDismiss={() => setError(null)}
          className="mb-4"
        />
      )}

      {!runs && !error && (
        <div className="flex items-center gap-2 py-6 text-sm text-slate-500">
          <Spinner size={14} /> Loading runs…
        </div>
      )}

      {sorted && sorted.length === 0 && (
        <div className="flex flex-col items-center justify-center gap-4 rounded-xl border border-dashed border-slate-300 bg-white/70 py-16 text-center shadow-soft">
          <div className="text-sm text-slate-600">
            No runs yet — define some experiments and start your first benchmark.
          </div>
          <Button variant="primary" onClick={() => navigate("/")}>
            ← Configure your first run
          </Button>
        </div>
      )}

      {sorted && sorted.length > 0 && (
        <div className="space-y-3">
          {sorted.map((r) => {
            const totalGames = r.experiments.reduce(
              (acc, e) => acc + e.n_games,
              0
            );
            return (
              <Link
                key={r.run_id}
                to={`/runs/${r.run_id}`}
                className="group block rounded-xl border border-slate-200 bg-white/80 p-4 shadow-soft backdrop-blur-sm transition-all hover:-translate-y-0.5 hover:border-amber-300 hover:shadow-lift"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="truncate text-base font-semibold tracking-tight text-slate-900">
                        {r.experiments[0]?.name ?? "Run"}
                        {r.experiments.length > 1 && (
                          <span className="ml-1 text-sm font-normal text-slate-500">
                            +{r.experiments.length - 1} more
                          </span>
                        )}
                      </h2>
                      <code
                        className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[10px] text-slate-600"
                        title={r.run_id}
                      >
                        {r.run_id.slice(0, 8)}
                      </code>
                      <StatusBadge status={r.status} />
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                      <span title={r.started_at ?? undefined}>
                        started {formatRelative(r.started_at)}
                      </span>
                      {r.ended_at && (
                        <span title={r.ended_at}>
                          · ended {formatRelative(r.ended_at)}
                        </span>
                      )}
                      <span>·</span>
                      <span className="tabular-nums">
                        {totalGames} game{totalGames === 1 ? "" : "s"}
                      </span>
                      <span>·</span>
                      <span className="tabular-nums">
                        {r.experiments.length} experiment
                        {r.experiments.length === 1 ? "" : "s"}
                      </span>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {r.experiments.slice(0, 4).map((e) => (
                        <span
                          key={e.name}
                          className="inline-flex items-center gap-1 rounded-md bg-slate-50 px-2 py-0.5 text-[11px] text-slate-700 ring-1 ring-inset ring-slate-200"
                        >
                          <span className="font-medium">{e.name}</span>
                          <span className="text-slate-400">·</span>
                          <span className="font-mono text-[10px] text-slate-500">
                            {e.model}
                          </span>
                        </span>
                      ))}
                      {r.experiments.length > 4 && (
                        <span className="inline-flex items-center rounded-md bg-slate-50 px-2 py-0.5 text-[11px] text-slate-500 ring-1 ring-inset ring-slate-200">
                          +{r.experiments.length - 4} more
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="self-center text-amber-600 opacity-0 transition-opacity group-hover:opacity-100">
                    <span aria-hidden="true">→</span>
                  </div>
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
