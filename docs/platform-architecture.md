# Platform architecture and API

Tomato gives product teams one endpoint for OpenAI and Gemini. Caddy terminates HTTPS, the Express gateway owns live inference, and Next.js serves the dashboard and refund demo. Bun runs application processes. PostgreSQL stores team configuration, usage and audit state. Redis stores rate and circuit state, exact cache entries and asynchronous work.

```mermaid
flowchart LR
  Client --> Caddy
  MCP[MCP stdio process] -->|Read-only HTTPS| Caddy
  Caddy -->|Inference and judge hooks| Gateway
  Caddy -->|Web and admin proxy| Web
  Web -->|Admin API| Gateway
  Web --> Refund
  Refund -->|Team key and tool loop| Gateway
  Gateway --> Providers[OpenAI and Gemini]
  Gateway --> Postgres[(PostgreSQL + pgvector)]
  Gateway --> Redis[(Redis)]
  Gateway -. Trace events .-> Redis
  Redis --> TraceWorker
  Gateway -. Shadow FAQ intent .-> Redis
  Redis --> ShadowWorker
  ShadowWorker -->|Pinned candidate| Gateway
  ShadowWorker --> Postgres
  TraceWorker --> Postgres
  Postgres --> EvalWorker
  EvalWorker --> Redis
  EvalWorker -->|Pinned chat| Gateway
```

## Inference and failure paths

1. Caddy forwards the request to the gateway. Express authenticates the team key and reads fresh routing and topic policy. Redis enforces the requests-per-minute limit.
2. Topic policy evaluates the input. The gateway redacts sensitive identifiers, resolves the remaining model candidates and checks cache eligibility. A cache hit can end the request before provider execution.
3. PostgreSQL reserves tokens and INR for each eligible provider attempt. The Redis circuit breaker, time limits, retry and fallback govern attempts. Once the first stream event is committed, a later failure terminates the existing stream. Output schemas use bounded validation and at most one repair request.
4. Confirmed usage settles using the attempt's pricing snapshot. Missing provider usage can leave an uncertain hold. Trace writes run through a bounded asynchronous buffer. The trace worker acknowledges after persistence and can reclaim abandoned Redis entries.
5. The gateway returns an OpenAI-compatible response or SSE. Refund tools run in the separate agent; the agent validates ownership, eligibility and confirmation before writing a simulated refund.

The inference hot path ends after required validation, response delivery and accounting finalization, which can continue during disconnect cleanup. Trace persistence, evaluation and dashboard queries run independently. PostgreSQL protects budget reservations and holds under concurrent traffic, while Redis keeps transient admission state. The [release measurements](release-verification.md) describe queue recovery. The [benchmark report](benchmarks/gateway-streaming.md) distinguishes fixture latency and gateway overhead.

## API surface

| Consumer          | Route                                                           | Authorization                      |
| ----------------- | --------------------------------------------------------------- | ---------------------------------- |
| Inference client  | `POST /v1/chat/completions`                                     | Team bearer key                    |
| Prompt consumer   | `POST /v1/prompts/:name/render`                                 | Team bearer key                    |
| Evaluation runner | `/v1/evaluation-datasets`, `/v1/evaluations`                    | Team bearer key and run scoping    |
| Contest runner    | `GET /api/eval/providers`, `POST /api/eval/team`                | Contest flag and enrollment limits |
| Operator          | `/api/admin/teams`, team policies and keys, budgets and prompts | Administrator bearer key           |
| Operator          | `/api/admin/pricing` and `/api/admin/pricing/quote`             | Administrator bearer key           |
| Operator          | `/api/admin/traces`, `/api/admin/observability/*`               | Administrator bearer key           |
| Customer demo     | `/refund` and its app routes                                    | Demo login for a scoped customer   |

The [gateway contract](gateway-chat.md), [admin console](admin-console.md), [observability API](observability-api.md), [evaluation runner](asynchronous-evaluations.md), and [refund agent](refund-agent.md) provide payloads and status details.

## Operational walkthrough

- **Circuit recovery.** A shared circuit opens after consecutive eligible failures. After cooldown only one recovery probe obtains the lease. Success closes the circuit; an eligible failure opens it again.
- **Cache boundaries.** Scope includes team, routing and prompt context, topic policy and generation settings. The semantic layer only considers reviewed FAQ intents and checks for unsafe differences. Personalized, private, streaming and tool-based requests bypass answer reuse.
- **Growth pressure.** The local test holds 50 active streams. A hot team's budget row deliberately serializes admission. PostgreSQL queries, pool queueing, Redis command time and upstream quotas are separate bottlenecks to measure on the deployed host.
- **Recovery.** The local Compose deployment restores volumes and restarts exited processes. A single host still shares one infrastructure failure boundary. See [Compose setup](compose-stack.md) and [release verification](release-verification.md).

See [model experiments](model-experiments.md) for the opt-in A/B and shadow settings and report endpoints.

See [operator MCP](operator-mcp.md) for the local transport, credential scope and tool contracts.
