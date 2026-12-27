# Administration console

Task 3.15 replaces the existing `apps/web` Next/React starter with a responsive administration console. No framework, UI library or workspace is added. Start the gateway and `bun run --cwd apps/web dev`; configure server-only `GATEWAY_ADMIN_ORIGIN` (default http://127.0.0.1:4000, origin only). Production needs HTTPS as planned.

Open `/admin` and enter the administrator key once per session. Next.js validates it through the fixed gateway proxy and returns an opaque, HTTP-only cookie scoped to `/api/admin`. The single web process holds up to 32 sessions for 30 minutes. Refresh keeps the session, while sign-out, expiry, or a web restart ends it. The gateway still checks authorization for each proxied operation.

Set `TOMATO_PUBLIC_ORIGIN` to the exact HTTPS origin for hosted use. Sign-in, sign-out, and cookie-authenticated writes require that origin. Public HTTPS uses a Secure cookie. Loopback HTTP is supported for local development. Store the administrator key in a password manager for the next sign-in. The public overview at `/` replays synthetic examples without admin data, provider calls or writes.

Screens cover bounded paginated team/key metadata, team creation, one-time key issue/rotation, confirmed revocation, budget limits/usage, revision-controlled cache configuration, routing/topic JSON editing and cache/spending analytics. Blank budget limits mean unlimited; zero is distinct. Routing/topic editors show the full current JSON so named routes and phrase definitions remain visible. Load current values before editing; conflicts require reloading rather than silent overwrite. Policy updates require explicit confirmation. Analytics distinguishes confirmed spend from rough gross output estimates and unknown embedding cost.

New gateway GET `/api/admin/teams` and GET `/api/admin/teams/:teamId/keys` share existing admin authentication. Optional UUID `after` selects the next page, ordered by ID, at most 50 rows. Key lists select prefixes/metadata only, never digests or full keys. Existing write APIs retain their authorization and validation. Team lists include inactive status; inactive teams cannot perform existing protected configuration writes.

Implementation is split by responsibility: `components/admin/console` owns scope/credential/navigation; teams, keys, settings and analytics have separate panels; action forms share busy/error/success handling; `lib/admin-proxy` owns the transport boundary. New keys stay visible until dismissal and are never persisted or logged. Dismissing/unmounting clears the one-time display; store keys before switching screens.

Verification includes existing builds/types/lint, proxy allowlist/redirect/error tests, isolated gateway admin-directory tests and real-browser desktop/tablet/mobile rendering. Connected UI inspection uses intercepted synthetic responses, not live gateway/database traffic. No live cross-service E2E or deployment is claimed. Full end-to-end management verification requires permission. Prompt registry/evaluation/agent screens and rich policy form builders remain later work.

## Judge walkthrough

Enable the Compose `judge` profile and set fresh, separate base64url values for `JUDGE_ADMIN_API_KEY` and `JUDGE_POSTGRES_PASSWORD`. Use 32 bytes of randomness for each. Start the judge gateway with `docker compose --env-file .env.compose --profile judge up -d --wait judge-gateway`, then start or recreate web with the same environment.

The guest button opens the shared dashboard at `/demo`. It reuses the operator controls and sends requests through `/demo/api` to the private judge gateway. The judge gateway runs on internal networks with separate, size-bounded ephemeral Postgres storage and no live provider credentials. Demo writes share a 60-per-minute allowance. Visitor changes are visible to other demo users until the sandbox database restarts. The public home page retains the recorded fallback and refund replay.

The judge gateway seeds sample data after migrations. Guests start with Refund Support selected and see the team in Teams without creating it. The team has a ₹40 budget, a key listing for a sample key, and routing and blocked-topic policies. Analytics and Traces default to the dated Sample activity window with an OpenAI-to-Gemini fallback, a cache hit, a blocked request and simulated spending. Startup inserts missing fixture rows without resetting user edits. A fresh sandbox database receives the same walkthrough data.
