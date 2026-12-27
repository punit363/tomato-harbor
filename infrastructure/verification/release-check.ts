import { verifyContest } from "./contest-check.js";
import { verifyDatabasePlans } from "./database-plans.js";
import { verifyDatabase } from "./database-check.js";
import { withDisposableStores } from "./disposable-stores.js";
import { openFixture } from "./gateway-fixture.js";
import { verifyQueues } from "./queue-check.js";
import { benchmarkStreams } from "./stream-benchmark.js";

await withDisposableStores(async ({ databaseUrl, redisUrl }) => {
  await verifyDatabase(databaseUrl);

  const fixture = await openFixture(
    databaseUrl,
    redisUrl,
    true,
    true,
    process.env.BENCHMARK_LEGACY_POLICY_READS === "true",
  );

  try {
    await verifyDatabasePlans(fixture);
    await verifyContest(fixture, databaseUrl, redisUrl);
    await verifyQueues(fixture, redisUrl);
    await benchmarkStreams(
      fixture,
      process.env.BENCHMARK_DISTINCT_TEAMS === "true",
    );
  } finally {
    await fixture.close();
  }
});
