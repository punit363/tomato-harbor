# Gateway streaming benchmark

Run on December 27, 2026 with Bun 1.4.3 on macOS 27.2.1 arm64. Express and the deterministic providers ran locally. PostgreSQL 17/pgvector and Redis 7.4 ran in disposable Docker containers. Each level uses five waves, an individual team per wave, and a shared budget and RPM bucket within that wave. Each stream sends two deterministic fixture events about 120 ms apart. The client checks both events and the final `[DONE]`.

```sh
bun run build
BENCHMARK_LEGACY_POLICY_READS=true bun --no-env-file infrastructure/verification/release-check.ts
bun --no-env-file infrastructure/verification/release-check.ts
```

Gateway first-event overhead measures server receipt to first provider start, plus first provider chunk to the first SSE write. Provider wait is measured directly between generator start and first chunk, per request. End-to-end timing includes both fixture waits, accounting, and loopback I/O. Percentiles are nearest-rank. Five samples at concurrency 1 give a coarse p95. Host load, the emulator, and PostgreSQL connection contention can affect individual waves.

| Concurrency | Requests per run | Before gateway p50 / p95 (ms) | After gateway p50 / p95 (ms) | After provider p95 (ms) | After total p95 (ms) |
| ----------: | ---------------: | ----------------------------: | ---------------------------: | ----------------------: | -------------------: |
|           1 |                5 |                   50.2 / 72.2 |                  20.3 / 46.8 |                   121.1 |                323.1 |
|          10 |               50 |                    62.1 / 113 |                      44 / 73 |                   121.1 |                  460 |
|          25 |              125 |                    98.5 / 314 |                 72.2 / 196.7 |                   121.9 |                  571 |
|          50 |              250 |                 214.9 / 445.9 |                104.2 / 214.1 |                   120.4 |                515.4 |

Both runs completed 430 requests with zero failures; the peak was 50 active fixture streams. The 50-concurrent gateway p95 improved from 445.9 ms to 214.1 ms in these two runs, and remained above the contest target of 50 ms. This is local fixture evidence. HTTPS with real upstream providers and EC2 capacity are separate measurements.

## Database and network findings

With 5,000 synthetic keys, PostgreSQL chose the unique digest index, the team primary key, both policy primary keys and the evaluation worker-key index. The representative joined lookup returned one row in approximately 0.04 ms of server execution time. That timing excludes network, pool wait, and Prisma processing.

Previously, chat authentication and each policy read had independent database exchanges. The separate topic and route reads each opened a transaction, set a local statement timeout, read a team/policy relation, and committed. The gateway now requests both policies in the parameterized authentication query, reusing its database connection and a single read snapshot. The request still validates both policies and applies the current revision. The check updates a topic policy and then revokes a key to verify the next request sees both. Admin reads, writes and budget locking retain their existing transaction semantics.

Each gateway process reuses its PostgreSQL pool, Redis sockets and upstream SDK clients across requests. RPM and the circuit breaker share the mandatory Redis connection, while cache and trace publication keep separate sockets so optional timeouts cannot close the admission connection. Redis admission and actual provider spending remain separate operations. The benchmark does not attribute the remaining tail to a single subsystem; per-team budget locking and pool queue time are next candidates for measurement.

## Follow-up profile by request stage

The follow-up used the same synthetic providers, 10-connection PostgreSQL pool, five waves per level, and two-CPU Linux arm64 Docker VM. It alternated the run order after the Compose build finished: separate teams, shared team, shared team, separate teams. Every run completed 430 streams with both content events and `[DONE]`, for 1,720 streams with zero failures.

```sh
bun --no-env-file infrastructure/verification/release-check.ts
BENCHMARK_DISTINCT_TEAMS=true bun --no-env-file infrastructure/verification/release-check.ts
```

| Concurrent streams | Shared-team gateway p95, two runs (ms) | Separate-team gateway p95, two runs (ms) |
| -----------------: | -------------------------------------: | ---------------------------------------: |
|                  1 |                              35.1–37.8 |                                40.0–43.8 |
|                 10 |                              69.4–73.2 |                                28.5–36.3 |
|                 25 |                              89.5–96.3 |                               54.4–113.3 |
|                 50 |                            173.2–215.1 |                                75.4–95.0 |

Each range shows the two observed run-level p95s. The separate-team control gives each stream its own team and rate-limit bucket, while using the same gateway, Redis, PostgreSQL pool, pricing and reservation flow.

| Stage at 50 concurrent streams                  | Shared team p95 (ms) | Separate teams p95 (ms) |
| ----------------------------------------------- | -------------------: | ----------------------: |
| Authentication and policy lookup                |            21.7–26.9 |               26.6–41.5 |
| Redis rate limiting                             |              1.3–1.5 |                 1.2–1.3 |
| Budget reservation                              |          150.2–187.1 |               52.9–54.8 |
| Total PostgreSQL checkout before provider start |          134.0–167.1 |               60.8–76.0 |
| First provider chunk to first SSE write         |                  0.1 |                     0.1 |

Checkout time is summed per request across pool acquisitions before the provider starts. It overlaps with the authentication and reservation measurements. The pool had up to 39 sampled waiting callers in both layouts. The stage p95s describe different samples and cannot be added together.

Budget reservation is the largest measured stage for a burst on one team. The same-team row lock serializes reservations, and the longer pool checkout in that layout is consistent with transactions holding connections while waiting on shared state. This experiment does not time row-lock waits separately from the queries that run under the lock. The earlier exploratory run observed 869.2 ms shared-team gateway p95 while the Docker build was active and is reported separately from these post-build runs. Both post-build layouts still missed the 50 ms target at 50 streams.
