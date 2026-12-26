# Asynchronous trace producer

This slice publishes metadata events from the gateway to Redis Streams. An independent [trace worker](trace-worker.md) now validates and persists stream events in PostgreSQL; analytics aggregation and dashboard remain separate work. It begins M7 observability; an emitted event does not prove that a durable trace record exists. Durable budget accounting remains authoritative and independent of trace availability.

## Event flow

```text
HTTP request → request trace context → existing auth/RPM/chat/provider processing
                      │                         │
                      │                  attempt + budget events
                      └──────── metadata events ┘
                                      ↓ synchronous, bounded enqueue only
                                local memory buffer
                                      ↓ background timer
                           dedicated Bun Redis connection
                                      ↓
                            tomato:stream:traces
```

`tracing/request-trace.middleware.ts` runs after request-ID creation and before authentication/JSON parsing. It selects only the fixed inference POST route, including Express's case/trailing-slash behavior; it never records request URLs, queries, body fields, custom request IDs or headers. Authentication and malformed JSON rejections therefore get a terminal request event too. Other routes are not inference traces.

`tracing/trace.context.ts` uses Bun's Node-compatible AsyncLocalStorage to carry a server-generated request ID, a reference to the trusted authenticated identity and an attempt sequence. Every attempt gets a new server-generated UUID, with monotonically increasing ordinals within that request. Concurrent requests keep independent contexts. Request identity comes from existing authentication, never from trace headers or body parameters. Events include event UUIDs for consumer deduplication, schema version 1 and UTC timestamps. No session headers are accepted in this slice; agent-session correlation is later work.

`providerWithTrace` wraps the budget/SDK-timeout provider inside circuit retry execution. Every retry and alternate-provider invocation has its own attempt event. Attempt duration includes budget admission, SDK execution and accounting finalization; it is not isolated provider latency or gateway-overhead measurement. firstChunkMs measures time to the first parsed upstream chunk, including a usage-only chunk, rather than first visible token. Provider name is a closed enum; modelHash is SHA-256 of the configured model ID. Raw requested/configured model strings are not persisted. Ordinal/provider differences let consumers derive retry/fallback sequences; policy ranking and skipped-open-circuit timelines are not implemented here.

The budget finalizer emits separate settled/uncertain/released/release_failed events with its reservation ID. Settled events include confirmed input/cache/output counts, exact total nanorupees and pricing version. Unknown usage does not invent counts or costs. A budget event shares its attempt ID through the context, even when finalization occurs after client cancellation. Separate events are needed because a client response can finish before late accounting cleanup. A budget event reporting uncertain means the hold is conservatively retained; it does not guarantee that the uncertain-state write succeeded. The PostgreSQL record is authoritative.

The request emits exactly one terminal event on response finish or premature close. Status distinguishes HTTP success, rejection/error and cancellation. A caught failure after SSE starts explicitly marks the request failed despite HTTP 200. Authentication failures omit identity. Stream consumption exit/cancellation cleans up underlying iterators as before; instrumentation never restarts a provider. An attempt can finish after its parent request event during cancellation/deadline cleanup, so consumers must not assume append order is a complete timeline or wait for a single final event before accepting children.

## Privacy contract

`trace.events.ts` is an explicit strict allowlist. It excludes prompts, response text, tool arguments/results, phone/email/identity numbers, authorization/provider keys, raw URLs and raw exception payloads. Error codes are closed enums; unknown failures become internal_error. It rejects unknown fields and oversized metadata before queueing. Published entries contain only an `event` JSON field and the fixed Redis-generated stream ID. Identity IDs are trusted internal identifiers; they are not raw API credentials.

Only operational metadata is emitted; no sanitized-preview promise is made before guardrails exist. Model hashes are identifiers, not encryption or a guarantee that model names cannot be guessed. Trace metadata still requires private-network and authenticated-admin handling. This implementation does not redact traffic sent to providers; PII guardrails remain separate work.

