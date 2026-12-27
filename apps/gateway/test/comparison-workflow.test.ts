import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import {
  prepareComparison,
  comparisonPrompts,
} from "../src/evaluations/comparison/plan.js";
import { comparisonHttp } from "../src/evaluations/comparison/http.js";
import {
  configureComparison,
  launchComparison,
  type ComparisonReceipt,
} from "../src/evaluations/comparison/workflow.js";
import type { ComparisonState } from "../src/evaluations/comparison/state.js";

const fixture = async () => {
  const plan = await prepareComparison(
    JSON.parse(
      await readFile(
        new URL(
          "../../../experiments/refund-comparison/config.json",
          import.meta.url,
        ),
        "utf8",
      ),
    ),
  );
  let state: ComparisonState | undefined;
  const receipt: ComparisonReceipt = {
    read: async () => (state ? structuredClone(state) : undefined),
    write: async (value) => {
      state = structuredClone(value);
    },
  };
  const teamId = randomUUID();
  const runId = randomUUID();
  const admin = "synthetic-admin-with-more-than-thirty-two-characters";
  const key = `tm_${"a".repeat(43)}`;
  const calls: { path: string; method: string; body: unknown }[] = [];
  const http = comparisonHttp(plan.config.origin, async (url, init) => {
    calls.push({
      path: url.pathname,
      method: init.method!,
      body: init.body ? JSON.parse(init.body as string) : undefined,
    });
    const path = url.pathname;
    const response =
      path === "/api/admin/pricing"
        ? { version: plan.catalog.version }
        : path === "/api/admin/teams"
          ? { teamId, api_key: key }
          : path.endsWith("/budget")
            ? { limits: { inr: "15" } }
            : path.endsWith("/routing")
              ? { revision: 0, config: null }
              : path.endsWith("/versions") && init.method === "GET"
                ? { items: [{ version: 1 }] }
                : /\/versions\/[12]$/.test(path)
                  ? { template: comparisonPrompts[Number(path.at(-1)) - 1] }
                  : path === "/v1/auth/me"
                    ? { teamId, rpm: 30 }
                    : path === "/v1/evaluations"
                      ? { runId }
                      : {};

    return Response.json(response);
  });

  return { plan, receipt, http, calls, admin, teamId, runId };
};

test("dedicated setup seeds two sources and launch retries use the same run idempotency key", async () => {
  const f = await fixture();
  const state = await configureComparison(f.plan, f.receipt, f.http, f.admin);

  assert.equal(state.phase, "ready");
  assert.equal(state.teamId, f.teamId);
  assert.equal(
    f.calls.filter((call) => call.path === "/api/admin/teams").length,
    1,
  );
  assert.equal(
    f.calls.filter(
      (call) => call.path.endsWith("/prompts") && call.method === "POST",
    ).length,
    1,
  );

  await configureComparison(f.plan, f.receipt, f.http, f.admin);

  assert.equal(
    f.calls.filter((call) => call.path === "/api/admin/teams").length,
    1,
  );

  const first = await launchComparison(f.plan, f.receipt, f.http, f.admin);
  const second = await launchComparison(f.plan, f.receipt, f.http, f.admin);
  const requests = f.calls.filter((call) => call.path === "/v1/evaluations");

  assert.equal(first.runId, f.runId);
  assert.equal(second.runId, f.runId);
  assert.deepEqual(requests[0]!.body, requests[1]!.body);
  assert.deepEqual(
    (requests[0]!.body as { promptVersions: number[] }).promptVersions,
    [1, 2],
  );
  assert.equal(JSON.stringify(first).includes("tm_"), false);
});

test("uncertain team creation is not replayed and changed budgets prevent paid launch", async () => {
  const f = await fixture();

  await f.receipt.write({
    configDigest: f.plan.public.configDigest,
    idempotencyKey: randomUUID(),
    phase: "creating_team",
  });
  await assert.rejects(
    configureComparison(f.plan, f.receipt, f.http, f.admin),
    {
      message:
        "Team creation was interrupted; reconcile the previous request instead of creating another team",
    },
  );

  assert.equal(
    f.calls.some((call) => call.path === "/api/admin/teams"),
    false,
  );

  const g = await fixture();

  await configureComparison(g.plan, g.receipt, g.http, g.admin);

  const altered = comparisonHttp(g.plan.config.origin, async (url) =>
    Response.json(
      url.pathname === "/api/admin/pricing"
        ? { version: g.plan.catalog.version }
        : { limits: { inr: "1000" } },
    ),
  );

  await assert.rejects(launchComparison(g.plan, g.receipt, altered, g.admin), {
    message: "Comparison spending cap differs from the reviewed plan",
  });
  assert.equal(
    g.calls.some((call) => call.path === "/v1/evaluations"),
    false,
  );
});

test("pricing drift and another plan's receipt cannot be launched", async () => {
  const f = await fixture();
  const wrongPricing = comparisonHttp(f.plan.config.origin, async () =>
    Response.json({ version: "different-price" }),
  );

  await assert.rejects(
    configureComparison(f.plan, f.receipt, wrongPricing, f.admin),
    { message: "Gateway pricing does not match the reviewed comparison plan" },
  );
  assert.equal(await f.receipt.read(), undefined);

  await f.receipt.write({
    configDigest: "a".repeat(64),
    idempotencyKey: randomUUID(),
    phase: "ready",
    teamId: f.teamId,
    apiKey: `tm_${"a".repeat(43)}`,
  });
  await assert.rejects(launchComparison(f.plan, f.receipt, f.http, f.admin), {
    message: "Comparison setup is incomplete",
  });
});
