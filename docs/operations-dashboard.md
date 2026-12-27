# Analytics and evaluation comparisons

Open the Tomato admin console and connect with the administrator credential. Analytics opens to all teams for the last 24 hours. Set a team UUID or select a different window to narrow the view. Refresh moves the window forward. The summary and all team-spend pages use the same `from` and `to` values.

The overview shows terminal requests and their outcomes, error rate, median and p95 latency, confirmed spend, fallback attempts and cache observations. Fallback attempt rate divides requests that tried another provider by requests with at least one recorded routing attempt and known fallback metadata. It includes failed fallbacks and excludes cache hits or early rejections without an attempt. Empty rate and latency samples display a dash. Confirmed spend comes from the settlement ledger. The cache output estimate has separate coverage and excludes input and embedding costs. Monetary display preserves integer nanorupee precision.

In **Evaluations**, select a team and then a run. The gateway uses the existing deterministic report to display each prompt version and model with its accuracy, coverage, latency, final-response tokens, confirmed spend and cost per correct answer. Unfinished groups leave final accuracy blank. The case filter defaults to mismatches and failures. Expand a case to compare its four expected and predicted fields and see the request ID when available.

The console reaches the gateway through its existing same-origin admin proxy. The new team evaluation list and report routes accept GET only and keep reads scoped to the team in the path. The existing team-key evaluation API remains available for the worker and team clients. See [evaluation scoring](evaluation-scoring.md) and [operational metric definitions](observability-api.md).

## Trace explorer

Open **Traces** to search terminal request records by time window, optional team UUID, outcome and attempted provider. A provider filter can match an unsuccessful attempt even when another provider served the response. The console reuses the resolved time window and filters with the cursor when loading more rows.

Select a result or enter any request UUID to open its timeline. An administrator can use direct lookup to inspect a request from any team, including records whose terminal event has not been persisted. The timeline shows recorded events in API order and distinguishes provider attempts, budget outcomes and the terminal HTTP outcome. Timestamps are event recording times, and durations measure each operation. IDs allow correlation without displaying prompts, tool arguments or upstream errors. Refresh retrieves recently persisted events. A partial or truncated timeline is labeled when the gateway identifies it.
