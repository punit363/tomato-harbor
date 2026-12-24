import { createHttpClient } from "./http.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { IdentityStore, Identity, KeyMaterial } from "@tomato/database";
import { buildApp } from "../src/app.js";
import { readConfig } from "../src/config.js";
import { generateKey, digestKey } from "../src/services/api-keys.service.js";

const admin = "admin-component-fixture-with-32-characters";
const fixture = () => {
  const keys = new Map<string, KeyMaterial & Identity & { revoked: boolean }>();
  const inactive = new Set<string>();
  const put = (teamId: string, key: KeyMaterial) => {
    const keyId = randomUUID();

    keys.set(key.digest, { ...key, teamId, keyId, revoked: false });
    return keyId;
  };

  const store: IdentityStore = {
    authenticate: async (digest) => {
      const key = keys.get(digest);

      return key && !key.revoked && !inactive.has(key.teamId)
        ? { teamId: key.teamId, keyId: key.keyId, rpm: key.rpm }
        : undefined;
    },
    createTeam: async (_name, key) => {
      const teamId = randomUUID();

      return { teamId, keyId: put(teamId, key) };
    },
    issueKey: async (teamId, key) => {
      return put(teamId, key);
    },
    revokeKey: async (teamId, keyId) => {
      const key = [...keys.values()].find(
        (k) => k.keyId === keyId && k.teamId === teamId,
      );

      if (!key) return false;

      key.revoked = true;
      return true;
    },
    rotateKey: async (teamId, keyId, key) => {
      const old = [...keys.values()].find(
        (k) => k.keyId === keyId && k.teamId === teamId && !k.revoked,
      );

      if (!old) return undefined;

      old.revoked = true;
      return put(teamId, key);
    },
  };

  return { store, keys, inactive };
};

test("key generation produces independent keys and digest-only material", () => {
  const a = generateKey(),
    b = generateKey();

  assert.match(a.apiKey, /^tm_[A-Za-z0-9_-]{43}$/);
  assert.notEqual(a.apiKey, b.apiKey);
  assert.equal(a.digest, digestKey(a.apiKey));
  assert.equal(a.digest.length, 64);
  assert.ok(a.prefix.length < a.apiKey.length);
});

test("team lifecycle, revocation, rotation and tenant isolation", async (t) => {
  const f = fixture();
  const client = createHttpClient(
    buildApp(
      readConfig({ LOG_LEVEL: "silent", ADMIN_API_KEY: admin }),
      f.store,
    ),
  );

  t.after(() => client.close());

  const headers = { authorization: `Bearer ${admin}` };
  const created = await client.request({
    method: "POST",
    url: "/api/admin/teams",
    headers,
    payload: { name: "Support", rpm: 10 },
  });

  assert.equal(created.statusCode, 201);

  const first = created.json();

  assert.ok(!JSON.stringify([...f.keys.values()]).includes(first.api_key));
  assert.equal(created.headers["cache-control"], "no-store");

  const additional = await client.request({
    method: "POST",
    url: `/api/admin/teams/${first.teamId}/keys`,
    headers,
    payload: { name: "Additional key" },
  });

  assert.equal(additional.statusCode, 201);
  assert.equal(additional.json().teamId, first.teamId);

  const auth = { authorization: `Bearer ${first.api_key}` };
  const me = await client.request({ url: "/v1/auth/me", headers: auth });

  assert.deepEqual(me.json(), {
    teamId: first.teamId,
    keyId: first.keyId,
    rpm: 10,
  });
  assert.ok(!me.body.includes("digest"));
  assert.equal(
    (
      await client.request({
        method: "POST",
        url: "/api/admin/teams",
        headers: auth,
        payload: { name: "Forbidden" },
      })
    ).statusCode,
    401,
  );
  assert.equal(
    (await client.request({ url: "/v1/auth/me", headers })).statusCode,
    401,
  );

  f.inactive.add(first.teamId);

  assert.equal(
    (await client.request({ url: "/v1/auth/me", headers: auth })).statusCode,
    401,
  );

  f.inactive.clear();

  assert.equal(
    (
      await client.request({
        method: "DELETE",
        url: `/api/admin/teams/${randomUUID()}/keys/${first.keyId}`,
        headers,
      })
    ).statusCode,
    404,
  );

  const rotated = await client.request({
    method: "POST",
    url: `/api/admin/teams/${first.teamId}/keys/${first.keyId}/rotate`,
    headers,
    payload: { name: "Replacement" },
  });

  assert.equal(rotated.statusCode, 201);
  assert.equal(
    (await client.request({ url: "/v1/auth/me", headers: auth })).statusCode,
    401,
  );

  const second = rotated.json();
  const auth2 = { authorization: `Bearer ${second.api_key}` };

  assert.equal(
    (await client.request({ url: "/v1/auth/me", headers: auth2 })).statusCode,
    200,
  );
  assert.equal(
    (
      await client.request({
        method: "DELETE",
        url: `/api/admin/teams/${first.teamId}/keys/${second.keyId}`,
        headers,
      })
    ).statusCode,
    204,
  );
  assert.equal(
    (await client.request({ url: "/v1/auth/me", headers: auth2 })).statusCode,
    401,
  );
});

