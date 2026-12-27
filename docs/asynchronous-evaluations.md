# Asynchronous evaluation runs

Task 4.05 executes the versioned synthetic dataset outside HTTP request lifetimes. The gateway owns authenticated APIs; the separate Bun `apps/eval-worker` process owns durable dispatch, execution and recovery. PostgreSQL is authoritative. Redis Streams contains only run IDs, never credentials, prompt text or model output. Dataset ground truth is reserved for later scoring.

## Setup

Apply migrations 0029–0031 before starting the new gateway. Existing API keys, prompts, versions, production pointers, traces and budgets are retained; migration 0029 adds a supporting compound key index and evaluation tables. Migration 0030 adds bounds and a terminal-result UPDATE guard. Migration 0031 uniquely binds each worker credential to one run and indexes the authentication join.

Run `bun run build`, then start the gateway normally and `bun run dev:eval-worker` (or `bun run --cwd apps/eval-worker start` after building). The worker uses existing `DATABASE_URL` and `REDIS_URL`, plus `EVAL_GATEWAY_ORIGIN=http://127.0.0.1:4000` and optional `EVAL_CONCURRENCY=1` (maximum 2). The origin must have no credentials, path, query or fragment. Deploy it on the private network with the gateway. Redirects are rejected to protect temporary credentials. The worker never reads upstream provider keys or an administrator key.

The team must have configured routing, budgets, guardrails and operator-verified pricing/model limits for actual inference. No prices, model IDs or input ceilings are invented by this feature. The team owns the cost of its evaluation attempts.

## Dataset and compatible prompts

Authenticated GET `/v1/evaluation-datasets` returns catalog metadata. GET `/v1/evaluation-datasets/refund-resolution/1` returns the 24 synthetic cases and expectations. See [dataset semantics](evaluation-dataset.md).

Use admin prompt APIs to save immutable versions declaring exactly `issue`, `order_context` and `refund_policy`. The shared `refundEvaluationPrompt` is a compatible starting template. The run captures source text for each explicit version and the dataset fingerprint. Production promotion after run creation cannot change that run's inputs. The worker verifies the bundled dataset fingerprint before making requests.

## Run API

All endpoints use normal team API-key authentication, independently of the contest's public `/api/eval` hooks.

POST `/v1/evaluations`:

```json
{
  "idempotencyKey": "12345678-1234-4234-8234-123456789abc",
  "datasetId": "refund-resolution",
  "datasetVersion": 1,
  "promptName": "refund",
  "promptVersions": [1, 2],
  "targets": [
    { "provider": "openai", "model": "YOUR_CONFIGURED_OPENAI_MODEL" },
    { "provider": "gemini", "model": "YOUR_CONFIGURED_GEMINI_MODEL" }
  ],
  "maxOutputTokens": 512
}
```

HTTP 202 returns `runId`, `created` and `statusUrl`, plus a Location header. Repeating the same key and definition returns the same run; changing selections under the key returns 409. Different prompt versions/targets cannot repeat within a run. Up to two versions and two configured targets yield at most 96 case executions for the current dataset. Output caps are 1–1024, further constrained by normal model limits. At most two queued/running runs per team are admitted; excess returns 429 with Retry-After. Invalid selections return 400; absent/inactive scope or prompt returns 404; unavailable storage returns a sanitized 503.

- GET `/v1/evaluations?after=<uuid>` lists at most 50 runs ordered by ID, with a next cursor.
- GET `/v1/evaluations/:runId` returns pinned selection metadata and per-status progress counts.
- GET `/v1/evaluations/:runId/results?after=49` returns at most 50 case records ordered by zero-based caseIndex, with a next cursor. Foreign/inactive scope returns 404.

Every read is tenant-scoped and no-store. Responses never include worker access credentials or digests. A run moves from queued to running, then completed, completed_with_errors or failed. GET remains the recovery path after an uncertain POST response.

## Execution and accounting flow

