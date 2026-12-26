# Team budgets and durable reservation accounting

This slice implements budget configuration, status and transactional accounting primitives. **Live chat requests are not yet budget-enforced.** Administrator responses explicitly include `inference_enforced: false`. The next integration must supply verified per-model reservation bounds, reserve before each billable provider attempt and finalize every normal, streaming and cancellation path. Configuring a zero budget here does not yet stop chat; it stops new calls to the reservation store.

## Configuration and status

Existing administrator authentication protects:

- `PUT /api/admin/teams/:teamId/budget` replaces both recurring monthly limits.
- `GET /api/admin/teams/:teamId/budget` reports the current UTC calendar month's limits, spent usage, held capacity and available allowance.

Example body:

```json
{
  "token_limit": "10000000",
  "budget_inr": "5000.00"
}
```

Both fields are required. Each accepts `null` for unlimited; zero blocks new reservations even when the requested hold is zero. Token limits are integer strings, never fractional JSON numbers. INR is an unsigned decimal string with at most nine fractional places. Values become signed-64-bit nonnegative integers internally; the money unit is a nanorupee (10^-9 INR). Maximum individual value is 9223372036854775807 tokens/nanorupees, or INR 9223372036.854775807. Values above those storage bounds reject; counters also have that bound.

Responses serialize counts and money as strings, never lossy JavaScript Numbers. `available = max(0, limit - spent - held)`; an unlimited dimension is `null`. Policy changes do not reset usage or release outstanding reservations. Lowering a limit below committed usage is allowed but blocks additional reservations. Missing policy means both dimensions unlimited, and missing current account means zero usage. Reading a missing team returns 404; reconfiguring an inactive team returns 404, while its historical/current status remains readable to administrators. Invalid input returns 400, unavailable budget storage 503, with sanitized errors and no-store. Existing admin authentication failures still apply. No reservation/settlement mutation is exposed as a public HTTP endpoint.

## Database structure

All data is durable in PostgreSQL using the approved Prisma client.

| Table                 | Responsibility                                                                               |
| --------------------- | -------------------------------------------------------------------------------------------- |
| `team_budgets`        | One recurring token/INR policy per team                                                      |
| `budget_accounts`     | One set of spent/held counters per team and UTC month                                        |
| `budget_reservations` | Per-attempt reservation ID, amounts, original month, state, fingerprint and pricing snapshot |
| `budget_settlements`  | One confirmed actual token/money result per reservation, including overrun flag              |

Migrations add tables, foreign keys, unique keys and checks. `0001_budget_accounts` is generated from Prisma. Handwritten `0002_budget_invariants` adds nonnegative amounts, first-of-month periods, legal reservation states and matching non-null pricing-version metadata. The baseline migration is unchanged. Run `bun run db:migrate` using the existing deployment migration process; no schema reset or data rewrite is required. Read and back up a deployment before applying schema changes. Existing tables/keys remain intact; new foreign keys restrict deleting teams with budget history.

Every store operation takes the same team row lock first in a short database transaction. This serializes that team's budget decisions across gateway instances, including configuration changes and settlement, without serializing unrelated teams. UTC month comes from the database transaction timestamp; a request waiting across a month boundary retains the month in which its transaction began. No gateway clock or process timezone chooses the account. The existing connection pool has ten connections; transactions allow two seconds to acquire a connection and five seconds execution. Database failure rejects/rolls back the operation. Per-team row contention is an initial scaling boundary, not a high-throughput benchmark claim.

## Reservation flow

`packages/database/src/budgets/budget-reservation.ts`:

1. Validate nonnegative integer amounts and snapshot identity. Copy input before awaiting to avoid later caller mutation. Canonicalize pricing metadata and hash amounts/version/snapshot into a request fingerprint.
2. Lock the team; reject missing/inactive teams for new admissions.
3. Look up `(teamId, reservationId)`. A matching fingerprint returns the existing record without holding twice—even after settlement/release. A changed replay rejects with `budget_idempotency_conflict`.
4. Read the current policy and monthly spent/held counters. Zero/exhausted allowance or an insufficient dimension rejects with `budget_exhausted`.
5. In the same transaction, create/increment the monthly held amounts and insert the reservation. Either both commit or neither does.

