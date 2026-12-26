# Trace worker and durable persistence

`apps/trace-worker` is an independent Bun process. It reads the gateway's Redis trace stream and persists validated metadata in PostgreSQL. It does not participate in request processing, budget settlement or provider access. Stopping this worker does not stop the gateway; events remain in Redis only within the producer/server retention boundary.

## Workspace and shared contract

The worker depends on the existing `@tomato/contracts` and `@tomato/database` workspaces, Bun's approved RedisClient and the already-used Zod package. The event schema moved from the gateway into `packages/contracts/src/trace-events.ts`; the gateway's former module re-exports it to preserve existing imports. Producer, consumer and persistence boundary now validate one schema instead of maintaining copies. Zod is a direct dependency of the contracts package; no new validation/provider technology is selected.

Team/key metadata is now validated as internal UUIDs, matching the existing database identity model. Previously accepted arbitrary strings in those fields are rejected rather than allowing a contact string into durable metadata. Anonymous request events still omit identity. Gateway tests use synthetic UUIDs accordingly; existing valid production events require no conversion. The producer's schemaVersion remains 1 because the actual trusted-ID production profile is unchanged; malformed historical strings are rejection records, not migrated event data.

## Running

Apply migrations before starting the worker, then configure the existing root `.env` DATABASE_URL and REDIS_URL. No provider/API key is needed. Missing or invalid URLs stop startup with a fixed message, without echoing credentials.

```sh
bun install --frozen-lockfile
bun run db:migrate
bun run dev:trace-worker
```

The root dev shortcut builds shared dependencies through Turbo, then starts Bun watch mode. For compiled startup, run `bun run build` and `bun run --cwd apps/trace-worker start`. Startup creates a random consumer name per process. All instances intentionally share the fixed stream `tomato:stream:traces` and consumer group `tomato:trace-persistence-v1`.

Run the gateway independently with its existing command. There is no worker HTTP server, Dockerfile or production deployment in this slice. Database/Redis remain private dependencies. Run the same migrations during deployment before new worker versions. Existing environment/database values are not modified by the implementation itself.

## Lifecycle

```text
XGROUP CREATE at 0, MKSTREAM
        ↓
XAUTOCLAIM one bounded pending scan → process recovered entries
        ↓
XREADGROUP new entries → validate → PostgreSQL commit → XACK
        ↓
200 ms cancellable wait, or 1 second after a cycle error
```

`redis/stream.ts` creates the group at ID 0, so first startup reads retained history rather than starting only at new arrivals. BUSYGROUP means the existing group is preserved, never reset. A failed cycle retries group initialization; this also recovers when Redis state/group was lost. Redis command replies are encoded inside small Lua wrappers to avoid runtime-dependent nested RESP normalization. No command blocks waiting for new messages.

Each cycle scans pending entries with XAUTOCLAIM using a 30-second idle threshold and COUNT 25. It saves the returned scan cursor for the next cycle, so recovery can advance beyond the first pending page. Recovered entries are processed before reading up to 25 new entries, preventing either source from permanently starving the other in a healthy cycle. Redis may scan more internal pending entries than it returns, but returned work is bounded. A crashed process's unacknowledged messages become eligible after the idle threshold; in-flight processing may also be reclaimed if it exceeds that threshold. Idempotent storage makes such overlap safe for records, though duplicate processing can occur. The worker does not implement lease heartbeats.

Messages are processed sequentially. A failure to store or acknowledge ends that cycle, leaves remaining delivered messages pending, and backs off rather than busy-looping. Later cycles continue scanning/recovering. Redis connection/command waiting is bounded at 1.5 seconds, automatic reconnect/offline queue is disabled, and a later command can create a new client. Database writes use two-second transaction acquisition/five-second transaction execution bounds. Rejection persistence uses a similarly bounded transaction. Unknown raw errors never enter logs or rejection content.

SIGINT/SIGTERM stops new work, interrupts sleeps and lets an in-flight persistence/ACK operation finish. A message read but not processed stays pending. The process closes Redis/database resources afterward. The ten-second shutdown watchdog can force exit; replay after restart handles unacknowledged committed records. There is no dependency on the gateway process exiting or restarting. Random consumer identities leave historical consumer-group metadata after restarts; operational cleanup should remove only consumers with no pending work, never blindly DELCONSUMER owners with unprocessed entries.

## Validation and quarantine

`process-message.ts` requires exactly one Redis field named `event`, bounds its UTF-8 payload to 8 KiB, parses JSON and validates the strict shared contract. The bound applies after a Redis batch is received; a private-stream writer must still obey payload limits because Redis/network allocation cannot be capped by this JSON check. No untrusted external ingress is introduced. Redis access controls/private networking remain required.

