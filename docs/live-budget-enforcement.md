# Live provider-budget enforcement

Every authenticated chat provider attempt now requires a durable reservation. The gate is always active, including for unlimited team budgets: unlimited means no numerical allowance cap, not missing accounting. A missing store, pricing entry or verified model limit fails closed before provider execution. Administrator status reports `inference_enforced: true`; that means the gate is installed, not that all models or the whole platform are deployment-ready.

## Approved reservation policy

The user approved operator-verified model input ceilings, uncached input reservation and explicit output caps, avoiding a new tokenizer dependency. This deliberately favors conservative capacity protection over concurrency efficiency.

Configure existing `PRICING_CONFIG_JSON` and new `BUDGET_MODEL_LIMITS_JSON` for every configured provider/model. Both load at startup. No actual provider ceiling, price or FX rate is supplied by this project. The following is a **synthetic test example**, not a real model's limits:

```json
[
  {
    "provider": "openai",
    "model": "synthetic-model",
    "billingProfile": "flat_text_tokens_v1",
    "maxInputTokens": 100,
    "maxOutputTokens": 2048,
    "outputTokenParameter": "max_completion_tokens"
  }
]
```

Set the compact JSON in the gateway environment or root `.env`; use the same exact provider/model identity as pricing. The Turbo dev task permits the setting. Blank is accepted at startup but makes provider admission unavailable. Invalid configured JSON, duplicate models, unsafe integer counts, unknown fields or unsupported profiles/parameter names reject startup with only the field name in diagnostics. Maximum configuration length is 256 KiB and 256 entries.

**`maxInputTokens` must cover the provider's verified hard input maximum for the supported model, including system messages, tools and signatures. Do not lower it to typical prompt length to improve admission.** The gateway reserves this entire ceiling; it does not tokenize or estimate the current request. Operators must verify that the output parameter constrains all billed completion tokens, including reasoning where applicable. `maxOutputTokens` is the enforced service maximum and may be below the model maximum. Model aliases, context-tier pricing or parameters that do not provide these guarantees must not be enabled under this profile.

The client may provide one of max_tokens or max_completion_tokens, but not both. Above-limit requests return 400 instead of being silently clamped. The gateway preserves a valid requested count and sends it using the configured verified parameter. If omitted, it sends min(2048, configured maximum). It always reserves input at the uncached rate; caching discounts are applied only when reported usage is known. Output reservation uses the capped token count. One attempt reserves input ceiling plus output cap in tokens and the exact corresponding worst-case flat-rate INR quote.

A full-context reservation can be much larger than the actual request. A team may therefore receive budget_exhausted while it has some remaining spend allowance but not enough for the conservative hold. Successful settlement releases the surplus. Reducing holds through provider token-count APIs or an approved tokenizer is a future optimization, not an unproven estimate here.

## Supported billing profile

The current pricing engine supports flat input, cached-input and output token rates. Live admission permits one completion (`n` omitted/null/1), text messages, text parts, function tools/results, structured-output forwarding and the supported Gemini thought-signature metadata. It rejects image/audio input, multiple completions, unrecognized message/tool-call billing extensions and output counts outside the verified limits with 400/budget_request_unsupported before reserving.

No unknown metadata is silently dropped. This narrows the original permissive chat profile to modes the current budget calculation can bound. Tool parameter JSON is input text, and the gateway still never executes proposed tools. Built-in tool fees, audio/image rates, cache-write premiums, batch/tiered/long-context pricing, taxes and other fees are not priced. Operators must not register a model/profile where those charges invalidate the flat-rate reservation.

## Request flow and wrapper placement

```text
Authentication → RPM → validation/chaos → shared establishment deadline
  → fallback provider → circuit admission → retry allowance
    → budget reserve → bounded SDK attempt → usage settlement/uncertain hold
```

1. Authentication supplies trusted team ID. Request body/headers cannot choose an accounting tenant.
2. Missing providers and malformed chat input keep their existing behavior. Chaos-excluded or open-circuit providers never reach the budget wrapper.
3. Each original attempt, same-provider retry and fallback creates a new server-generated reservation UUID. Half-open probes still have one SDK attempt and one reservation.
4. The wrapper verifies the model's pricing/limits/profile and requests an atomic hold. Insufficient token or INR capacity is terminal HTTP 429/budget_exhausted. It never retries or switches providers merely to bypass a budget rejection.
5. The SDK receives the enforced output cap only after the hold commits. If cancellation arrives while admission is pending, a later successful hold is released without invoking the SDK. A lost reservation reply gets best-effort safe release because no provider execution occurred.
6. After invocation, any provider failure without confirmed usage—including HTTP errors, timeout or disconnect—retains the entire hold as uncertain. No failure status alone is treated as proof that execution was free. Retrying may therefore need capacity for both the unknown first attempt and the new one.
7. Valid ordinary usage or a completed stream's valid final usage settles through the original pricing snapshot. Each settlement stores total cost/tokens and confirmed input/cached-input/output counts. Cached input is a subset of prompt input; reasoning is a subset of completion tokens, not an extra charge counted twice.
8. Unknown/malformed/conflicting usage preserves a hold, even when content generation succeeded. A successful response can therefore coexist with an uncertain accounting record; it is not treated as a free request.

