import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { EmbeddingError } from "../src/embeddings/embedding-error.js";
import {
  embeddingCode,
  embeddingKey,
  fixture,
  values,
} from "./embedding.fixtures.js";

for (const [status, code] of [
  [400, "embedding_rejected"],
  [401, "embedding_unauthorized"],
  [403, "embedding_unauthorized"],
  [429, "embedding_rate_limited"],
  [500, "embedding_unavailable"],
  [302, "embedding_unavailable"],
] as const) {
  test(`HTTP ${status} fails safely without retry, provider-body leakage or redirects`, async () => {
    let cancelled = false;
    const f = fixture(
      async () =>
        new Response(
          new ReadableStream({
            cancel: () => {
              cancelled = true;
            },
          }),
          {
            status,
            headers: { "retry-after": "2", location: "https://other-host/" },
          },
        ),
    );

    await assert.rejects(f.service.embed("private-input"), (error) => {
      assert.ok(embeddingCode(code)(error));
      assert.doesNotMatch(
        String(error) + JSON.stringify(error),
        /private-input|other-host|synthetic-server/,
      );

      return true;
    });
    assert.equal(f.calls.length, 1);
    assert.equal(cancelled, true);
  });
}

test("429 cooldown honors bounded retry delay without another provider request", async () => {
  let now = 0;
  let replies = 0;
  const f = fixture(
    async (operation) => {
      replies += 1;

      return replies === 1
        ? new Response("private-error", {
            status: 429,
            headers: { "retry-after": "2" },
          })
        : Response.json(
            operation === "countTokens"
              ? { totalTokens: 1 }
              : { embedding: { values: values() } },
          );
    },
    { now: () => now },
  );

  await assert.rejects(
    f.service.embed("Hello"),
    (error) => error instanceof EmbeddingError && error.retryAfterMs === 2000,
  );
  await assert.rejects(
    f.service.embed("Again"),
    embeddingCode("embedding_rate_limited"),
  );
  assert.equal(f.calls.length, 1);

  now = 2001;

  await f.service.embed("Allowed after cooldown");
  assert.equal(f.calls.length, 3);
});

test("the local rolling call budget reserves preflight and embedding together", async () => {
  let now = 0;
  const f = fixture(undefined, { maxCallsPerMinute: 2, now: () => now });

  await f.service.embed("First");
  await assert.rejects(
    f.service.embed("Second"),
    embeddingCode("embedding_rate_limited"),
  );
  assert.equal(f.calls.length, 2);

  now = 60000;

  await f.service.embed("Next window");
  assert.equal(f.calls.length, 4);
});

test("bounded concurrency rejects excess work without a queue or additional request", async () => {
  const response = Promise.withResolvers<Response>();
  let replies = 0;
  const f = fixture(
    async () => {
      replies += 1;

      return replies === 1
        ? response.promise
        : Response.json({ embedding: { values: values() } });
    },
    { maxConcurrent: 1 },
  );
  const first = f.service.embed("First");

  await sleep(1);
  await assert.rejects(
    f.service.embed("Second"),
    embeddingCode("embedding_busy"),
  );
  assert.equal(f.calls.length, 1);

  response.resolve(Response.json({ totalTokens: 1 }));
  await first;
  assert.equal(f.calls.length, 2);
});

test("total deadline rejects stalled transport and a late count response cannot start embedding", async () => {
  const response = Promise.withResolvers<Response>();
  const f = fixture(async () => response.promise, { timeoutMs: 5 });

  await assert.rejects(
    f.service.embed("Hello"),
    embeddingCode("embedding_timeout"),
  );
  response.resolve(Response.json({ totalTokens: 1 }));
  await sleep(5);

  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0]!.init.signal?.aborted, true);
});

