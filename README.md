# Tomato AI Platform

Tomato is an internal LLM gateway for a fictional food-delivery company. Product teams share one OpenAI-compatible endpoint for OpenAI and Gemini. The gateway enforces team spending, redacts customer identifiers, routes around provider failures, and records operational traces. The refund demo proves the gateway from a customer-facing tool loop.

**AccioJob National AI Talent Contest · AI Engineer · Scale track**

## Start here

| Goal                                                      | Guide                                                     |
| --------------------------------------------------------- | --------------------------------------------------------- |
| Run a local stack, then try the gateway, SSE, or a refund | [Setup and example requests](docs/contest-setup.md)       |
| Rehearse the submission and its three bonuses             | [Demo script](docs/contest-demo.md)                       |
| See verified results, limits, and submission status       | [Scoring evidence](docs/contest-evidence.md)              |
| Understand the request path and interfaces                | [Architecture and API](docs/platform-architecture.md)     |
| Understand the engineering choices                        | [Design and failure modes](docs/engineering-decisions.md) |

## Run locally

Prerequisites are Bun 1.4.3 and a local Docker installation with Compose. The Compose stack starts PostgreSQL and Redis on private networks, applies Prisma migrations, and serves the dashboard and gateway through Caddy. Copy the private env file and follow the setup guide to provide database and demo credentials.

```sh
cp infrastructure/docker/compose.env.example .env.compose
docker compose --env-file .env.compose build gateway
docker compose --env-file .env.compose up -d --wait gateway
```

Use the [refund bootstrap](docs/compose-stack.md#configure-and-start-locally) to configure the dedicated team and start the remaining services. You can leave provider credentials blank to verify infrastructure. To enable inference, use configured model IDs, a verified pricing snapshot, model ceilings, and a dedicated capped team key. Operator and provider credentials stay on the server. Contest team enrollment defaults to off and a ₹0 allocation.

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

The current candidate is verified locally. The public deployment and the measured two-provider comparison remain separate checkpoints. [Deployment task](https://github.com/punit363/tomato-harbor/issues/102) · [Live evaluation task](https://github.com/punit363/tomato-harbor/issues/85)

## Develop and operate

Use `bun run check-types`, `bun run lint`, and `bun run test` for the workspace suites. To start only the dev data stores, run `bun run infra:up` and follow the [database and gateway setup](docs/compose-stack.md). Shared contracts and database access are in `packages/`; application services are in `apps/`.

[Gateway and auth](docs/gateway-chat.md) · [Budget accounting](docs/live-budget-enforcement.md) · [Semantic cache](docs/semantic-cache.md) · [Prompt lifecycle](docs/prompt-production.md) · [Evaluation runner](docs/asynchronous-evaluations.md) · [Trace API](docs/observability-api.md) · [Refund agent](docs/refund-agent.md) · [Experiments](docs/model-experiments.md) · [MCP](docs/operator-mcp.md)
