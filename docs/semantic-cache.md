# Semantic response caching

Task 3.04 connects the existing Gemini embedding service, pgvector and exact cache to safely scoped answer reuse. An exact miss can now reuse a reviewed paraphrase's answer. No new workspace, service or dependency is added.

## Components and flow

1. Authentication, key RPM, current topic/PII checks and routing still run first. Shared admission accepts only one plain user message in the public FAQ catalog. Conversations, unapproved system/developer prompts, identifiers, tools, structured output, streaming and diagnostic/session/bypass headers remain excluded.
2. `prepareExactCache` checks Redis first. A valid exact hit performs no embedding or vector query. If exact caching is eligible but misses or is unavailable, the optional semantic dependencies are considered.
3. A semantic context fingerprint includes the team, requested model, ordered resolved provider models, generation options, effective output caps, model-limit/pricing snapshots, route/policy revisions, guardrail versions and semantic/eligibility versions. Only the final user question is removed from both original and effective request representations. FAQ intent is a separate mandatory filter. Reviewed instruction messages are retained in context; other instructions bypass caching.
4. The existing hosted Gemini service embeds the sanitized public question with its fixed `SEMANTIC_SIMILARITY` 768-dimensional profile. The result must match that exact profile and contain a valid nonzero vector.
5. PostgreSQL joins `semantic_cache_entries` to `embedding_candidates`, filtering active team, embedding profile, context, FAQ intent, expiry and minimum similarity **before** ordering/limit. Thus a closer incompatible candidate cannot crowd out a usable answer. The per-team minimum cosine similarity defaults to 0.94 (validated range 0.80–1.00); this is an uncalibrated starting setting, not measured Gemini recall or accuracy.
6. Loaded metadata is independently validated again by the gateway. Wrong scope/context/intent, invalid scores/timestamps, expired or excessive lifetimes and detected PII/unsafe output cannot be served. The existing structured redactor covers escaped JSON identifiers as well as ordinary text.
7. A semantic hit returns a fresh OpenAI-compatible completion ID/time, the originating response model and zero new **chat** provider tokens. No chat-provider call, reservation, settlement or attempt event is fabricated. The normal request trace still exists with zero chat attempts. A hit is not promoted into either cache, avoiding TTL extension or chains of increasingly distant paraphrases.
8. A miss/failure continues through normal provider execution and atomic chat accounting. Only the same successful, non-fallback, complete, clean text responses accepted by exact caching can populate semantic storage. Population reuses the already computed query vector rather than calling Gemini again.

For example, first send `How long does a refund take?`, then `When are refunds usually processed?` under the same team/configuration. The second request can report `X-Tomato-Cache: SEMANTIC_HIT` only if its Gemini vector meets the threshold and the answer remains compatible/unexpired. A synthetic high-similarity pair proves this flow in tests; the live pair has not been calibrated or claimed to hit.

## Deliberately narrow FAQ catalog

The existing six base questions remain eligible. This slice adds four reviewed paraphrases and groups them into finite intents:

| Intent          | Eligible questions                                                                                     |
| --------------- | ------------------------------------------------------------------------------------------------------ |
| refund-policy   | What is the refund policy? / What is Tomato's refund policy? / What are Tomato's general refund rules? |
| refund-timing   | How long does a refund take? / How long do refunds take? / When are refunds usually processed?         |
| payment-methods | What payment methods are accepted? / Which payment methods does Tomato accept?                         |
| support-hours   | What are the customer support hours? / When is customer support generally available?                   |

Eligibility ignores case/surrounding whitespace. Exact keys retain original text bytes. Semantic reuse requires the same reviewed intent as well as similarity, so even a score of one cannot reuse refund-policy text for refund-timing. Negation, numbers, personal orders and unreviewed wording bypass rather than relying on a similarity-only judgment. Broader entity/negation/eligibility handling remains task 3.07.

## Durable answer bindings and migrations

`semantic_cache_entries` stores only team/profile/candidate identifiers, context hash, finite intent, public answer text, originating model and creation/expiry timestamps. It stores no original question, prompt transcript, provider usage or raw credentials. Public answer text is persisted data; PostgreSQL remains private and trusted. This is application scoping, not row-level database authorization or proof of external data freshness.