Example: a team has 50 tokens available. Twelve concurrent 10-token requests across two clients can reserve only five holds. All later requests reject until capacity is released, limits change or a new monthly account is used.

## State transitions and settlement

```mermaid
stateDiagram-v2
    [*] --> reserved: Atomic admission
    reserved --> settled: Confirmed actual usage
    reserved --> released: Confirmed no billable execution
    reserved --> uncertain: Usage is unknown
    uncertain --> settled: Explicit reconciliation
```

`budget-finalization.ts` locks the team and the original reservation context. Settlement inserts one actual-usage row, removes the full hold, increments spent by the confirmed actual amounts and marks the reservation settled in one transaction. Repeating the same amounts returns the existing settlement; changed amounts reject. The store never updates/deletes an existing settlement. Database operators remain privileged; this is service-level ledger immutability, not tamper-proof storage.

Actual usage greater than the reservation is recorded truthfully and flagged `overrun`, rather than suppressed to fit a limit. Available allowance clamps to zero and exhausted budgets reject future reservations. This is why upcoming live admission must reserve conservative, verified upper bounds; primitives alone do not guarantee a hard provider-spend cap. If actual/cumulative values exceed the 64-bit storage bound or the database fails, settlement rolls back and the hold remains for reconciliation.

`release` is safe only when the caller knows billable execution did not occur. Repeated release is idempotent. It cannot undo settlement or release an uncertain hold. `markUncertain` retains the entire hold; a crash also leaves a persisted hold. There is no TTL or automatic stale-hold release: elapsed time is not proof that a provider did not bill. Until reconciliation tooling is built, internal operators must explicitly determine actual usage and settle it, including confirmed zero. A reservation ID is accounting idempotency, not provider execution idempotency; upcoming orchestration must not replay unknown remote work merely because the same hold exists.

Deactivated teams cannot start new reservations, but existing usage still settles to avoid hiding costs. Month rollover creates a fresh account on the next reservation; old holds remain in their original account and late settlement affects that original month. Policies recur monthly, not balances carried forward. Store lookups and uniqueness include team ID, so a second tenant cannot read or settle another tenant's reservation even if it guesses the ID.

## Pricing integration

`apps/gateway/src/budgets/budget-accounting.service.ts` is an internal bridge, not a chat middleware.

- `reserve` receives explicit token upper bounds, calls the exact quote service and stores both quoted amounts and the full versioned pricing catalog plus selected provider/model.
- `settle` loads that saved snapshot, reconstructs/verifies its version and requires the same provider/model. It quotes confirmed actual counts using those original rates/FX, even when the active catalog has changed, then invokes transactional settlement.

The caller must supply valid bounds and confirmed usage; there is no fabricated token estimate. Unknown/missing pricing errors before reservation. Catalog history needed for this reservation is now stored with it, while general pricing-registry/history UI remains separate. Unknown usage, provider retries/fallback and multimodal/tiered fees need explicit orchestration/support in the following slice. This feature does not execute provider requests, map provider usage, enforce budgets on `/v1/chat/completions`, implement the contest evaluation-team endpoint or award the whole M3 category.

## Verification

- Gateway component tests use fake stores to check admin authorization, exact serialization, zero/null/invalid limits, missing teams/storage and pinned-price settlement.
- Database unit tests cover canonical idempotency fingerprints, bounded integers and metadata validation.
- `BUDGET_COMPONENT_TEST_URL=<disposable-database> bun run --cwd packages/database test:budgets` runs store-level PostgreSQL checks. Apply migrations first. Each test creates and deletes only its own synthetic tenant rows; never point this at production.
- Store checks cover two-client concurrency, duplicate reserve/settle/release, policy changes, tenant isolation, uncertain holds, inactive teams, overrun, month attribution, database constraints and rollback after a failed settlement.
- CI applies migrations twice, checks drift, then runs PostgreSQL budget component checks against its ephemeral database.

Local verification creates a separate temporary database in the development PostgreSQL container and applies only this repository's migrations. No existing database is migrated/reset. No gateway-to-database-to-provider E2E test or paid provider call is performed. UTC-month behavior is also checked with the process timezone set to Asia/Kolkata; that repeat is intentional verification of a date-sensitive boundary.
