import { useState } from "react";
import type { ConfigIn, ProviderModels } from "../api";
import { ModelPicker, modelSupportsThinking } from "./ModelPicker";
import { Button } from "./Button";

export type ExperimentDraft = ConfigIn & {
  thinkingEnabled: boolean;
  thinkingText: string;
  systemPromptOpen: boolean;
  advancedOpen?: boolean;
};

export function defaultThinkingForModel(model: string): object {
  const m = model.toLowerCase();
  if (m.includes("claude")) return { type: "enabled", budget_tokens: 4000 };
  if (m.startsWith("o") || m.includes("gpt-5") || m.includes("o4") || m.includes("o3") || m.includes("o1"))
    return { reasoning_effort: "medium" };
  if (m.includes("gemini")) return { thinking_config: { thinking_budget: 4000 } };
  return { type: "enabled", budget_tokens: 4000 };
}

type Props = {
  draft: ExperimentDraft;
  providers: ProviderModels[];
  onChange: (next: ExperimentDraft) => void;
  onRemove: () => void;
};

const TOOLTIPS = {
  thinking:
    "Enables the model's extended-thinking / reasoning mode. Shape varies per provider — JSON below.",
  seed_base:
    "Random seed for the first game. Subsequent games increment from this. Leave empty for random.",
  system_prompt:
    "Optional override for the system prompt. Leave empty to use the benchmark default.",
  parallelism: "Maximum number of games to run concurrently across all experiments.",
  history_n:
    "Conversation history rounds the LLM sees per turn. 0 = stateless (each turn is a fresh prompt with the current board, plus a brief 'last move was illegal' note if applicable). N≥1 = real agent loop: keep the last N (assistant call + tool result) pairs in context. Different N values count as separate experiments on the leaderboard.",
} as const;

function HelpDot({ tip }: { tip: string }) {
  return (
    <span
      title={tip}
      className="ml-1 inline-flex h-3.5 w-3.5 cursor-help items-center justify-center rounded-full bg-slate-200 text-[9px] font-bold text-slate-600"
      aria-label={tip}
    >
      ?
    </span>
  );
}

const inputCls =
  "h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-800 " +
  "placeholder:text-slate-400 focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-200 " +
  "tabular-nums";

