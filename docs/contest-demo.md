# Contest demonstration

This runbook has a zero-provider-spend rehearsal and a sequence for a future live judging run. Use synthetic order and identity fixtures. Keep all terminal credentials masked.

## Rehearse with local fixtures

Build the workspaces before running these checks:

```sh
bun --no-env-file infrastructure/verification/automated-evaluation-check.ts
bun --no-env-file infrastructure/verification/release-check.ts
bun --no-env-file infrastructure/verification/bonus-check.ts
```

The release check proves the local contest contract, seed idempotency, accounting, recovery, and SSE concurrency. The bonus check exercises sticky assignment and fallback, the full MCP stdio flow, and Hindi/mixed-script redaction at the provider boundary. Both use fixture models.

| Time      | Show                                                       | Say                                                                                                                                                                                                                                       |
| --------- | ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0:00–0:45 | [Architecture](platform-architecture.md) and the dashboard | Product teams use one compatible endpoint. Authorization, policy, reservation, and provider execution are on the hot path. Trace persistence and evaluations are asynchronous.                                                            |
| 0:45–1:45 | Chat, streaming, and provider failover                     | Create an evaluation team, show streaming, then force one named provider to fail. Point to the requested model, actual provider, and fallback in the trace. Explain why a stream that has emitted content cannot switch mid-answer.       |
| 1:45–2:40 | Budgets, cache, redaction, and JSON repair                 | Show a zero-budget 429 and one safe cache hit. Show each cache outcome for a public FAQ and an order-specific question. Run the Hindi fixture and show metadata counts.                                                                   |
| 2:40–3:35 | Prompts and evaluations                                    | Open the four-cell report when a real run exists. In the fixture rehearsal, open generated fixture evidence and explain deterministic scoring, different costs, and the production pointer update.                                        |
| 3:35–4:30 | Refund demo                                                | Sign in using the demo code, use `DEMO-1001` for a missing item, confirm the simulated refund, then repeat to show duplicate prevention. Inspect the session’s linked model traces. This interactive route requires configured inference. |
| 4:30–5:30 | Experiments and MCP                                        | Open the team’s Experiments section. Show one A-assigned request served by the alternate and one shadow comparison with independent cost. Call `get_team_spend` for yesterday over MCP, and show its UTC window.                          |
| 5:30–6:15 | Benchmark and limits                                       | State 50 active fixture streams, the measured gateway p95 and the missed 50 ms target. Explain row-lock and connection-pool pressure as hypotheses for a busier deployment.                                                               |

Use [setup and example requests](contest-setup.md) for the live call syntax. If an upstream or deployment check remains pending, label the corresponding segment as fixture evidence. No real accuracy result, provider outage behavior or public endpoint is implied by a local fixture.

## Final gate before presenting a live URL

Record the exact candidate commit. Check the domain, trusted TLS certificate, `/healthz`, the report and refund pages, and the contest contract with provider settings and caps in place. Announce the URLs only after observing the actual deployment. Finish with the verified repository, benchmark and rubric evidence. [Release gates](contest-evidence.md)
