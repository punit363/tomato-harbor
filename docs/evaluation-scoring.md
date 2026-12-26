# Deterministic evaluation scoring

Task 4.07 adds scorer `refund-exact-v1` and authenticated GET `/v1/evaluations/:runId/report`. It grades existing stored results without making model calls, changing production prompts, writing scores to case records or adding migrations.

## What correctness means

A result is correct only when all four strict fields equal the expected dataset outcome: decision, integer refundPaise, reasonCode and nextTool. A one-paisa difference is incorrect. The next-tool check uses expected.nextTool, not any member of the preparatory expectedTools sequence. It does not claim to verify actual tool execution or an agent trajectory.

The scorer reconstructs the full matrix from pinned prompt versions, target order and the fingerprint-verified dataset. Row count, unique index, case identity and provider/model/version must match every expected slot. Missing, duplicate or mixed-context rows and unavailable dataset fingerprints fail closed. Invalid predictions are incorrect and arbitrary content is not included in report output.

## Denominators and incomplete runs

Each group is one prompt version × provider/model. A complete group's accuracy is exactly correct / all planned cases, including failed and uncertain cases as incorrect. Failed requests never disappear from the denominator. The run-level final accuracy additionally requires a terminal run status.

Groups with pending/running cases have accuracy=null and fieldAccuracy=null. observedAccuracy is explicitly provisional: correct / terminal cases, including failures and uncertainty. Zero observed cases gives null. Reports include expected/terminal counts, status counts, exact-field match counts and per-case mismatch fields so coverage is inspectable. A report is not evidence of a complete real-provider benchmark unless its complete flag and all four experiment groups establish that.

## Cost, latency and token metrics

- confirmedNanorupees sums only confirmed terminal charges using exact integer arithmetic. totalNanorupees and costPerCorrectNanorupees remain null unless every case has a confirmed cost. Unknown costs are never replaced with zero. Cost per correct answer rounds upward to a nanorupee and is null if no correct answers exist.
- Latency uses terminal cases with measured durations only. mean, nearest-rank p50 and p95 include a sample count; interrupted work without a duration is excluded explicitly.
- finalResponseUsage sums validated final-response token counts as decimal integer strings and includes coverage. These counts can exclude earlier retries/repair attempts; they are not a substitute for the settled total charge.

The pure scorer lives in `packages/contracts/src/evaluations/scoring.ts`, with separate schema/metrics modules. The database report operation reads the active tenant's run and at most 200 case rows in one repeatable-read snapshot, then scores the snapshot outside that transaction. The API returns no-store; absent/foreign/inactive runs return 404, invalid IDs/query parameters 400 and storage/scoring-integrity failures a sanitized 503.

## Example

If a 24-case group has 22 exact answers, one failed request and one uncertain request, accuracy is 22/24, not 100%. If the uncertain request's cost is unknown, the report retains the known subtotal but leaves the total and cost per correct answer null. Each wrong valid prediction shows expected/predicted fields and precisely which fields differ.

Synthetic pure tests cover four-cell grouping, shuffled rows, every field, integer amounts, failures, incomplete coverage, nearest-rank percentiles, large integer sums, zero denominators and fingerprint/row-integrity failures. Separate PostgreSQL and HTTP tests cover tenant scoping, inactive teams and the no-store report path. No real model accuracy or performance claims are made by those tests. Actual experiments are task 4.06; dashboard display is task 4.08.
