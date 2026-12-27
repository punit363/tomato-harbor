# Contest submission handoff

This packet is prepared for the AccioJob AI Engineer Scale Track. The repository is public. The local real-provider comparison is complete. The public deployment and portal receipt are pending. The original scope freeze is recorded in [candidate PR #119](https://github.com/punit363/tomato-harbor/pull/119). The submission rehearsals and release fixes belong to the linked follow-up PRs and do not add product features.

## Portal material

| Item                  | Verified value or pending evidence                                               |
| --------------------- | -------------------------------------------------------------------------------- |
| Project               | Tomato AI Platform                                                               |
| Track                 | AI Engineer · Scale                                                              |
| Repository            | [github.com/punit363/tomato-harbor](https://github.com/punit363/tomato-harbor)   |
| Deployment URL        | Pending the authorized EC2 hostname and public TLS checks                        |
| Final deployed commit | Record the SHA and image ID used for the actual deployment                       |
| Demo                  | [Timed walkthrough](contest-demo.md) and [scoring evidence](contest-evidence.md) |
| Submission receipt    | Pending portal submission                                                        |

**Project summary for the portal**

> Tomato AI Platform is an OpenAI-compatible gateway for OpenAI and Gemini. It centralizes routing and fallback, team spending limits, prompt versions, redaction, caching and observability. A refund agent exercises real tool calls through the gateway against simulated orders. The repository includes an admin dashboard, sticky A/B and shadow reports, and read-only MCP analytics.

## Release and evidence checklist

1. Record the exact reviewed candidate SHA and green CI. For the deployed stack, record its image ID and health checks from the authorized host.
2. Run the [automated judge rehearsal](contest-demo.md#rehearse-with-local-fixtures). Its local results cover both failover directions, SSE termination and usage, tool continuation, and fixture settlement of 24 tokens. Save the report as fixture evidence.
3. Verify both configured model IDs, pricing, token limits, and the dedicated spending cap before a live request. The plan metadata check succeeded for both proposed model IDs. The two provider-isolated runs measured 96 primary cases. [Live comparison](benchmarks/refund-comparison-live.md) [Comparison runbook](refund-comparison.md)
4. Verify the actual HTTPS origin and public endpoints from outside the host. Record the results with the deployed SHA. With approval for the remaining allocation, validate live model behavior and save sanitized traces or report evidence.
5. Copy the verified repository URL, deployment URL and demo materials into the actual contest portal. Verify the accepted submission and retain its confirmation.

The contest brief sets the deadline at 11:59 PM IST on 27 December 2026. Publishing a branch or preparing this packet does not submit it. The public verification stages are tracked separately. [EC2 rollout](https://github.com/punit363/tomato-harbor/issues/102) · [Live comparison](https://github.com/punit363/tomato-harbor/issues/85)

## Monitor after deployment

Run from outside the host with its authorized HTTPS origin. The monitor periodically checks both web pages, gateway liveness, provider discovery, and the anonymous credential boundary. It sends no credentials, enrollments, or inference calls.

```sh
bun --no-env-file infrastructure/verification/public-release-check.ts "$PUBLIC_ORIGIN"
bun --no-env-file infrastructure/verification/monitor-release.ts "$PUBLIC_ORIGIN" --samples=5 --interval-seconds=60
```

Pass `--hooks-disabled` for pre-judging checks. Each sample reports the result per route and a health transition. Degraded and later recovered samples remain in the output. Exit status is 1 if any sample fails and 2 if stopped before completion without a failed sample. The monitor works in a foreground terminal, waits between samples, and stops after the requested count or Ctrl-C.

| Signal                                         | First checks                                                                            |
| ---------------------------------------------- | --------------------------------------------------------------------------------------- |
| Pages and gateway both unavailable             | Check DNS/TLS, Caddy and host health                                                    |
| Dashboard works, `/healthz` or discovery fails | Check Compose health, migration completion, gateway configuration and Caddy routing     |
| Discovery lacks a provider                     | Check exact model and key configuration and pricing readiness before any paid inference |
| Anonymous identity request succeeds            | Keep the deployment private and inspect gateway authentication and proxy routing        |
| Public health passes, traces stall             | Check Redis lag and pending counts, then trace producer and worker health               |
| Provider budget rejection or uncertain usage   | Check the ledger and active holds before repeating inference                            |

One successful probe window establishes public availability at that time. Real inference, settlement, and worker progress have their own verification evidence. [Release verification](release-verification.md) · [Scoring evidence](contest-evidence.md)
