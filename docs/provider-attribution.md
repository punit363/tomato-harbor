# Actual provider and fallback attribution

A fallback provider wrapper has a preferred identity so it can participate in the existing provider interface. That identity does not establish which candidate actually answered. The gateway now tracks the response source separately for each HTTP request.

## Client contract

Standard completions and SSE responses expose these additive HTTP headers when a provider response is committed for delivery:

| Header                         | Meaning                                                                                                                           |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| `X-Tomato-Provider`            | Candidate provider that supplied the response: `openai` or `gemini`                                                               |
| `X-Tomato-Model-Hash`          | SHA-256 of the selected configured model ID, matching the target used for routing and pricing                                     |
| `X-Tomato-Response-Model-Hash` | SHA-256 of the provider-reported `model` in the completion or first upstream chunk, when available                                |
| `X-Tomato-Fallback`            | `true` if the serving provider differs from the original preferred provider; otherwise `false`                                    |
| `X-Tomato-Route-Attempts`      | Number of candidate executions entered by routing, including circuit/admission checks; excludes retries within the same candidate |

The original preference is resolved from the authenticated team’s eligible policy candidates and requested model before chaos exclusion or circuit checks. Explicit supported models prefer their configured provider. `auto` and unknown models retain the existing default-provider selection. Team defaults, route overrides and ranking are described in [team routing](team-routing.md).

The normal OpenAI `model` field remains exactly as returned by the provider, including aliases or versioned names that differ from the configured target. The selected target hash and reported-model hash deliberately describe different values. No completion fields, tool-call payloads, SSE event types or `[DONE]` behavior are rewritten. Custom headers contain fixed provider names, hashes, booleans and counts, not raw requested/configured model strings. Hashes are identifiers, not encryption or a guarantee that guessable model names are secret.

Example: OpenAI fails twice, then Gemini succeeds:

```text
X-Tomato-Provider: gemini
X-Tomato-Model-Hash: <hash of configured Gemini model>
X-Tomato-Response-Model-Hash: <hash of provider-reported model>
X-Tomato-Fallback: true
X-Tomato-Route-Attempts: 2
```

There are three execution-attempt events (OpenAI, OpenAI, Gemini), but two routing candidates. A retry that recovers on OpenAI reports `fallback: false` and one route attempt. Chaos exclusion of the preferred OpenAI provider followed by a Gemini answer reports fallback with one entered route candidate. An open OpenAI circuit followed by Gemini counts two candidate entries but only Gemini has a provider-execution event. Counts do not prove an upstream API call or billable execution.

Use the official SDK's existing response access to inspect headers:

```typescript
const { data, response } = await client.chat.completions
  .create({ model: "auto", messages: [{ role: "user", content: "Hello" }] })
  .withResponse();

console.log(response.headers.get("x-tomato-provider"));
console.log(response.headers.get("x-tomato-fallback"));
console.log(data.model);
```

For streaming, use `.create({ ...request, stream: true }).withResponse()` and iterate `data` normally. No custom SSE parser is needed.

## Request flow and state ownership

1. `createChatCompletion` validates the request, creates one `createResponseAttribution` object and attaches its snapshot to the existing request trace context. It retains the original preference even if a chaos hook excludes that provider.
2. `providerWithFallback` notifies the request-local observer when entering a candidate and when that candidate returns a completion or its first upstream chunk. These callbacks carry the real candidate identity; they never use the fallback wrapper's preferred name to label the response.
3. A candidate response is only provisional until output is committed. For ordinary completions, the controller commits headers immediately before JSON serialization. For SSE, `streamChat` invokes the commit hook immediately before the first event is written; a clean hidden-usage-only stream also commits when sending `[DONE]`.
4. On commit, attribution records the serving provider, configured model and first reported model hash. Stream attribution describes the source, not a prediction that the stream will finish successfully.
5. `emitTrace` adds request intent to request, attempt and budget metadata. Terminal request events additionally receive serving metadata when output was committed. `providerWithTrace` retains each attempt's own provider/model, reported model hash when observed, fallback flag, duration, ordinal and outcome.
6. Closing the response freezes attribution. A late completion of an aborted/expired operation cannot rewrite the finalized request's state. State lives in a request-local closure, not shared mutable provider properties, so concurrent requests cannot overwrite each other.

## Failure behavior

