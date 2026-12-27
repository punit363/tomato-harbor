import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createWorkerRedis } from "../../apps/trace-worker/src/redis/client.js";
import { createTraceStream } from "../../apps/trace-worker/src/redis/stream.js";
import { createTraceWorker } from "../../apps/trace-worker/src/worker.js";
import { createEvaluationRedis } from "../../apps/eval-worker/src/redis/client.js";
import { createEvaluationStream } from "../../apps/eval-worker/src/redis/stream.js";
import { createEvaluationWorker } from "../../apps/eval-worker/src/worker.js";
import {
  createEvaluationStore,
  createTraceStore,
} from "../../packages/database/dist/index.js";
import type { GatewayFixture } from "./gateway-fixture.js";

const traces = {
  stream: "tomato:stream:traces",
  group: "tomato:trace-persistence-v1",
};
const evaluations = {
  stream: "tomato:stream:evaluations",
  group: "tomato:evaluation-runs-v1",
};
type Target = typeof traces;
type Redis = Pick<ReturnType<typeof createWorkerRedis>, "send">;

const counts = async (redis: Redis, { stream, group }: Target) => {
  const reply = await redis.send("XINFO", ["GROUPS", stream]);

  assert.ok(Array.isArray(reply));

  for (const row of reply) {
    const fields: Record<string, unknown> = Array.isArray(row) ? {} : row;

    if (Array.isArray(row)) {
      for (let index = 0; index < row.length; index += 2)
        fields[row[index]] = row[index + 1];
    }

    if (fields.name === group) {
      assert.equal(typeof fields.pending, "number");
      assert.ok(fields.lag === null || typeof fields.lag === "number");

      return { lag: fields.lag, pending: fields.pending };
    }
  }

  throw new Error("Expected consumer group was missing");
};

const orphan = async (redis: Redis, target: Target, id: string) => {
  await redis.send("XCLAIM", [
    target.stream,
    target.group,
    "offline",
    "0",
    id,
    "IDLE",
    "300000",
  ]);
};

export const verifyQueues = async (
  fixture: GatewayFixture,
  redisUrl: string,
) => {
  const traceFirst = createWorkerRedis(redisUrl);
  const traceNew = createWorkerRedis(redisUrl);
  const evalFirst = createEvaluationRedis(redisUrl);
  const evalNew = createEvaluationRedis(redisUrl);

  try {
    const oldTrace = createTraceStream(traceFirst, "offline");
    const oldEval = createEvaluationStream(evalFirst, "offline");
    const event = {
      schemaVersion: 1,
      kind: "request",
      status: "success",
      httpStatus: 200,
      eventId: randomUUID(),
      requestId: randomUUID(),
      occurredAt: new Date().toISOString(),
    };
    const append = () =>
      traceNew.send("XADD", [
        traces.stream,
        "*",
        "event",
        JSON.stringify(event),
      ]);

    await oldTrace.initialize();
    await oldEval.initialize();
    await append();
    // No matching run exists, so the real worker's claim safely becomes a no-op.
    await oldEval.enqueue(randomUUID());

    const queued = {
      traces: await counts(traceNew, traces),
      evaluations: await counts(evalNew, evaluations),
    };

    assert.deepEqual(queued.traces, { lag: 1, pending: 0 });
    assert.deepEqual(queued.evaluations, { lag: 1, pending: 0 });

    const [unackedTrace] = await oldTrace.read();
    const [unackedEval] = await oldEval.read();

    traceFirst.close();
    evalFirst.close();

    assert.ok(unackedTrace && unackedEval);

    const abandoned = {
      traces: await counts(traceNew, traces),
      evaluations: await counts(evalNew, evaluations),
    };

    assert.deepEqual(abandoned.traces, { lag: 0, pending: 1 });
    assert.deepEqual(abandoned.evaluations, { lag: 0, pending: 1 });

    await orphan(traceNew, traces, unackedTrace.id);
    await orphan(evalNew, evaluations, unackedEval.id);

    const traceWorker = createTraceWorker(
      createTraceStream(traceNew, "restarted"),
      createTraceStore(fixture.db),
    );
    const evalWorker = createEvaluationWorker(
      createEvaluationStore(fixture.db),
      createEvaluationStream(evalNew, "restarted"),
      { origin: fixture.origin, concurrency: 1 },
    );

    await traceWorker.tick();
    await evalWorker.tick(new AbortController().signal);

    const recovered = {
      traces: await counts(traceNew, traces),
      evaluations: await counts(evalNew, evaluations),
    };

    assert.deepEqual(recovered.traces, { lag: 0, pending: 0 });
    assert.deepEqual(recovered.evaluations, { lag: 0, pending: 0 });
    assert.equal(await evalNew.send("XLEN", [evaluations.stream]), 0);
    assert.equal(traceWorker.snapshot().inserted, 1);

    await append();
    await traceWorker.tick();

    assert.equal(traceWorker.snapshot().duplicates, 1);
    assert.equal(
      await fixture.db.traceRecord.count({ where: { eventId: event.eventId } }),
      1,
    );

    console.log(
      JSON.stringify({
        queues: { queued, abandoned, recovered },
        traceReplayDuplicates: 1,
      }),
    );
  } finally {
    traceFirst.close();
    traceNew.close();
    evalFirst.close();
    evalNew.close();
  }
};
