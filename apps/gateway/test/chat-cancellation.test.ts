import assert from "node:assert/strict";
import { test } from "node:test";
import {
  chatFixture,
  chatInput,
  chunk,
  completion,
  fakeProvider,
} from "./chat.fixtures.js";

test(
  "first chunk arrives before completion and a disconnect cancels upstream",
  { timeout: 5000 },
  async (t) => {
    let markAborted: () => void = () => undefined;
    const aborted = new Promise<void>((resolve) => {
      markAborted = resolve;
    });
    const f = chatFixture([
      fakeProvider({
        stream: async function* (_input, signal) {
          yield chunk;

          await new Promise<void>((resolve) => {
            const finish = () => {
              markAborted();
              resolve();
            };

            if (signal?.aborted) {
              finish();
            } else {
              signal?.addEventListener("abort", finish, { once: true });
            }
          });
        },
      }),
    ]);
    const controller = new AbortController();

    t.after(async () => {
      controller.abort();
      await f.client.close();
    });

    const response = await fetch(
      `${await f.client.baseURL()}/v1/chat/completions`,
      {
        method: "POST",
        headers: { ...f.headers, "content-type": "application/json" },
        body: JSON.stringify({ ...chatInput, stream: true }),
        signal: controller.signal,
      },
    );
    const reader = response.body!.getReader();
    const first = await reader.read();

    assert.equal(response.status, 200);
    assert.ok(
      new TextDecoder().decode(first.value).includes('"content":"Hello"'),
    );

    controller.abort();
    await reader.cancel().catch(() => undefined);
    await aborted;
  },
);

test(
  "disconnect during a non-streamed completion aborts the provider",
  { timeout: 5000 },
  async (t) => {
    let started: () => void = () => undefined;
    let cancelled: () => void = () => undefined;
    const began = new Promise<void>((resolve) => {
      started = resolve;
    });
    const aborted = new Promise<void>((resolve) => {
      cancelled = resolve;
    });
    const f = chatFixture([
      fakeProvider({
        complete: async (_input, signal) => {
          started();

          await new Promise<void>((resolve) => {
            signal?.addEventListener(
              "abort",
              () => {
                cancelled();
                resolve();
              },
              { once: true },
            );
          });

          return completion;
        },
      }),
    ]);
    const controller = new AbortController();

    t.after(async () => {
      controller.abort();
      await f.client.close();
    });

    const pending = fetch(`${await f.client.baseURL()}/v1/chat/completions`, {
      method: "POST",
      headers: { ...f.headers, "content-type": "application/json" },
      body: JSON.stringify(chatInput),
      signal: controller.signal,
    });
    const rejected = assert.rejects(pending);

    await began;
    controller.abort();
    await rejected;
    await aborted;
  },
);
