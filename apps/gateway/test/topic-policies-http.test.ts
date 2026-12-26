import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { request as sendHttp } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import { test } from "node:test";
import { routingAdmin, routingFixture } from "./routing.fixtures.js";
import { fakeTopicStore } from "./topic-policy.fake.js";
import { fakeProvider, completion } from "./chat.fixtures.js";

const topics = [
  { id: "gambling", phrases: ["gambling", "sports betting", "सट्टेबाजी"] },
];
const fixture = () => {
  let calls = 0;
  const fake = fakeTopicStore();
  const f = routingFixture(
    [
      fakeProvider({
        complete: async () => {
          calls += 1;

          return completion;
        },
      }),
    ],
    undefined,
    fake.store,
  );

  for (const teamId of [f.teamA, f.teamB])
    fake.views.set(teamId, {
      teamId,
      revision: 0,
      topics: [],
      updatedAt: null,
    });

  const admin = (team: string, method = "GET", payload?: unknown) =>
    f.client.request({
      url: `/api/admin/teams/${team}/guardrails/topics`,
      method,
      headers: { authorization: `Bearer ${routingAdmin}` },
      payload,
    });
  const chat = (team: string, content: string, stream = false) =>
    f.client.request({
      url: "/v1/chat/completions",
      method: "POST",
      headers: { authorization: `Bearer ${f.keys[team]}` },
      payload: { model: "auto", messages: [{ role: "user", content }], stream },
    });

  return {
    ...f,
    topicStore: fake.store,
    topicViews: fake.views,
    adminTopics: admin,
    sendChat: chat,
    calls: () => calls,
  };
};

for (const stream of [false, true]) {
  test(`blocked stream=${stream} requests stop before redaction, budgets and providers with safe trace evidence`, async (t) => {
    const f = fixture();

    t.after(() => f.client.close());
    await f.adminTopics(f.teamA, "PUT", { expectedRevision: 0, topics });

    const response = await f.sendChat(
      f.teamA,
      "GAMBLING for test@example.com on 9876543210",
      stream,
    );
    const terminal = f.events.find((event) => event.kind === "request")!;

    assert.equal(response.statusCode, 403);
    assert.equal(response.json().error.code, "topic_blocked");
    assert.doesNotMatch(response.body, /GAMBLING|example.com|9876543210/);
    assert.equal(f.calls(), 0);
    assert.equal(f.budget.records.size, 0);
    assert.equal(f.events.length, 1);
    assert.equal(terminal.topicsStatus, "blocked");
    assert.equal(terminal.topicsRevision, 1);
    assert.equal(terminal.topicsVersion, "literal-v1");
    assert.equal(terminal.piiStatus, undefined);
    assert.equal(terminal.provider, undefined);
    assert.doesNotMatch(
      JSON.stringify(f.events),
      /gambling|example.com|9876543210/,
    );
  });
}

test("team policies stay isolated, updates apply live and an empty replacement allows requests", async (t) => {
  const f = fixture();

  t.after(() => f.client.close());
  await f.adminTopics(f.teamA, "PUT", { expectedRevision: 0, topics });

  const [blocked, other] = await Promise.all([
    f.sendChat(f.teamA, "gambling"),
    f.sendChat(f.teamB, "gambling"),
  ]);

  assert.equal(blocked.statusCode, 403);
  assert.equal(other.statusCode, 200);

  const cleared = await f.adminTopics(f.teamA, "PUT", {
    expectedRevision: 1,
    topics: [],
  });
  const allowed = await f.sendChat(f.teamA, "gambling");
  const event = f.events.find(
    (entry) =>
      entry.kind === "request" &&
      entry.requestId === allowed.headers["x-request-id"],
  )!;

  assert.equal(cleared.json().revision, 2);
  assert.equal(allowed.statusCode, 200);
  assert.equal(event.topicsStatus, "allowed");
  assert.equal(event.topicsRevision, 2);
});

test("topic evaluation sees original content before PII markers can hide a configured phrase", async (t) => {
  const f = fixture();

  t.after(() => f.client.close());
  await f.adminTopics(f.teamA, "PUT", {
    expectedRevision: 0,
    topics: [{ id: "custom", phrases: ["test@example.com"] }],
  });

  assert.equal(
    (await f.sendChat(f.teamA, "Contact test@example.com")).statusCode,
    403,
  );
  assert.equal(f.budget.records.size, 0);
});