export function ExperimentCard({ draft, providers, onChange, onRemove }: Props) {
  const [thinkingError, setThinkingError] = useState<string | null>(null);

  const update = <K extends keyof ExperimentDraft>(key: K, value: ExperimentDraft[K]) => {
    onChange({ ...draft, [key]: value });
  };

  const handleModelChange = (modelId: string, supportsThinking: boolean) => {
    const next: ExperimentDraft = { ...draft, model: modelId };
    if (next.thinkingEnabled) {
      next.thinkingText = JSON.stringify(defaultThinkingForModel(modelId), null, 2);
    }
    // If new model can't think, force the toggle off.
    if (!supportsThinking) {
      next.thinkingEnabled = false;
    }
    onChange(next);
  };

  const toggleThinking = (enabled: boolean) => {
    if (enabled) {
      const text = JSON.stringify(defaultThinkingForModel(draft.model), null, 2);
      onChange({ ...draft, thinkingEnabled: true, thinkingText: text });
    } else {
      onChange({ ...draft, thinkingEnabled: false });
    }
    setThinkingError(null);
  };

  const handleThinkingTextChange = (text: string) => {
    try {
      JSON.parse(text);
      setThinkingError(null);
    } catch (e) {
      setThinkingError(e instanceof Error ? e.message : "invalid JSON");
    }
    update("thinkingText", text);
  };

  const advancedOpen = draft.advancedOpen ?? false;
  const supportsThinking = modelSupportsThinking(providers, draft.model);

  return (
    <div className="group rounded-xl border border-slate-200 bg-white/80 p-5 shadow-soft backdrop-blur-sm transition-all duration-200 hover:-translate-y-0.5 hover:border-slate-300 hover:shadow-lift">
      <div className="mb-4 flex items-center justify-between gap-3">
        <input
          type="text"
          value={draft.name}
          onChange={(e) => update("name", e.target.value)}
          placeholder="experiment name"
          className="w-full rounded-lg border border-transparent bg-transparent px-2 py-1 text-base font-semibold tracking-tight text-slate-900 focus:border-slate-200 focus:bg-white focus:outline-none focus:ring-2 focus:ring-amber-200"
        />
        <button
          type="button"
          onClick={onRemove}
          aria-label="Remove experiment"
          className="shrink-0 rounded-lg border border-transparent px-2 py-1 text-xs font-medium text-slate-500 transition-colors hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700"
        >
          Remove
        </button>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
        <div className="sm:col-span-2">
          <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-500">
            Model
          </label>
          <ModelPicker
            value={draft.model}
            onChange={handleModelChange}
            providers={providers}
          />
        </div>

        <div>
          <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-500">
            Games to play
          </label>
          <input
            type="number"
            min={1}
            max={20}
            value={draft.n_games}
            onChange={(e) =>
              update("n_games", Math.max(1, Math.min(20, Number(e.target.value) || 1)))
            }
            className={inputCls}
          />
        </div>

        <div>
          <label className="mb-1.5 flex items-center text-xs font-semibold uppercase tracking-wider text-slate-500">
            History (N)
            <HelpDot tip={TOOLTIPS.history_n} />
          </label>
          <input
            type="number"
            min={0}
            max={50}
            value={draft.history_n ?? 0}
            onChange={(e) =>
              update("history_n", Math.max(0, Math.min(50, Number(e.target.value) || 0)))
            }
            className={inputCls}
            placeholder="0"
          />
          <div className="mt-1 text-[10px] text-slate-500">
            {(draft.history_n ?? 0) === 0
              ? "stateless — fresh prompt each turn"
              : `agent loop — last ${draft.history_n} round${draft.history_n === 1 ? "" : "s"} in context`}
          </div>
        </div>
      </div>

      <div className="mt-5">
        <button
          type="button"
          onClick={() => update("advancedOpen", !advancedOpen)}
          className="inline-flex items-center gap-1 text-xs font-semibold uppercase tracking-wider text-slate-500 hover:text-slate-700"
          aria-expanded={advancedOpen}
        >
          <span aria-hidden="true">{advancedOpen ? "▾" : "▸"}</span>
          Advanced settings
        </button>
        {advancedOpen && (
          <div className="mt-3 space-y-4 rounded-lg border border-slate-200 bg-slate-50/70 p-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500">
                <span className="mb-1.5 flex items-center justify-between">
                  <span>Temperature</span>
                  <span className="font-mono text-sm font-semibold normal-case tracking-normal text-slate-900">
                    {draft.temperature.toFixed(2)}
                  </span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={2}
                  step={0.05}
                  value={draft.temperature}
                  onChange={(e) => update("temperature", Number(e.target.value))}
                  className="block w-full accent-amber-500"
                />
              </label>

              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500">
                <span className="mb-1.5 block">Max tokens</span>
                <input
                  type="number"
                  min={16}
                  max={32768}
                  value={draft.max_tokens}
                  onChange={(e) => update("max_tokens", Number(e.target.value) || 0)}
                  className={inputCls}
                />
              </label>

              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500">
                <span className="mb-1.5 flex items-center">
                  Seed base
                  <HelpDot tip={TOOLTIPS.seed_base} />
                </span>
                <input
                  type="number"
                  value={draft.seed_base ?? ""}
                  onChange={(e) =>
                    update("seed_base", e.target.value === "" ? null : Number(e.target.value))
                  }
                  placeholder="optional"
                  className={inputCls}
                />
              </label>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-3">
              <label
                className={[
                  "flex items-center gap-2 text-sm font-medium",
                  supportsThinking ? "text-slate-800" : "text-slate-400",
                ].join(" ")}
              >
                <input
                  type="checkbox"
                  disabled={!supportsThinking}
                  checked={draft.thinkingEnabled && supportsThinking}
                  onChange={(e) => toggleThinking(e.target.checked)}
                  className="h-4 w-4 accent-amber-500 disabled:cursor-not-allowed"
                />
                <span className="inline-flex items-center">
                  Enable thinking / reasoning
                  <HelpDot tip={TOOLTIPS.thinking} />
                </span>
              </label>
              {!supportsThinking && (
                <div className="ml-6 mt-1 text-xs text-slate-500">
                  This model doesn't support extended thinking.
                </div>
              )}
              {draft.thinkingEnabled && supportsThinking && (
                <div className="mt-2">
                  <textarea
                    value={draft.thinkingText}
                    onChange={(e) => handleThinkingTextChange(e.target.value)}
                    rows={4}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 p-2 font-mono text-xs text-slate-800 focus:border-amber-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-amber-200"
                    spellCheck={false}
                  />
                  {thinkingError && (
                    <div className="mt-1 text-xs text-rose-700">JSON: {thinkingError}</div>
                  )}
                </div>
              )}
            </div>

            <div>
              <button
                type="button"
                onClick={() => update("systemPromptOpen", !draft.systemPromptOpen)}
                className="text-xs font-semibold uppercase tracking-wider text-slate-500 hover:text-slate-700"
              >
                {draft.systemPromptOpen ? "▾ Hide system prompt" : "▸ Show system prompt"}
                <HelpDot tip={TOOLTIPS.system_prompt} />
              </button>
              {draft.systemPromptOpen && (
                <textarea
                  value={draft.system_prompt ?? ""}
                  onChange={(e) => update("system_prompt", e.target.value)}
                  rows={4}
                  placeholder="Optional system prompt override"
                  className="mt-2 w-full rounded-lg border border-slate-200 bg-white p-2 font-mono text-xs text-slate-800 focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-200"
                  spellCheck={false}
                />
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export { TOOLTIPS };
// Re-export the Button so consumers don't need separate imports for ad-hoc CTAs.
export { Button };
