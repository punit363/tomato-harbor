# Tomato AI Platform

Tomato is an internal LLM gateway for a fictional food-delivery company. Product teams share one OpenAI-compatible endpoint for OpenAI and Gemini. The gateway enforces team spending, redacts customer identifiers, routes around provider failures, and records operational traces. The refund demo proves the gateway from a customer-facing tool loop.

**AccioJob National AI Talent Contest · AI Engineer · Scale track**

## Start here

| Goal                                                      | Guide                                                     |
| --------------------------------------------------------- | --------------------------------------------------------- |
| Run a local stack, then try the gateway, SSE, or a refund | [Setup and example requests](docs/contest-setup.md)       |
| Rehearse the submission and its three bonuses             | [Demo script](docs/contest-demo.md)                       |
| See verified results, limits, and submission status       | [Scoring evidence](docs/contest-evidence.md)              |
| Understand the request path and interfaces                | [Architecture](ARCHITECTURE.md)                           |
| Understand the engineering choices                        | [Design and failure modes](docs/engineering-decisions.md) |

## Run locally

Prerequisites are Bun 1.4.3 and a local Docker installation with Compose. The Compose stack starts PostgreSQL and Redis on private networks, applies Prisma migrations, and serves the dashboard and gateway through Caddy. Copy the private env file and follow the setup guide to provide database and demo credentials.

```sh
cp infrastructure/docker/compose.env.example .env.compose
docker compose --env-file .env.compose build gateway
docker compose --env-file .env.compose up -d --wait gateway
```

Use the [refund bootstrap](docs/compose-stack.md#configure-and-start-locally) to configure the dedicated team and start the remaining services. You can leave provider credentials blank to verify infrastructure. To enable inference, use configured model IDs, a verified pricing snapshot, model ceilings, and a dedicated capped team key. Operator and provider credentials stay on the server. Contest team enrollment defaults to off and a ₹0 allocation.

See [`.env.example`](.env.example) for host-run development and the [Compose template](infrastructure/docker/compose.env.example) for containers.

## Try the hosted deployment

Open [Tomato Harbor](https://tomatoharbor.punitpawar.xyz). Automated judges can discover providers and create their own capped inference key:

```sh
curl --fail-with-body https://tomatoharbor.punitpawar.xyz/api/eval/providers
curl --fail-with-body -X POST https://tomatoharbor.punitpawar.xyz/api/eval/team \
  -H 'Content-Type: application/json' --data '{}'
```

Use the returned `api_key` as the bearer credential for `POST /v1/chat/completions` with `model: "auto"`. [Example requests and chaos testing](docs/contest-setup.md)

Click **Start judge demo** to open the dashboard for 15 minutes without an administrator key. Reviewers can create teams, manage keys and update budgets and policies in a shared sandbox. Its database resets on restart and its keys have no live inference access. The [regular operator console](https://tomatoharbor.punitpawar.xyz/admin) requires an administrator key. The [live refund desk](https://tomatoharbor.punitpawar.xyz/refund) uses the synthetic **Alex** or **Sam** profile and its assigned demo access code.

## Verify without provider spend

```sh
bun install --frozen-lockfile
bun run build
bun --no-env-file infrastructure/verification/release-check.ts
bun --no-env-file infrastructure/verification/bonus-check.ts
```

The checks use disposable PostgreSQL and Redis, fixture models, and local clients. They exercise migrations and idempotent seed data, forced failover, spending limits, worker recovery, and 50 simultaneous fixture streams. The measured before/after comparison reached 214.1 ms gateway p95 at 50 concurrent streams against the contest target of 50 ms. See the payload, method, and measured results in the [streaming benchmark](docs/benchmarks/gateway-streaming.md).

## What is included

- Gateway for chat, SSE and tool calls, with team routing, Redis-backed RPM and circuit state, PostgreSQL budget reservations, and provider-reported usage settlement.
- Exact and semantic caching, tenant and prompt scoping, PII redaction including Devanagari digits, blocked topics, and one bounded JSON repair retry.
- Versioned prompt registry, background evaluation jobs, async trace storage, admin dashboard, and a tool-calling refund demo.
- Opt-in sticky A/B routing, sampled shadow reports, and a local read-only MCP server for operator analytics.

## Feature status

- **Live on EC2.** Judge enrollment, budget rejection, OpenAI SSE with usage, Gemini JSON fallback and the refund agent's read-only order lookup passed over HTTPS. [Deployment evidence](https://github.com/punit363/tomato-harbor/issues/102)
- **Measured locally.** Two prompt versions across two providers produced 96 valid results over four evaluation groups. A/B and shadow reporting, Hindi PII protection and the read-only MCP tools have local verification. [Live evaluation results](docs/benchmarks/refund-comparison-live.md) · [Demo script](docs/contest-demo.md)
- **Open limits.** Gemini streaming with usage reporting timed out. The 50-stream fixture measured 214.1 ms p95 gateway overhead, above the 50 ms goal. [Deployment evidence](https://github.com/punit363/tomato-harbor/issues/102) · [Benchmark](docs/benchmarks/gateway-streaming.md)

## AI usage log

- OpenAI Codex assisted with architecture planning, implementation, tests, documentation, and deployment diagnostics. GitHub Codex reviewed pull requests alongside required CI.
- Runtime and evaluation used OpenAI and Gemini through the gateway. The refund evaluation used synthetic orders and a deterministic scorer. The evidence links distinguish live provider runs from fixture-backed checks.

## Develop and operate

Use `bun run check-types`, `bun run lint`, and `bun run test` for the workspace suites. To start only the dev data stores, run `bun run infra:up` and follow the [database and gateway setup](docs/compose-stack.md). Shared contracts and database access are in `packages/`; application services are in `apps/`.

[Gateway and auth](docs/gateway-chat.md) · [Budget accounting](docs/live-budget-enforcement.md) · [Semantic cache](docs/semantic-cache.md) · [Prompt lifecycle](docs/prompt-production.md) · [Evaluation runner](docs/asynchronous-evaluations.md) · [Trace API](docs/observability-api.md) · [Refund agent](docs/refund-agent.md) · [Experiments](docs/model-experiments.md) · [MCP](docs/operator-mcp.md)

## Automated deployment

See the [EC2 release guide](docs/ec2-deployment.md) for the main branch build, host timer, deployment checks and rollback.