Budget business/storage failures are distinct from provider failures: no provider retry/fallback, and the circuit records a neutral outcome. As with other inconclusive half-open probes, neutral completion returns the probe to its existing cooldown; it does not increment eligible failure counts. The establishment deadline includes admission/settlement waits; individual SDK deadlines begin after reservation. Database transactions retain their existing bounded waits.

## Usage and streaming

The adapter already requests upstream usage independently of the client's include_usage setting. The budget wrapper observes chunks before HTTP filtering, so the final usage event can settle accounting even when hidden from the client.

Usage must contain nonnegative safe-integer prompt_tokens, completion_tokens and total_tokens, with total equal to prompt plus completion. Cached input must not exceed prompt input; reported reasoning must not exceed completion. Missing cached details mean zero cached tokens under the compatible profile. Nonzero audio/image/cache-write categories are outside this price profile and leave usage uncertain. Missing or contradictory counts are never guessed.

Streaming confirms usage only after clean source completion. A cancelled/interrupted stream retains its hold even if it previously emitted a usage chunk: partially received metadata is not assumed final. Conflicting duplicate usage snapshots also remain uncertain. After any chunk, failures never retry or splice in another provider. The normal SSE error/close behavior remains in effect. A confirmed usage overrun is recorded truthfully by the store; a separate bound-exceeded diagnostic identifies a bad operator bound or upstream cap violation. Correct hard caps and pricing assumptions are prerequisites, not claims proved by tests against fake transports.

See the [OpenAI Chat Completions usage contract](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create) and [Google's OpenAI-compatible interface](https://aistudio.google.com/docs/openai). The compatibility profile is validated conservatively; this implementation does not claim live model/account capability verification.

## Finalization, failures and reconciliation

- A provider success is never retried because settlement persistence failed. Return the result, retain the existing hold and attempt to mark it uncertain.
- If marking uncertain also fails, the durable reserved hold still consumes allowance. No cleanup path automatically releases work after SDK invocation.
- SDK timeouts bound gateway waiting even for an uncooperative promise. Cancellation of remote work/billing is not guaranteed. A crash/shutdown can leave a reserved hold; it does not expire based on elapsed time.
- Diagnostic events contain only a fixed event name and team/reservation/request UUIDs. No prompt, tool argument, raw driver error, credentials or SDK payload is logged. The reservation UUID identifies the durable record for operators.
- Operators can reconcile known final usage through the existing internal pricing-pinned accounting service. It recomputes cost from the saved catalog, requires the original provider/model and settles idempotently. No automatic provider-billing fetch, reconciliation dashboard or public money-edit endpoint is introduced.
- A late known charge stays in the attempt's original UTC month. Deactivation still allows settlement of existing work. Failed finalization transactions roll back, retaining holds. Settlement replay now checks the confirmed token breakdown as well as total/cost.

Errors before SSE starts are ordinary OpenAI-style JSON: 429/budget_exhausted, 503/budget_unavailable, 503/budget_model_not_configured or 400/budget_request_unsupported. Budget 429 omits Retry-After because capacity can change through settlement, configuration and month rollover rather than a predictable RPM release time. After streaming starts, upstream errors retain the existing SSE error behavior. Full platform readiness remains separate.

## Storage and verification

Generated additive migration 0003_budget_usage adds optional JSONB usage details to settlements; handwritten 0004_budget_usage_invariants validates string-valued integer counts, cache subset and agreement with total tokens. Existing accounting-only rows may remain NULL; new live confirmed settlements include details. No prior migration is edited, no row is reset, and no new dependency is added.

Component tests use synthetic pricing/ceilings and fake identity/RPM/circuit/budget stores for HTTP, plus an injected fetch for the official SDK. They cover rejection before execution, concurrent holds, retries/fallback, hidden usage, actual disconnects, malformed counts, post-reserve cancellation, late reservation completion, timeout and persistence failures. Separate PostgreSQL store checks validate migration/usage durability and replay rules in a disposable database. These checks do not establish production model ceilings or constitute a gateway-to-real-provider E2E test. No API credits are consumed.
