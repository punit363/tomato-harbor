import { verifyContest } from "./contest-check.js";
import { verifyDatabase } from "./database-check.js";
import { withDisposableStores } from "./disposable-stores.js";
import { openFixture } from "./gateway-fixture.js";
import { verifyQueues } from "./queue-check.js";
import { benchmarkStreams } from "./stream-benchmark.js";

await withDisposableStores(async ({ databaseUrl, redisUrl }) => {
  await verifyDatabase(databaseUrl);

  const fixture = await openFixture(databaseUrl, redisUrl);

  try {
    await verifyContest(fixture, databaseUrl, redisUrl);
    await verifyQueues(fixture, redisUrl);
    await benchmarkStreams(fixture);
  } finally {
    await fixture.close();
  }
});
