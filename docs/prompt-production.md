# Production promotion and rollback

Task 4.03 adds a production pointer to each team-scoped prompt. Immutable version bodies remain separate. New and existing prompts start at version 1, revision 1; creating v2 leaves production unchanged. A database INSERT trigger initializes production and its initial history entry atomically, including version writes from the previous gateway release during an upgrade.

## API

Use the existing administrator credential for these endpoints:

| Request                                                         | Behavior                                                                                                                               |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| GET `/api/admin/teams/:teamId/prompts/:name/production`         | Returns name, selected version, revision and update time.                                                                              |
| PUT the same URL                                                | Accepts exactly `{ "version": 2, "expectedRevision": 1 }`; promotes an existing version. Selecting an older version performs rollback. |
| GET `/api/admin/teams/:teamId/prompts/:name/promotions?after=1` | Ascending history, at most 50 metadata entries, with a revision cursor and `next`. Includes previous/selected version and change time. |

A stale revision returns 409. A missing/inactive team, missing prompt or missing target version returns 404. Invalid inputs return 400; storage failures return a sanitized 503. Team inference keys cannot change production. Selecting the already-live version with the current revision is a no-op; a stale retry still conflicts and must reload current state. Revisions are bounded positive SQL integers; the maximum expected revision is 2147483646.

## Example and flow

1. Create `refund` with `Version one: {{issue}}`. Creation inserts v1 and initializes production to v1/revision 1 in one transaction.
2. Append v2 with `Version two: {{issue}}`. Unversioned rendering still returns v1.
3. PUT production with `{ "version": 2, "expectedRevision": 1 }`. The controller validates the request. `setProduction` locks the active team then parent prompt in the same order used by version allocation, validates the scoped target, updates the pointer to v2/revision 2 and appends history in one bounded transaction.
4. POST `/v1/prompts/refund/render` with `{ "variables": { "issue": "Missing item" } }` now returns `Version two: Missing item`, `version: 2`, `productionRevision: 2`. The store reads production for each render, so no process restart or local-cache invalidation is needed.
5. PUT `{ "version": 1, "expectedRevision": 2 }` rolls back to v1/revision 3. History retains both changes. Explicit numeric pins, such as rendering with `version: 2`, continue returning v2.

Concurrent admins with the same expected revision cannot overwrite each other. If the audit insert fails, the pointer update rolls back. Foreign keys bind every selected version to the same tenant/name, and SQL UPDATE of history is rejected. There are no deletion endpoints. Trusted database maintenance remains privileged; this is not an authorization layer against database operators.

## Compatibility and cache boundaries

Unversioned rendering now follows production. Admin GET `.../prompts/:name` continues returning the initial template metadata/body; use the production and version endpoints to inspect a release. Pinned rendering is unchanged. In-flight renders may finish with the version resolved before promotion; returned version/revision make that choice explicit.

Rendering remains a standalone operation: callers submit returned text to chat themselves. It is not automatically bound to chat, evaluations, trace prompt metadata or cache labels. For cache consumers, use the resolved immutable version rather than a mutable `production` alias; the existing chat cache also hashes actual instruction text and bypasses unreviewed contexts. No new cache reuse permission is introduced here.

## Operations and evidence

Apply generated migration 0027 and handwritten 0028 before deploying code. Backfill takes a bounded lock on version writers and never promotes the newest draft automatically. The initializer covers subsequent old-release v1 writes. Sources and original timestamps are preserved; no data is deleted. No new environment variables, dependencies or provider calls.

Single-service HTTP tests use injected stores and prove immediate promotion/rollback in one running app, unchanged pins, conflicts, admin scope and sanitized failure. Separate PostgreSQL component tests prove concurrent edits have one winner, history/pointer atomicity, tenant/inactive isolation, immutable history and target foreign keys. Disposable upgrade fixtures preserve pre-0027 data, including an existing draft v2 while production starts at v1. These checks do not establish deployment or live-provider/full-system E2E behavior.
