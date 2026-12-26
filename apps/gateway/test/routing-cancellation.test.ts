import assert from "node:assert/strict";
import { request as send } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import { test } from "node:test";
import { fakeProvider, completion } from "./chat.fixtures.js";
import { configuration, routingFixture } from "./routing.fixtures.js";

for (const phase of ["policy", "latency"] as const) {
  test(`disconnect during pending ${phase} lookup cannot reserve budget or execute a provider`, async (t) => {
    let calls = 0;
    let release: () => void = () => undefined;
    let entered: () => void = () => undefined;
    let closed: () => void = () => undefined;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const finalized = new Promise<void>((resolve) => {
      closed = resolve;
    });
    const f = routingFixture([
      fakeProvider({
        complete: async () => {
          calls += 1;

          return completion;
        },
      }),
    ]);
    const originalGet = f.store.get;

    if (phase === "policy") {
      f.store.get = async (teamId) => {
        entered();
        await pending;
        closed();

        return originalGet(teamId);
      };
    } else {
      const config = configuration("fastest");

      config.defaultPolicy.candidates = [config.defaultPolicy.candidates[0]!];
      f.views.set(f.teamA, {
        teamId: f.teamA,
        revision: 1,
        config,
        updatedAt: null,
      });
      f.store.latencies = async () => {
        entered();
        await pending;
        closed();

        return [];
      };
    }

    const client = send(`${await f.client.baseURL()}/v1/chat/completions`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${f.keys[f.teamA]}`,
        "content-type": "application/json",
      },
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
    client.end(
      JSON.stringify({
        model: "auto",
        messages: [{ role: "user", content: "Hello" }],
      }),
    );
    await Promise.race([
      started,
      sleep(1000).then(() => {
        throw new Error("Lookup did not start");
      }),
    ]);
    client.destroy();
    await disconnected;

    // Wait for the server's terminal cancellation, not just the client's socket close.
    for (
      let tries = 0;
      tries < 100 && !f.events.some((event) => event.kind === "request");
      tries += 1
    )
      await sleep(5);

    assert.equal(
      f.events.find((event) => event.kind === "request")?.status,
      "cancelled",
    );
    release();
    await finalized;
    await sleep(30);

    assert.equal(calls, 0);
    assert.equal(f.budget.records.size, 0);
    assert.equal(
      f.events.filter((event) => event.kind === "attempt").length,
      0,
    );
  });
}
