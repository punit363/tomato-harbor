# Local release verification and contest hooks

## Run the release check

From the repository root, install the locked dependencies and build the workspaces. The local Docker daemon needs the pinned PostgreSQL 17/pgvector and Redis 7.4 images used by Compose.

```sh
bun install --frozen-lockfile
bun run build
bun --no-env-file infrastructure/verification/release-check.ts
```

The verifier creates its own PostgreSQL and Redis containers with random names and temporary loopback ports. It uses synthetic credentials and rates, an Express gateway listening on an ephemeral loopback port, and deterministic in-process providers. It stops the containers it created on exit. Existing data stores and application credentials are outside the fixture.

- **Migrations and seed** apply the migrations twice, check schema drift, run the existing database fixture suite, and execute the demo seed twice. The first seed inserts seven orders, nine item lines, and one refund. The second inserts zero and preserves order data, timestamps, and the customer ownership check.
- **Contest and spending controls** verify the public contract and its off switch, atomic team and spend ceilings, zero-budget rejection, topic blocking, RPM, cross-provider fallback, key expiry, and settlement. The charged fixture call settles six provider-reported tokens for ₹0.000640000 and releases the unused hold.
- **Worker recovery** gives one Redis entry in each queue to a consumer, disconnects that consumer and advances the idle time of its pending entries. Replacement worker instances use the real reclaim and acknowledgement paths. Both groups go from `lag=1, pending=0` to `lag=0, pending=1` and finally to `lag=0, pending=0`. A replay of the same trace produces one database record. The evaluation fixture uses a run ID with no matching record, so it exercises safe acknowledgement without launching inference.
- **Concurrency** requires valid SSE content and `[DONE]` from every successful stream. Run results are emitted as JSON.

## Current local Compose rehearsal

On 27 December 2026, the tree at `3b2edfc0f50315c91aa3e781443b602894930b78` built with locked dependencies and passed an isolated Linux arm64 Compose rehearsal. Image ID: `sha256:bfaf229c8e2a7f2429e7101fb9cab865df0dfa111b6ce0478919a9c1ad121d2d`.

- All eight long-running services were healthy after migrations. Only Caddy published host ports. PostgreSQL and Redis each joined a private network.
- The local CA verified HTTPS for the gateway and refund routes. The HTTP listener returned a redirect. PostgreSQL, Redis, and the local CA persisted after sequential container recreation.
- Terminating the trace worker process caused its container to restart and recover. In a separate stream fixture, Caddy delivered the first SSE event while the upstream held the second event and forwarded the client disconnect.
- The gateway judge fixture exercised both forced fallback directions, usage frames, tool-call continuation, and settlement of 24 synthetic tokens. The rehearsal used fixture credentials and made zero paid inference requests.

