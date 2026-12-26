# Prompt templates and variable rendering

Task 4.01 establishes team-owned immutable initial templates. It does not implement version history, production aliases, promotion/rollback, evaluations or automatic chat prompt resolution; those remain following tasks.

Administrators use existing admin bearer authentication:

- POST `/api/admin/teams/:teamId/prompts` with `{ "name": "refund-resolution", "template": "Issue: {{issue}}\nStatus: {{order_status}}" }`.
- GET the same collection (optional `after` name cursor) lists at most 50 names/timestamps; it does not return all template bodies.
- GET `/api/admin/teams/:teamId/prompts/:name` returns source and declared variables.

Team applications use POST `/v1/prompts/:name/render` with their normal team key and `{ "variables": { "issue": "Missing item", "order_status": "Delivered" } }`. Team identity comes exclusively from authentication; no team override is accepted. The result contains the rendered string and variable names, with no-store. It makes no provider call and creates no token charge. Authoring remains admin-only. Templates are immutable under a name: identical creates are idempotent, differing bodies conflict with 409. Later versioning will provide intentional changes.

Placeholder syntax is exactly `{{lower_snake_case_name}}`, starting with a lowercase letter and at most 64 characters. Up to 32 distinct names are allowed. Repeated placeholders receive the same value. Missing/extra/non-string variables, traversal (`{{user.name}}`), expressions, whitespace inside delimiters, unmatched/triple delimiters and prototype names are rejected. Ordinary single JSON braces remain literal. A template without placeholders requires an empty object.

Compilation tokenizes the original source; rendering concatenates literal segments and provided values once. Inserted `{{...}}`, dollar substitutions or markup remain literal text and cannot trigger another template pass or code execution. This does not prevent LLM prompt injection in user content or make rendered text HTML-safe: downstream applications must treat it as plain text and run ordinary inference guardrails. No HTML rendering endpoint is added.

Source is bounded at 16 KiB UTF-8, values at 16K characters each and output at 64 KiB UTF-8. Errors expose finite codes, not source/values. Source templates are intentionally stored in PostgreSQL for reuse, so administrators should author reusable instructions rather than customer-specific secrets. Render values/results are not persisted or added to traces/logs. Passing a rendered prompt to chat still requires the normal gateway policies/PII/accounting path; this endpoint is not automatic chat integration and does not authorize cache reuse.

Prisma-generated migration 0023 adds a composite team/name key and restricted team FK. Migration 0024 adds independent source/name bounds. No existing rows are rewritten. Apply migrations first. Store operations use bounded transactions, active-team checks and scoped queries; concurrent authors cannot replace a winning template. Direct database roles remain trusted; this is not RLS.

Tests cover deterministic/repeated/nonrecursive substitution, syntax/variable/output limits, authoring authorization, authenticated cross-team rendering, immutable conflicts, PostgreSQL concurrency and inactive teams. Fresh migrations run twice with drift checks against a disposable database. No live providers, full-system E2E, production migration or deployment is claimed.
