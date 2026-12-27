import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import type {
  IdentityStore,
  ObservabilityStore,
  TraceSearch,
} from "@tomato/database";
import { buildApp } from "../src/app.js";
import { readConfig } from "../src/config.js";
import { createHttpClient } from "./http.js";
import { resolveWindow } from "../src/observability/observability.schemas.js";

const admin = "synthetic-observation-admin-key-over-32-characters";
const unused = async (): Promise<never> => {
  throw new Error("Not used");
};
const identity: IdentityStore = {
  authenticate: unused,
  createTeam: unused,
  issueKey: unused,
  revokeKey: unused,
  rotateKey: unused,
};
const fakeStore = (): ObservabilityStore => ({
  search: async () => ({ items: [], next: null }),
  timeline: async () => null,
  summary: async () => ({
    traffic: {
      requests: "0",
      successes: "0",
      errors: "0",
      cancellations: "0",
      latencySamples: "0",
      errorRate: null,
      p50Ms: null,
      p95Ms: null,
    },
    confirmedSpend: { settlements: "0", tokens: "0", nanorupees: "0" },
  }),
  spend: async () => ({ items: [], nextTeamId: null }),
});
const fixture = (store?: ObservabilityStore) => {
  const client = createHttpClient(
    buildApp(
      readConfig({ LOG_LEVEL: "silent", ADMIN_API_KEY: admin }),
      identity,
      [],
      undefined,
      undefined,
      undefined,
      undefined,
      store,
    ),
  );
  const request = (url: string) =>
    client.request({ url, headers: { authorization: `Bearer ${admin}` } });

  return { client, request };
};

test("all observability read routes require administrator credentials", async (t) => {
  const f = fixture(fakeStore());
  const urls = [
    "/api/admin/traces",
    `/api/admin/traces/${randomUUID()}`,
    "/api/admin/observability/summary",
    "/api/admin/observability/spend",
  ];

  t.after(() => f.client.close());

  for (const url of urls) {
    assert.equal((await f.client.request(url)).statusCode, 401);
    assert.equal(
      (
        await f.client.request({
          url,
          headers: { authorization: `Bearer tm_${"x".repeat(43)}` },
        })
      ).statusCode,
      401,
    );
  }
});

test("search validates filters before querying and returns opaque keyset cursors", async (t) => {
  const store = fakeStore();
  const received: TraceSearch[] = [];
  const eventId = randomUUID();
  const teamId = randomUUID();
  const cursor = { occurredAt: "2026-12-25T00:00:00.000Z", eventId };

  store.search = async (input) => {
    received.push(input);

    return { items: [], next: cursor };
  };

  const f = fixture(store);
  const query = `from=2026-12-24T00:00:00Z&to=2026-12-26T00:00:00Z&teamId=${teamId.toUpperCase()}&limit=1&status=error&provider=gemini`;

  t.after(() => f.client.close());

  const response = await f.request(`/api/admin/traces?${query}`);

  assert.equal(response.statusCode, 200);
  assert.equal(response.headers["cache-control"], "no-store");
  assert.equal(received[0]?.teamId, teamId);
  assert.equal(received[0]?.limit, 1);
  assert.equal(received[0]?.status, "error");
  assert.equal(received[0]?.provider, "gemini");
  assert.deepEqual(
    JSON.parse(Buffer.from(response.json().nextCursor, "base64url").toString()),
    cursor,
  );

  await f.request(
    `/api/admin/traces?${query}&cursor=${response.json().nextCursor}`,
  );

  assert.deepEqual(received[1]?.before, cursor);

  for (const invalid of [
    "limit=0",
    "limit=101",
    "limit=2.5",
    "limit=01",
    "status=settled",
    "provider=unknown",
    "teamId=private",
    "cursor=private@example.com",
    "from=garbage",
    "from=2026-01-01T00:00:00Z&to=2026-03-01T00:00:00Z",
    "from=2026-01-01T00:00:00Z&to=2026-01-01T00:00:00Z",
    "limit=1&limit=2",
    "unknown=private",
  ]) {
    const result = await f.request(`/api/admin/traces?${invalid}`);

    assert.equal(result.statusCode, 400, invalid);
    assert.doesNotMatch(result.body, /private/);
  }

  assert.equal(received.length, 2);
});

