import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, type ConfigIn, type ProviderModels } from "../api";
import {
  ExperimentCard,
  defaultThinkingForModel,
  TOOLTIPS,
  type ExperimentDraft,
} from "../components/ExperimentCard";
import { Button } from "../components/Button";
import { Spinner } from "../components/Spinner";
import { Toast } from "../components/Toast";

const STORAGE_KEY = "llm2048.configure.v2";

type StoredForm = {
  drafts: ExperimentDraft[];
  parallelism: number;
};

function makeDraft(partial: Partial<ExperimentDraft> = {}): ExperimentDraft {
  const model = partial.model ?? "anthropic/claude-haiku-4-5-20251001";
  return {
    name: "experiment",
    model,
    temperature: 1.0,
    max_tokens: 1024,
    n_games: 5,
    seed_base: null,
    history_n: 0,
    thinking: null,
    thinkingEnabled: false,
    thinkingText: JSON.stringify(defaultThinkingForModel(model), null, 2),
    systemPromptOpen: false,
    system_prompt: "",
    advancedOpen: false,
    ...partial,
  };
}

type Preset = {
  label: string;
  build: () => ExperimentDraft[];
};

const PRESETS: Preset[] = [
  {
    label: "🚀 Cheap warmup (Haiku)",
    build: () => [
      makeDraft({
        name: "claude-haiku-4-5 (warmup)",
        model: "anthropic/claude-haiku-4-5-20251001",
        n_games: 2,
      }),
    ],
  },
  {
    label: "🧠 With thinking (Opus 4.7)",
    build: () => [
      makeDraft({
        name: "opus-4.7 + thinking",
        model: "anthropic/claude-opus-4-7",
        n_games: 3,
        thinkingEnabled: true,
        thinkingText: JSON.stringify(
          { type: "enabled", budget_tokens: 4000 },
          null,
          2
        ),
      }),
    ],
  },
  {
    label: "🤝 Compare 3 providers",
    build: () => [
      makeDraft({
        name: "anthropic-haiku",
        model: "anthropic/claude-haiku-4-5-20251001",
        n_games: 3,
      }),
      makeDraft({
        name: "openai-gpt5-mini",
        model: "openai/gpt-5-mini-2025-08-07",
        n_games: 3,
      }),
      makeDraft({
        name: "google-gemini",
        model: "gemini/gemini-2.5-flash",
        n_games: 3,
      }),
    ],
  },
];

