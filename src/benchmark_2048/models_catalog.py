"""Suggested LLM model strings, grouped by provider, for the frontend dropdown.

These are the IDs as of May 2026 — refresh periodically as providers iterate.
Users can still type any LiteLLM-compatible model string by hand; this list
is purely a UX nicety.

For each model we record:
  - id:    the LiteLLM model string (provider/model_name[-snapshot])
  - label: a short human label for the dropdown
  - thinking: whether the model supports an extended-thinking / reasoning mode
              (so the UI can grey out the "thinking" toggle for ones that don't)

The frontend's old contract (`models: list[str]`) still works as a fallback —
we expose both keys so older clients keep functioning.
"""

from __future__ import annotations


def _entries(items: list[tuple[str, str, bool]]) -> dict:
    """Build a provider block with both the legacy `models` (string list) and the
    enriched `entries` (objects with metadata)."""
    return {
        "models": [i[0] for i in items],
        "entries": [
            {"id": i[0], "label": i[1], "thinking": i[2]} for i in items
        ],
    }


MODELS_CATALOG: list[dict] = [
    {
        "provider": "anthropic",
        **_entries([
            # Aliases (resolve to latest snapshot).
            ("anthropic/claude-opus-4-7",                "Claude Opus 4.7",    True),
            ("anthropic/claude-sonnet-4-6",              "Claude Sonnet 4.6",  True),
            # Pinned snapshots — reproducible benchmarks.
            ("anthropic/claude-haiku-4-5-20251001",      "Claude Haiku 4.5 (2025-10-01)", True),
            ("anthropic/claude-sonnet-4-5-20250929",     "Claude Sonnet 4.5 (2025-09-29)", True),
        ]),
    },
    {
        "provider": "openai",
        **_entries([
            # GPT-5.x family (current, May 2026).
            ("openai/gpt-5.5",                           "GPT-5.5",                    True),
            ("openai/gpt-5.4",                           "GPT-5.4",                    True),
            ("openai/gpt-5.4-mini",                      "GPT-5.4 mini",               True),
            ("openai/gpt-5.4-nano",                      "GPT-5.4 nano",               False),
            ("openai/gpt-5.3",                           "GPT-5.3",                    True),
            # GPT-5 launch snapshots (Aug 2025).
            ("openai/gpt-5-2025-08-07",                  "GPT-5 (2025-08-07)",         True),
            ("openai/gpt-5-mini-2025-08-07",             "GPT-5 mini (2025-08-07)",    True),
            ("openai/gpt-5-nano-2025-08-07",             "GPT-5 nano (2025-08-07)",    False),
            # o-series reasoning models.
            ("openai/o4-mini-2025-04-16",                "o4-mini (2025-04-16)",       True),
            ("openai/o3-pro",                            "o3-pro",                     True),
        ]),
    },
    {
        "provider": "gemini",
        **_entries([
            ("gemini/gemini-3.1-pro",                    "Gemini 3.1 Pro",             True),
            ("gemini/gemini-3.1-flash-lite",             "Gemini 3.1 Flash-Lite",      False),
            ("gemini/gemini-3-flash",                    "Gemini 3 Flash",             True),
            ("gemini/gemini-2.5-flash",                  "Gemini 2.5 Flash",           True),
            ("gemini/gemini-2.5-flash-lite",             "Gemini 2.5 Flash-Lite",      False),
        ]),
    },
    {
        "provider": "ollama (local)",
        **_entries([
            ("ollama/llama3.2",                          "Llama 3.2",                  False),
            ("ollama/qwen2.5",                           "Qwen 2.5",                   False),
            ("ollama/deepseek-r1",                       "DeepSeek R1",                True),
        ]),
    },
]
