# Per-team cache settings

Task 3.05 adds current per-team TTL and semantic threshold settings to both cache paths. Defaults remain 3600 seconds and cosine similarity 0.94. TTL must be an integer from 1 to 86400 seconds; similarity must be finite and between 0.80 and 1.00. This range is a validation boundary, not a claim that any threshold is calibrated or safe without the existing intent/context gates.

## Administration

Use the existing separate administrator bearer credential:

- `GET /api/admin/teams/:teamId/cache` reads `{ teamId, revision, ttlSeconds, minSimilarity, updatedAt }` plus `inference_enforced: true`.
- `PUT /api/admin/teams/:teamId/cache` accepts exactly `{ "expectedRevision": 0, "ttlSeconds": 300, "minSimilarity": 0.96 }`.

Missing/inactive teams return 404. Invalid fields/bounds return 400, stale revisions return 409 and unavailable storage returns 503. Team inference keys cannot administer settings. The database serializes writes on the active team and compares the expected revision, preventing lost updates. A team without a saved row receives validated defaults at revision zero, not a new database row.

## Inference and invalidation

Every eligible cache request reads current settings with a bounded wait. Missing, malformed, wrong-team or unavailable settings bypass caching and continue through normal provider admission. No stale configuration fallback is used. The chosen snapshot applies to that in-flight request; requests already running when an admin update commits can finish with their previously selected snapshot.

Settings revision and values are bound into both exact keys and semantic context hashes. Every accepted update increments the revision, including identical writes or reverting old values. Old answers therefore cannot reappear through a settings revert. Existing entries keep their original physical expiry; settings changes invalidate reuse rather than extending, rewriting or immediately deleting their old rows/Redis keys.

Redis writes use the selected TTL and retain bounded payload/key/expiry validation. Semantic SQL computes expiry from database transaction time plus the selected TTL. The gateway passes the selected similarity into SQL and independently checks the result against it and the selected maximum lifetime. Semantic-hit promotion remains disabled, so hits never extend the lifetime. Repeating a semantic binding is idempotent only with the same metadata, vector and lifetime.

## Database and verification

Prisma-generated migration 0020 adds `team_cache_settings` with a restricted team FK. Migration 0021 checks settings shape, integer TTL, threshold and positive revisions, and widens the semantic lifetime maximum from one hour to 24 hours. Existing one-hour rows remain valid and are not rewritten. Apply migrations before using the settings store; absent schema makes optional caching unavailable, not ordinary inference.

Tests cover admin authorization/validation/conflicts, concurrent PostgreSQL writers, defaults/team isolation, settings-failure bypass, namespace invalidation and reverts, dynamic Redis expiry, SQL lifetime bounds and threshold enforcement. Verification uses synthetic embeddings and independent test stores; no provider calls or full-system E2E tests are required. The admin UI, broader eligibility, calibration and metrics remain later tasks.
