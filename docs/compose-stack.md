# Local Compose stack

`compose.yaml` packages the existing gateway, web console, refund agent, trace worker and evaluation worker. They share one frozen Bun 1.4.3 image. The image compiles the selected services serially to limit peak build memory. Each process starts in its own container. The existing `compose.dev.yaml` remains available for developing without app containers.

## Configure and start locally

Copy the template and fill a private local environment file:

```sh
cp infrastructure/docker/compose.env.example .env.compose
docker compose --env-file .env.compose -f compose.yaml build gateway
docker compose --env-file .env.compose -f compose.yaml up -d --wait gateway
```

Use a URL-safe random PostgreSQL password and a separate administrator credential of at least 32 characters. Leave upstream credentials blank for local infrastructure checks. Supply the separate high-entropy codes described in the [refund service configuration](refund-agent.md#browser-service).

The gateway-only start applies migrations and makes the internal admin API available. Create a dedicated refund team and record its key once. The existing team and budget routes can be used inside the gateway container. For a local configuration-only bootstrap, this example creates the team with a zero budget before printing its key:

```sh
docker compose --env-file .env.compose -f compose.yaml exec -T gateway bun --no-env-file - <<'BUN'
const admin = process.env.ADMIN_API_KEY;
if (!admin) throw new Error("Set the administrator key first");

const send = async (path, method, body) => {
  const response = await fetch("http://127.0.0.1:4000" + path, {
    method,
    headers: { authorization: "Bearer " + admin, "content-type": "application/json" },
    body: JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error("Configuration request failed with HTTP " + response.status);

  return response.json();
};

const team = await send("/api/admin/teams", "POST", { name: "Refund demo", rpm: 10 });
await send("/api/admin/teams/" + team.teamId + "/budget", "PUT", { token_limit: null, budget_inr: "0" });
console.log(team.api_key);
BUN
```

Keep the printed key private and set it as `REFUND_AGENT_TEAM_KEY` in `.env.compose`. Leave its budget at zero while validating infrastructure. When the remaining service settings are filled, bring up the local stack:

```sh
docker compose --env-file .env.compose -f compose.yaml up -d --wait
```

The demo order fixtures are optional and can be seeded into the configured PostgreSQL instance with the existing command:

```sh
docker compose --env-file .env.compose -f compose.yaml exec -T refund-agent \
  bun --no-env-file /app/packages/database/scripts/seed-mock-orders.ts
```

By default Caddy binds host ports 80 and 443 on loopback and serves `https://localhost` with its local CA. Export that CA for local CLI checks:

```sh
docker compose --env-file .env.compose -f compose.yaml exec -T caddy \
  cat /data/caddy/pki/authorities/local/root.crt > /tmp/tomato-compose-root.crt
curl --cacert /tmp/tomato-compose-root.crt https://localhost/healthz
```

Use `TOMATO_PUBLIC_ORIGIN` matching the exact URL used by the browser, including any nondefault HTTPS port. Caddy's automatic HTTP redirect assumes the standard public HTTPS port. With custom host ports, open the HTTPS URL directly. Public DNS, certificate issuance, provider validation, and EC2 rollout are separate from this local workflow.

For the rollout checks, spending preflight, and judging-window settings, see the [local release verification guide](release-verification.md).

## Network, storage, and startup

- Caddy publishes the host ports and sends `/v1/*`, `/api/eval/*` and gateway health requests to the gateway. Pages and the same-origin admin and refund routes go through Next.js. Use the [prompt registry API](prompt-templates.md), [pricing API](pricing.md), and [trace producer status endpoint](trace-producer.md#producer-counters) through the same HTTPS origin with the administrator credential. Caddy flushes `text/event-stream` responses incrementally using its SSE handling, which preserves request cancellation.
- PostgreSQL and Redis have distinct internal networks without published ports. Web and Caddy do not join either data network. The refund service explicitly opts in to the Compose-only HTTP gateway address `http://gateway:4000`; other non-loopback origins still require HTTPS. Only the gateway receives provider credentials.
- Named volumes hold PostgreSQL data, Redis append-only state, and Caddy's certificates and configuration. A restart or ordinary Compose down/up preserves those volumes. Removing volumes deletes the corresponding state.
- PostgreSQL and Redis health gate startup. The migration job must complete before any database-using app starts. Workers probe their database and Redis dependencies without claiming queue progress. Gateway, web, refund service and Caddy also have HTTP health checks. Gateway container health probes liveness and dependency reachability; inference configuration and provider access require separate verification.
- Long-running containers use `unless-stopped`. The migration job runs to completion. A health check marks a container unhealthy; the restart policy applies when a process exits.

[Caddy SSE proxy behavior](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy#streaming) · [Compose startup order](https://docs.docker.com/compose/how-tos/startup-order) · [Compose internal networks](https://docs.docker.com/compose/how-tos/networking)
