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
