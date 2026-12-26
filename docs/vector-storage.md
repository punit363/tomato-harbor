# Scoped pgvector storage and similarity search

Task 3.02 adds durable vector candidates to the existing PostgreSQL/pgvector/Prisma setup. It consumes the 768-dimensional hosted Gemini embedding profile from task 3.01. No new workspace, service or dependency is added. There is no public HTTP endpoint or live chat integration in this slice.

The table stores only team/profile/candidate IDs, a vector and creation time. It does not store questions, prompts, responses or arbitrary metadata. Search returns opaque candidate IDs, cosine scores and creation times. Finding a similar candidate alone does not authorize answer reuse. The separate [semantic-cache integration](semantic-cache.md) adds answer bindings, context/expiry filters, thresholds and eligibility checks.

## Internal API and scope

`createVectorStore(database.db)` exposes three operations:

- `put({ teamId, profileId, candidateId, vector })` inserts one candidate and returns its ID/time.
- `search({ teamId, profileId, vector, limit? })` returns closest scoped candidates; default limit is five, allowed range one through twenty.
- `remove({ teamId, profileId, candidateId })` removes exactly that scoped candidate and returns whether a row was removed.

All scope fields are mandatory and validated before database interaction. UUIDs are canonicalized to lowercase. Profile IDs follow the shared `embedding-v1-<64 lowercase hex>` contract, with exact length validation. Unknown fields, invalid vectors and invalid limits are rejected. Future callers must obtain team ID from authenticated server context and profile ID from the embedding result/configuration, never blindly trust arbitrary request fields.

The primary key is `(team_id, profile_id, candidate_id)`. The same candidate UUID can exist independently in another team or profile. Every search/delete includes the full applicable scope; ranking/limit apply after team/profile filtering. Missing/inactive teams cannot insert or search. Removal also works for inactive teams to allow maintenance cleanup. Team deletion is restricted until its candidate rows are removed.

This is application-store isolation, not PostgreSQL row-level authorization: the existing trusted database role can run other SQL. The component does not establish caller identity or validate how a vector was originally generated. Candidate IDs can refer to cache records; the related semantic-cache table added in task 3.04 binds candidates to answers, while this general-purpose vector API does not establish prompt equivalence.

## Vector representation and write semantics

Shared contracts own the dimension and validation shapes; the gateway imports the same dimension constant without changing its Gemini profile identity. Store validation accepts exactly 768 finite numbers with at least one nonzero coordinate. It never mutates the caller's array.

Before storage/query, vectors are scale-normalized, L2-normalized and rounded to float32, matching pgvector's storage precision. This avoids overflow/underflow for extreme finite directions and provides a canonical serialized representation for retries. Cosine similarity is scale-invariant; original magnitudes are intentionally not preserved. PostgreSQL independently enforces `vector(768)`, finite coordinates, a unit-norm tolerance and profile format/foreign-key constraints.

An existing scoped ID is immutable with respect to the canonical stored vector:

- Same ID and same canonical vector: idempotent success, original creation time retained.
- Same ID and different canonical vector: `vector_candidate_conflict`, existing vector unchanged.
- Simultaneous identical or conflicting writes follow the same behavior through PostgreSQL's unique-key conflict handling.

Identical-direction retries may differ in magnitude or below stored precision. Idempotency compares stored vector representation, not raw float64 input or original question text. Two different questions that happen to yield the same vector are not distinguished here. The semantic-cache metadata layer binds candidate identity to the appropriate request context and finite FAQ intent.

Writes lock the active team row with `FOR SHARE` before insertion. A concurrent team deactivation/update must serialize with that admission; a waiting writer cannot admit against an already committed inactive team. The vector-row upsert performs a conditional no-op update for identical retries, which creates normal PostgreSQL write/MVCC activity but does not replace the vector or creation time. It is not a zero-write deduplication claim.

## Exact cosine search