[Compose setup](compose-stack.md) · [Public deployment gate](https://github.com/punit363/tomato-harbor/issues/102)

## Contest evaluation hooks

Keep `ENABLE_EVAL_HOOKS=false` in the normal stack. In the private Compose environment file, set it to `true` for the judging window and set limits that fit the approved spending envelope. Recreate the gateway to pick up configuration changes.

| Setting                        | Default | Effect                                                                                         |
| ------------------------------ | ------: | ---------------------------------------------------------------------------------------------- |
| `ENABLE_EVAL_HOOKS`            | `false` | Turns on the two evaluation routes, the chaos header and authorization for contest-issued keys |
| `EVAL_MAX_TEAMS`               |    `20` | Caps total enrollment in this database, including expired teams                                |
| `EVAL_TOTAL_BUDGET_INR`        |     `0` | Caps the sum of all contest allocations recorded in this database                              |
| `EVAL_DEFAULT_TEAM_BUDGET_INR` |     `0` | Default allocation for requests omitting `budget_inr`, subject to the total cap                |

Use decimal INR amounts with up to nine fractional digits. For paid judging, also configure exact model IDs, a matching pricing snapshot and verified token ceilings for both providers. The hook starts with zero allocated spend and uses the normal rate limits, budget reservations and topic checks. Set the total cap from the approved remaining allowance before opening enrollment.

`GET /api/eval/providers` returns the configured names. `POST /api/eval/team` accepts an empty body or optional `rpm`, `budget_inr`, and `blocked_topics`. It returns HTTP 201 with exactly `{"api_key":"..."}`. The RPM defaults to 60 and accepts 0–120. Topic phrases are normalized using the existing guardrail rules. Invalid inputs return 400 and exhausted team count or allocation returns 429. Both routes are unavailable when the flag is off.

A PostgreSQL transaction serializes enrollment, checks the shared ceilings and writes the team, key digest, INR limit, topic policy, and expiration together. The original allocation remains a hard ceiling even if a later edit raises the team's budget setting. Keys expire after at most 24 hours or at the next UTC budget reset, whichever comes first. Turning the flag off also disables existing contest credentials. The caps are cumulative per database, and retain prior allocations through retries, gateway restarts and key expiration.

Send `model: "auto"` or an unknown model to use team routing. Send `X-Tomato-Chaos: fail-provider=openai` to bypass OpenAI for that request when an alternative is configured. Contest-issued keys bypass answer caching and embedding calls, so provider verification uses the metered gateway path.

## Provider metadata and budget preflight

```sh
bun --env-file=.env infrastructure/verification/provider-access.ts
```

This read-only command uses each configured key for the provider's Models API. With model IDs present it requests model metadata and checks for matching pricing and reservation policies. It prints sanitized statuses and exits nonzero when preflight is incomplete. It sends zero inference requests. An accessible catalog confirms a credential reached the provider, while deployment and real per-model inference remain separate checks. [OpenAI Models API](https://developers.openai.com/api/reference/resources/models/methods/list/) · [Gemini Models API](https://aistudio.google.com/api-reference/models)

On December 27, 2026, both configured credentials returned HTTP 200 for their catalogs. Chat model IDs, pricing, and verified reservation ceilings were unset. Actual accounting and budget rejection were verified with the local deterministic providers; provider inference spend for this work was $0.

### Worked allocation check

For the live-comparison profile, an ordinary text completion that omits the output limit reserves capacity for up to 2,048 output tokens and the verified full input ceiling. The offline check used the gateway's existing reservation and quote functions, with cached input assumed to be zero.

| Request output cap   | OpenAI GPT-5.4 nano | Gemini 3.1 Flash-Lite | One hold on each provider |
| -------------------- | ------------------: | --------------------: | ------------------------: |
| Explicit 512 tokens  |            ₹8.06400 |             ₹26.29120 |                 ₹34.35520 |
| Default 2,048 tokens |            ₹8.25600 |             ₹26.52160 |                 ₹34.77760 |

A fresh ₹30 team allocation admits one standard request on either provider. If one attempt retains an unsettled hold, that allocation cannot also admit the other provider at the same cap. An illustrative ₹40 team allocation admits one standard attempt per provider even while the first hold remains. Four such allocations consume ₹160 of cumulative contest capacity. Earlier spending, additional retries or concurrent calls can still exhaust a team. The numbers are modeled ledger limits for the exact price snapshot. Keep the deployment's hooks and total allowance at their configured values until the actual remaining spend is verified.

## Inspect deployed Compose queue state

Run these commands from a shell on the existing Compose host:

```sh
docker compose --env-file .env.compose exec -T redis redis-cli XINFO GROUPS tomato:stream:traces
docker compose --env-file .env.compose exec -T redis redis-cli XINFO GROUPS tomato:stream:evaluations
```

`lag` counts messages still waiting for delivery. `pending` counts delivered but unacknowledged messages, which can include in-flight work. Redis can report unknown lag as null. Compare the same group over time to check catch-up or diagnose a stalled worker. [Redis XINFO GROUPS](https://redis.io/docs/latest/commands/xinfo-groups/)

## Local streaming run

December 27, 2026 · Bun 1.4.3 on macOS 27.2.1 arm64 · local Express HTTP with PostgreSQL and Redis in Docker. The deterministic provider sends content at approximately 120 ms and 240 ms. Three waves per concurrency level followed a one-stream warmup. Client-observed timings include provider fixture delay and use nearest-rank percentiles. Public HTTPS and the separately measured gateway-only overhead are outside this run.

| Concurrent | Requests | Failures | Peak fixture streams | First event p50 / p95 (ms) | Total p50 / p95 (ms) |
| ---------: | -------: | -------: | -------------------: | -------------------------: | -------------------: |
|          1 |        3 |        0 |                    1 |              185.1 / 204.2 |        347.5 / 380.2 |
|         10 |       30 |        0 |                   10 |              173.5 / 230.4 |        395.7 / 427.4 |
|         25 |       75 |        0 |                   25 |              224.4 / 290.9 |        413.3 / 581.8 |
|         50 |      150 |        0 |                   50 |              254.0 / 331.3 |        466.5 / 589.2 |

There were 258 measured requests and zero failures. The 50-concurrent scenario completed 86.6 successful requests per second over its three waves. Task 5.11 measures gateway-only overhead against the contest target.