test("policy store outages and corrupt snapshots fail closed without inference or leaking driver data", async (t) => {
  const f = fixture();

  t.after(() => f.client.close());

  f.topicStore.get = async () => {
    throw new Error("postgresql://private:secret@database");
  };

  const outage = await f.sendChat(f.teamA, "Hello");

  assert.equal(outage.statusCode, 503);
  assert.equal(outage.json().error.code, "topics_unavailable");
  assert.doesNotMatch(outage.body, /private|secret|postgresql/);

  f.topicStore.get = async () => ({
    teamId: f.teamB,
    revision: 1,
    topics,
    updatedAt: null,
  });

  assert.equal((await f.sendChat(f.teamA, "Hello")).statusCode, 503);
  assert.equal(f.calls(), 0);
  assert.equal(f.budget.records.size, 0);
});

test("admin policy endpoints protect access, validate complete updates and reject stale revisions", async (t) => {
  const f = fixture();
  const url = `/api/admin/teams/${f.teamA}/guardrails/topics`;

  t.after(() => f.client.close());

  assert.equal((await f.client.request(url)).statusCode, 401);
  assert.equal(
    (
      await f.client.request({
        url,
        headers: { authorization: `Bearer ${f.keys[f.teamA]}` },
      })
    ).statusCode,
    401,
  );
  assert.equal((await f.adminTopics(randomUUID())).statusCode, 404);
  assert.equal((await f.adminTopics("bad-id")).statusCode, 400);
  assert.equal((await f.adminTopics(f.teamA)).json().revision, 0);

  for (const payload of [
    { topics },
    { expectedRevision: -1, topics },
    { expectedRevision: 0, topics, extra: "private" },
    { expectedRevision: 0, topics: [{ id: "same", phrases: ["bet", "BET"] }] },
  ])
    assert.equal(
      (await f.adminTopics(f.teamA, "PUT", payload)).statusCode,
      400,
    );

  const first = await f.adminTopics(f.teamA, "PUT", {
    expectedRevision: 0,
    topics: [{ id: "one", phrases: ["  SPORTS\nBETTING  "] }],
  });
  const stale = await f.adminTopics(f.teamA, "PUT", {
    expectedRevision: 0,
    topics: [],
  });

  assert.equal(first.statusCode, 200);
  assert.equal(first.headers["cache-control"], "no-store");
  assert.deepEqual(first.json().topics[0].phrases, ["sports betting"]);
  assert.equal(stale.statusCode, 409);
  assert.equal((await f.adminTopics(f.teamB)).json().revision, 0);
});

test("unsafe source JSON is rejected without provider execution", async (t) => {
  const f = fixture();

  t.after(() => f.client.close());
  await f.adminTopics(f.teamA, "PUT", { expectedRevision: 0, topics });

  const response = await f.sendChat(
    f.teamA,
    '{"text":"gamb\\u006cing","text":"safe"}',
  );

  assert.equal(response.statusCode, 400);
  assert.equal(response.json().error.code, "topics_invalid_content");
  assert.equal(
    f.events.find((event) => event.kind === "request")?.topicsStatus,
    "rejected",
  );
  assert.equal(f.budget.records.size, 0);
});

test("disconnect during topic policy lookup never proceeds to routing, reservation or provider execution", async (t) => {
  const f = fixture();
  let release: () => void = () => undefined;
  let enter: () => void = () => undefined;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const started = new Promise<void>((resolve) => {
    enter = resolve;
  });
  const original = f.topicStore.get;

  f.topicStore.get = async (teamId) => {
    enter();
    await pending;

    return original(teamId);
  };

  const client = sendHttp(`${await f.client.baseURL()}/v1/chat/completions`, {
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
      throw new Error("Policy lookup never began");
    }),
  ]);
  client.destroy();
  await disconnected;

  for (let attempt = 0; attempt < 100 && !f.events.length; attempt += 1)
    await sleep(5);

  release();
  await sleep(30);

  assert.equal(
    f.events.find((event) => event.kind === "request")?.status,
    "cancelled",
  );
  assert.equal(
    f.events.find((event) => event.kind === "request")?.topicsStatus,
    "pending",
  );
  assert.equal(f.calls(), 0);
  assert.equal(f.budget.records.size, 0);
});

test("original Unicode phrases stay blocked after admin normalization and policy rereads", async (t) => {
  const f = fixture();

  t.after(() => f.client.close());

  for (const [expectedRevision, original] of [
    "J\u030c",
    "\u03aa\u0301",
  ].entries()) {
    const configured = await f.adminTopics(f.teamA, "PUT", {
      expectedRevision,
      topics: [{ id: "unicode", phrases: [original] }],
    });
    const response = await f.sendChat(f.teamA, original);

    assert.equal(configured.statusCode, 200);
    assert.equal(response.statusCode, 403);
    assert.equal(response.json().error.code, "topic_blocked");
  }

  assert.equal(f.calls(), 0);
  assert.equal(f.budget.records.size, 0);
});
