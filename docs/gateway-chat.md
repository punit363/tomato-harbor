# Chat completions

The gateway exposes `POST /v1/chat/completions` to authenticated team keys. It uses the OpenAI Chat Completions wire format for the supported fields below. Model-specific capabilities still depend on the selected provider.

## Configuration and selection

Configure REDIS_URL for shared RPM and circuit admission, run the existing database migrations, provision a team key through the administrator endpoints, and configure at least one provider key/model pair in root `.env`:

- `OPENAI_API_KEY` with `OPENAI_MODEL`
- `GEMINI_API_KEY` with `GEMINI_MODEL`

Do not place provider credentials in client applications. A partial key/model pair leaves that provider unavailable. No provider credentials are required for component tests. This feature does not perform model discovery or pick a model ID automatically.

Known model IDs select the matching configured provider. `auto` and unknown IDs use the first available configured provider, OpenAI before Gemini. If both providers use the same model ID, configured order resolves the match. This remains the default for teams without a saved policy; [team routing](team-routing.md) now supplies durable defaults, named overrides and ranking for configured teams. Each provider can receive up to two SDK attempts, including one retry, before a retryable failure selects an alternate.

## Client example

With a running gateway, an existing team key and the approved OpenAI SDK:

```typescript
import OpenAI from "openai";

const client = new OpenAI({
  apiKey: process.env.TOMATO_API_KEY,
  baseURL: "http://127.0.0.1:4000/v1",
  maxRetries: 0,
});

const response = await client.chat.completions.create({
  model: "auto",
  messages: [{ role: "user", content: "Explain the refund policy." }],
});

console.log(response.choices[0]?.message);
```

Real-provider examples consume API credits when executed. They were not executed as part of the component checks.

To stream, set `stream: true` and iterate over the returned events. To receive the final usage event, include `stream_options: { include_usage: true }`. The adapter always asks upstream for usage, while the HTTP response honors the client's include-usage setting. With usage disabled, usage-only events are omitted and other events contain `usage: null`.

## Supported request profile

| Fields              | Support                                                                                                                                                                             |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `model`, `messages` | Required nonempty model and message list.                                                                                                                                           |
| Message roles       | `system`, `developer`, `user`, `assistant`, `tool`. Text strings and text parts; user content also accepts image URL parts.                                                         |
| Tools               | Function definitions, function tool calls, tool results, named/automatic/required tool choice and parallel-tool setting. The application executes tools; the gateway forwards them. |
| Structured output   | `response_format` text, JSON object or JSON Schema. Locally validated with Ajv; schema streams are buffered. One guarded repair retry is supported.                                 |
| Streaming           | Boolean `stream`; optional `stream_options.include_usage` when streaming.                                                                                                           |
| Generation options  | `max_tokens`, `max_completion_tokens`, `temperature`, `top_p`, `frequency_penalty`, `presence_penalty`, `stop`, `seed`, `n`, `user`, `reasoning_effort`.                            |

Root fields outside this profile return a sanitized 400 instead of being silently dropped. Invalid known fields also return 400. Full parameter parity with every OpenAI endpoint is not claimed. Unsupported provider/model combinations can still be rejected upstream.

Nested message/tool objects preserve opaque provider extensions. Retain the entire assistant message when replaying tool history, including Gemini signature metadata. For streamed tool calls, accumulate function argument fragments by index and retain all extension fields before returning the tool result. Never manufacture or log opaque signature values.

## Response lifecycle

Normal completions preserve the provider response, including usage, model details and tool calls.

Streaming forwards `data: <JSON>` events incrementally. Successful streams end with `data: [DONE]`. The gateway waits for a visible upstream event before committing SSE headers, so an upfront failure can retain its HTTP status and JSON error body. A failure after streaming starts sends a sanitized error event, then closes without `[DONE]`. It never switches providers after receiving any upstream chunk, including internal usage-only chunks. Before that boundary, retryable failures can use an alternate provider.

When the HTTP response buffer fills, the gateway waits for `drain` before consuming another provider event. Client disconnects abort upstream work for either response mode. Cleanup removes listeners and closes the adapter iterator. Proxy buffering is discouraged using `X-Accel-Buffering: no`; deployment-level proxy settings still need verification.

## Error behavior

| Scenario                                        | HTTP response                                  |
| ----------------------------------------------- | ---------------------------------------------- |
| Missing, invalid or revoked team key            | 401                                            |
| Authentication store unavailable                | 503                                            |
| Invalid chat shape or unsupported root option   | 400                                            |
| Body exceeds one MiB                            | 413                                            |
| No configured providers                         | 503                                            |
| Provider rejects input with 400/422             | 400                                            |
| Provider rate limit                             | 429, with sanitized Retry-After when available |
| Provider timeout                                | 504                                            |
| Circuit open or no available recovery candidate | 503                                            |
| Missing/unavailable Redis circuit storage       | 503                                            |
| Provider unavailable                            | 503                                            |
| Other upstream or unexpected provider failure   | 502                                            |