Search uses pgvector cosine distance `<=>` and returns `1 - distance`. Scores may range from -1 to 1; small floating-point excursions are clamped to that range. Nonfinite results fail closed. Equal-distance candidates sort by UUID for deterministic top-k results.

The initial implementation uses exact ranking and the primary key's B-tree prefix for team/profile filtering. No HNSW/IVFFlat index is introduced. This gives a simple correctness baseline for the initial candidate collection; it is not a claim of large-scale performance. [pgvector documents exact search and filtered indexing](https://github.com/pgvector/pgvector#filtering). A growing per-team collection can make exact scans/sorts expensive; approximate indexing/partitioning needs measured recall/latency work before adoption.

There is no similarity acceptance threshold in this API yet. Even the nearest candidate may be unrelated, expired or incompatible with the application context. Caller-side cache policy must establish eligibility and safe reuse; a score of one does not establish authorization or factual equivalence.

## Prisma, safety and migrations

Installed Prisma 7 represents the column as `Unsupported("vector(768)")`. Schema/client generation remains managed by Prisma. Vector writes and distance queries use tagged parameterized `$queryRaw`/`$executeRaw`; identifiers/operators are fixed and no untrusted text is interpolated into SQL syntax. Returned columns avoid unsupported vector deserialization. [Prisma's version-7 extension guidance](https://www.prisma.io/docs/postgres/database/postgres-extensions#prisma-orm-7) describes this pattern.

Operations use short transactions with a five-second statement limit, two-second lock limit, two-second transaction-acquisition allowance and eight-second transaction execution timeout. Driver/connection/SQL diagnostics are converted into static `vector_store_unavailable` errors without causes containing vectors or credentials. Validation, team-unavailable and candidate-conflict failures have separate finite codes. There are no automatic database retries or an AbortSignal query-cancellation API in this slice.

Migrations:

1. `0015_enable_vector` creates the extension if needed and verifies that it is installed in `public`. This also covers databases that did not run the development container init script. An existing installation elsewhere is rejected rather than moved.
2. `0016_embedding_candidates` is Prisma-generated SQL adding the table, composite primary key and restricted team foreign key.
3. `0017_vector_invariants` adds independent unit-vector/profile checks with bounded lock/statement timeouts.

Apply migrations before consumers use the new store; extension installation requires an appropriately privileged migration role and pgvector installed on the PostgreSQL host. This is already supplied by the existing pgvector image. The new FK can briefly lock the existing team table during migration; no existing team/trace/budget rows are rewritten. Generated migrations/client files are not hand-edited. No production migration/deployment or rollback/drop of data is performed by implementation verification.

## Verification and remaining scope

Unit tests cover canonicalization, numeric extremes, invalid dimensions/values, strict scope/limit validation, input immutability and safe database failures. Real independent PostgreSQL component tests cover cross-client persistence, score ranking/negative scores, deterministic ties, tenant/profile filtering before limit, idempotent/conflicting/concurrent inserts, scoped removal, active-team behavior/deactivation locking and direct database constraint enforcement.

The new `test:vectors` script and CI step use `VECTOR_COMPONENT_TEST_URL`. Normal unit tests need no database; the explicit component suite uses a separately provided PostgreSQL test database with migrations applied. Fixtures delete only their own team records. Fresh migrations are applied twice and checked for schema drift; a pre-vector database with legacy data is upgraded separately to verify preservation.

These tests use deterministic synthetic vectors, not Gemini calls. No provider credits, full-system end-to-end tests or load/recall benchmark is required or claimed. General-purpose vector cardinality/retention remains caller-owned. Semantic answer persistence, context filtering, gateway integration and expired-binding cleanup are described in the separate semantic-cache guide; prompt-registry bindings and broader controls remain pending.

Task 3.04 adds [atomic semantic answer bindings and scoped answer search](semantic-cache.md), including expiry cleanup restricted to those bindings. The general-purpose vector API remains vector-only.
