# Contest evidence and release gates

The brief lists 100 base points and up to 30 bonus points. This matrix links evidence by category. Actual scores depend on the judges and live behavior.

| Rubric area             |    Points | Evidence and remaining gate                                                                                                                                                                                                                                                                                         |
| ----------------------- | --------: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Gateway API             |        15 | Chat, tools, authentication and SSE have local adapter/component and HTTPS fixture checks. Live OpenAI/Gemini chat remains gated by exact model and pricing/limit configuration. [Gateway contract](gateway-chat.md) · [HTTPS verification](https://github.com/punit363/tomato-harbor/pull/107)                     |
| Routing and resilience  |        15 | Local contract verifies chaos fallback, independent provider attempts, authorization and request-level controls. Circuit recovery has Redis component tests. [Routing policies](team-routing.md) · [Fixture release](https://github.com/punit363/tomato-harbor/pull/109)                                            |
| Budgets and limits      |        10 | Atomic reservations, just-in-time limits, ₹0 rejection, RPM and usage settlement verified with fixture rates. [Accounting](live-budget-enforcement.md) · [Release checks](release-verification.md)                                                                                                                  |
| Semantic cache          |         8 | Embedding probe, team isolation and unsafe near-match coverage. Personalized, tool and stream requests bypass reuse. [Evidence and design](semantic-cache.md) · [Embedding probe](benchmarks/gemini-embedding-smoke.md)                                                                                             |
| Guardrails              |        12 | Local tests cover phone, email, Aadhaar-like and PAN-like redaction, blocked topics and an automatic repair retry. [PII](pii-redaction.md) · [Topics](blocked-topics.md) · [Repair](schema-repair.md)                                                                                                               |
| Prompts and evaluations |        12 | Versioned templates, promotion and queued scoring are implemented. The reproducible four-cell real-model report is still pending. [Prompt production](prompt-production.md) · [Comparison issue](https://github.com/punit363/tomato-harbor/issues/85)                                                               |
| Observability           |        10 | Queue recovery, trace deduplication, timelines, spend, latency and cache dashboards have fixture verification. [Trace worker](trace-worker.md) · [Observability API](observability-api.md)                                                                                                                          |
| Reference agent         |         8 | The refund workflow has local tool, ownership, confirmation, duplicate-prevention and session-trace coverage. Live customer demo still requires configured inference. [Agent](refund-agent.md) · [Refund UI](refund-web.md)                                                                                         |
| Engineering             |        10 | Local Compose HTTPS, migrations, seed checks, and fixture benchmark verified. At 50 concurrent streams, the measured gateway p95 was 214.1 ms. The public deployment and 50 ms target remain open. [Benchmark](benchmarks/gateway-streaming.md) · [EC2 issue](https://github.com/punit363/tomato-harbor/issues/102) |
| Bonus                   | Up to +30 | Local rehearsal covers MCP reads and credential isolation, sticky A/B assignment with a distinct serving provider after fallback, and Hindi/mixed-script redaction before upstream. Public live demonstration remains pending. [Demo script](contest-demo.md)                                                       |

The experiment dashboard passed desktop and mobile browser checks through the Next.js proxy. It displays A/B results and shadow comparisons. The latter compare latency, output validity, and confirmed spend using a dedicated budget-limited team. [Experiment documentation](model-experiments.md)

## Public repository and live URLs

On 27 December 2026, an anonymous GitHub repository API request returned HTTP 200, visibility `public`, default branch `main`, and creation timestamp `2026-12-24T17:18:25Z`. The current release candidate is layered on the open pull requests until the required review and CI gates are satisfied. The assessed deployment URL is pending. [Public repository](https://github.com/punit363/tomato-harbor) · [Repository metadata](https://api.github.com/repos/punit363/tomato-harbor) · [Deployment issue](https://github.com/punit363/tomato-harbor/issues/102)

The anonymous repository check is reproducible with `bun --no-env-file infrastructure/verification/public-release-check.ts`. Pass the authorized public HTTPS origin to check the actual dashboard and refund page titles, gateway liveness, provider discovery, and rejection of an anonymous identity request. Read-only JSON evidence reports all five outcomes. Use `--hooks-disabled` before the origin for a staging run outside the judging window. These probes send no credentials or inference requests. The repository-only run reports the deployment as pending.

When an authorized public hostname is ready, verify it from outside the host using normal TLS trust. Observe `/`, `/refund`, `/healthz` and `/api/eval/providers`. With an approved remaining budget, exercise a temporary contest key, a streaming completion and an eligible alternate-provider request. Record the time, repository commit, hostname and outcomes. Confirm submission through the contest portal separately.

## Candidate freeze

This release candidate freezes feature scope at tasks 5.21–5.30. Release blockers can receive narrowly scoped fixes. Record the resulting commit and re-run the checks affected by each fix. The GitHub PR records the candidate commit and verification evidence. Publish a final tag or submit only from the verified deployment commit.

| Release gate                 | Required evidence                                                                                                     |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Review and merge             | Codex review for the exact head of each PR, findings resolved, and required CI successful                             |
| Live provider and accounting | Both allowed real model IDs through the metered gateway and confirmed per-attempt usage with a bounded test allowance |
| Public deployment            | Authorized hostname, trusted TLS, public routes and contest hook contract observed                                    |
| Submission                   | Repository URL, verified deployment URL, and honest demo evidence included in the portal                              |

Fixture verification and preparation can finish before deployment. Keep release blockers explicitly visible. [Set up the candidate](contest-setup.md) · [Walkthrough](contest-demo.md)