function loadStored(): StoredForm | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredForm;
    if (!parsed.drafts || !Array.isArray(parsed.drafts)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function draftToConfig(d: ExperimentDraft): ConfigIn {
  let thinking: object | null = null;
  if (d.thinkingEnabled) {
    try {
      thinking = JSON.parse(d.thinkingText);
    } catch {
      thinking = null;
    }
  }
  return {
    name: d.name,
    model: d.model,
    thinking,
    temperature: d.temperature,
    max_tokens: d.max_tokens,
    system_prompt:
      d.system_prompt && d.system_prompt.trim() !== "" ? d.system_prompt : undefined,
    n_games: d.n_games,
    seed_base: d.seed_base,
    history_n: d.history_n ?? 0,
  };
}

export default function Configure() {
  const navigate = useNavigate();
  const [providers, setProviders] = useState<ProviderModels[]>([]);
  const [providersError, setProvidersError] = useState<string | null>(null);
  const [providersLoading, setProvidersLoading] = useState(true);

  const initial = useMemo<StoredForm>(() => {
    const stored = loadStored();
    if (stored) return stored;
    return {
      drafts: [
        makeDraft({
          name: "claude-haiku-4-5 (warmup)",
          model: "anthropic/claude-haiku-4-5-20251001",
          n_games: 2,
        }),
      ],
      parallelism: 5,
    };
  }, []);

  const [drafts, setDrafts] = useState<ExperimentDraft[]>(initial.drafts);
  const [parallelism, setParallelism] = useState<number>(initial.parallelism);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .models()
      .then((p) => {
        if (cancelled) return;
        setProviders(p);
        setProvidersLoading(false);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setProvidersError(e instanceof Error ? e.message : String(e));
        setProvidersLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    try {
      const data: StoredForm = { drafts, parallelism };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch {
      // localStorage may be unavailable
    }
  }, [drafts, parallelism]);

  const updateDraft = (i: number, next: ExperimentDraft) => {
    setDrafts((arr) => arr.map((d, idx) => (idx === i ? next : d)));
  };
  const removeDraft = (i: number) => {
    setDrafts((arr) => arr.filter((_, idx) => idx !== i));
  };
  const addDraft = () =>
    setDrafts((arr) => [...arr, makeDraft({ name: `experiment-${arr.length + 1}` })]);
  const applyPreset = (build: () => ExperimentDraft[]) =>
    setDrafts((arr) => [...arr, ...build()]);

  const totalGames = useMemo(
    () => drafts.reduce((sum, d) => sum + (d.n_games || 0), 0),
    [drafts]
  );
  const heavyRun = totalGames > 10;
  const canSubmit =
    !submitting && drafts.length > 0 && totalGames > 0 && !providersLoading;

  const handleSubmit = async () => {
    setSubmitting(true);
    setSubmitError(null);
    try {
      const configs = drafts.map(draftToConfig);
      const res = await api.createRun(configs, parallelism);
      navigate(`/runs/${res.run_id}`);
    } catch (e: unknown) {
      setSubmitError(e instanceof Error ? e.message : String(e));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6 sm:py-10">
      <header className="mb-8">
        <h1 className="text-3xl font-bold tracking-tight text-slate-900">
          Configure benchmark
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Pick the models, set the budget, watch them play.
        </p>
      </header>

      {providersError && (
        <Toast
          variant="warning"
          message={`Could not load model list: ${providersError}. You can still type any model name via "Custom…".`}
          onDismiss={() => setProvidersError(null)}
          className="mb-4"
        />
      )}
      {providersLoading && (
        <div className="mb-4">
          <Spinner label="Loading available models…" />
        </div>
      )}

      <section className="mb-6">
        <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
          Quick presets
        </div>
        <div className="flex flex-wrap gap-2">
          {PRESETS.map((p) => (
            <button
              key={p.label}
              type="button"
              onClick={() => applyPreset(p.build)}
              className="rounded-full border border-slate-200 bg-white/80 px-3.5 py-1.5 text-xs font-medium text-slate-700 shadow-sm backdrop-blur-sm transition-all hover:-translate-y-px hover:border-amber-300 hover:bg-amber-50 hover:text-amber-900 hover:shadow"
            >
              {p.label}
            </button>
          ))}
        </div>
      </section>

      <section className="space-y-4">
        {drafts.map((d, i) => (
          <ExperimentCard
            key={i}
            draft={d}
            providers={providers}
            onChange={(next) => updateDraft(i, next)}
            onRemove={() => removeDraft(i)}
          />
        ))}
        {drafts.length === 0 && (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white/60 p-8 text-center text-sm text-slate-500">
            No experiments yet. Pick a preset above or add one below.
          </div>
        )}
      </section>

      <button
        type="button"
        onClick={addDraft}
        className="mt-4 flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-slate-300 bg-white/40 py-3 text-sm font-medium text-slate-600 transition-all hover:border-amber-400 hover:bg-amber-50/60 hover:text-amber-800"
      >
        <span aria-hidden="true" className="text-base leading-none">+</span>
        Add another experiment
      </button>

      <section className="mt-10 rounded-xl border border-slate-200 bg-white/80 p-5 shadow-soft backdrop-blur-sm">
        <div className="flex flex-wrap items-end gap-6">
          <label className="flex flex-col">
            <span className="mb-1.5 inline-flex items-center text-xs font-semibold uppercase tracking-wider text-slate-500">
              Parallelism
              <span
                title={TOOLTIPS.parallelism}
                className="ml-1 inline-flex h-3.5 w-3.5 cursor-help items-center justify-center rounded-full bg-slate-200 text-[9px] font-bold text-slate-600"
              >
                ?
              </span>
            </span>
            <input
              type="number"
              min={1}
              max={32}
              value={parallelism}
              onChange={(e) => setParallelism(Math.max(1, Number(e.target.value) || 1))}
              className="h-9 w-24 rounded-lg border border-slate-200 bg-white px-3 text-sm tabular-nums text-slate-800 focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-200"
            />
          </label>

          <div className="ml-auto text-right text-sm text-slate-600">
            <div>
              Will play{" "}
              <span className="font-mono text-base font-bold tabular-nums text-slate-900">
                {totalGames}
              </span>{" "}
              game{totalGames === 1 ? "" : "s"}
            </div>
            <div className="text-xs text-slate-500">
              across {drafts.length} experiment{drafts.length === 1 ? "" : "s"}
            </div>
          </div>
        </div>

        <Button
          variant="primary"
          size="lg"
          block
          disabled={!canSubmit}
          onClick={handleSubmit}
          className="mt-5"
          leftIcon={
            submitting ? (
              <Spinner size={14} className="text-white" />
            ) : (
              <span aria-hidden="true">▶</span>
            )
          }
        >
          {submitting ? "Starting…" : "Start benchmark"}
        </Button>
      </section>

      {heavyRun && (
        <Toast
          variant="warning"
          message={`This run will play ${totalGames} games and may use significant API quota / spend. Each game can take a few minutes depending on the model.`}
          className="mt-3"
        />
      )}

      {submitError && (
        <Toast
          variant="error"
          message={submitError}
          onDismiss={() => setSubmitError(null)}
          className="mt-3"
        />
      )}
    </div>
  );
}