| Scenario                                       | Client headers                        | Terminal trace                                                                               |
| ---------------------------------------------- | ------------------------------------- | -------------------------------------------------------------------------------------------- |
| Normal answer                                  | Actual source and `fallback: false`   | Serving metadata plus success                                                                |
| Successful alternate                           | Actual alternate and `fallback: true` | Original preference, alternate and success                                                   |
| Authentication/malformed JSON                  | No attribution headers                | No parsed routing intent or serving metadata                                                 |
| Valid request but no configured provider       | No attribution headers                | Requested hash, zero candidates, no preference/source                                        |
| Budget rejection before provider execution     | No attribution headers                | Preferred/requested metadata, candidate count, no serving source                             |
| All candidates fail before output              | No attribution headers                | Attempted fallback where applicable, error, no serving source                                |
| Stream fails after visible output              | Original source headers retained      | Serving source plus error/cancellation; never success merely because HTTP status is 200      |
| Hidden usage followed by error, usage excluded | No attribution headers                | Attempt metadata shows the observed provider/model; terminal has no committed serving source |
| Caller disconnects after output                | Already-sent source headers remain    | Cancellation with committed source; pending budget usage retains existing uncertain handling |

After any upstream chunk, even hidden usage, existing retry/fallback logic forbids switching providers. These changes do not splice streams. A mid-stream error sends the existing sanitized SSE error and no success `[DONE]`; source headers cannot and should not be rewritten. A header is not proof the client consumed every byte.

## Persisted metadata and accounting

The shared trace contract gains optional `requestedModelHash`, `preferredProvider`, `preferredModelHash`, `responseModelHash`, `fallback`, `fallbackAttempted` and `routeAttempts` fields. Request-level `provider`/`modelHash` identify the committed source. On attempt events, those fields always retain that attempt's own provider/configured target; a failed attempt is not relabeled as the eventual winner. `fallback` on an attempt compares that attempt with the original preferred provider. On a request it compares the committed source with that preference. `fallbackAttempted` records that an alternate candidate was entered even if none answered.

Requested model values can contain arbitrary caller text and therefore are hashed before tracing. Reported/configured model strings are also hashed. Only parsed safe metadata enters the existing bounded producer, shared-schema worker and PostgreSQL store. Search/timeline endpoints return the new optional fields without reconstructing missing data. Old records remain readable and may have no attribution fields.

Failed-attempt and successful-response usage remain separately accounted. No reservations, settlements, pricing, usage normalization, rate limits or circuit policies change. Two failed OpenAI attempts may retain uncertain holds while Gemini's confirmed usage settles once; the response does not aggregate unknown failed-attempt usage into the successful provider's `usage` field. Ledger-derived analytics remain authoritative for confirmed spend.

## Migration, rollout and limitations

Apply `0007_trace_attribution` before emitting extended trace events. This hand-authored invariant migration atomically replaces the JSON metadata allowlist and validates new hash/provider/boolean/count fields, with a five-second lock acquisition timeout and thirty-second statement timeout. It preserves trace rows and uses an explicit transaction so a failed replacement cannot leave the allowlist removed. It takes a table lock and scans existing rows; schedule the migration appropriately for a large trace store.

Rollout order: apply migration; deploy readers/worker with the extended shared contract; then enable the new gateway producer. Drain old strict readers/consumers before new events arrive. Older strict contracts reject unknown fields, so mixed old consumers can quarantine new messages and old read APIs can reject new rows. A rollback can stop the new producer, but must retain compatible readers/workers and the expanded allowlist for already persisted/queued events. No schema-version bump, column change, new service, dependency, environment variable or paid provider request is introduced.

This is metadata attribution, not proof of upstream model internals or answer quality. The reported model is a provider claim. For streams its hash is from the first upstream chunk and does not change with later chunks. Trace delivery can still drop or delay events, so a terminal record cannot establish a complete history. Fine-grained circuit/queue/transport phase spans and a dashboard remain separate features; existing retry execution events already have distinct ordinals, IDs, durations and outcomes.

## Verification

Single-service HTTP tests with fake providers cover fallback in both directions, retry recovery, explicit/unknown models, concurrent requests, actual versus configured model IDs, chaos/circuit exclusions, budget/auth/JSON failures, exhausted fallbacks, partial and hidden-usage streams, SDK JSON/SSE/tool parsing, and cancellation attribution. A state test verifies late callbacks cannot mutate closed attribution. No live provider credentials are used.

Worker component tests verify shared-schema acceptance/rejection. Independent PostgreSQL component tests verify replay-safe storage, search/timeline round trips beside legacy events and direct database invariant rejection of raw/malformed metadata. Migration verification applies migrations twice, checks drift, and separately upgrades a database containing a legacy trace. These component checks do not constitute cross-service end-to-end validation.
