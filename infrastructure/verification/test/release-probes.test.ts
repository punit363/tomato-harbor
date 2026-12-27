import assert from "node:assert/strict";
import { test } from "node:test";
import {
  publicReleaseOrigin,
  verifyPublicEndpoints,
} from "../release-probes.js";

const html = (title: string) =>
  new Response(`<!doctype html><title>${title}</title>`, {
    headers: { "content-type": "text/html" },
  });

test("read-only probes validate all five endpoint contracts over local fixture HTTP", async () => {
  const seen: string[] = [];
  let hooks = true;
  const fixture = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request) => {
      const path = new URL(request.url).pathname;

      assert.equal(request.method, "GET");
      assert.equal(request.headers.has("authorization"), false);
      seen.push(path);

      if (path === "/") return html("Tomato · AI Platform");
      if (path === "/refund") return html("Refund support · Tomato");
      if (path === "/healthz")
        return Response.json({ status: "ok", service: "gateway" });

      if (path === "/api/eval/providers")
        return hooks
          ? Response.json(
              { providers: ["gemini", "openai"] },
              { headers: { "cache-control": "no-store" } },
            )
          : Response.json({ error: { code: "not_found" } }, { status: 404 });

      return Response.json(
        { error: { code: "invalid_api_key" } },
        {
          status: 401,
          headers: { "www-authenticate": 'Bearer realm="tomato"' },
        },
      );
    },
  });

  try {
    const result = await verifyPublicEndpoints(fixture.url);

    assert.equal(result.status, "passed");
    assert.equal(result.paidInferenceRequests, 0);
    assert.deepEqual(seen.toSorted(), [
      "/",
      "/api/eval/providers",
      "/healthz",
      "/refund",
      "/v1/auth/me",
    ]);

    hooks = false;

    assert.equal(
      (await verifyPublicEndpoints(fixture.url, "disabled")).status,
      "passed",
    );
    assert.equal((await verifyPublicEndpoints(fixture.url)).status, "failed");
  } finally {
    fixture.stop(true);
  }
});

test("one endpoint failure cannot hide other probe results or disclose error payloads", async () => {
  const origin = publicReleaseOrigin("https://stage.example.com");
  const result = await verifyPublicEndpoints(
    origin,
    "enabled",
    async (url, init) => {
      assert.equal(init.redirect, "error");
      assert.equal(init.method, "GET");

      switch (url.pathname) {
        case "/":
          return html("A proxy maintenance page");
        case "/refund":
          throw new Error("unpublished redirect credentials");
        case "/healthz":
          return new Response("infrastructure diagnostic", { status: 503 });
        case "/api/eval/providers":
          return Response.json(
            { providers: ["openai"] },
            { headers: { "cache-control": "no-store" } },
          );
        default:
          return Response.json({ teamId: "private-team" });
      }
    },
  );

  assert.equal(result.status, "failed");
  assert.deepEqual(
    result.probes.map((probe) => probe.reason),
    [
      "unexpected_content",
      "unreachable",
      "unexpected_status",
      "provider_configuration_incomplete",
      "unexpected_status",
    ],
  );
  assert.doesNotMatch(
    JSON.stringify(result),
    /diagnostic|credentials|private-team/,
  );
});

test("public origin parser rejects embedded credentials, cleartext, and local aliases", () => {
  for (const origin of [
    "https://user:pass@example.com",
    "http://example.com",
    "https://127.0.0.1",
    "https://edge.localhost.",
    "https://example.com/path",
    "https://example.com?key=value",
  ])
    assert.throws(() => publicReleaseOrigin(origin), /public HTTPS origin/);

  assert.equal(
    publicReleaseOrigin("https://example.com").origin,
    "https://example.com",
  );
});