1. A short transaction locks the active team, verifies the creator key, resolves immutable versions, checks idempotency/capacity and writes the job plus pending matrix rows. HTTP returns without waiting for inference or Redis.
2. The worker periodically publishes due job IDs. Only successful XADD updates notifiedAt; queued/expired jobs are re-notified after 30 seconds. Notifications can be duplicated or lost without losing the durable job.
3. A worker acquires a 120-second PostgreSQL lease, revokes any old worker key, and issues a normal team key with 30 RPM. Only its digest is stored; the raw key exists in worker memory. Authentication maps it to the creator’s rate-limit identity, caps its RPM at the lower of 30 and the creator’s limit, and checks the live lease and creator revocation. Multiple runs cannot create new RPM buckets. Heartbeats run every 20 seconds. Two workers cannot own the same live lease.
4. The worker claims pending cases before sending requests. Starts are spaced by EVAL_REQUEST_INTERVAL_MS (default 2100 ms; configurable 2100–15000 ms) across its lanes, with concurrency 1 by default (maximum 2), a 75-second HTTP timeout and a 30-minute processing deadline anchored to the run’s first start, including across recovery. Runs older than 24 hours are not started.
5. Each request goes through POST `/v1/chat/completions`, with an explicit model, provider, `x-tomato-eval: pinned` and no-store. The gateway filters eligible candidates to exactly that target and bypasses answer caches. Unknown/disallowed targets fail; they never become another model. Same-model transport retry and the existing one schema-repair attempt remain bounded and accounted for. Streaming is rejected in pinned mode.
6. Ordinary team authentication, RPM, topic/PII guardrails, circuits, token/INR reservations and settlement still apply. There is no privileged inference shortcut. A revoked creator or inactive team prevents later execution; gateway admission remains authoritative during races.
7. The buffered gateway response attests confirmed nanorupee cost by accumulating durable settlement events synchronously, independently of trace persistence. It includes all known attempts and schema repairs. If an attempt's usage/settlement is uncertain, no total is invented. The worker stores costStatus and a nullable costNanorupees, plus the pricing version when available.
8. The worker verifies actual provider/model attribution, fallback=false and cache=BYPASS before accepting output. Only the strict decision fields, normalized final-response usage, measured duration, request ID and controlled errors are persisted. Arbitrary output/error text is discarded. Final-response usage can exclude earlier retries/repair attempts; total confirmed cost includes their settlements.
9. Finalization revokes the temporary key. Each case's returned request ID links to existing gateway traces; run/prompt selection remains in evaluation records. `succeeded` means accepted structured output, not an accurate decision. Accuracy scoring is task 4.07.

## Recovery and limits

Completed case rows are immutable and never automatically rerun. A new lease marks previously running cases uncertain because the provider may have billed work even if the worker never recorded a response. Pending cases resume. Lease tokens fence old result writes, and old access keys are revoked on reclaim. Graceful shutdown abandons the lease and revokes access; a hard crash relies on a subsequent reclaim for key revocation. Delegated access is rejected immediately when its lease expires, even before revocation cleanup. There is no separate key-expiry column.

Consumer groups reclaim abandoned Redis messages. ACK occurs only after run handling; acknowledged entries are deleted to bound retained notifications. Malformed messages cannot execute a run. PostgreSQL re-notification remains the recovery mechanism if Redis pending history is lost. Trace persistence cannot block or decide evaluation accounting.

Result publication and provider billing cannot be made one atomic transaction. Uncertain cases require explicit investigation or a separately requested run; they are not silently retried for a better-looking report. There is no automatic cancellation endpoint, result-retention service or scoring/comparison UI in this slice. A single EC2 host remains one machine-level failure boundary.

## Verification

Single-service HTTP tests use injected stores/providers; worker tests inject transport/store/queue dependencies. Separate PostgreSQL tests cover idempotency, active caps, snapshots, tenant isolation, fenced reclaim, interrupted work, creator revocation, pagination and credential cleanup. Redis-only verification covers retained notification delivery, pending reclaim and ACK/delete. Migration fixtures verify preservation of existing data. CI runs these component checks; no live-provider or full-system E2E run is claimed. Actual model experiments remain task 4.06.
