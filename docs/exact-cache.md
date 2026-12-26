# Exact response caching

Task 3.03 adds exact answer reuse to the existing gateway and Redis setup. It adds no workspace, dependency, public endpoint or database migration. Production startup creates a separate cache Redis client from the existing `REDIS_URL`, isolating optional cache command failures from the mandatory rate-limit/circuit client. A gateway built without an injected cache store bypasses caching.

## Request flow

1. Authentication and per-key RPM admission run on every request. A revoked key or zero RPM allowance cannot access a warm entry.
2. The controller validates input, reloads the current topic policy, enforces it, redacts PII and resolves current routing. Topic/routing storage failures remain fail-closed. Only then does `prepareExactCache` consider reuse.
3. A conservative eligibility gate accepts a single plain user message matching the public FAQ allowlist below. The existing trace context must confirm clean PII and allowed topics. Missing context bypasses caching.
4. The key hashes the authenticated team ID, original requested model, full sanitized request/options, ordered resolved provider identities, routing strategy/revision/basis/route hash, topic revision, PII/topic implementation versions, effective primary-provider request, verified model limits and pricing version. It is a SHA-256 digest under `cache:exact:v1:`; Redis keys contain no question, API key or raw team ID. Object property order is canonicalized; array order, text bytes and omitted versus explicit options are retained.
5. A valid hit returns an OpenAI-compatible completion with a fresh ID/time and zero new provider-token usage. There is no provider attempt, reservation or settlement. Request traces still exist with zero route attempts; the hit does not claim a live provider via `x-tomato-provider`. The `model` identifies the originating response model.
6. A miss or cache failure continues through the existing circuit/retry/fallback/budget/trace execution. Successful initial-provider output may populate the cache after usage finalization. Failures, fallback answers, refusals, truncation, tools/extensions, missing/invalid usage, oversized or detected-PII output are not cached. Original miss responses are otherwise unchanged.

For example, send the following twice with the same team key and configuration:

```json
{
  "model": "auto",
  "messages": [{ "role": "user", "content": "How long does a refund take?" }]
}
```

The first successful eligible response has `X-Tomato-Cache: MISS`; the second has `HIT` without another provider call. Changing temperature, token limits, team, model, route or policy revision prevents reuse. Equivalent rephrasing is not an exact hit. Even capitalization/whitespace variants, though eligible, retain different exact keys.

## Initial eligibility and bypasses

The six base FAQ questions are:

- What is the refund policy?
- What is Tomato's refund policy?
- How long does a refund take?
- How long do refunds take?
- What payment methods are accepted?
- What are the customer support hours?

Task 3.04 adds four reviewed paraphrases to this catalog; see [semantic caching](semantic-cache.md). Eligibility matching ignores surrounding whitespace and letter case only. It does not normalize cache identity. This is a deliberately small public-FAQ rollout, not a general classifier or a claim that all public questions are cacheable.

All other text, conversations, unapproved system/developer prompts, named/extended messages, tool requests, structured-output requests, streaming and requests with a `user` field bypass. This also excludes personalized/action-taking content and redacted identifiers rather than sharing placeholder-based answers. Prompt-registry bindings are not implemented yet; future integration must preserve the resolved prompt/version context.

Any presence of `X-Tomato-Chaos`, `X-Tomato-Eval`, `X-Tomato-Shadow`, `X-Tomato-Session-Id` or `X-Tomato-Cache` bypasses reads and writes. Use `X-Tomato-Cache: bypass` for a fresh response; evaluation/shadow workers must send their respective bypass header when implemented. Cache-Control `no-cache`, `no-store` and `max-age=0` also bypass. Valid chaos simulation still follows the existing environment flag; malformed enabled chaos is rejected before caching.

## Redis and response semantics

Entries use the current per-team TTL (one-hour default, one second through 24 hours); see [cache settings](cache-settings.md). A strict versioned envelope stores only the key binding, expiry, originating model and assistant text. It stores no raw request, original completion ID, usage, arbitrary provider metadata or credentials. Public answer text is still data: Redis must remain private and restricted to trusted platform processes.

`GETRANGE` caps returned bytes before parsing; writes and serialized entries are limited to 64 KiB. The reader checks shape, version, key binding and expiry, and rechecks output eligibility/PII before serving. Malformed, expired, wrong-key and oversized entries become misses. Redis `SET ... EX <ttlSeconds>` handles server-side expiry; an embedded expiry also prevents reuse of visibly stale copied values. The private Redis deployment is a trust boundary, not a cryptographically authenticated store.

Each cache read/write waits at most 100 ms. Underlying Redis commands may finish later; the existing production client bounds its commands at 500 ms and disables offline queuing/retries. Failed commands expose no cache diagnostics to clients. A miss can wait for both read and write (up to roughly 200 ms plus local work); this slice does not claim the later 50 ms gateway-overhead target. Writes are best-effort during non-streaming finalization, before sending the response, rather than durable jobs. Cancellation before provider execution prevents inference; cancelled work is not intentionally written. A write already dispatched may finish after a disconnect.

Header outcomes are `HIT`, `MISS`, `BYPASS` and `UNAVAILABLE` (read failure/timeout). They describe the lookup decision, not a guarantee that a subsequent write succeeded. Protected responses retain `Cache-Control: no-store` for browser/proxy caching. Aggregate cache metrics and trace-schema cache outcomes belong to task 3.08 and are not added here.

A hit requires valid current model/pricing limits but uses no team token/INR allowance. Thus a zero/exhausted spending budget can still receive a free cache hit; a miss must pass ordinary atomic budget admission. Disabling a key/team or setting key RPM to zero still prevents access. There are no fabricated provider usage/ledger rows on exact hits. Semantic hits additionally consume embedding quota; see the separate semantic-cache guide for embedding accounting limits.

## Verification and limits

Unit and single-service fake-dependency tests cover exact hits, new response identity, zero duplicate accounting, keys/options/tenant/policy isolation, current authentication and RPM enforcement, request/response bypasses, Redis errors/timeouts, malformed data, PII rechecks and cancellation. Independent Redis component tests cover two-client persistence, TTL, key-bound payloads, corruption and bounded reads. Existing `test:redis` discovery includes the new suite in CI; no live provider or full-system end-to-end test is needed for these checks.

Semantic/pgvector reuse now follows eligible exact misses when configured; see [semantic caching](semantic-cache.md). There is no prompt registry, generalized eligibility policy, per-team cache administration UI, aggregate hit/savings metrics, global cache size quota, single-flight/stampede suppression or load benchmark. Simultaneous misses can independently call providers under existing budgets/RPM limits and the last successful write wins. Exact caching can reuse stochastic output and may remain stale until TTL or configuration invalidation; clients can bypass when freshness matters. Expand the allowlist only with appropriate context isolation and correctness evidence.

Settings updates invalidate both cache namespaces without extending or reviving older entries.

Task 3.06 adds [prompt-context isolation](cache-prompt-isolation.md), including paired version labels and a narrow reviewed-instruction exception to the original single-user-only admission.
