# Read-only Tomato MCP tools

The MCP server is a separate Bun process launched by a local MCP host over stdio. It uses the gateway’s authenticated operator routes for reads. It keeps provider credentials and database connections in the gateway. The process employs JSON-RPC lifecycle and tool discovery and writes protocol messages to stdout.

## Configure a local client

Generate a separate high-entropy credential of at least 32 characters. Set `MCP_READ_API_KEY` only in the gateway’s private environment and in the environment of the local MCP host. The gateway accepts this credential on exactly five operator GET routes. Other administrators and inference clients continue to use their own credentials.

From the repository root, the MCP host should run:

```sh
bun --no-env-file apps/gateway/src/mcp/serve.ts
```

Pass `MCP_GATEWAY_ORIGIN` as the gateway’s HTTPS origin, or use a loopback HTTP origin for development. The origin is fixed for the session. For the Compose local CA, configure your host to trust the Caddy certificate before using HTTPS. Inject `MCP_READ_API_KEY` from private environment configuration.

| Tool                     | Data returned                                                                                           |
| ------------------------ | ------------------------------------------------------------------------------------------------------- |
| `get_team_spend`         | Confirmed token and INR spend for the top 20 teams in the window                                        |
| `get_provider_health`    | Configured models and Redis circuit states, including unobserved or unknown                             |
| `get_expensive_requests` | Up to 20 request IDs ranked by confirmed spend from persisted budget traces                             |
| `get_cache_metrics`      | Exact and semantic hit rates, embedding attempts, and estimated gross savings                           |
| `get_budget_status`      | Up to 20 active teams ranked by utilization across current-month INR and token budgets, including holds |

For example, “Which team spent the most yesterday?” calls `get_team_spend` with `{"period":"yesterday"}`. The server converts this to UTC boundaries and reads the budget ledger through the operator endpoint. The list reports monetary amounts as nanorupee strings. Circuit state describes the breaker and does not make an upstream test call. Data availability and traces depend on the running gateway and workers.

## Verify

Build the workspace dependencies, then run:

```sh
bun --no-env-file infrastructure/verification/mcp-check.ts
```

The verifier launches the actual stdio subprocess and sends initialization, discovery and tool requests. The disposable gateway fixture checks all five reads and rejects the MCP credential on team administration, inference and writes. It uses fixture providers and synthetic ledger data.

[MCP stdio transport](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) · [MCP tools](https://modelcontextprotocol.io/specification/2025-11-25/server/tools) · [MCP lifecycle](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle)
