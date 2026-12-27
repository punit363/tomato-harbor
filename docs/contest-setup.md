# Setup and example requests

## Start the local stack

Use Bun 1.4.3, Docker and Compose. Copy the template to a private file:

```sh
cp infrastructure/docker/compose.env.example .env.compose
```

Set a URL-safe PostgreSQL password, a distinct random administrator key of at least 32 characters, and the two distinct high-entropy refund demo codes. Build and start the gateway while leaving provider settings blank for the infrastructure check:

```sh
docker compose --env-file .env.compose build gateway
docker compose --env-file .env.compose up -d --wait gateway
```

Use the [Compose bootstrap](compose-stack.md#configure-and-start-locally) to create a dedicated refund team, record its key in `.env.compose`, bring up the remaining services, and seed the mock orders. The example gives the team a zero budget. Keep the paid-provider settings and any API keys in private environment files.

```sh
docker compose --env-file .env.compose up -d --wait
docker compose --env-file .env.compose exec -T refund-agent \
  bun --no-env-file /app/packages/database/scripts/seed-mock-orders.ts

CA_FILE="$(mktemp -t tomato-ca)"
docker compose --env-file .env.compose exec -T caddy \
  cat /data/caddy/pki/authorities/local/root.crt > "$CA_FILE"
export TOMATO_ORIGIN=https://localhost
curl --fail --silent --show-error --cacert "$CA_FILE" "$TOMATO_ORIGIN/healthz"
```

Visit `https://localhost` for admin and `https://localhost/refund` for the agent. A browser needs to trust the local Caddy CA. Retain the private configuration for a restart. Named volumes preserve database, Redis, and Caddy state.

For host-run development, `bun run infra:up` starts only the stores using the standalone Compose command. Copy `.env.example` to the private `.env`, then run `bun run db:generate`, `bun run db:migrate`, and `bun run db:check`. Start the gateway with `bun run dev:gateway`. Existing volumes retain their original database credentials. Apply normal migrations to an empty store and use `db:baseline` only for a schema verified against the original baseline.

## Try the contest contract without charges

For a disposable local run, set `ENABLE_EVAL_HOOKS=true` in `.env.compose` and retain the ₹0 budget defaults. Recreate the gateway so it loads the new configuration.

```sh
docker compose --env-file .env.compose up -d --wait gateway

curl --fail --show-error --cacert "$CA_FILE" \
  "$TOMATO_ORIGIN/api/eval/providers"

curl --fail --silent --show-error --cacert "$CA_FILE" \
  -X POST "$TOMATO_ORIGIN/api/eval/team" \
  -H 'Content-Type: application/json' \
  --data '{"rpm":10,"budget_inr":0,"blocked_topics":["gambling"]}'
```

The first route lists configured provider names. The second returns a one-time team key. Load it into your shell as `TOMATO_API_KEY` without recording the value in shell history. Use it against `GET /v1/auth/me` to verify authentication without sending inference. Contest enrollment has a cumulative team and allocation limit. Turning hooks off also invalidates enrolled contest keys.

```sh
curl --fail --show-error --cacert "$CA_FILE" \
  -H "Authorization: Bearer $TOMATO_API_KEY" \
  "$TOMATO_ORIGIN/v1/auth/me"
```

## Run a metered request after provider preflight

Set the intended provider keys and chat model IDs, a matching pricing snapshot and verified reservation ceilings. Use the read-only preflight and confirm the administrator assigned a capped positive budget to the test team. The zero-budget key above is for contract checks. Use fixture verification if provider inference has not been approved or configured.

The regular request and SSE examples use a quoted shell variable and do not store keys in the repository:

```sh
curl --silent --show-error --cacert "$CA_FILE" \
  "$TOMATO_ORIGIN/v1/chat/completions" \
  -H "Authorization: Bearer $TOMATO_API_KEY" \
  -H 'Content-Type: application/json' \
  --data '{"model":"auto","max_completion_tokens":24,"messages":[{"role":"user","content":"Say hello in one sentence."}]}'

curl --no-buffer --silent --show-error --cacert "$CA_FILE" \
  "$TOMATO_ORIGIN/v1/chat/completions" \
  -H "Authorization: Bearer $TOMATO_API_KEY" \
  -H 'Content-Type: application/json' \
  --data '{"model":"auto","stream":true,"stream_options":{"include_usage":true},"max_completion_tokens":24,"messages":[{"role":"user","content":"Say hello in one sentence."}]}'
```

For a chaos run, add `-H 'X-Tomato-Chaos: fail-provider=openai'` when both providers are configured and hooks are enabled. Use a verified provider name from discovery. The remaining provider must be eligible under the team’s policy and budget. Provider calls through fallback can still cost money.

See [release preflight](release-verification.md#provider-metadata-and-budget-preflight), [refund agent tools](refund-agent.md), [experiment reporting](model-experiments.md), and [MCP client setup](operator-mcp.md).
