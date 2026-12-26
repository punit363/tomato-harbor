import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createEvaluationRedis } from "../src/redis/client.js";
import { createEvaluationStream } from "../src/redis/stream.js";

const verify = process.env.REDIS_COMPONENT_TEST_URL ? test : test.skip;

verify(
  "Redis notifications survive consumer restart, can be reclaimed and are deleted only after ACK",
  async (t) => {
    const redis = createEvaluationRedis(process.env.REDIS_COMPONENT_TEST_URL!);
    const other = createEvaluationRedis(process.env.REDIS_COMPONENT_TEST_URL!);
    const name = `tomato:verification:eval:${randomUUID()}`;
    const options = { stream: name, group: "eval-test", minIdleMs: 0 };
    const first = createEvaluationStream(redis, "first", options);
    const second = createEvaluationStream(other, "second", options);
    const id = randomUUID();

    t.after(async () => {
      await redis.send("DEL", [name]);
      redis.close();
      other.close();
    });

    await first.enqueue(id);
    await first.initialize();
    await first.initialize();

    const message = (await first.read())[0]!;

    assert.deepEqual(message.fields, ["runId", id]);
    assert.equal(await redis.send("XLEN", [name]), 1);

    const recovered = await second.reclaim("0-0");

    assert.equal(recovered.messages[0]?.id, message.id);

    await second.acknowledge(message.id);

    assert.equal(await redis.send("XLEN", [name]), 0);
    assert.deepEqual(await second.read(), []);
  },
);
