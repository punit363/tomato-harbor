# Tomato AI Platform architecture

The gateway provides one OpenAI-compatible API for OpenAI and Gemini. The public stack runs on one AWS EC2 instance with Docker Compose. Caddy serves HTTPS. The Next.js console proxies operator requests to the Express gateway and customer requests to the refund agent. Application processes run on Bun.

```mermaid
flowchart LR
  Client[Product or contest client] --> Caddy
  Caddy --> Gateway[Express gateway]
  Caddy --> Web[Next.js console]
  Web --> Gateway
  Web --> Refund[Refund agent]
  Refund --> Gateway
  Gateway --> Models[OpenAI and Gemini]
  Gateway --> PG[(PostgreSQL and pgvector)]
  Gateway --> Redis[(Redis)]
  Refund --> PG
  Redis --> Trace[Trace worker]
  Trace --> PG
  PG --> Eval[Evaluation worker]
  Eval --> Gateway
```

## Request lifecycle

The gateway authenticates the team key, enforces its Redis request limit, checks topics, and redacts PII before routing or caching. A cache miss reserves the team's token and INR allowance in PostgreSQL before each provider attempt. Timeouts, retries, circuit breaking and fallback control upstream execution. Confirmed provider usage settles the reservation. Trace events are queued asynchronously and persisted independently.

The refund agent sends every model turn through the gateway. Its application code validates order ownership, refund eligibility, and explicit confirmation before recording a simulated refund.

## Data model

| Data                                                | Store                    | Invariant                                                                                      |
| --------------------------------------------------- | ------------------------ | ---------------------------------------------------------------------------------------------- |
| Teams, API-key digests and policies                 | PostgreSQL               | An active key identifies one team and its configuration.                                       |
| Budget accounts, reservations and settlements       | PostgreSQL               | Each attempt reserves against the same durable team balance and settles once.                  |
| Prompt templates, versions and production pointers  | PostgreSQL               | Prompt versions are immutable. Promotion changes the active pointer.                           |
| Evaluation runs, case results and trace records     | PostgreSQL               | Evaluation runs pin their configuration. Request IDs correlate traces with attempts and usage. |
| Request limits, circuit state, exact cache and jobs | Redis                    | Redis handles shared admission, short-lived values and background delivery.                    |
| Semantic answer entries                             | PostgreSQL with pgvector | Candidate retrieval scopes by team and context before similarity and safety checks.            |
| Mock orders, items, refunds and escalations         | PostgreSQL               | The app checks ownership and constrains each order to one simulated refund.                    |

## Trade-offs

- The gateway calls providers directly to stream responses and propagate cancellation. After output starts, an upstream failure ends that stream because a second model cannot reliably continue it.
- PostgreSQL serializes budget updates for a team. A timed-out attempt can hold allowance until its provider usage is reconciled. Bounded asynchronous trace buffers keep trace persistence off the response path.
- The semantic cache favors a limited set of eligible FAQ intents. Personalized requests, tool calls and mutable order context bypass answer reuse.
- One EC2 instance keeps operations simple and creates a shared host failure boundary. The 50-stream fixture measured 214.1 ms p95 gateway overhead against the 50 ms target. That result does not establish the first production bottleneck.
- Both providers completed live JSON requests. OpenAI streaming passed live with usage reporting. Gemini's compatibility endpoint timed out when streaming with a final usage frame.

[Detailed architecture and API](docs/platform-architecture.md) · [Prisma schema](packages/database/prisma/schema.prisma) · [Engineering decisions](docs/engineering-decisions.md) · [Hosted verification](https://github.com/punit363/tomato-harbor/issues/102)