Provider authentication failures are upstream failures (502), not a rejection of the team's gateway key. Provider response bodies and raw messages never appear in error output. Errors after SSE starts must retain HTTP 200; the error event is authoritative.

## Verification and current limits

Tests use the actual Express server and, in compatibility cases, the official OpenAI client against an ephemeral localhost port with fake identity/provider dependencies. Provider adapter tests separately exercise the SDK using injected fake fetch. No live provider, PostgreSQL, Redis or deployment end-to-end tests were run. Live provider calls require user permission under repository instructions.

Team routing policies and tracing are now connected; see their dedicated guides. Input PII redaction is connected as described in [PII redaction](pii-redaction.md). Team [blocked-topic policies](blocked-topics.md) are now enforced before redaction. [JSON Schema validation](output-schema-validation.md) is connected. [One automatic repair attempt](schema-repair.md) is connected. Prompt registry and exact contest evaluation-team hooks remain separate work. Full readiness remains 503. Keep the existing localhost default while those controls are being developed. Attempt, response-establishment and active-stream idle deadlines are described below.

## Request-scoped chaos testing

Enable `ENABLE_EVAL_HOOKS=true`, then call `GET /api/eval/providers` to retrieve accepted provider names. Submit an authenticated chat request with `X-Tomato-Chaos: fail-provider=<name>` to treat that provider as unavailable for this request. The remaining configured provider is used instead; explicit model requests are also redirected. Normal requests keep their original selection.

Discovery returns 404 when hooks are disabled. Disabled chaos headers are ignored. Enabled malformed/unknown headers return 400 with `invalid_chaos_header` without echoing input. If exclusion leaves no available provider, chat returns 503 with `provider_unavailable`. This changes no shared health state and performs no real failed-provider attempt. It does not yet test runtime retries or circuit-breaker behavior.

The evaluation team-creation endpoint is not implemented in this slice because its blocked-topic parameters and creation wiring still lack backing enforcement.

## Runtime fallback

The request starts with the provider selected by model or configured priority. A retryable ProviderError before a completion or the first stream chunk can trigger the other provider. Each distinct provider is selected once; its retry wrapper allows up to two SDK attempts. Unknown errors and non-retryable input/authentication failures stop immediately. Client cancellation prevents failover. Chaos exclusions are respected.

An empty stream is treated as retryable unavailability, allowing a safe alternate attempt; if exhausted, it returns 503/provider_unavailable. Mid-stream failures never use an alternate provider. This is deliberately conservative even for usage-only chunks hidden from the HTTP client.

The successful response reports its own model/usage, not a sum of attempted providers. Live per-attempt reservations retain uncertain failures and settle confirmed usage; attempt traces remain future work. A shared response-establishment deadline now bounds this sequence; per-attempt and stream-idle deadlines are described below. Shared circuit breakers are now applied before retry execution; live provider recovery verification remains pending.

## Retry walkthrough

1. After authentication, validation and chaos exclusion, the controller adds attempt timeouts to each adapter, wraps it with a shared circuit (which applies `providerWithRetry` for normal traffic), then calls `providerWithFallback` to select provider order. The outer timeout covers that whole sequence.
2. The first SDK attempt runs with SDK automatic retries off.
3. If it raises a retryable ProviderError before output, `retryDelay` computes 200–400 ms jittered waiting. Its exponential formula has only one permitted retry step. A larger Retry-After is honored up to 2000 ms; a value above that cap skips same-provider retry instead of retrying early.
4. The cancellable timer waits. If the client disconnects, it rejects and no retry or fallback proceeds.
5. The same provider receives one final attempt. If it fails retryably, fallback can select the other configured provider with its own one-retry allowance. Four SDK attempts maximum with the current two providers.
6. Streaming commits an attempt on any chunk, including internal usage events. From then on, neither same-provider retry nor fallback is allowed. Non-retryable/unknown errors always stop immediately.

The existing final-error HTTP mapping and successful completion usage are unchanged. Per-attempt charges/traces remain future work. The retry delay cap is separate from the shared establishment deadline. No model tools are executed by retry handling; the gateway only forwards proposed calls.

## Shared circuit health

Before executing a selected provider, the gateway acquires a Redis permit scoped to provider/model. Three consecutive eligible exhausted request failures open that circuit for 30 seconds. Redis uses its own time and atomic Lua state transitions. Open circuits return a retryable circuit_open failure to fallback without executing SDK calls. Missing/unavailable Redis returns breaker_unavailable (503), not unprotected inference.

Cooldown expiry admits one half-open probe using a 60-second lease. The probe has a 30-second execution deadline and one SDK attempt. Successful full completion closes the circuit; failure or cancelled/abandoned probe reopens cooldown. Normal cancelled/non-retryable requests do not increment the failure count. Epoch and lease-token fencing reject late results from stale work. A crashed probe owner can be replaced after its lease expires.

For streams, success is recorded only after completion. First-token output does not establish recovery. Existing cancellation, iterator cleanup and no-restart-after-chunk behavior remain in force. Chaos-excluded providers never acquire a permit and their shared state stays unchanged.

