import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ModelEntry, ProviderModels } from "../api";
import { Button } from "./Button";

type Props = {
  value: string;
  /**
   * Called whenever the picker emits a new model id. The second argument
   * tells the parent whether the chosen model supports extended thinking
   * (so it can grey out / disable that toggle).
   *
   * For built-in (catalog) entries this comes straight from the backend.
   * For "Custom…" inputs we cannot know — we report `true` so the toggle is
   * available; users can untick it.
   */
  onChange: (modelId: string, supportsThinking: boolean) => void;
  providers: ProviderModels[];
  /** Optional: disable the whole picker (e.g. while submitting). */
  disabled?: boolean;
};

type FlatEntry = ModelEntry & {
  provider: string;
};

/** Flatten provider catalog -> single entry list, preferring `entries` then
 * falling back to the legacy plain `models` list. */
function flatten(providers: ProviderModels[]): FlatEntry[] {
  const out: FlatEntry[] = [];
  for (const p of providers) {
    const entries = p.entries;
    if (entries && entries.length > 0) {
      for (const e of entries) {
        out.push({ ...e, provider: p.provider });
      }
    } else {
      // Legacy fallback: synthesize entries from the bare model strings.
      for (const id of p.models) {
        out.push({ id, label: id, thinking: true, provider: p.provider });
      }
    }
  }
  return out;
}

/** Look up an entry by exact LiteLLM id. Returns null if not in the catalog. */
export function findCatalogEntry(
  providers: ProviderModels[],
  modelId: string
): FlatEntry | null {
  for (const e of flatten(providers)) {
    if (e.id === modelId) return e;
  }
  return null;
}

/** True when the given model id either appears in the catalog as a thinking
 * model, or is a custom user value (we cannot tell, so allow it). */
export function modelSupportsThinking(
  providers: ProviderModels[],
  modelId: string
): boolean {
  const catalog = findCatalogEntry(providers, modelId);
  if (catalog) return catalog.thinking;
  return true; // unknown / custom — assume yes
}

function isLikelyValidModelId(s: string): boolean {
  // Must contain a "/" and no whitespace, and have non-empty parts.
  const trimmed = s.trim();
  if (trimmed.length === 0) return false;
  if (/\s/.test(trimmed)) return false;
  const idx = trimmed.indexOf("/");
  if (idx <= 0 || idx === trimmed.length - 1) return false;
  return true;
}