test("invalid credentials and unavailable storage fail closed", async (t) => {
  const f = fixture();
  const client = createHttpClient(
    buildApp(
      readConfig({ LOG_LEVEL: "silent", ADMIN_API_KEY: admin }),
      f.store,
    ),
  );

  t.after(() => client.close());

  for (const token of [
    undefined,
    "Basic invalid",
    "Bearer invalid",
    `Bearer ${generateKey().apiKey}`,
  ]) {
    const res = await client.request({
      url: "/v1/auth/me",
      headers: token ? { authorization: token } : {},
    });

    assert.equal(res.statusCode, 401);
    assert.equal(res.json().error.code, "invalid_api_key");
  }

  f.store.authenticate = async () => {
    throw new Error("private connection details");
  };

  const res = await client.request({
    url: "/v1/auth/me",
    headers: { authorization: `Bearer ${generateKey().apiKey}` },
  });

  assert.equal(res.statusCode, 503);
  assert.ok(!res.body.includes("private"));

  const bad = await client.request({
    method: "POST",
    url: "/api/admin/teams",
    headers: { authorization: `Bearer ${admin}` },
    payload: { name: " ", rpm: -1 },
  });

  assert.equal(bad.statusCode, 400);
});

test("unconfigured admin and storage remain unavailable", async (t) => {
  const client = createHttpClient(
    buildApp(readConfig({ LOG_LEVEL: "silent" })),
  );

  t.after(() => client.close());

  assert.equal(
    (
      await client.request({
        method: "POST",
        url: "/api/admin/teams",
        payload: { name: "Support" },
      })
    ).statusCode,
    503,
  );
  assert.equal(
    (
      await client.request({
        url: "/v1/auth/me",
        headers: { authorization: `Bearer ${generateKey().apiKey}` },
      })
    ).statusCode,
    503,
  );
});

test("Express forwards rejected admin operations to the sanitized error handler", async (t) => {
  const f = fixture();

  f.store.createTeam = async () => {
    throw new Error("private-database-credentials");
  };

  const client = createHttpClient(
    buildApp(
      readConfig({ LOG_LEVEL: "silent", ADMIN_API_KEY: admin }),
      f.store,
    ),
  );

  t.after(() => client.close());

  const response = await client.request({
    method: "POST",
    url: "/api/admin/teams",
    headers: { authorization: `Bearer ${admin}` },
    payload: { name: "Support" },
  });

  assert.equal(response.statusCode, 500);
  assert.equal(response.json().error.code, "internal_error");
  assert.ok(!response.body.includes("private"));
});