test("caller cancellation releases capacity, hides arbitrary abort reasons and prevents late work", async () => {
  const response = Promise.withResolvers<Response>();
  const requested = Promise.withResolvers<void>();
  let replies = 0;
  const f = fixture(
    async (operation) => {
      replies += 1;

      if (replies === 1) requested.resolve();

      return replies === 1
        ? response.promise
        : Response.json(
            operation === "countTokens"
              ? { totalTokens: 1 }
              : { embedding: { values: values() } },
          );
    },
    { maxConcurrent: 1 },
  );
  const cancellation = new AbortController();
  const first = f.service.embed("Hello", cancellation.signal);
  const rejected = assert.rejects(first, (error) => {
    assert.ok(embeddingCode("embedding_cancelled")(error));
    assert.doesNotMatch(String(error), /private-abort-reason/);

    return true;
  });

  await requested.promise;
  cancellation.abort(new Error("private-abort-reason"));
  await rejected;
  response.resolve(Response.json({ totalTokens: 1 }));
  await sleep(5);
  await f.service.embed("Another request");

  assert.equal(f.calls.length, 3);
});

test("bounded response reading handles malformed, missing and oversized bodies", async () => {
  for (const response of [
    new Response("not-json"),
    new Response(null, { status: 204 }),
    new Response(" ".repeat(131073)),
  ]) {
    const f = fixture(async () => response);

    await assert.rejects(
      f.service.embed("Hello"),
      embeddingCode("embedding_invalid_response"),
    );
    assert.equal(f.calls.length, 1);
  }
});

test("deadlines cover a stalled response body and cancel its reader", async () => {
  let cancelled = false;
  const f = fixture(
    async () =>
      new Response(
        new ReadableStream({
          cancel: () => {
            cancelled = true;
          },
        }),
      ),
    { timeoutMs: 5 },
  );

  await assert.rejects(
    f.service.embed("Hello"),
    embeddingCode("embedding_timeout"),
  );
  assert.equal(cancelled, true);
  assert.equal(f.calls.length, 1);
});

test("network exceptions never retain private transport errors or credentials", async () => {
  const f = fixture(async () => {
    throw new Error(`${embeddingKey}: private-input`);
  });

  await assert.rejects(f.service.embed("Hello"), (error) => {
    assert.ok(embeddingCode("embedding_unavailable")(error));
    assert.doesNotMatch(
      String(error) + JSON.stringify(error),
      /private-input|synthetic-server/,
    );

    return true;
  });
});

for (const delays of [
  [60, 1],
  [1, 60],
]) {
  test(`concurrent 429 responses preserve the longest outstanding cooldown: ${delays.join(" then ")}`, async () => {
    const replies = [
      Promise.withResolvers<Response>(),
      Promise.withResolvers<Response>(),
    ];
    let now = 0;
    let requests = 0;
    const f = fixture(
      async (operation) => {
        const index = requests++;

        return index < 2
          ? replies[index]!.promise
          : Response.json(
              operation === "countTokens"
                ? { totalTokens: 1 }
                : { embedding: { values: values() } },
            );
      },
      { now: () => now },
    );
    const first = assert.rejects(
      f.service.embed("First"),
      embeddingCode("embedding_rate_limited"),
    );
    const second = assert.rejects(
      f.service.embed("Second"),
      embeddingCode("embedding_rate_limited"),
    );

    await sleep(1);
    assert.equal(f.calls.length, 2);
    replies[0]!.resolve(
      new Response(null, {
        status: 429,
        headers: { "retry-after": String(delays[0]) },
      }),
    );
    await first;

    now = 10;
    replies[1]!.resolve(
      new Response(null, {
        status: 429,
        headers: { "retry-after": String(delays[1]) },
      }),
    );
    await second;

    now = 2000;

    await assert.rejects(
      f.service.embed("Still cooling down"),
      embeddingCode("embedding_rate_limited"),
    );
    assert.equal(f.calls.length, 2);

    now = 60011;

    await f.service.embed("Cooldown finished");
    assert.equal(f.calls.length, 4);
  });
}
