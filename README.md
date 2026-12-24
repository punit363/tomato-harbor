# Tomato Harbor

AI gateway platform for the AccioJob Scale track. Contains the workspace foundation, starter Next.js applications and the initial gateway process.

## Development

Use Node.js 24+ and Bun 1.4.3. Run these commands from the repository root.

```sh
bun install --frozen-lockfile
bun run check-types
bun run lint
bun run format:check
bun run dev
```

Run `bun run format` to apply formatting. ESLint reports errors with zero warnings allowed. Strict TypeScript checking is inherited from `@repo/typescript-config` by the apps and UI package.

## Local infrastructure

Start Colima or Docker Desktop, then run `bun run infra:up`. This project uses the available standalone `docker-compose` command. Docker Desktop users can run `docker compose -f compose.dev.yaml up -d --wait` instead.

`bun run infra:status` displays health. `bun run infra:down` stops the project containers and preserves named volumes. Do not add `--volumes` unless intentionally deleting local database data.

PostgreSQL 17 includes pgvector and initializes the `vector` extension on a fresh volume. Redis uses append-only persistence with a one-second fsync interval. Both are bound to localhost for host-run application development. Their default URLs are documented in `.env.example`. These development credentials and host ports are unsuitable for the public EC2 deployment.

`POSTGRES_PORT`, `REDIS_PORT` and `POSTGRES_PASSWORD` can be overridden in the root `.env`. If changing ports or credentials, update the application's `DATABASE_URL` and `REDIS_URL` to match. An existing Postgres volume retains its original credentials; changing an environment variable does not change its password. The initialization SQL runs only on first initialization. Existing volumes can enable pgvector with `docker-compose -f compose.dev.yaml exec -T postgres psql -U tomato -d tomato -c 'CREATE EXTENSION IF NOT EXISTS vector'`.

Container addresses will be `postgres:5432` and `redis:6379` when application services join this Compose network. Application migrations are run separately using the database commands below. Gateway integration is pending.

Image references follow the [pgvector Docker documentation](https://github.com/pgvector/pgvector#docker) and [official Redis image](https://hub.docker.com/_/redis). The release deployment will be configured separately.

## Database schema and migrations

Task 1.05 adds `@tomato/database`, using Drizzle and node-postgres. It owns typed schemas, generated migrations and `createDatabase(connectionString)`. Consumers must close the returned pool during shutdown. Importing the package neither reads environment variables nor opens connections. Gateway authentication will consume it in the next task.

The initial tables are `teams` and `api_keys`. Each key belongs to a team through a restricted foreign key. Keys store a unique lowercase SHA-256 digest and display prefix, never a full key. Per-key RPM defaults to 60; zero blocks all requests and null means unlimited. Revocation is represented by a timestamp. Authentication and rate-limit enforcement are not implemented by this schema alone. Team deletion is restricted while keys exist to avoid accidental loss.

Run these commands from the root after starting local infrastructure and setting `DATABASE_URL` in `.env`.

```sh
bun run db:generate
bun run db:migrate
```

Generation is offline. Edit the TypeScript schema, generate a new migration, and review its SQL before applying it. Commit the generated SQL, snapshot and journal together. Never manually rewrite an applied migration. The migration runner loads root `.env`, obtains a PostgreSQL session advisory lock, and applies outstanding migrations with Drizzle's migration journal. Repeated runs do not recreate tables. Database credentials are never printed in failure output.

These migrations create tables; they do not seed teams, create keys or add budget, prompt and trace tables. pgvector is enabled by the development container bootstrap. Future vector migrations must account for extension availability in the release deployment. Back up existing data before deployment migrations; there is no automatic down migration.

A repeatable PostgreSQL component check is available. It runs synthetic fixtures in a transaction and rolls them back. It checks team ownership, duplicate digests, malformed digests, rate limits and restricted deletion. It is not a gateway end-to-end test.

```sh
docker-compose -f compose.dev.yaml exec -T postgres psql -U tomato -d tomato -v ON_ERROR_STOP=1 < packages/database/verification/schema-constraints.sql
```

## Gateway

Run `bun run dev:gateway` from the root to build shared contracts and launch the gateway with file watching. The default address is `http://127.0.0.1:4000`. `GATEWAY_HOST`, `GATEWAY_PORT` and `LOG_LEVEL` override startup settings. `ENABLE_EVAL_HOOKS` accepts only `true` or `false` and defaults to `false`.

- `GET /healthz` returns process liveness.
- `GET /readyz` returns HTTP 503 until inference and its required dependencies are implemented.
- Unimplemented endpoints return a generic OpenAI-style error envelope.

There is no chat completion endpoint, authentication or provider integration yet. A successful liveness response does not establish readiness for inference. Provider credentials are optional during this foundation stage and never sent to clients.

`bun run test` executes gateway configuration and in-process HTTP component tests without opening a port or calling external services. No cross-service end-to-end tests have been run.

To build only the gateway and its dependencies, use `bun run build --filter=@tomato/gateway`. After building, run `bun run --cwd apps/gateway start` to use the compiled Node.js entry point.

## Workspace dependencies

The `web` and `docs` apps depend on `@repo/ui`. Both import `Button` from `@repo/ui/button`. Internal dependencies use Bun's `workspace:*` protocol so installation resolves them locally. Package exports expose UI source files, which the Next.js apps compile. The `check-types` command checks these imports and component props in both consumers.

Add dependencies to the workspace that uses them. The gateway consumes compiled operational types from `@tomato/contracts`. Provider adapters will live inside the gateway when implemented. Repository-wide development tools live at the root.

ESLint uses `typescript-eslint` with the TypeScript 6 compatibility API scoped to `packages/eslint-config`. Application compilation remains on TypeScript 7. This follows Microsoft's side-by-side guidance at https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/#running-side-by-side-with-typescript-6.0.

## Environment

`.env.example` documents planned server-side settings without real credentials. Gateway dev/start commands load the root `.env` when present, with inherited environment variables taking precedence. Database and inference settings are reserved for later integration. Local `.env` files, including nested variants, are ignored by Git. The example file is intentionally trackable. Keep provider and administrator keys server-side and never use a `NEXT_PUBLIC_` prefix for secrets.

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
