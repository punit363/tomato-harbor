# Trace search, timelines and initial analytics

These read-only APIs run in the Express gateway under existing administrator authentication (`Authorization: Bearer <ADMIN_API_KEY>`). Inference team keys cannot read them. Startup injects `createObservabilityStore` from the existing database connection; there is no new service, dependency, configuration or migration. The worker must persist events before they become searchable. Every successful or handled error response uses `Cache-Control: no-store` after administrator authentication.

## Routes

| Route                                  | Purpose                                                                  | Additional filters                                                               |
| -------------------------------------- | ------------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| `GET /api/admin/traces`                | Latest terminal request event per request ID, newest first               | `status=success\|error\|cancelled`, `provider=openai\|gemini`, `limit`, `cursor` |
| `GET /api/admin/traces/:requestId`     | Chronological request, attempt and budget events                         | None                                                                             |
| `GET /api/admin/observability/summary` | Request totals, error rate, p50/p95 latency and exact confirmed spending | None                                                                             |
| `GET /api/admin/observability/spend`   | Confirmed spending grouped and paginated by team                         | `limit`, `afterTeamId`                                                           |

Search, summary and spend accept `from`, `to` and `teamId`. Dates are UTC ISO datetime strings ending in `Z`; the interval includes `from` and excludes `to`. Default: the preceding 24 hours. Maximum: 31 days. `teamId` is an internal UUID; uppercase IDs are normalized. The administrator can query all teams or one team; these are not tenant-facing endpoints. Unscoped trace metrics also include anonymous rejections. Team-scoped metrics include only events carrying that team ID.

`limit` defaults to 50, with a range of 1–100. Unknown query parameters, repeated scalar parameters, malformed identifiers/cursors, invalid limits and reversed/oversized windows return HTTP 400 with `invalid_observability_query`. Request IDs are UUIDs; a valid ID with no persisted events returns 404 `trace_not_found`. Missing database configuration or storage/validation failure returns sanitized 503 `observability_unavailable`, never a fabricated zero result or driver error.

## Search and pagination

```sh
curl --get "$GATEWAY_URL/api/admin/traces" \
  -H "Authorization: Bearer $ADMIN_API_KEY" \
  --data-urlencode 'from=2026-12-25T00:00:00Z' \
  --data-urlencode 'to=2026-12-26T00:00:00Z' \
  --data-urlencode 'provider=gemini' \
  --data-urlencode 'limit=20'
```

The response contains `window`, sanitized `items`, `nextCursor` and `coverage: "persisted_terminal_events_only"`. Reuse the returned `window.from`, `window.to`, all original filters and `nextCursor` on subsequent calls. The cursor is a base64url-encoded timestamp/event-ID keyset, not a credential. It is validated and never interpolated into SQL. Equal timestamps use event ID as a deterministic tie breaker.

Request records are deduplicated by request ID within the filtered window, choosing the latest timestamp/event ID. Status filtering happens after that selection; an earlier error cannot override a later successful terminal record. A provider filter means **a persisted attempt used that provider**, including a failed attempt; it does not identify the final successful provider. Child events without a terminal are absent from search but retrievable by request ID through the timeline endpoint.

Results are eventually consistent, not a cross-page database snapshot: late worker writes can appear behind an existing cursor. Restart the search to reconcile late events. Reusing the explicit window avoids the default window moving between pages.

## Timeline interpretation

```sh
curl "$GATEWAY_URL/api/admin/traces/$REQUEST_ID" \
  -H "Authorization: Bearer $ADMIN_API_KEY"
```

The response contains `requestId`, `events`, `terminalObserved`, `truncated` and `coverage: "may_be_incomplete"`. Events are ordered by occurrence time and then event ID, independently of delivery order. At most the earliest 500 events are returned. `truncated: true` means more persisted events exist; this API does not yet paginate an unusually long timeline. `terminalObserved` describes the returned slice, not unseen events.

A typical fallback history contains an OpenAI attempt with `status: error`, a Gemini attempt with `status: success`, a request terminal event, and budget events for individual reservations. Budget finalization can arrive after the terminal response. Attempt IDs, ordinals and reservation IDs correlate the records. Timestamps mark event occurrence, generally completion; durations describe the measured operation, not an independent start event. Overlapping attempt/budget durations must not be added together. `firstChunkMs` is time to the first parsed upstream event, which may be hidden usage, not necessarily the first visible token.

