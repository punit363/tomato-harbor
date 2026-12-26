# Hosted Gemini embeddings foundation

Task 3.01 uses the user's selected hosted Gemini API rather than the earlier proposed local E5/ONNX model service. It is a small `apps/gateway/src/embeddings` module, not another workspace/process. There is no model download, native inference dependency, GPU or new HTTP endpoint. Existing `GEMINI_API_KEY` supplies server-side credentials independently of chat-model configuration.

The future gateway cache component is the consumer. This slice provides and verifies embeddings; it does not yet run inside chat completions, persist vectors or reuse answers. pgvector storage, cache eligibility/tenant isolation, TTL, thresholds and metrics remain following tasks. Avoid exposing the module as a public API or connecting it to inference before the corresponding access, accounting and cache policy controls are integrated.

## Profile and configuration

The initial supported profile is deliberately fixed:

| Setting          | Value                                                                                    |
| ---------------- | ---------------------------------------------------------------------------------------- |
| Provider/model   | Gemini Developer API / `gemini-embedding-001`                                            |
| Task             | `SEMANTIC_SIMILARITY` for question-to-question comparison                                |
| Dimensions       | 768, validated exactly                                                                   |
| Normalization    | Explicit stable L2 normalization                                                         |
| Input policy     | Preserve original non-PII text; reject PII/unsafe content and reserved redaction markers |
| Token limit      | Same-model preflight must report at most 2,048 tokens                                    |
| Local text bound | 16,384 UTF-8 bytes                                                                       |