Valid events call the database store. Malformed fields, oversized payload, invalid JSON/schema and conflicting event IDs call `reject` with only:

- stream and Redis message ID;
- a closed reason code;
- a SHA-256 hash of the field list.

No raw malformed payload is stored or logged. Hashes support identifying repeated payloads but are not encryption and may permit guessing known inputs. This quarantine cannot reconstruct the original malformed event. Rejection records are unique per stream/message ID and safe to replay.

The worker ACKs malformed entries only after rejection persistence succeeds, then continues with the next entry. If PostgreSQL is unavailable, even malformed entries stay unacknowledged. This protects against silent loss while keeping a durable poison message from blocking the worker forever once storage is healthy. Deleted pending entries reported by Redis trimming are counted; their removed payload cannot be recovered or persisted.

## Persistence and deduplication

`packages/database/src/traces.ts` validates events again at the storage boundary. It canonicalizes flat metadata key order and computes a fingerprint before an insert-with-conflict-ignore inside a transaction.

- New eventId: persist one record.
- Same eventId and fingerprint: return duplicate, then ACK safely.
- Same eventId with different metadata: preserve the first record and persist an event_id_conflict rejection for the later Redis message, then ACK that message.

Crash after PostgreSQL commit but before ACK therefore replays without a second trace record. If ACK succeeded but its response was lost, it is safe either to see no pending work or ACK an already-acknowledged message. This is at-least-once processing with idempotent persistence, not a distributed transaction or an exactly-once queue guarantee. Reject records similarly use insert-with-conflict-ignore.

Generated additive migration 0005_trace_store creates:

| Table            | Purpose                                                                                                                           |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| trace_records    | event UUID, request UUID, optional team ID, kind, occurred/received timestamps, canonical fingerprint and validated metadata JSON |
| trace_rejections | stream/message identity, fixed reason, payload hash and timestamp                                                                 |

Indexes support future request timelines, team/date filtering and kind/date analysis. No query API or aggregation is added yet. These event records deliberately have no foreign key to an active team, key, request-summary or attempt-summary row: anonymous events, historical/deleted identities and out-of-order child/finalization events must persist independently. Every tenant attribution remains in validated metadata/columns; future API authorization must scope queries explicitly.

Handwritten migration 0006_trace_invariants adds metadata-field allowlist, identity consistency, kind/version/fingerprint and rejection-reason checks. The service validates the full shared schema; SQL checks are defense in depth, not a replacement for that validator. Existing migrations are unchanged. No existing record is reset and no budget arithmetic/table behavior is modified. Trace storage is append-only through this service; privileged database operators are not constrained by an application-level immutability guarantee.

## Failure and operational boundaries

Producer events can already be dropped before Redis, duplicated on lost acknowledgment, expire through stream retention or arrive after their parent request event. The worker cannot recover data that was never retained. Producer approximate MAXLEN can evict pending or unread entries during a long outage. Reclaim reports deleted pending entries, but unread trimmed entries cannot be counted accurately. PostgreSQL persistence improves durability only for consumed/committed events.

Every 30 seconds the worker logs fixed-name counters: inserted, duplicates, rejected, acknowledged, failures and trimmedPending. These are process-local operation counts, not a durable audit or consumer-lag dashboard; insertion can be counted before an ACK failure. They reset at restart. Cycle errors log only trace_worker_cycle_failed, never connection details. Pool/startup failures use fixed events too. Future observability work should add group lag, retained-volume/age monitoring, retention policy and query APIs. PostgreSQL trace/rejection records currently have no deletion/retention job, so storage grows with accepted traffic. Avoid raising retention or concurrency without measurement.

This completes task 2.14's consumer/persistence implementation, not M7 dashboards, latency percentiles, spend aggregation or complete request-span coverage. Budget records remain independently authoritative. No runtime provider-model verification or deployment availability claim is made.

## Verification

Unit/component tests use fake queue/store dependencies to verify persistence-before-ACK, database and ACK failures, replay after a simulated crash, pending cursors, bounded stop/backoff, malformed isolation and conflicting IDs. Shared schema tests reject arbitrary identity strings and raw fields. Transport tests check fixed BUSYGROUP handling, bad responses and sanitized connection failures.

Separate real Redis checks create unique disposable streams/groups, verifying retained-history startup, safe reinitialization, abandoned-message reclamation, active pending protection, trimmed pending accounting and concurrent consumer distribution. Separate real PostgreSQL checks in a new disposable database verify migrations twice/drift, concurrent event-ID deduplication, preserved first event on conflict, canonical ordering, anonymous/out-of-order records, sanitized rejection idempotency and SQL constraints. They do not run an entire worker against both real dependencies or a real gateway/provider; no whole-system E2E tests or provider credits are used. CI runs the same isolated checks against temporary services.