Only strict operational metadata is returned. Model names remain SHA-256 hashes, and there is no prompt, response, tool argument, raw URL, raw error, credential or customer identifier content. The producer records distinct execution events for retries, with IDs, ordinals, durations and outcomes. Fine-grained transport/circuit phase spans are not reconstructed. A terminal record does not prove every child event survived. Missing terminals may reflect an in-flight request, delay, upstream loss or a process crash. These APIs cannot distinguish those possibilities.

## Metric definitions and exact money

`summary.traffic` includes string-valued `requests`, `successes`, `errors`, `cancellations`, `latencySamples`, and numeric/null `errorRate`, `p50Ms`, `p95Ms`.

- Requests: one latest persisted terminal record per request ID inside the occurrence-time window. Attempts and budget events do not increase traffic counts.
- Error rate: terminal records with `status: error` divided by all selected terminal records. Cancellation is reported separately. No requests produces `null`, not a zero success/error claim.
- Fallback attempt rate: requests that tried another provider divided by requests with at least one routing attempt and known fallback metadata. The response includes `fallbackAttempts`, `routingSamples`, and nullable `fallbackRate`.
- Latency: continuous percentiles of available request `durationMs`, not attempt durations or time to first visible token. Missing samples are excluded and exposed through `latencySamples`. An empty sample set produces null percentiles. These are persisted observations, not complete ingress measurements.
- `confirmedSpend`: string-valued settlement count, tokens and nanorupees from `budget_settlements.created_at` within the same interval. This is settlement-time reporting, independent of the reservation's original UTC budget month and the trace occurrence time. A provider may have consumed usage that remains uncertain and unconfirmed; it is excluded.
- One rupee is 1,000,000,000 nanorupees. Money/tokens/counts remain exact decimal strings through SQL and JSON; callers must not convert large totals to JavaScript `Number`. For example, `"9007199254740993"` survives unchanged. Display INR with decimal/string arithmetic.

`summary.sources` explicitly identifies traffic and settlement provenance. `spend` returns the same confirmed totals per team, UUID-sorted, with `nextTeamId` for pagination. Pass it as `afterTeamId` with the original window/team filter. Teams with no settlements are absent. Global summary totals cover all matching settlements, not just a spend page.

Durable settlement rows, rather than budget trace events, are authoritative for confirmed spend. Trace replay, drops or misleading duplicated budget events cannot charge or alter these totals. Held/uncertain reservations and unconfirmed estimates are not presented as confirmed charges. No provider-specific spend is inferred from the ledger's team totals.

## Boundaries, performance and verification

Database work lives in `packages/database/src/observability`; HTTP filter validation, controllers and routes live in their corresponding gateway folders. Parameterized Prisma SQL performs deduplication and quantiles in PostgreSQL. Queries use bounded windows/pages and a five-second statement timeout inside an eight-second repeatable-read transaction with a two-second acquisition allowance. Summary reads traffic and ledger totals from one database snapshot, while their underlying event sources can still have different ingestion delays. Existing indexes are reused; analytics over large histories may time out and require measured indexing/aggregation work later.

Gateway component tests inject a fake store and verify authentication, validation, cursor transport, exact JSON values, partial histories and opaque failures. PostgreSQL component tests independently verify real SQL, deduplication, team/time boundaries, tied cursor pagination, provider-attempt filtering, chronological/truncated timelines, quantiles, empty results and ledger provenance/precision. Run `TRACE_COMPONENT_TEST_URL=<disposable PostgreSQL URL> bun run --cwd packages/database test:traces` after migrations. Existing CI already runs this suite. No paid provider calls or whole-system end-to-end test are required for these checks.

This delivers initial read APIs, not the dashboard or all M7 requirements. Requested/preferred/serving attribution is now available through optional trace fields and additive chat response headers; see [provider attribution](provider-attribution.md). Cache metrics, prompt/agent correlation, fine-grained phase spans, aggregation/retention jobs and production benchmarks remain separate work. No inference, budget enforcement or provider routing behavior changes.

## Refund agent session search

The refund agent sends `X-Tomato-Session-Id` with each gateway request. The gateway records a normalized version-4 UUID as `sessionId` only for authenticated team requests. Missing, malformed and duplicate values are ignored. The UUID correlates requests but grants no access and carries no customer identity. The trace worker persists it alongside the existing request ID on request, attempt and budget events.

In **Traces**, enter the refund agent team UUID and the session UUID shown under **Tool activity**. The administrator search endpoint accepts `sessionId` only when `teamId` is present. It finds completed requests for that team and session within the selected timeframe, with the same filters and cursor rules. Individual timelines show the session UUID and may still lag asynchronous persistence. During an upgrade, apply the migration and upgrade the trace consumer before enabling the new event producer.