export function ModelPicker({ value, onChange, providers, disabled }: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState<number>(0);
  const [customMode, setCustomMode] = useState(false);
  const [customDraft, setCustomDraft] = useState("");

  const containerRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const listboxId = useId();

  const flatEntries = useMemo(() => flatten(providers), [providers]);
  const selected = useMemo(
    () => findCatalogEntry(providers, value),
    [providers, value]
  );

  // Filter entries against the search query.
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return flatEntries;
    return flatEntries.filter((e) => {
      const hay = `${e.provider} ${e.label} ${e.id}`.toLowerCase();
      return hay.includes(q);
    });
  }, [flatEntries, query]);

  // Group filtered entries by provider, preserving provider order.
  const grouped = useMemo(() => {
    const map = new Map<string, FlatEntry[]>();
    for (const e of filtered) {
      const arr = map.get(e.provider) ?? [];
      arr.push(e);
      map.set(e.provider, arr);
    }
    return Array.from(map.entries()).map(([provider, items]) => ({
      provider,
      items,
    }));
  }, [filtered]);

  // The visible options (in render order) — used for keyboard navigation.
  const flatVisible = useMemo(() => grouped.flatMap((g) => g.items), [grouped]);

  // Outside click + escape close.
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!containerRef.current) return;
      if (!containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // Reset transient state when opening.
  useEffect(() => {
    if (open) {
      setQuery("");
      setHighlight(0);
      setCustomMode(false);
      setCustomDraft(value);
      // Focus search after popover paints.
      const t = window.setTimeout(() => searchRef.current?.focus(), 0);
      return () => window.clearTimeout(t);
    }
  }, [open, value]);

  // Clamp highlight when filter changes.
  useEffect(() => {
    if (highlight >= flatVisible.length) {
      setHighlight(Math.max(0, flatVisible.length - 1));
    }
  }, [flatVisible.length, highlight]);

  const commitEntry = useCallback(
    (entry: FlatEntry) => {
      onChange(entry.id, entry.thinking);
      setOpen(false);
    },
    [onChange]
  );

  const commitCustom = useCallback(
    (raw: string) => {
      const v = raw.trim();
      if (!isLikelyValidModelId(v)) return;
      // We don't know if a custom model supports thinking — pass true so the
      // toggle remains available. The user can disable it manually.
      onChange(v, true);
      setOpen(false);
    },
    [onChange]
  );

  const onSearchKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlight((i) => Math.min(flatVisible.length - 1, i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlight((i) => Math.max(0, i - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const entry = flatVisible[highlight];
      if (entry) commitEntry(entry);
    } else if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
    }
  };

  // Slash-focuses the search box (when popover is open and search isn't already focused).
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/") return;
      if (document.activeElement === searchRef.current) return;
      e.preventDefault();
      searchRef.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  // Compute the label to show on the trigger button.
  const triggerLabel = selected?.label ?? "Custom model";
  const triggerSub = value || "—";
  const triggerSupportsThinking = selected ? selected.thinking : false;

  const customValid = isLikelyValidModelId(customDraft);

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        className={[
          "flex w-full items-center justify-between gap-3 rounded-lg border bg-white px-3 py-2 text-left",
          "transition-all duration-150 ease-out",
          "border-slate-200 hover:border-slate-300 hover:bg-slate-50",
          "focus-visible:border-amber-500 focus-visible:ring-2 focus-visible:ring-amber-200",
          open ? "ring-2 ring-amber-200 border-amber-500" : "",
          disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer",
        ].join(" ")}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
      >
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className="truncate text-sm font-semibold text-slate-900">
              {triggerLabel}
            </span>
            {triggerSupportsThinking && (
              <span
                title="Supports extended thinking"
                aria-label="Supports extended thinking"
                className="text-xs"
              >
                🧠
              </span>
            )}
            {!selected && value && (
              <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-amber-800">
                custom
              </span>
            )}
          </span>
          <span className="block truncate font-mono text-[11px] leading-tight text-slate-500">
            {triggerSub}
          </span>
        </span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>

      {open && (
        <div
          id={listboxId}
          role="listbox"
          className="absolute left-0 right-0 z-30 mt-2 max-h-[420px] overflow-hidden rounded-xl border border-slate-200 bg-white shadow-lift animate-fadeIn"
        >
          {customMode ? (
            <div className="p-3">
              <div className="mb-1 flex items-center justify-between">
                <label className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Custom model id
                </label>
                <button
                  type="button"
                  onClick={() => setCustomMode(false)}
                  className="text-xs font-medium text-slate-500 hover:text-slate-700"
                >
                  ← Cancel
                </button>
              </div>
              <input
                type="text"
                autoFocus
                value={customDraft}
                onChange={(e) => setCustomDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && customValid) {
                    e.preventDefault();
                    commitCustom(customDraft);
                  }
                  if (e.key === "Escape") {
                    e.preventDefault();
                    setOpen(false);
                  }
                }}
                placeholder="provider/model-id (e.g. anthropic/claude-haiku-4-5)"
                className="block h-9 w-full rounded-lg border border-slate-200 bg-white px-3 font-mono text-sm text-slate-800 focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-200"
                spellCheck={false}
              />
              {!customValid && customDraft.length > 0 && (
                <div className="mt-2 text-xs text-rose-700">
                  Must be in <code className="rounded bg-rose-50 px-1 font-mono">provider/model</code> format —
                  e.g. <code className="rounded bg-rose-50 px-1 font-mono">anthropic/claude-haiku-4-5</code>.
                </div>
              )}
              {customValid && (
                <div className="mt-2 text-xs text-slate-500">
                  Press <kbd className="rounded border border-slate-200 bg-slate-50 px-1 font-mono text-[10px]">Enter</kbd> to use.
                </div>
              )}
              <div className="mt-3 flex justify-end gap-2">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setCustomMode(false)}
                >
                  Cancel
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  disabled={!customValid}
                  onClick={() => commitCustom(customDraft)}
                >
                  Use custom
                </Button>
              </div>
            </div>
          ) : (
            <>
              <div className="border-b border-slate-100 p-2">
                <div className="relative">
                  <SearchIcon className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    ref={searchRef}
                    type="text"
                    value={query}
                    onChange={(e) => {
                      setQuery(e.target.value);
                      setHighlight(0);
                    }}
                    onKeyDown={onSearchKey}
                    placeholder="Search models…"
                    className="block h-9 w-full rounded-lg border border-slate-200 bg-white pl-8 pr-2 text-sm text-slate-800 focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-200"
                    spellCheck={false}
                    aria-label="Search models"
                  />
                </div>
              </div>

              <div className="max-h-[300px] overflow-y-auto scrollbar-thin">
                {grouped.length === 0 && (
                  <div className="px-4 py-6 text-center text-sm text-slate-500">
                    No models match <span className="font-mono">{query}</span>.
                  </div>
                )}

                {grouped.map((group) => {
                  // Compute the running offset for this group's items so we
                  // can map a flat highlight index → which option is hot.
                  let baseIdx = 0;
                  for (const g of grouped) {
                    if (g.provider === group.provider) break;
                    baseIdx += g.items.length;
                  }
                  return (
                    <div key={group.provider} className="py-1">
                      <div className="sticky top-0 z-[1] bg-white/95 px-3 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wider text-slate-500 backdrop-blur-sm">
                        {group.provider}
                      </div>
                      <ul role="group">
                        {group.items.map((entry, i) => {
                          const idx = baseIdx + i;
                          const isHighlight = idx === highlight;
                          const isSelected = entry.id === value;
                          return (
                            <li key={entry.id}>
                              <button
                                type="button"
                                onMouseEnter={() => setHighlight(idx)}
                                onClick={() => commitEntry(entry)}
                                role="option"
                                aria-selected={isSelected}
                                className={[
                                  "flex w-full items-center justify-between gap-3 px-3 py-2 text-left transition-colors",
                                  isHighlight
                                    ? "bg-amber-50"
                                    : "hover:bg-slate-50",
                                ].join(" ")}
                              >
                                <span className="min-w-0 flex-1">
                                  <span className="flex items-center gap-1.5">
                                    <span
                                      className={`truncate text-sm font-semibold ${
                                        isSelected
                                          ? "text-amber-700"
                                          : "text-slate-900"
                                      }`}
                                    >
                                      {entry.label}
                                    </span>
                                    {entry.thinking && (
                                      <span
                                        title="Supports extended thinking"
                                        aria-label="Supports extended thinking"
                                        className="text-xs"
                                      >
                                        🧠
                                      </span>
                                    )}
                                  </span>
                                  <span className="block truncate font-mono text-[11px] text-slate-500">
                                    {entry.id}
                                  </span>
                                </span>
                                {isSelected && (
                                  <CheckIcon className="h-4 w-4 shrink-0 text-amber-600" />
                                )}
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  );
                })}
              </div>

              <div className="border-t border-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => {
                    setCustomMode(true);
                    setCustomDraft(value);
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-50"
                >
                  <PlusIcon className="h-4 w-4 text-slate-500" />
                  <span className="font-medium">Custom…</span>
                  <span className="ml-auto text-xs text-slate-400">
                    type any provider/model
                  </span>
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function ChevronDown({ className = "" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M6 8l4 4 4-4"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SearchIcon({ className = "" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <circle cx="9" cy="9" r="6" stroke="currentColor" strokeWidth="1.6" />
      <path
        d="M14 14l3 3"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </svg>
  );
}

function CheckIcon({ className = "" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M4 10l4 4 8-8"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function PlusIcon({ className = "" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M10 4v12M4 10h12"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}
