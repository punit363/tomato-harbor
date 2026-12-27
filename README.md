# Tomato Harbor

AI gateway platform for the AccioJob Scale track. Contains the workspace foundation, starter Next.js applications and the initial gateway process.

## Development

Use Bun 1.4.3 as both the runtime and package manager. Run these commands from the repository root.

```sh
bun install --frozen-lockfile
bun run check-types
bun run lint
bun run format:check
bun run dev
```

Run `bun run format` to apply formatting. ESLint reports errors with zero warnings allowed. Strict TypeScript checking is inherited from `@repo/typescript-config` by the apps and UI package.

## Runtime: Bun

Bun 1.4.3 is the selected runtime for all application processes and JavaScript CLI commands. Gateway dev/start executes Bun directly; tests use `bun test ./test`. Next.js dev/build/start and JavaScript tooling use `bun --bun <command>` explicitly so a package's Node shebang does not silently choose Node.js. TypeScript still compiles and type-checks through the existing compiler, and Express and Prisma remain the approved framework/ORM.

The existing `node:http`, `node:crypto`, `node:test`, `node:timers/promises` and other `node:*` imports use Bun's compatibility layer. Keeping these APIs and `@types/node` does not launch a Node.js process. Tests retain their existing assertions and lifecycle hooks; Bun's test runner executes them without tsx. The runtime regression test checks Bun's version in the test process and an inherited-executable subprocess.

Database scripts run directly under Bun. Their sanitized migration wrapper launches the installed Prisma CLI with `process.execPath`, preserving the Bun executable for generation/migration tooling. Gateway dev/start and database migration scripts explicitly load root `.env`; a missing file is allowed and inherited environment values take precedence. No real env file or database schema was changed by the runtime migration.

CI installs the pinned Bun version, verifies it, and invokes the same Bun scripts for builds/tests and temporary-database migration checks. There is no explicit Node setup step. GitHub-hosted runners and GitHub Actions themselves may still use their own Node runtime; that is separate from project/application runtime. The local Compose stack uses the same pinned Bun runtime in its shared application image.

