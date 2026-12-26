import assert from "node:assert/strict";
import { test } from "node:test";
import { completion, fakeProvider } from "./chat.fixtures.js";
import { exactFixture, faq } from "./exact-cache.fixtures.js";
import { request as sendHttp } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import type { TraceEvent } from "../src/tracing/trace.events.js";
import { ProviderError } from "../src/providers/provider-error.js";

test("Redis failures do not expose diagnostics or fail successful inference", async (t) => {
  const f = exactFixture({
    cache: {
      get: async () => {
        throw new Error("redis://secret@host");
      },
      put: async () => {
        throw new Error("secret-write");
      },
    },
  });

  t.after(() => f.client.close());

  const response = await f.ask();

  assert.equal(response.statusCode, 200);
  assert.equal(response.headers["x-tomato-cache"], "UNAVAILABLE");
  assert.equal(response.body.includes("secret"), false);
});

test("stalled cache reads/writes are bounded and inference continues", async (t) => {
  const f = exactFixture({
    cache: {
      get: () => new Promise(() => {}),
      put: () => new Promise(() => {}),
    },
  });

  t.after(() => f.client.close());

  const started = performance.now();
  const response = await f.ask();

  assert.equal(response.statusCode, 200);
  assert.equal(response.headers["x-tomato-cache"], "UNAVAILABLE");
  assert.ok(performance.now() - started < 2000);
});

test("fallback success cannot poison the preferred provider cache", async (t) => {
  const f = exactFixture({
    providers: [
      fakeProvider({
        complete: async () => {
          throw new ProviderError("provider_unavailable", true, 503);
        },
      }),
      fakeProvider({
        name: "gemini",
        model: "gemini-model",
        complete: async () => ({ ...completion, model: "gemini-model" }),
      }),
    ],
  });

  t.after(() => f.client.close());

  const response = await f.ask();

  assert.equal(response.statusCode, 200);
  assert.equal(response.headers["x-tomato-fallback"], "true");
  assert.equal(f.cache.writes.length, 0);
});

test("cancelled cache lookup cannot start inference or populate a cache entry", async (t) => {
  let entered!: () => void;
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  let calls = 0;
  let writes = 0;
  const events: TraceEvent[] = [];
  const f = exactFixture({
    events,
    cache: {
      get: async () => {
        entered();
        await pending;
        return { model: "openai-model", content: "Safe cached answer" };
      },
      put: async () => {
        writes += 1;
      },
    },
    providers: [
      fakeProvider({
        complete: async () => {
          calls += 1;
          return completion;
        },
      }),
    ],
  });
  const client = sendHttp(`${await f.client.baseURL()}/v1/chat/completions`, {
    method: "POST",
    headers: { ...f.headers, "content-type": "application/json" },
  });
  const disconnected = new Promise<void>((resolve) => {
    client.once("error", () => undefined);
    client.once("close", resolve);
  });

  t.after(async () => {
    client.destroy();
    release();
    await f.client.close();
  });

  client.end(JSON.stringify(faq));
  await Promise.race([
    started,
    sleep(1000).then(() => {
      throw new Error("Cache lookup did not start");
    }),
  ]);
  client.destroy();
  await disconnected;

  for (let attempt = 0; attempt < 100 && !events.length; attempt += 1)
    await sleep(5);

  release();
  await sleep(30);

  assert.equal(
    events.find((event) => event.kind === "request")?.status,
    "cancelled",
  );
  assert.equal(calls, 0);
  assert.equal(writes, 0);
});

test("a failed provider request cannot populate the exact cache", async (t) => {
  const f = exactFixture({
    providers: [
      fakeProvider({
        complete: async () => {
          throw new ProviderError("provider_rejected_request", false, 400);
        },
      }),
    ],
  });

  t.after(() => f.client.close());

  assert.ok((await f.ask()).statusCode >= 400);
  assert.equal(f.cache.writes.length, 0);
});
