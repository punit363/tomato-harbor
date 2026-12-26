import assert from "node:assert/strict";
import { test } from "node:test";
import {
  defaultCacheSettings,
  type CacheSettingsView,
} from "@tomato/contracts";
import { CacheSettingsError, type CacheSettingsStore } from "@tomato/database";
import { routingAdmin, routingFixture } from "./routing.fixtures.js";
import { exactFixture } from "./exact-cache.fixtures.js";
import { semanticFixture } from "./semantic-cache.fixtures.js";

const settingsFixture = () => {
  const views = new Map<string, CacheSettingsView>();
  const store: CacheSettingsStore = {
    get: async (teamId) => views.get(teamId),
    configure: async (teamId, revision, settings) => {
      const old = views.get(teamId);

      if (!old) return undefined;
      if (old.revision !== revision)
        throw new CacheSettingsError("cache_settings_revision_conflict");

      const saved = {
        teamId,
        revision: revision + 1,
        ...settings,
        updatedAt: new Date().toISOString(),
      };

      views.set(teamId, saved);

      return saved;
    },
  };
  const f = routingFixture(undefined, undefined, undefined, store);

  for (const teamId of [f.teamA, f.teamB])
    views.set(teamId, {
      teamId,
      revision: 0,
      updatedAt: null,
      ...defaultCacheSettings,
    });

  const admin = (method = "GET", payload?: unknown, token = routingAdmin) =>
    f.client.request({
      url: `/api/admin/teams/${f.teamA}/cache`,
      method,
      payload,
      headers: { authorization: `Bearer ${token}` },
    });

  return { ...f, adminCache: admin, views };
};

test("admin cache settings enforce authorization, bounds, CAS and independent team defaults", async (t) => {
  const f = settingsFixture();

  t.after(() => f.client.close());

  assert.equal((await f.adminCache()).json().ttlSeconds, 3600);
  assert.equal(
    (await f.adminCache("GET", undefined, f.keys[f.teamA])).statusCode,
    401,
  );

  const write = { expectedRevision: 0, ttlSeconds: 60, minSimilarity: 0.9 };

  assert.equal((await f.adminCache("PUT", write)).json().revision, 1);
  assert.equal((await f.adminCache("PUT", write)).statusCode, 409);
  assert.equal(f.views.get(f.teamB)?.ttlSeconds, 3600);

  for (const invalid of [
    { ...write, ttlSeconds: 0 },
    { ...write, ttlSeconds: 86401 },
    { ...write, ttlSeconds: 1.5 },
    { ...write, minSimilarity: 0.79 },
    { ...write, minSimilarity: 1.01 },
    { ...write, extra: true },
  ]) {
    assert.equal((await f.adminCache("PUT", invalid)).statusCode, 400);
  }
});

test("settings revisions immediately invalidate exact entries, including a revert to old values", async (t) => {
  let revision = 0;
  let ttlSeconds = 3600;
  const configured: number[] = [];
  const f = exactFixture({
    cacheSettings: {
      get: async (teamId) => ({
        teamId,
        revision,
        ttlSeconds,
        minSimilarity: 0.94,
        updatedAt: null,
      }),
      configure: async () => undefined,
    },
  });
  const put = f.cache.store.put;

  f.cache.store.put = async (key, value, ttl) => {
    configured.push(ttl!);
    await put(key, value);
  };

  t.after(() => f.client.close());

  assert.equal((await f.ask()).headers["x-tomato-cache"], "MISS");
  assert.equal((await f.ask()).headers["x-tomato-cache"], "HIT");

  revision = 1;
  ttlSeconds = 10;

  assert.equal((await f.ask()).headers["x-tomato-cache"], "MISS");

  revision = 2;
  ttlSeconds = 3600;

  assert.equal((await f.ask()).headers["x-tomato-cache"], "MISS");
  assert.deepEqual(configured, [3600, 10, 3600]);
  assert.equal(new Set(f.cache.reads).size, 3);
});

test("unverified settings bypass a warm cache without failing provider inference", async (t) => {
  let unavailable = false;
  const f = exactFixture({
    cacheSettings: {
      get: async (teamId) => {
        if (unavailable) throw new Error("private settings diagnostic");
        return {
          teamId,
          revision: 0,
          ...defaultCacheSettings,
          updatedAt: null,
        };
      },
      configure: async () => undefined,
    },
  });

  t.after(() => f.client.close());

  await f.ask();

  unavailable = true;

  const response = await f.ask();

  assert.equal(response.statusCode, 200);
  assert.equal(response.headers["x-tomato-cache"], "UNAVAILABLE");
  assert.equal(f.cache.reads.length, 1);
  assert.equal(response.body.includes("diagnostic"), false);
});

test("live semantic settings control search threshold and population lifetime", async (t) => {
  let revision = 0;
  let minSimilarity = 0.94;
  const f = semanticFixture({
    cacheSettings: {
      get: async (teamId) => ({
        teamId,
        revision,
        ttlSeconds: 60,
        minSimilarity,
        updatedAt: null,
      }),
      configure: async () => undefined,
    },
  });

  t.after(() => f.client.close());

  f.semantic.store.search = async (query) => [
    {
      teamId: query.teamId,
      profileId: query.profileId,
      candidateId: "12345678-1234-4234-8234-123456789abc",
      contextHash: query.contextHash,
      intent: query.intent,
      model: "openai-model",
      content: "Eligible cached answer",
      similarity: 0.9,
      createdAt: new Date(Date.now() - 1000),
      expiresAt: new Date(Date.now() + 59000),
    },
  ];

  assert.equal((await f.ask()).headers["x-tomato-semantic-cache"], "MISS");
  assert.equal(f.semantic.writes[0]?.ttlSeconds, 60);

  revision = 1;
  minSimilarity = 0.85;

  assert.equal((await f.ask()).headers["x-tomato-cache"], "SEMANTIC_HIT");
});
