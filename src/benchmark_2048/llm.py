from dataclasses import dataclass, field
import json
import time
import litellm


# Fallback per-million-token pricing for current 2026 frontier models, used
# only when LiteLLM doesn't have the model in its pricing DB. Rates are
# (input_$/Mtok, output_$/Mtok). Keys are matched as substrings (lowercased).
# Order matters: more specific keys first.
_FALLBACK_RATES_PER_MTOK: dict[str, tuple[float, float]] = {
    # Anthropic (April 2026 published pricing).
    "claude-opus-4-7":     (15.00, 75.00),
    "claude-opus-4-6":     (15.00, 75.00),
    "claude-opus":         (15.00, 75.00),
    "claude-sonnet-4-6":    (3.00, 15.00),
    "claude-sonnet-4-5":    (3.00, 15.00),
    "claude-sonnet":        (3.00, 15.00),
    "claude-haiku-4-5":     (1.00,  5.00),
    "claude-haiku":         (0.80,  4.00),
    # OpenAI (May 2026 published pricing).
    "gpt-5.5":             (10.00, 30.00),
    "gpt-5.4-nano":         (0.10,  0.40),
    "gpt-5.4-mini":         (0.50,  2.00),
    "gpt-5.4":              (3.00, 12.00),
    "gpt-5.3":              (3.00, 12.00),
    "gpt-5-nano":           (0.10,  0.40),
    "gpt-5-mini":           (0.25,  2.00),
    "gpt-5":                (1.25, 10.00),
    "o4-mini":              (1.10,  4.40),
    "o3-pro":              (20.00, 80.00),
    # Google Gemini.
    "gemini-3.1-pro":       (3.50, 17.50),
    "gemini-3.1-flash":     (0.30,  2.50),
    "gemini-3-flash":       (0.30,  2.50),
    "gemini-2.5-flash":     (0.30,  2.50),
    "gemini-2.5":           (0.30,  2.50),
    # Local models — free to run, but record a tiny number so they sort sanely.
    "ollama":               (0.00,  0.00),
}


@dataclass
class LLMResponse:
    tool_name: str | None
    tool_args: dict | None
    text: str
    prompt_tokens: int
    completion_tokens: int
    cost_usd: float
    latency_ms: int
    tool_call_id: str | None = None  # needed to build a matching tool-result message
    raw: dict = field(default_factory=dict)


class LLMClient:
    def __init__(
        self,
        model: str,
        thinking: dict | None = None,
        temperature: float = 1.0,
        max_tokens: int = 1024,
    ):
        self.model = model
        self.thinking = thinking
        self.temperature = temperature
        self.max_tokens = max_tokens

    def _build_kwargs(
        self,
        messages: list[dict],
        tools: list[dict],
        tool_choice: str,
    ) -> dict:
        kwargs = {
            "model": self.model,
            "messages": messages,
            "tools": tools,
            "tool_choice": tool_choice,
            "temperature": self.temperature,
            "max_tokens": self.max_tokens,
        }
        if self.thinking is not None:
            kwargs["thinking"] = self.thinking
        return kwargs

    def _compute_cost(self, resp, prompt_tokens: int, completion_tokens: int) -> float:
        """Compute USD cost for one completion. Tries three sources, in order:

        1. `litellm.completion_cost(completion_response=resp)` -- the documented
           API. Works for any model in LiteLLM's pricing DB.
        2. `resp._hidden_params["response_cost"]` -- populated by LiteLLM's
           internal cost callback for known models. Sometimes set, sometimes not.
        3. A small built-in fallback table keyed by a normalized model substring.
           Covers current 2026 frontier models so unknown new IDs (e.g. gpt-5.5,
           gemini-3.1-pro) still report a non-zero cost based on published
           per-million-token pricing.

        Returns 0.0 only if the model is genuinely unrecognised in all three.
        """
        # 1) LiteLLM's documented helper.
        try:
            cost = litellm.completion_cost(completion_response=resp, model=self.model)
            if cost and cost > 0:
                return float(cost)
        except Exception:
            pass

        # 2) Hidden-params fallback (older code path, still useful).
        try:
            hidden = getattr(resp, "_hidden_params", {}) or {}
            rc = hidden.get("response_cost")
            if rc is not None and float(rc) > 0:
                return float(rc)
        except Exception:
            pass

        # 3) Manual lookup against a small per-million-token rate table for
        # current frontier models. Rates are USD per 1M tokens (input, output).
        rates = _FALLBACK_RATES_PER_MTOK
        m = self.model.lower()
        for key, (in_rate, out_rate) in rates.items():
            if key in m:
                return (prompt_tokens * in_rate + completion_tokens * out_rate) / 1_000_000

        return 0.0

    def _parse_response(self, resp, latency_ms: int) -> LLMResponse:
        choice = resp.choices[0]
        msg = choice.message
        text = msg.content or ""
        tool_name = None
        tool_args = None
        tool_call_id = None
        if getattr(msg, "tool_calls", None):
            call = msg.tool_calls[0]
            tool_name = call.function.name
            tool_call_id = getattr(call, "id", None)
            try:
                tool_args = json.loads(call.function.arguments or "{}")
            except json.JSONDecodeError:
                tool_args = {"_raw": call.function.arguments}

        usage = resp.usage or {}
        prompt_tokens = getattr(usage, "prompt_tokens", 0) or 0
        completion_tokens = getattr(usage, "completion_tokens", 0) or 0
        cost_usd = self._compute_cost(resp, prompt_tokens, completion_tokens)

        try:
            raw = resp.model_dump() if hasattr(resp, "model_dump") else dict(resp)
        except Exception:
            raw = {}

        return LLMResponse(
            tool_name=tool_name,
            tool_args=tool_args,
            text=text,
            prompt_tokens=prompt_tokens,
            completion_tokens=completion_tokens,
            cost_usd=cost_usd,
            latency_ms=latency_ms,
            tool_call_id=tool_call_id,
            raw=raw,
        )

    def call(
        self,
        messages: list[dict],
        tools: list[dict],
        tool_choice: str = "required",
    ) -> LLMResponse:
        kwargs = self._build_kwargs(messages, tools, tool_choice)
        t0 = time.monotonic()
        resp = litellm.completion(**kwargs)
        latency_ms = int((time.monotonic() - t0) * 1000)
        return self._parse_response(resp, latency_ms)

    async def acall(
        self,
        messages: list[dict],
        tools: list[dict],
        tool_choice: str = "required",
    ) -> LLMResponse:
        kwargs = self._build_kwargs(messages, tools, tool_choice)
        t0 = time.monotonic()
        resp = await litellm.acompletion(**kwargs)
        latency_ms = int((time.monotonic() - t0) * 1000)
        return self._parse_response(resp, latency_ms)