test("timeline distinguishes malformed IDs, absent traces and partial histories", async (t) => {
  const store = fakeStore();
  const f = fixture(store);
  const requestId = randomUUID();

  t.after(() => f.client.close());

  assert.equal((await f.request("/api/admin/traces/invalid")).statusCode, 400);
  assert.equal(
    (await f.request(`/api/admin/traces/${requestId}?raw=true`)).statusCode,
    400,
  );
  assert.equal(
    (await f.request(`/api/admin/traces/${requestId}`)).statusCode,
    404,
  );

  store.timeline = async (id) => {
    assert.equal(id, requestId);

    return { events: [], terminalObserved: false, truncated: true };
  };

  const response = await f.request(
    `/api/admin/traces/${requestId.toUpperCase()}`,
  );

  assert.equal(response.statusCode, 200);
  assert.equal(response.json().terminalObserved, false);
  assert.equal(response.json().truncated, true);
  assert.equal(response.json().coverage, "may_be_incomplete");
});

test("analytics and team spend preserve exact strings and explicitly label sources", async (t) => {
  const store = fakeStore();
  const teamId = randomUUID();

  store.spend = async (input) => {
    assert.equal(input.limit, 1);
    assert.equal(input.afterTeamId, teamId);

    return {
      items: [
        {
          teamId,
          settlements: "1",
          tokens: "2",
          nanorupees: "9007199254740993",
        },
      ],
      nextTeamId: teamId,
    };
  };

  const f = fixture(store);

  t.after(() => f.client.close());

  const summary = await f.request("/api/admin/observability/summary");
  const spending = await f.request(
    `/api/admin/observability/spend?limit=1&afterTeamId=${teamId}`,
  );

  assert.equal(summary.statusCode, 200);
  assert.equal(summary.json().traffic.p95Ms, null);
  assert.equal(
    summary.json().sources.confirmedSpend,
    "budget_settlements_created_in_window",
  );
  assert.equal(spending.statusCode, 200);
  assert.equal(spending.json().items[0].nanorupees, "9007199254740993");
  assert.equal(
    (await f.request("/api/admin/observability/summary?limit=1")).statusCode,
    400,
  );
  assert.equal(
    (await f.request("/api/admin/observability/spend?afterTeamId=private"))
      .statusCode,
    400,
  );
});

test("unconfigured or failed storage returns sanitized 503 rather than invented empty analytics", async (t) => {
  const store = fakeStore();
  const unavailable = fixture();
  const failed = fixture(store);

  store.summary = async () => {
    throw new Error("postgresql://private:secret@database/query");
  };

  t.after(async () => {
    await unavailable.client.close();
    await failed.client.close();
  });

  for (const response of [
    await unavailable.request("/api/admin/observability/summary"),
    await failed.request("/api/admin/observability/summary"),
  ]) {
    assert.equal(response.statusCode, 503);
    assert.equal(response.headers["cache-control"], "no-store");
    assert.equal(response.json().error.code, "observability_unavailable");
    assert.doesNotMatch(response.body, /private|secret|postgresql/);
  }
});

test("default window is the preceding 24 hours and explicit bounds cannot exceed 31 days", () => {
  const now = Date.parse("2026-12-25T12:00:00Z");
  const window = resolveWindow({}, now)!;

  assert.equal(window.to.toISOString(), "2026-12-25T12:00:00.000Z");
  assert.equal(window.from.toISOString(), "2026-12-24T12:00:00.000Z");
  assert.equal(
    resolveWindow({ from: "2026-01-01T00:00:00Z", to: "2026-02-02T00:00:00Z" }),
    null,
  );
});

test("session trace search requires an administrator, a team and a normalized session UUID", async (t) => {
  const store = fakeStore();
  const searches: TraceSearch[] = [];
  const teamId = randomUUID();
  const sessionId = randomUUID();

  store.search = async (input) => {
    searches.push(input);
    return { items: [], next: null };
  };

  const f = fixture(store);
  const path = "/api/admin/traces";

  t.after(() => f.client.close());

  assert.equal(
    (await f.request(`${path}?sessionId=${sessionId}`)).statusCode,
    400,
  );
  assert.equal(
    (await f.request(`${path}?teamId=${teamId}&sessionId=not-a-uuid`))
      .statusCode,
    400,
  );
  assert.equal(
    (
      await f.request(
        `${path}?teamId=${teamId}&sessionId=${sessionId}&sessionId=${sessionId}`,
      )
    ).statusCode,
    400,
  );
  assert.equal(
    (await f.client.request(`${path}?teamId=${teamId}&sessionId=${sessionId}`))
      .statusCode,
    401,
  );
  assert.equal(
    (
      await f.request(
        `${path}?teamId=${teamId}&sessionId=${sessionId.toUpperCase()}`,
      )
    ).statusCode,
    200,
  );
  assert.equal(searches.length, 1);
  assert.equal(searches[0]?.teamId, teamId);
  assert.equal(searches[0]?.sessionId, sessionId);
});