References: [Bun with Next.js](https://bun.sh/guides/ecosystem/nextjs), [Bun with Prisma](https://bun.sh/guides/ecosystem/prisma).

## Full stack with Docker Compose

See the [platform architecture and API map](docs/platform-architecture.md) and the [streaming benchmark](docs/benchmarks/gateway-streaming.md).

The [local Compose guide](docs/compose-stack.md) covers the shared Bun image, Caddy HTTPS, persistent stores and startup checks for the gateway, web console, refund agent and both workers. The stack binds its HTTPS proxy to loopback by default.

## Local infrastructure

Start Colima or Docker Desktop, then run `bun run infra:up`. This project uses the available standalone `docker-compose` command. Docker Desktop users can run `docker compose -f compose.dev.yaml up -d --wait` instead.

`bun run infra:status` displays health. `bun run infra:down` stops the project containers and preserves named volumes. Do not add `--volumes` unless intentionally deleting local database data.

PostgreSQL 17 includes pgvector and initializes the `vector` extension on a fresh volume. Redis uses append-only persistence with a one-second fsync interval. Both are bound to localhost for host-run application development. Their default URLs are documented in `.env.example`. These development credentials and host ports are unsuitable for the public EC2 deployment.

`POSTGRES_PORT`, `REDIS_PORT` and `POSTGRES_PASSWORD` can be overridden in the root `.env`. If changing ports or credentials, update the application's `DATABASE_URL` and `REDIS_URL` to match. An existing Postgres volume retains its original credentials; changing an environment variable does not change its password. The initialization SQL runs only on first initialization. Existing volumes can enable pgvector with `docker-compose -f compose.dev.yaml exec -T postgres psql -U tomato -d tomato -c 'CREATE EXTENSION IF NOT EXISTS vector'`.

Container addresses will be `postgres:5432` and `redis:6379` when application services join this Compose network. Application migrations are run separately using the database commands below. Gateway integration is pending.

Image references follow the [pgvector Docker documentation](https://github.com/pgvector/pgvector#docker) and [official Redis image](https://hub.docker.com/_/redis). The release deployment will be configured separately.

## Database schema and migrations

`@tomato/database` uses Prisma ORM with the PostgreSQL adapter and an explicit `createDatabase(connectionString)` factory. Consumers receive `db` (Prisma Client), `pool` and `close()`. Importing this package neither reads credentials nor opens connections. The gateway uses the Prisma-backed identity store for authentication.

Models in `packages/database/prisma/schema.prisma` map to the existing `teams` and `api_keys` tables. Keys store unique digests and display prefixes. RPM defaults to 60, zero blocks requests, and null represents unlimited. Revocation uses a timestamp, and deleting a team with keys is restricted.

```sh
bun run db:generate
bun run db:migrate
bun run db:check
```

Generation creates Prisma Client, which is ignored by Git and regenerated during builds and type checks. `db:migrate` uses Prisma migrate deploy against DATABASE_URL from root .env. Repeated deployments apply only outstanding migrations. `db:check` checks representable schema drift. These commands never reset the database.

For an existing database with the original initial tables, compare with `bun run db:check`, then run `bun run db:baseline` once before deployment migrations. Baselining records the existing schema without recreating its tables. Do not baseline an empty database; use db:migrate instead. The original SQL was copied unchanged into the baseline, preserving constraints that Prisma cannot represent. The obsolete Drizzle journal in an existing database is retained without modification.

New migrations belong in prisma/migrations. Use Prisma's migration tooling to generate migrations from schema changes and review the SQL before deployment. Keep the baseline unchanged. Custom SQL constraints remain migration-owned because Prisma schema cannot express them. Back up data before deployment changes; do not use migrate reset or db push against existing data.

The database component verification uses synthetic fixtures that are rolled back. It is not a gateway end-to-end test.

```sh
docker-compose -f compose.dev.yaml exec -T postgres psql -U tomato -d tomato -v ON_ERROR_STOP=1 < packages/database/verification/schema-constraints.sql
```

## Gateway organization

`src/app.ts` composes the application and middleware order. `src/index.ts` owns the process lifecycle. Feature routers in `src/routes` map URLs to handlers in `src/controllers`. `src/middleware` handles authentication, request context and errors. Shared credential logic is in `src/services/api-keys.service.ts`; input schemas and Express request types have their own locations. Prisma persistence remains in the database workspace.

For example, a key rotation follows `app.ts` → team router → key router → key controller → Prisma identity store. The nested key router preserves the parent teamId with mergeParams. This organization follows responsibility boundaries without requiring every feature to have every layer.

## Team authentication

The gateway now reads `DATABASE_URL` and `ADMIN_API_KEY`. The administrator key must be at least 32 characters when configured. Blank leaves administration disabled. Use a separate random administrator secret; never reuse team/provider keys. Keep the gateway on localhost until HTTPS is configured.

Administrator endpoints require `Authorization: Bearer <ADMIN_API_KEY>`.

| Endpoint                                         | Behavior                                                    |
| ------------------------------------------------ | ----------------------------------------------------------- |
| POST /api/admin/teams                            | Create a team and its first key using name and optional rpm |
| POST /api/admin/teams/:teamId/keys               | Issue another key using optional name and rpm               |
| POST /api/admin/teams/:teamId/keys/:keyId/rotate | Atomically revoke and replace a key                         |
| DELETE /api/admin/teams/:teamId/keys/:keyId      | Revoke a team-scoped key                                    |

Creation and rotation return `api_key` exactly once. Save it securely. Only its SHA-256 digest and display prefix are persisted. Rotation accepts the replacement key's name and rpm explicitly; omitted values use Default and 60. Revocation is idempotent for an existing key. A key belonging to another team returns 404. These provisioning routes live in the gateway temporarily and will move behind the control plane as it is implemented.

Team keys authenticate `GET /v1/auth/me`, returning only teamId, keyId and rpm. Future versioned inference endpoints use the same authentication hook. Each request checks the database, rejecting revoked keys and inactive teams without a credential cache. Admin and inference credentials have separate purposes. Authentication storage failures return 503, and malformed or unknown credentials return 401. Responses are not cacheable, and raw authorization headers are not logged.

Readiness remains 503 while the remaining platform controls and dependency checks are unfinished. RPM is enforced on authenticated chat requests through the rolling Redis limiter described below. Tests exercise the Express gateway using an injected in-memory identity store; no live gateway-to-database end-to-end test has been run.

## Gateway

The HTTP framework is Express, as selected by the user. Middleware attaches request IDs, authenticates before JSON parsing, and sanitizes errors. Bun runs Express through its Node-compatible HTTP APIs, which own listening, timeouts and graceful shutdown. Prisma is the approved ORM.

Run `bun run dev:gateway` from the root to build shared contracts and launch the gateway with file watching. The default address is `http://127.0.0.1:4000`. `GATEWAY_HOST`, `GATEWAY_PORT` and `LOG_LEVEL` override startup settings. `ENABLE_EVAL_HOOKS` accepts only `true` or `false` and defaults to `false`.

- `GET /healthz` returns process liveness.
- `GET /readyz` returns HTTP 503 while full platform readiness checks are unfinished.
- Unimplemented endpoints return a generic OpenAI-style error envelope.

The authenticated `POST /v1/chat/completions` endpoint now connects to the OpenAI and Gemini adapters. Basic configured-model selection is implemented; team policies, fallback and platform controls remain pending. Team authentication is implemented above. A successful liveness response does not establish readiness for inference. Provider credentials remain optional at startup and are never sent to clients. Chat returns 503 if no complete key/model configuration is available.

`bun run test` executes gateway configuration and isolated single-service HTTP component tests against an ephemeral localhost port with an injected fake identity store. External services are not called. No cross-service end-to-end tests have been run.

To build only the gateway and its dependencies, use `bun run build --filter=@tomato/gateway`. After building, run `bun run --cwd apps/gateway start` to use the compiled entry point under Bun.

## OpenAI provider adapter (task 1.07)

`apps/gateway/src/providers/openai.provider.ts` configures OpenAI using the user-approved official OpenAI TypeScript SDK through `compatible.provider.ts`. It implements the internal `LLMProvider` contract with `complete(request, signal?)` and `stream(request, signal?)`. Requests, completions and chunks reuse the SDK's OpenAI-compatible wire types. This keeps tool-call IDs, partial arguments, model metadata and usage details intact for routing and accounting consumers.

`createConfiguredOpenAIProvider(config)` returns a provider only when both `OPENAI_API_KEY` and `OPENAI_MODEL` are present. It does not make a network call. No model is selected automatically: configure one after checking account access. Importing the module does not read environment variables or instantiate a client.

The request flow is authenticated chat controller → routing/service layer → provider adapter → OpenAI SDK → OpenAI. Task 1.07 implemented the adapter only. The later chat feature now connects it to Express; readiness, authentication and database schemas retain their existing behavior. The Gemini wrapper is described below. Fallback, guardrails and budget enforcement belong to subsequent tasks.

Adapter behavior:

- The upstream URL is fixed to `https://api.openai.com/v1`, preventing an SDK environment override from redirecting provider credentials.
- SDK logging is disabled. Upstream errors become a sanitized `ProviderError` containing a provider-neutral message, code, retryability, optional HTTP status and parsed Retry-After delay. Raw error messages, response bodies and causes are discarded.
- SDK retries are disabled. Gateway retry/fallback services own attempt counts; global deadlines remain pending. HTTP 408, 429, 5xx, connection failures and timeouts are classified as retryable; cancellation and other rejected requests are not.
- The default SDK request timeout is ten seconds, overridable through the factory's `timeoutMs`. A caller can supply an AbortSignal. A separate active-stream idle timeout and gateway-wide deadline will be added with resilience.
- Streaming requests enable `include_usage`, yield text/tool deltas and final usage chunks unchanged, and abort upstream when the consumer stops. They do not generate HTTP SSE frames or execute tools; those are consumers' responsibilities. Asynchronous generator syntax is used because arrow functions cannot yield.
- JSON Schema options are forwarded by the adapter. The gateway validates output locally; [one guarded repair generation](docs/schema-repair.md) is now connected.

The `openai*.test.ts` component tests exercise the real SDK with an injected fake fetch. No external network, provider credits or real credentials are used. Passing these tests does not prove model availability or live provider behavior. Live API verification remains pending permission. The optional factory `fetch` parameter exists for test transport injection; it is not exposed through request input or environment configuration.

## Gemini provider adapter (task 1.08)

`src/providers/gemini.provider.ts` adds `createGeminiProvider` and `createConfiguredGeminiProvider`. The configured factory requires both `GEMINI_API_KEY` and `GEMINI_MODEL`; partial configuration leaves it unavailable. It uses the already installed OpenAI SDK against Google's fixed endpoint, `https://generativelanguage.googleapis.com/v1beta/openai/`, as approved by the user. Task 1.08 introduced no additional dependency, workspace, environment variable, HTTP endpoint or database change. The later chat feature exposes both adapters through one endpoint.

Both provider wrappers use `compatible.provider.ts` for SDK calls, streamed usage requests, cancellation, upstream cleanup and sanitized failures. A closed provider-name union selects a fixed endpoint. Each factory creates its own SDK client, so OpenAI and Gemini retain separate keys and models. SDK logging stays off and SDK retries stay disabled. The existing ten-second timeout is shared; full gateway deadlines and stream idle timeouts remain resilience work.

Gemini responses and tool-call history are forwarded intact, including opaque extension fields such as signature metadata. Consumers must preserve the entire assistant message and every streamed tool-call extension when assembling conversation history. Dropping metadata while reconstructing messages can break subsequent Gemini tool calls. The adapter does not interpret, recreate or log these opaque fields. It preserves provider-reported cached/reasoning token details and leaves absent usage undefined rather than claiming zero usage.

The compatible interface is beta and capabilities vary by model. Requests forward the existing OpenAI-compatible fields, including tools and JSON Schema options; unsupported options surface as sanitized provider errors. This does not establish that every OpenAI field works on Gemini. Model availability, live streaming usage and multi-turn function calling still need real-provider verification with permission. Native Gemini API features are outside this adapter's scope.

The `gemini*.test.ts` tests use synthetic credentials and an injected fake transport with Google's compatible response/error shapes. They cover complete tool-history replay, opaque extension preservation, schema forwarding, missing usage, credential/model separation, arbitrarily fragmented SSE events, final usage, cancellation, early stream exit and error privacy. Existing OpenAI tests protect the extracted transport's behavior. These are component tests, not cross-service end-to-end tests.

References: [Google OpenAI compatibility](https://aistudio.google.com/docs/openai) and [Google signature handling for compatible function calls](https://aistudio.google.com/docs/thought-signatures?generate-content=true#openai).

## Chat completion endpoint

`POST /v1/chat/completions` now accepts an active team key in `Authorization: Bearer <key>`. Authentication runs before body parsing, then the chat router/controller validates the request, selects a configured provider and sends either a JSON completion or SSE events. See [chat usage and behavior](docs/gateway-chat.md) for examples, supported fields and failure behavior.

Code follows `app.ts` → `routes/chat.routes.ts` → `controllers/chat.controller.ts` → `services/chat.service.ts` → circuit admission → retry/probe execution → provider adapter. Validation lives in `validation/chat*.schemas.ts`; SSE framing/backpressure lives in `streaming/chat-stream.ts`; sanitized provider-to-HTTP errors live in `utils/chat-errors.ts`. Existing API key authentication and a one-MiB JSON body limit apply. Provider dependencies are injectable for isolated component tests.

Known configured model IDs select their provider. `auto` and unknown IDs currently choose the first configured provider: OpenAI, then Gemini. This is temporary priority selection, not team-policy routing. Retryable provider failures now use bounded fallback as described below. Neither provider being configured returns 503. `/readyz` intentionally remains 503 until the remaining platform checks are implemented.

The component suite includes official SDK calls to this single HTTP service using fake identity/provider dependencies, incremental streaming, tool metadata, backpressure, disconnect cancellation, and pre/post-output errors. These tests do not call real providers, Redis or PostgreSQL and do not establish live model compatibility. PII protection, prompt resolution, evaluation team creation and trace analytics remain later features; live budgets, resilience and RPM controls are described below. Provider discovery and request-local chaos hooks are described below.

## Provider evaluation hooks

With `ENABLE_EVAL_HOOKS=true`, `GET /api/eval/providers` publicly returns configured provider names as `{ "providers": ["openai", "gemini"] }`. Missing provider configurations are omitted. The response is not cached. With the flag disabled, this route returns 404.

Authenticated chat requests can use `X-Tomato-Chaos: fail-provider=openai` (or a name returned by discovery). The gateway excludes that provider for this request only and selects a configured alternative, even if the request explicitly named the failed provider's model. Both JSON and streaming responses follow this behavior. The excluded adapter is not called, no shared provider health is changed, and subsequent requests retain normal selection. If no alternative is configured, the request returns a sanitized 503. Invalid enabled chaos headers return 400; when hooks are disabled, the header is ignored.

This is the contest's forced-unavailability path. Runtime failure recovery is described below. Bounded retries/backoff are described below; per-team routing is now implemented as described below. Shared circuit breakers are described below. Future caching must not hide chaos requests. `POST /api/eval/team` is also pending: budget and blocked-topic settings need backing storage and enforcement before that endpoint can truthfully honor its contract. Administrator team creation remains unchanged and authenticated.

Verification uses fake provider/store dependencies in isolated HTTP component tests. No live provider outage tests or paid API calls were run.

## Bounded runtime fallback

`services/fallback.service.ts` wraps the request-local provider candidates. The selected model's provider is tried first; each distinct provider is selected once, with up to two SDK attempts through the retry wrapper. Sanitized retryable provider failures (including 429, 5xx, network errors and timeouts) can use an alternate configured provider. Input/authentication rejections and unknown errors remain terminal, and cancellation prevents further attempts. Chaos-excluded providers never re-enter this list.

Streaming can fail over only before any upstream chunk, including usage-only chunks. Once an attempt yields anything, failures terminate that stream without switching providers. Empty streams count as retryable unavailability; exhaustion returns 503/provider_unavailable. If other attempts fail, the final sanitized failure determines the HTTP result. Responses retain the actual provider's returned model and usage. Failed attempts may incur upstream charges not represented in a successful completion's usage; live per-attempt reservations now retain unknown charges and settle confirmed usage.

Policy ranking remains pending; response-establishment and stream-idle deadlines are described below. Shared circuit breakers are described below. Bounded retries/backoff are described below. Existing SDK timeouts and cancellation apply independently to each attempt. This feature does not complete the entire resilience requirement. Tests use fake providers; no live failover claim is made.

## Provider retries and backoff

The chat controller adds attempt timeouts to each adapter, then the circuit wrapper applies `services/retry.service.ts` for normal traffic before handing candidates to the fallback service. The retry wrapper preserves the provider interface; fallback remains responsible for provider order. Each provider gets one original attempt and at most one retry. With two configured providers this bounds upstream calls to four per request. SDK internal retries remain disabled.

`services/retry-delay.ts` permits only sanitized retryable ProviderError failures. Its base is `200 * 2 ** retryIndex` milliseconds, plus bounded jitter of up to the base. Because only retry index zero is permitted, the normal delay is 200–400 ms. A finite nonnegative Retry-After increases that delay up to two seconds. A larger or invalid Retry-After skips that provider's retry and preserves the original failure for fallback/error handling; the gateway does not shorten the provider's requested wait. This two-second cap bounds waiting, not the overall request duration.

Cancellation interrupts the timer using the existing AbortSignal and stops retries/fallback. Stream retries are allowed only before any upstream chunk, including hidden usage-only events. Empty streams qualify as retryable unavailability. Breaking consumption closes the underlying iterator without triggering another attempt.

Example: OpenAI returns 503 → wait 200–400 ms → retry OpenAI → if it fails again, select Gemini → at most one retry of Gemini. A 400/401 or unknown failure stops immediately. If OpenAI has already yielded a tool-call fragment, a later error closes the stream without retrying or switching providers.

No new dependencies, environment settings, schema or routes. SDK request timeouts remain a transport safeguard; gateway deadlines now bound each attempt, the combined establishment phase, and stream idle waits. Shared circuit breakers now wrap the retry allowance. Transient failures may have incurred provider charges, so retries can increase expenditure; successful response usage still covers only the successful result. Durable attempt accounting and budget reservations remain unfinished. Retry tests inject fake providers, deterministic jitter and fake waits; cancellation tests exercise Bun's Node-compatible cancellable timer. No live provider tests were run.

## Shared provider circuit breakers

Bun's built-in RedisClient is the user-approved Redis client. Configure `REDIS_URL` for the running gateway; both redis:// and rediss:// are supported. No node-redis/ioredis runtime package is added. Bun API type definitions are a development dependency. If Redis is missing, unreachable or times out, finite positive-RPM inference admission fails safely with 503/rate_limit_unavailable (unlimited keys still need circuit admission and can receive 503/breaker_unavailable) rather than silently disabling shared health. Liveness remains available; full readiness remains unimplemented.

`src/breaker` separates atomic Lua transitions, Redis storage, client lifecycle, execution bookkeeping and the provider wrapper. Redis keys scope health to provider plus a hash of model ID. State is shared across teams and gateway instances using the same Redis. Redis server time determines cooldown/lease expiry; scripts act atomically on one hash.

Flow: chat authentication/validation → chaos exclusion → fallback candidates → breaker admission → normal retry allowance or one probe → provider. Three consecutive exhausted **provider request outcomes**, not three SDK attempts, open the circuit for 30 seconds. A full successful result resets the failure count. Cancelled and non-retryable outcomes are neutral. While open, provider calls and retries are skipped so fallback can use another candidate.

After cooldown, exactly one leased half-open probe is admitted. It makes one SDK attempt with no same-provider retry. Its 30-second execution deadline is shorter than its 60-second Redis lease. Success closes the circuit. Failure or neutral/abandoned completion reopens for cooldown; a crashed owner can be replaced after lease expiry. Generation and probe-token checks reject stale settlements from older normal requests or replaced probes. Completed/failed streams settle at the end; first-token success does not count as full recovery. Consumer exit/cancellation is neutral and closes the iterator. Streams still never retry or switch provider after any chunk.

The gateway owns and closes its Redis client. Connect/command waiting is bounded at 500 ms, with offline queues and automatic retries disabled; a later request can recreate a failed client. Failure to persist an outcome emits only a fixed circuit_settlement_failed event and never replays or discards an already successful/billable result. Recovery fencing/leases limit stale outcome effects. This remains a single-Redis deployment failure boundary; state loss/eviction resets health and is not high availability.

The closed provider/model configuration bounds key count; hashes have no TTL so active generation fencing is not discarded mid-request. Replaced/retired model keys need operational cleanup. Synthetic chaos excludes the target before breaker admission and never poisons its health; a real alternate provider still records real outcomes.

`bun run test` checks wrappers with injected fake stores/providers. `REDIS_COMPONENT_TEST_URL=redis://127.0.0.1:6379 bun run --cwd apps/gateway test:redis` checks the store directly using unique disposable keys (cleaned afterward), including two-client probe contention and stale-result fencing. CI provides an ephemeral Redis service for this command. This is isolated store verification, not gateway-to-provider E2E testing; no real LLM calls are made.

Policy ranking, durable per-attempt accounting and provider-health dashboards remain unfinished.

## Provider timeouts

`timeouts/deadline.ts` owns an abortable wait and timer; `timeouts/timeout.provider.ts` preserves the provider interface while bounding operations. No dependency, environment, database or API-shape changes are required. The limits are internal defaults, not client-controlled settings.

Request flow: validation/chaos → 30-second response-establishment deadline → fallback → Redis circuit admission → normal retries or single recovery probe → attempt deadline → SDK. Each SDK attempt gets ten seconds to return a full non-streaming completion or its first parsed stream chunk. This includes headers/connect/body parsing for that attempt. The shared 30-second clock includes circuit admission, attempts and backoff; expiry aborts the active work and prevents further retries/fallback. It starts after validation/provider selection, not before authentication or request upload.

For streams, the shared deadline stops at the first upstream chunk (including usage-only chunks, matching our conservative no-restart boundary). Every later `next()` gets a fresh 15-second idle allowance, including waiting for upstream completion after a final chunk. No timer runs while a yielded chunk waits on downstream consumption/backpressure. Active streams may outlive 30 seconds; there is no overall stream lifetime or slow-client write deadline. The existing half-open recovery probe still has its separate 30-second lifetime/60-second lease.

Example: OpenAI stalls → ten-second attempt timeout → bounded backoff → one retry → Gemini fallback if time remains. At 30 seconds, establishment stops regardless of remaining candidates. After a chunk has been received, a stall ends the stream without replay. Upfront exhaustion is HTTP 504/provider_timeout; after SSE starts, the existing HTTP 200 stream carries a sanitized error and closes without `[DONE]`.

Attempt timeouts are retryable provider failures and contribute to circuit health only when their request allowance is exhausted. Caller disconnects and the outer establishment deadline cancel the current provider allowance neutrally rather than blaming a model for the gateway-wide limit. Abort reasons distinguish timeout from cancellation despite the SDK normalizing an aborted transport as cancellation.

Timed waits race against cancellation, so even an uncooperative promise cannot block the gateway response. Cleanup aborts upstream and requests iterator return without awaiting potentially stuck cleanup; late settlement/rejection is observed by the raced promise. This cannot guarantee that a remote provider stops billing or that arbitrary noncooperative application work stops executing. Attempt-level usage reconciliation remains separate accounting work.

Tests use shortened injected wrapper policies, fake providers/stores, an injected SDK fetch and isolated Express HTTP checks. They verify timeout-driven retry/fallback, shared cancellation during backoff, circuit outcomes, streaming idle errors, renewal, consumer pauses, transport abort and bounded cleanup. No live provider or whole-system E2E verification is claimed.

## Per-key rolling RPM limits

`rate-limits/redis-rate-limit.store.ts` enforces each authenticated API key's existing `rpm` setting. Positive integer limits allow that many admissions in the preceding 60 seconds. `null` skips RPM enforcement; `0` disables inference for that key. No database migration, new dependency or new environment variable is required.

Flow: authentication → JSON body parsing → POST chat route → rate-limit middleware → chat validation/chaos → timeout/fallback/circuit/provider. The limiter protects inference only; liveness, identity lookup, admin and provider-discovery endpoints do not spend an inference slot. Well-formed JSON that later fails chat validation consumes a slot, as do downstream provider failures, missing provider configuration and cancellations after admission. Invalid JSON/oversized bodies fail during parsing before admission. Internal retries and fallback use the original admission and consume no additional RPM slots. RPM limits request starts, not concurrent streams, tokens or monetary spend.

`middleware/rate-limit.middleware.ts` reads trusted team/key IDs and RPM from authentication, then asks the store for one admission. `rate-limits/rate-limit-script.ts` uses Redis TIME and one atomic Lua operation to remove entries at or before now minus 60 seconds, count live entries, and add a random UUID member if capacity remains. Key names hash the team/key ID tuple; no raw API key or request content is stored. UUID members avoid collisions for simultaneous requests. Both limiter and circuit state share the existing bounded Bun Redis client, now in `src/redis`.

When full, the script returns the remaining wait for enough entries to expire, including when the configured allowance has decreased. HTTP 429 uses `rate_limit_exceeded`, `rate_limit_error`, no-store and `Retry-After` rounded up to seconds. Even streaming requests receive ordinary JSON before SSE starts. A zero allowance also returns 429, but has no Retry-After because an administrator must change or replace the key. Denials neither insert an entry nor refresh the key's TTL. Each successful admission refreshes a 60-second TTL for automatic cleanup.

Missing, unavailable or malformed Redis admission results fail closed with sanitized 503/rate_limit_unavailable before provider/circuit execution. Unlimited and zero allowances need no rate-limit storage call; unlimited inference still requires Redis circuit admission. Redis connect/command waits retain their 500 ms bound. A timed-out command may already have consumed a slot, so the gateway does not retry admission and may conservatively reject a request. A disconnected client may likewise consume a slot even though generation never starts. Redis state loss/eviction, wall-clock changes and restored snapshots can affect admission history; persistence is not a multi-host availability guarantee. Key rotation creates a fresh per-key window. Exact sliding windows store one member per admission during the minute, so very high configured limits increase memory and pruning work; use realistic operational allowances.

Example: a 10-RPM key admits ten chat requests. Request eleven receives 429 and the time until the oldest applicable admission expires. Another key in the same team has an independent allowance. Retrying repeatedly while blocked never pushes that release time forward. Token/INR admission is now connected as described below; platform-wide protection and the contest evaluation-team endpoint remain separate work.

Verification combines fake-store/provider HTTP tests with isolated real-Redis checks using two clients and unique disposable key IDs. It covers admission contention, team/key isolation, pruning, expiration, Retry-After, denial behavior, null/zero and sanitized failure. No real provider or whole-system E2E calls are made. CI's Redis store step runs both limiter and circuit component checks.

## Workspace dependencies

The `web` and `docs` apps depend on `@repo/ui`. Both import `Button` from `@repo/ui/button`. Internal dependencies use Bun's `workspace:*` protocol so installation resolves them locally. Package exports expose UI source files, which the Next.js apps compile. The `check-types` command checks these imports and component props in both consumers.

Add dependencies to the workspace that uses them. The gateway consumes compiled operational types from `@tomato/contracts`. Provider adapters live inside the gateway in `src/providers`. Repository-wide development tools live at the root.

ESLint uses `typescript-eslint` with the TypeScript 6 compatibility API scoped to `packages/eslint-config`. Application compilation remains on TypeScript 7. This follows Microsoft's side-by-side guidance at https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/#running-side-by-side-with-typescript-6.0.

## Environment

`.env.example` documents planned server-side settings without real credentials. Gateway dev/start commands load the root `.env` when present, with inherited environment variables taking precedence. DATABASE_URL backs authentication; REDIS_URL backs RPM and circuit admission; provider key/model pairs enable inference. Local `.env` files, including nested variants, are ignored by Git. The example file is intentionally trackable. Keep provider and administrator keys server-side and never use a `NEXT_PUBLIC_` prefix for secrets.

---

## Starter documentation

# Turborepo starter

This Turborepo starter is maintained by the Turborepo core team.

## Using this example

Run the following command:

```sh
npx create-turbo@latest
```

## What's inside?

This Turborepo includes the following packages/apps:

### Apps and Packages

- `docs`: a [Next.js](https://nextjs.org/) app
- `web`: another [Next.js](https://nextjs.org/) app
- `@repo/ui`: a stub React component library shared by both `web` and `docs` applications
- `@repo/eslint-config`: `eslint` configurations (includes `@next/eslint-plugin-next` and `eslint-config-prettier`)
- `@repo/typescript-config`: `tsconfig.json`s used throughout the monorepo

Each package/app is 100% [TypeScript](https://www.typescriptlang.org/).

### Utilities

This Turborepo has some additional tools already setup for you:

- [TypeScript](https://www.typescriptlang.org/) for static type checking
- [ESLint](https://eslint.org/) for code linting
- [Prettier](https://prettier.io) for code formatting

### Build

To build all apps and packages, run the following command:

With [global `turbo`](https://turborepo.dev/docs/getting-started/installation#global-installation) installed (recommended):

```sh
cd my-turborepo
turbo build
```

Without global `turbo`, use your package manager:

```sh
cd my-turborepo
npx turbo build
bun exec turbo build
bun exec turbo build
```

You can build a specific package by using a [filter](https://turborepo.dev/docs/crafting-your-repository/running-tasks#using-filters):

With [global `turbo`](https://turborepo.dev/docs/getting-started/installation#global-installation) installed:

```sh
turbo build --filter=docs
```

Without global `turbo`:

```sh
npx turbo build --filter=docs
bun exec turbo build --filter=docs
bun exec turbo build --filter=docs
```

### Develop

To develop all apps and packages, run the following command:

With [global `turbo`](https://turborepo.dev/docs/getting-started/installation#global-installation) installed (recommended):

```sh
cd my-turborepo
turbo dev
```

Without global `turbo`, use your package manager:

```sh
cd my-turborepo
npx turbo dev
bun exec turbo dev
bun exec turbo dev
```

You can develop a specific package by using a [filter](https://turborepo.dev/docs/crafting-your-repository/running-tasks#using-filters):

With [global `turbo`](https://turborepo.dev/docs/getting-started/installation#global-installation) installed:

```sh
turbo dev --filter=web
```

Without global `turbo`:

```sh
npx turbo dev --filter=web
bun exec turbo dev --filter=web
bun exec turbo dev --filter=web
```

### Remote Caching

> [!TIP]
> Vercel Remote Cache is free for all plans. Get started today at [vercel.com](https://vercel.com/signup?utm_source=remote-cache-sdk&utm_campaign=free_remote_cache).

Turborepo can use a technique known as [Remote Caching](https://turborepo.dev/docs/core-concepts/remote-caching) to share cache artifacts across machines, enabling you to share build caches with your team and CI/CD pipelines.

By default, Turborepo will cache locally. To enable Remote Caching you will need an account with Vercel. If you don't have an account you can [create one](https://vercel.com/signup?utm_source=turborepo-examples), then enter the following commands:

With [global `turbo`](https://turborepo.dev/docs/getting-started/installation#global-installation) installed (recommended):

```sh
cd my-turborepo
turbo login
```

Without global `turbo`, use your package manager:

```sh
cd my-turborepo
npx turbo login
bun exec turbo login
bun exec turbo login
```

This will authenticate the Turborepo CLI with your [Vercel account](https://vercel.com/docs/concepts/personal-accounts/overview).

Next, you can link your Turborepo to your Remote Cache by running the following command from the root of your Turborepo:

With [global `turbo`](https://turborepo.dev/docs/getting-started/installation#global-installation) installed:

```sh
turbo link
```

Without global `turbo`:

```sh
npx turbo link
bun exec turbo link
bun exec turbo link
```

## Useful Links

Learn more about the power of Turborepo:

- [Tasks](https://turborepo.dev/docs/crafting-your-repository/running-tasks)
- [Caching](https://turborepo.dev/docs/crafting-your-repository/caching)
- [Remote Caching](https://turborepo.dev/docs/core-concepts/remote-caching)
- [Filtering](https://turborepo.dev/docs/crafting-your-repository/running-tasks#using-filters)
- [Configuration Options](https://turborepo.dev/docs/reference/configuration)
- [CLI Usage](https://turborepo.dev/docs/reference/command-line-reference)

## Versioned pricing foundation

Optional `PRICING_CONFIG_JSON` supplies validated operator-defined provider/model USD-per-million rates, cached-input rates and a USD-to-INR snapshot. Blank leaves pricing unavailable; no prices are assumed. Configuration receives a deterministic content-derived version and an immutable snapshot. Exact BigInt arithmetic produces string-valued INR/nanorupee quotes with one aggregate upward rounding step.

Authenticated administrators can read `GET /api/admin/pricing` and calculate `POST /api/admin/pricing/quote`. Unknown pricing and missing configuration return explicit errors instead of zero; an optional expected version rejects configuration drift. Model matching is exact by provider and ID. No provider request is made, and inference behavior is unchanged. See [pricing configuration, API and arithmetic](docs/pricing.md) for a clearly synthetic example and supported billing boundaries.

This is a prerequisite for reservations/accounting and cheapest routing, not budget enforcement. Pricing loads at startup; operators must verify rates/FX, retain revisions and restart to change the active snapshot. Reservations now retain pricing history and confirmed usage, and live token/INR admission is connected. A general pricing-history UI and tiered/multimodal fee support remain unfinished. No dependencies or database migration are added.

## Team budget configuration and accounting foundation

Authenticated administrators can GET/PUT `/api/admin/teams/:teamId/budget` to read or replace monthly token/INR limits. Both PUT fields are decimal strings (or null for unlimited); zero blocks new reservation-store admissions. Status exposes spent, held and available allowance in the current UTC month without floating-point monetary conversion.

The database package now provides atomic team-scoped reservation, settlement, safe release and uncertain-hold operations. Transactions serialize on each team's row, preserve pricing snapshots and enforce idempotent accounting. Confirmed overrun is recorded and flagged; unknown usage retains its hold for explicit reconciliation. New additive Prisma migrations create policies, monthly accounts, reservations and settlements with invariant checks. See [budget flow, schema, API and limits](docs/budgets.md).

**Live chat budget enforcement is connected.** Status returns `inference_enforced: true`, meaning admission is gated; it does not imply valid operator model configuration or full platform readiness. Each billable attempt reserves verified input-ceiling/output-cap capacity, settles confirmed usage with pinned pricing and retains unknown usage. See [live budget setup and failure handling](docs/live-budget-enforcement.md). Existing PRICING_CONFIG_JSON plus new BUDGET_MODEL_LIMITS_JSON and budget storage are required; missing setup returns 503 before provider execution. Text/function-tool single-completion billing is supported; image/audio and unpriced modes fail closed. No tokenizer dependency or real limits are assumed. The evaluation-team endpoint and reconciliation UI/automation remain separate work.

## Asynchronous trace producer

The gateway emits metadata-only request, per-attempt and budget-finalization events into a bounded local buffer. A background publisher uses a dedicated instance of the existing Bun Redis client to append to `tomato:stream:traces`. Trace Redis writes are never awaited by inference or budget settlement. The strict event contract excludes prompts, responses, credentials, tool contents, URLs and raw errors; model names are hashed.

The buffer retains at most 1,000 events for 30 seconds, reports overflow/expiration/failure counters, and uses approximate Redis stream retention of 100,000 entries. Retries preserve event IDs for consumer deduplication; delivery can duplicate or drop. Authenticated `GET /api/admin/observability/producer` exposes process-local counters with no-store. No new dependencies/configuration/migrations are required. See [trace flow, privacy and delivery limits](docs/trace-producer.md).

This is task 2.13's producer, not completed observability: consumer/PostgreSQL trace storage is implemented by the independent worker below; dashboard, agent session correlation and provider health timelines remain separate features. Initial trace and analytics read APIs are available below. Durable budget records stay independent and authoritative; Redis acknowledgment alone does not establish trace-store persistence.

## Trace consumer and PostgreSQL persistence

`apps/trace-worker` independently consumes Redis trace events through a consumer group, validates the shared @tomato/contracts schema, persists events idempotently and ACKs only after commit. Abandoned pending messages are reclaimed; duplicate event IDs cannot create duplicate records, while conflicting IDs and malformed messages produce hash/ID/reason-only rejection records. No raw malformed content is stored. Team/key trace metadata now requires internal UUIDs.

Apply additive migrations, configure existing DATABASE_URL/REDIS_URL and run `bun run dev:trace-worker`; provider credentials are unnecessary. Compiled startup uses `bun run --cwd apps/trace-worker start` after build. Worker failures do not add a dependency to gateway inference or budget settlement. See [worker lifecycle, persistence and recovery](docs/trace-worker.md).

Delivery remains limited by upstream buffer/Redis retention, and database trace/rejection retention is not yet automated. Worker counters are process-local; the dashboard and full M7 remain unfinished. Initial query APIs are described below. Verification separately exercises Redis transport and PostgreSQL storage rather than running a whole-system E2E flow.

## Trace search and initial analytics

Authenticated administrators can search `GET /api/admin/traces`, inspect `/api/admin/traces/:requestId`, and read `/api/admin/observability/summary` and `/api/admin/observability/spend`. Search supports bounded UTC windows, team/status/provider-attempt filters and cursor pagination. Timelines order persisted request/attempt/budget metadata and explicitly identify truncation or a missing terminal. The API does not claim a complete history when upstream events may have been lost.

Traffic/error/latency statistics count terminal request records once. Confirmed tokens and spending come independently from durable settlement rows, returned as exact decimal strings with a nanorupee unit. Team spend is paginated; unsettled/uncertain usage is excluded from confirmed spending. Storage failure returns a sanitized 503. No migration, dependency or inference behavior change is introduced. See [endpoint examples, pagination and metric definitions](docs/observability-api.md).

## Actual provider attribution

Chat responses now expose additive `X-Tomato-Provider`, configured/reported model-hash, fallback and route-attempt headers. An OpenAI failure followed by Gemini output identifies Gemini, while retaining OpenAI as the original preference in sanitized traces. Ordinary JSON, streamed chunks, tool calls and provider-reported model fields remain unchanged. Mid-stream failures retain source attribution and an error outcome; requests with no committed provider output never invent a serving provider.

Apply metadata-allowlist migration `0007_trace_attribution` and upgrade strict trace readers/consumers before deploying the new producer. See [header definitions, request flow, failure cases and rollout ordering](docs/provider-attribution.md). Existing budget accounting remains independent and unchanged.

## Team routing policies and provider selection

Administrators can GET/PUT `/api/admin/teams/:teamId/routing` to manage a revisioned default and named-route overrides. Chat requests use the authenticated team’s policy; `X-Tomato-Route` selects a configured override. Priority, exact bounded-cost quotes, recent observed first-chunk latency and explicit quality scores order eligible candidates. Explicit supported models stay within the allowlist, and fallback cannot add unlisted providers. Missing policy storage fails closed.

Updates are atomic and reject stale revisions with 409. Strategy/revision/decision-basis headers and sanitized traces explain selection. Apply migrations `0008_team_routing` and `0009_routing_invariants`, upgrading strict trace consumers before the new producer. No new dependency or runtime setting is required. See [policy API, selection rules, examples and operational limits](docs/team-routing.md). Quality scores are operator supplied; fastest uses a documented latency proxy and deterministic cold-start priority, not invented measurements.

## Input PII redaction

The live gateway now redacts supported email, phone, Aadhaar-like and PAN-like patterns before routing and provider execution, including Devanagari/mixed digits and supported nested JSON. One sanitized copy feeds retries/fallback. Safe protocol fields remain intact; detected PII in protected fields, schema constraints or signed history fails closed. Traversal is bounded and the input is not mutated.

Terminal traces store version/status/category counts only, never matched values or a restoration map. Apply `0010_pii_trace_metadata` and upgrade strict trace readers/consumers before the producer. No new dependency, service or runtime flag is required. See [formats, request flow, rejection behavior and explicit limitations](docs/pii-redaction.md). This implements the PII portion of guardrails; blocked topics, output-schema repair and semantic caching remain separate.

## Team blocked-topic policies

Administrators can GET/PUT `/api/admin/teams/:teamId/guardrails/topics` to manage bounded literal phrases with optimistic revisions. Live chat reads its authenticated team's policy before PII redaction, routing or budget reservation. Normalized English/Hindi phrase matches return a fixed 403 `topic_blocked` without provider execution; storage failure returns 503 instead of bypassing restrictions. Empty policies allow requests to continue through other controls.

Only policy version/revision/outcome is added to terminal traces. Apply migrations `0011_team_topics` and `0012_topic_invariants`, upgrading strict trace consumers before the new producer. See [API examples, matching scope, failure behavior and rollout](docs/blocked-topics.md). This is literal phrase enforcement with explicit false-positive/evasion limits; output-schema validation and repair remain separate.

## JSON Schema output validation

The gateway now enforces `response_format.json_schema` locally with Ajv after input guards. Invalid schemas fail before provider admission; invalid/incomplete generated answers are withheld while provider usage remains accounted for. Schema-constrained SSE is buffered until valid, then replayed through the existing SSE writer. Ordinary chat/streaming is unchanged.

See [supported schema profile, worker/buffer bounds, errors, accounting and rollout](docs/output-schema-validation.md). Apply `0013_schema_trace_metadata` and upgrade strict trace readers before the producer. Task 3.14 now adds [one automatic repair attempt](docs/schema-repair.md) for eligible malformed/schema-invalid answers.

## One automatic JSON repair

Eligible malformed/schema-invalid structured answers receive one guarded correction generation on the actual responding provider/model, with retries/fallback disabled for repair. Fresh topic/PII checks, independent reservation/settlement, cancellation and final Ajv validation apply. No recursive repairs or invalid partial SSE are delivered. Both generations remain accounted for; response usage describes the delivered answer.

See [eligibility, request flow, accounting, trace evidence and limitations](docs/schema-repair.md). Apply `0014_repair_trace_metadata` and upgrade strict trace readers before enabling new producers. No dependency, service or environment setting is added.

## Hosted Gemini embeddings foundation

The gateway now has an internal Gemini embedding module for the future semantic cache. It uses existing `GEMINI_API_KEY`, `gemini-embedding-001`, semantic-similarity task type and validated 768-dimensional normalized vectors. Same-model token preflight prevents oversized input from reaching embedding; PII-bearing input is ineligible. Deadlines, bounded concurrency, local quota/cooldown and safe errors apply.

No local model, dependency, service or workspace is added. This foundation is not connected to chat completion/cache reuse yet. See [implementation, limits and opt-in live verification](docs/gemini-embeddings.md). `bun run --cwd apps/gateway verify:embeddings --live` runs bounded synthetic live checks; normal tests never call the provider.

## pgvector candidate storage

The database package now exposes `createVectorStore` for scoped 768-dimensional candidate insertion, exact cosine search and removal. Team/profile scope is required; retries are idempotent and conflicting candidate reuse cannot overwrite a vector. PostgreSQL independently enforces dimensions, unit vectors, profile format and team references.

Apply `0015_enable_vector`, generated `0016_embedding_candidates` and `0017_vector_invariants` before use. See [API, isolation, precision, migration and performance tradeoffs](docs/vector-storage.md). CI runs the independent `test:vectors` suite with `VECTOR_COMPONENT_TEST_URL`. This adds storage/search only; responses are not cached or served yet.

### Exact response cache

The gateway can reuse eligible public FAQ responses through the existing Redis deployment. Authentication, RPM and current policies still apply; cache hits make no new provider charge. See [exact-cache behavior and limitations](docs/exact-cache.md) for the initial allowlist, key isolation, bypass headers, fixed expiry and verification.

### Semantic response cache

After eligible exact misses, the gateway can use existing Gemini embeddings and scoped PostgreSQL answer bindings to reuse reviewed FAQ paraphrases. See [semantic-cache flow, migrations and limits](docs/semantic-cache.md) for context isolation, initial threshold, fixed expiry, quotas and verification.

Cache TTL and semantic similarity can be configured through the existing admin API; see [per-team cache settings](docs/cache-settings.md).

[Team and prompt isolation](docs/cache-prompt-isolation.md) binds both cache paths to authenticated team, prompt labels and actual instruction context.

[Cache metrics](docs/cache-metrics.md) expose persisted stage outcomes, hit rates, lookup latency and explicitly approximate gross output-cost estimates through existing admin analytics.

## Prompt lifecycle

[Prompt templates](docs/prompt-templates.md) provide team-scoped named instructions with strict literal variable substitution. [Immutable versions](docs/prompt-versions.md) add admin-authored numbered bodies and explicit render pins. [Production promotion and rollback](docs/prompt-production.md) move a revision-checked pointer without restarting the gateway, with persistent change history. Rendering is standalone; automatic chat binding and evaluations remain subsequent work.

## Evaluation datasets and runs

The [24-case refund dataset](docs/evaluation-dataset.md) provides versioned synthetic inputs and expected outcomes. [Asynchronous evaluation runs](docs/asynchronous-evaluations.md) pin prompt/model versions, queue durable jobs and execute through the gateway using `apps/eval-worker`. See that guide for APIs, setup, bounded spending, recovery and unknown-cost semantics. Accuracy scoring and measured two-model comparisons remain subsequent work.

[Deterministic scoring](docs/evaluation-scoring.md) grades each run without dropping failed/uncertain cases. [The two-prompt/two-model runbook](docs/refund-comparison.md) supplies an offline preflight, private setup receipt, idempotent launch and report export with an explicit low-cost cap. Merged tooling does not imply a live experiment has been executed.

The [operations dashboard guide](docs/operations-dashboard.md) covers live traffic and spending views, team-scoped evaluation comparisons and case details.