Redis is now required for inference. Connect/command waits are bounded at 500 ms. Outcome persistence failure logs a fixed event without exposing credentials or forcing a second billable call. Normal requests now use the deadline layers below. Provider health UI and attempt accounting remain later work.

## Timeout walkthrough

1. Once validation/selection finishes, a 30-second establishment clock begins around fallback, circuit admission, retry waits and SDK calls. For ordinary completions it runs until the result returns; for streaming it stops at the first parsed upstream chunk, including internal usage-only events.
2. Each SDK attempt gets ten seconds to produce a complete ordinary result or its first stream chunk. Before output, expiry is retryable and can consume the existing retry/fallback allowance, within the shared clock.
3. Each later stream read gets a fresh 15-second idle limit. The timer is stopped before yielding, so client backpressure is not classified as provider idle time. The final upstream completion read is bounded too.
4. Expiry aborts the corresponding transport signal and returns provider_timeout. A caller disconnect is cancellation. Shared-deadline cancellation is neutral for circuit health; an exhausted attempt timeout counts as a provider failure. The half-open probe retains its independent 30-second execution cap.
5. Before HTTP output, exhausted timeouts return sanitized 504 JSON. After SSE starts, timeout sends an error event and closes without `[DONE]`, retry or provider switching.
6. Completion, error or early consumer exit clears timers, removes wait listeners, aborts upstream and requests iterator cleanup. A noncooperative provider/iterator cannot hold the response open through ignored abort or stuck cleanup.

The scope begins after authentication, parsing and validation. It is not an HTTP upload deadline. Active normal streams can continue beyond 30 seconds; total stream lifetime and downstream write deadlines are not implemented. The SDK retains its transport timeout. Gateway cancellation does not prove upstream work stopped or prevent charges; durable per-attempt accounting remains pending. No new configuration variables or dependencies are introduced.

## Per-key rate-limit walkthrough

The authenticated chat route applies `createRateLimitMiddleware` after JSON parsing and before chat validation/chaos/provider selection. It reads the key's RPM from authentication, never from caller headers or body fields. Each admitted request costs one slot, regardless of internal retries/fallback, response mode or eventual provider success. Schema-invalid chat bodies that parsed as JSON consume slots; invalid JSON and oversized bodies rejected by the parser do not. Health, identity/admin routes and provider discovery do not consume inference slots.

For positive limits, the store uses a hashed team/key tuple as a Redis sorted-set key. An atomic Lua script uses Redis server time, removes admissions at or before the rolling 60-second boundary, checks capacity and records a UUID-scored admission. New admissions expire the set after 60 seconds; denied requests never extend TTL or enter the set. Independent clients share the same atomic decision. Retry timing selects the admission that must expire to bring count below the current allowance, so decreased limits do not produce an incorrectly early Retry-After.

- Within allowance: continue to the chat controller.
- Exhausted: HTTP 429 JSON, error type rate_limit_error, code rate_limit_exceeded, rounded-up Retry-After seconds and no-store. No circuit or provider execution occurs; this also applies to streaming requests before SSE starts.
- Zero: HTTP 429 with an inference-disabled message and no Retry-After; administrative change is required.
- Null: skip RPM storage; other controls still apply, including Redis-backed circuit health.
- Missing/unavailable/corrupt admission storage: sanitized HTTP 503/rate_limit_unavailable, with no automatic admission retry. The command may have succeeded before a timeout; an unused slot is safer than duplicate admission.

Counters reset naturally through expiration; key rotation creates an independent window. Admission is not refunded after provider errors or disconnects. RPM is separate from the live token/INR gate; concurrent-stream caps, platform-wide rate controls and evaluation-team creation remain unfinished. Redis loss/eviction/clock movement can change history; sorted-set memory grows with admissions within the minute. Tests use fake dependencies for HTTP and isolated Redis store checks, not live provider or whole-system E2E calls.

## Live budget admission

Every provider attempt now passes through the [live budget wrapper](live-budget-enforcement.md), after circuit admission and inside the retry allowance. Configure PRICING_CONFIG_JSON, BUDGET_MODEL_LIMITS_JSON and budget storage. The wrapper reserves operator-verified full input ceilings at uncached rates plus an explicit output cap. Missing setup returns 503; exhausted allowances return 429/budget_exhausted before any SDK call. Those failures are terminal and neutral to provider failure counts.

Each retry/fallback reserves separately. Valid normal/complete-stream usage settles with pinned prices and durable token breakdown; client-hidden usage is still observed. Unknown usage, interrupted streams and post-invocation errors retain holds. Cancellation before invocation releases known unused capacity. Settlement failures never replay a provider success. Single-completion text/function-tool billing is supported; image/audio, unrecognized billing extensions and above-limit output counts return 400. Admin budget status reports inference_enforced=true; readiness and reconciliation tooling remain separate concerns. No live provider capability/limit verification is claimed.