Migration `0018_semantic_cache_entries` is generated by Prisma. It adds a composite FK to the existing vector key, a scope/expiry index and an expiry index. `0019_semantic_cache_invariants` independently constrains context/intent, answer byte size and a positive lifetime originally capped at one hour; migration 0021 widens the cap to 24 hours without rewriting existing entries. Extension/type setup remains in the existing migrations. Apply migrations before enabling consumers; no existing team/vector/trace rows are rewritten. The new FK can briefly lock the existing vector table.

`createSemanticCacheStore.put` uses the same short transaction, active-team lock and immutable vector insertion code as the general vector store. Vector and answer insertion commit together. Any invalid/conflicting answer rolls back the vector insertion. Repeating the same binding is idempotent without refreshing timestamps; changed metadata or vector under the same key fails. General vector removal cascades to an optional answer binding.

Expiry uses the current team TTL, defaulting to one hour from database insertion. Searches exclude stale entries even if cleanup is delayed. An unreferenced interval in each database-configured gateway runs cleanup once a minute, deleting at most 500 expired bound vectors per pass with `SKIP LOCKED`; FK cascade removes their answer rows. Live answers and vectors without semantic bindings are preserved. Cleanup does not overlap itself, is best-effort and stops scheduling on shutdown. It continues to remove expired bindings even if Gemini credentials are absent. The admin contract and revision behavior are documented in [cache settings](cache-settings.md).

## Wiring, quotas and failure behavior

Production startup injects semantic dependencies when PostgreSQL and the existing Gemini credentials are configured. Existing Redis-backed exact-cache admission is still required; an unavailable Redis command can fall through to semantic lookup, while absent cache injection bypasses both. No API key or new model/service is introduced. Missing migrations, embedding quota errors, malformed embeddings and unavailable storage produce ordinary provider inference.

Embedding plus lookup waits at most 1.5 seconds. Population waits at most 500 ms. Cancellation aborts embedding transport and prevents subsequent vector work. Already-dispatched PostgreSQL queries may finish later under the existing database statement/transaction bounds; they are not claimed to support AbortSignal cancellation. An already-dispatched valid population write may commit after client disconnect. These waits add to exact-cache work; there is no 50 ms overhead or load/recall claim here.

The existing embedding service reserves both preflight/embedding HTTP calls against a process-local ten-call/minute allowance (at most five attempts), allows two concurrent attempts and performs no automatic retries. Semantic hits consume embedding quota even though they use no new chat-generation tokens. The project assumes the user-provided free-tier Gemini embedding access. Embedding token/cost attribution is separate from the current chat usage ledger; paid embedding billing is not accounted as chat usage, and these limits are per process rather than a shared organization quota. Live account availability, billing and threshold calibration still need verification before making production cost/quality claims.

`X-Tomato-Cache` gains `SEMANTIC_HIT`; exact `HIT`, `MISS`, `BYPASS`, `UNAVAILABLE` retain their meaning. `X-Tomato-Semantic-Cache` reports `HIT`, `MISS`, `BYPASS` or `UNAVAILABLE` for the semantic stage. Hits do not claim live-provider attribution headers. Existing browser/proxy `Cache-Control: no-store` and all bypass headers still apply. Aggregate cache metrics and trace cache outcomes remain task 3.08.

## Verification and remaining work

Tests use synthetic vectors and fake embedding/provider dependencies for gateway flows, plus independent PostgreSQL component tests for actual ranking, scope-before-limit, transactions, retries/conflicts, constraints, expiry and cleanup. Fresh migrations are applied twice and checked for schema drift; a pre-0018 database with a legacy team/vector is upgraded independently to verify preservation. No live Gemini/chat calls, full-system E2E tests or production migration/deployment are required or claimed by these checks.

Remaining work includes live calibration, broader eligibility, cache administration UI, prompt registry bindings, metrics, shared embedding quotas/accounting, cache quotas and single-flight suppression. Exact pgvector ranking remains unbenchmarked at large cardinalities. Concurrent misses can still independently call providers under existing chat budgets/RPM, and cached content can remain stale until expiry/config invalidation. Clients can request a fresh response with `X-Tomato-Cache: bypass`.

[Revisioned per-team settings](cache-settings.md) retain the original defaults and isolate entries across configuration changes.

Task 3.06 adds [explicit prompt ID/version and rendered-instruction isolation](cache-prompt-isolation.md) with a narrow reviewed public-instruction catalog.