Google documents the text-only [model's token/dimension limits](https://aistudio.google.com/docs/models/gemini-embedding-001), [task types and normalization](https://aistudio.google.com/docs/embeddings), and [native API](https://aistudio.google.com/api-reference/embeddings/embed-content). The stable text-only model is sufficient for this use case; newer multimodal models are not silently substituted.

`GEMINI_EMBEDDING_MODEL` defaults to `gemini-embedding-001`; other values fail configuration validation without echoing their contents. The fixed endpoint cannot be overridden through client input or environment URLs. `createConfiguredEmbeddings` returns undefined without a key. It needs neither `GEMINI_MODEL` nor an OpenAI credential. Root `.env` is unchanged; `.env.example` and Turbo dev environment forwarding document the setting.

`embeddingProfile.id` fingerprints provider, model, task, dimension, normalization, input policy and pipeline version, excluding credentials and text. Later storage must isolate incompatible profiles. The profile object is frozen; vectors/results are independent returned data. The fingerprint identifies our configured pipeline, not an independently verified checksum of Google's hosted model weights. Provider-side drift still requires evaluation/re-embedding decisions.

## Flow and code boundaries

1. `assertEmbeddingInput` checks shape, emptiness and byte size, then reuses the existing pure PII/structured-input inspector. PII-bearing input or `[PHONE]`, `[EMAIL]`, `[AADHAAR]`, `[PAN]` markers are ineligible. They are rejected before any API request rather than embedded into a potentially shared personalized candidate. Existing guard detection limitations still apply.
2. `createGeminiEmbeddings` admits bounded work and reserves two local call slots. One total deadline covers preflight, network waits and body reads. There is no waiting queue or automatic retry.
3. `createEmbeddingTransport` calls the same model's `:countTokens` endpoint with the exact preserved text. A missing, malformed or excessive token count prevents the subsequent embedding request. We do not approximate token counts or truncate text.
4. It calls `:embedContent` with native top-level `taskType` and `outputDimensionality`. A live contract probe found that a newer nested config shape could return HTTP 200 while leaving dimensions at 3,072. The module uses the verified effective fields and rejects unexpected returned dimensions rather than slicing vectors or assuming success means correct settings.
5. Response validation requires 768 finite numeric values and a nonzero vector. Scaling before L2 normalization avoids overflow/underflow for extreme finite coordinates. Return vector, profile ID, duration and `countedInputTokens`. Reported duration starts after local input/admission checks and covers token preflight through normalization.

`countedInputTokens` is a preflight report, not a claim of settled embedding billing usage. The module is not connected to the chat usage ledger and makes no claim that a key's actual billing tier can be inferred from its value. Google lists a free tier for this model; no account/billing settings are changed. Future paid/public cache integration must account for embedding usage and enforce appropriate allowances before dispatch.

Topic policies and authentication remain the future caller's responsibility: use this module only after those admission checks. Do not share answers simply because vectors match. PII markers are conservatively ineligible, including literal user-authored markers; cache bypass is preferable to unsafe answer reuse. Module failures are typed signals for future cache bypass, not a new reason to take inference down. Ordinary inference is unchanged in this slice.

## Failure controls and privacy

Defaults are two concurrent operations, ten reserved outbound calls per rolling minute and a ten-second total operation deadline. Every embedding operation reserves both count and embed slots atomically in the process, even if only preflight executes or later fails. There is no quota refund on failed/cancelled preflight and no hidden retry. This is conservative request admission, not a provider quota guarantee.

A provider 429 starts a bounded `Retry-After` cooldown, defaulting to sixty seconds. Concurrent responses preserve the longest outstanding deadline; a shorter later response cannot reduce it. Concurrency overflow returns `embedding_busy`; local/provider quota returns `embedding_rate_limited`. These controls are per client/process, not shared across replicas or other uses of the Google project. Google's actual quotas are [project/model/tier dependent](https://aistudio.google.com/docs/rate-limits); distributed admission will be needed when multiple callers/replicas consume embeddings.

Cancellation is checked before dispatch and between calls; a late count response cannot start embedding after cancellation or timeout. Fetch and response-reader cancellation are propagated. The promise deadline also protects against a stalled transport/body; a noncompliant injected transport can outlive cancellation, but cannot advance to another call. No uncancellable work is placed in an unbounded queue.

Response bodies are bounded to 128 KiB and decoded as valid UTF-8 JSON. Invalid JSON, dimensions, values or counts return `embedding_invalid_response`. Auth/rejection/network/timeout errors use static `EmbeddingError` codes. Raw error bodies, request text, vector values, credentials and arbitrary abort reasons are not retained in error objects, logs or trace events. Credentials appear only in the `x-goog-api-key` header; redirects are disabled to prevent forwarding them elsewhere. Error bodies are cancelled without parsing.

## Verification and live smoke

Default tests use only injected transports; CI never calls Gemini or requires a key. They cover field placement, fixed endpoint/header handling, input/PII rejection, token preflight, stable profile identity, vector normalization, malformed/large bodies, quotas/cooldown, concurrency, network errors, cancellation and deadlines including ignored aborts/late responses. Existing chat, routing, guardrail and accounting regression suites remain active.

Run the explicitly authorized integration smoke from the repository root:

```sh
bun run --cwd apps/gateway verify:embeddings --live
```

Without `--live` the script exits before provider work; a subprocess regression protects that opt-in. It reads the existing root `.env`, embeds four short synthetic English/Hindi examples and uses one oversized synthetic input to verify token-limit rejection. A run makes four embedding requests and five token-count requests at most. It prints profile/configuration and aggregate shape/norm/token/latency/similarity observations, never keys or vectors. It does not exercise the complete multi-service platform or write database state.

The smoke checks that one refund paraphrase scores higher than an unrelated cake question. This is a basic integration sanity check, not a calibrated threshold, language-quality benchmark or proof of safe cache reuse. A broader positive/negative dataset and entity/negation checks remain necessary when implementing semantic caching. Live measurements are recorded in the [integration smoke note](benchmarks/gemini-embedding-smoke.md).

No schema migration, database model, Docker service or new dependency is needed for this foundation. No public embeddings API, full-system E2E, production deployment or completed semantic cache is claimed.