## Bounded delivery

Production defaults in `trace-producer.ts`:

| Setting                            | Value                                                    |
| ---------------------------------- | -------------------------------------------------------- |
| In-memory capacity                 | 1,000 events, including the current head being published |
| Maximum retained age               | 30 seconds, measured with a monotonic process clock      |
| Background interval                | 100 ms                                                   |
| Maximum publishes per turn         | 50                                                       |
| Publisher wait per append          | 600 ms                                                   |
| Redis client connect/command bound | Existing 500 ms                                          |
| Redis stream                       | tomato:stream:traces                                     |
| Stream retention                   | Approximate MAXLEN 100,000 entries                       |

`emit` validates, copies/serializes and enqueues synchronously. It does not call Redis, await a worker, write a database record or schedule an unbounded promise per request. At capacity it drops the newest event and increments overflow. A single background drain serializes XADD commands, retains failed entries for a later turn and expires old entries. Concurrent flush calls share the same drain. Emission and context failures are swallowed at the instrumentation boundary so observability cannot change inference/accounting outcomes.

Startup owns a **separate** instance of the existing approved Bun Redis client for tracing. It uses the same REDIS_URL/server but cannot close the admission client's connection on a tracing command timeout. This separates connection failures, not CPU/memory/server resource contention. A Redis server outage still affects required RPM/circuit admission independently; the trace producer does not promise inference works when those required dependencies are down.

A timed-out/lost XADD reply can follow a successful append. Retrying preserves eventId but may duplicate entries. The worker deduplicates eventId and preserves independent out-of-order records; future analytics must still tolerate omissions and partial traces. This is best-effort bounded telemetry, not exactly-once delivery. Stream MAXLEN trimming can evict unconsumed events; it is a retention cap rather than durable backlog protection. A crash loses buffered events and process counters; Redis persistence is only what deployment config provides.

On graceful shutdown the HTTP server drains first, then startup attempts one bounded producer turn before closing it and its Redis connection. Remaining queued entries are counted as shutdownDropped; the existing ten-second shutdown watchdog can force termination before a drain completes. close cancels periodic drains and refuses new events. A direct caller may invoke flush for tests or shutdown, but live HTTP handlers never await it. A producer rejection/missing transport cannot reject a request or roll back a budget settlement.

## Producer counters

`GET /api/admin/observability/producer` uses existing administrator authentication and no-store. It returns process-local accepted, published, invalid, overflow, expired, shutdownDropped, publishFailures, rejectedAfterClose, queued, capacity and closed values. No bodies or connection diagnostics are returned. Missing injected producer status reports configured=false; normal runtime always creates the producer. A published count means Redis acknowledged append, not consumer persistence. Counters reset on restart; queue count is current local memory, not Redis consumer lag. Aggregate hit rates, request latency percentiles, spend by team and historical trace search require the later query/analytics slices over the worker-persisted records.

No new dependency, migration or environment variable is introduced. Redis Streams and Bun's Redis client were already approved. Monitor the private deployment's memory, queue losses and Redis retention before raising throughput; no performance target is claimed from these component checks.

## Verification

Fake-transport producer tests cover delayed/background delivery, overflow, expiration, publisher timeout, concurrent drain coalescing, stable event IDs on retry, strict privacy validation and shutdown losses. Single-service HTTP tests use fake identity/RPM/circuit/budget/provider dependencies to cover normal/stream requests, retry/fallback ordering, hidden usage, auth/JSON/budget rejection, SSE failures, interleaving, actual disconnects, a throwing sink and a stuck publisher. The status endpoint is checked for admin authorization.

A separate isolated store check appends and reads one event in a unique disposable Redis stream, then deletes only that test stream. It runs through the existing Redis component test command and CI service. No real provider, gateway-to-Redis-to-provider E2E scenario, existing database mutation or API credit usage is involved.
