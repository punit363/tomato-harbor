import { comparisonEnvironment } from "../src/evaluations/comparison/environment.js";
import assert from "node:assert/strict";
import {
  readFile,
  mkdtemp,
  rm,
  stat,
  writeFile,
  symlink,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { prepareComparison } from "../src/evaluations/comparison/plan.js";
import { openComparisonState } from "../src/evaluations/comparison/state.js";
import { comparisonHttp } from "../src/evaluations/comparison/http.js";

export const comparisonConfig = async () =>
  JSON.parse(
    await readFile(
      new URL(
        "../../../experiments/refund-comparison/config.json",
        import.meta.url,
      ),
      "utf8",
    ),
  ) as Record<string, unknown>;

test("offline comparison plan pins four experiments and discloses reservations versus capped spend", async () => {
  const plan = await prepareComparison(await comparisonConfig());
  const repeated = await prepareComparison(await comparisonConfig());

  assert.equal(plan.public.primaryRequests, 96);
  assert.equal(plan.public.dataset.caseCount, 24);
  assert.equal(plan.public.budgetInr, "15.000000000");
  assert.equal(plan.public.configDigest, repeated.public.configDigest);
  assert.equal(plan.public.capMayStopRun, true);
  assert.equal(plan.public.estimates.length, 2);
  assert.ok(
    plan.public.estimates.every(
      (estimate) =>
        BigInt(estimate.oneAttemptReservationNanorupees) <= 15_000_000_000n,
    ),
  );
  assert.notEqual(plan.public.promptHashes[0], plan.public.promptHashes[1]);

  await assert.rejects(
    prepareComparison({ ...(await comparisonConfig()), budgetInr: "0.01" }),
    {
      message: "Comparison budget cannot admit even one configured reservation",
    },
  );
  await assert.rejects(
    prepareComparison({
      ...(await comparisonConfig()),
      origin: "https://private:secret@example.test",
    }),
    { message: "Invalid comparison configuration" },
  );
});

test("private receipts are owner-only, mutually exclusive, atomic and reject unsafe files", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "tomato-comparison-"));

  t.after(() => rm(directory, { recursive: true, force: true }));

  const receipt = await openComparisonState(directory);
  const state = {
    configDigest: "a".repeat(64),
    idempotencyKey: randomUUID(),
    phase: "new" as const,
  };

  await assert.rejects(openComparisonState(directory));
  await receipt.write(state);

  assert.deepEqual(await receipt.read(), state);
  assert.equal(
    (await stat(join(directory, "private-receipt.json"))).mode & 0o777,
    0o600,
  );

  await receipt.close();

  const reopened = await openComparisonState(directory);

  assert.deepEqual(await reopened.read(), state);

  await writeFile(
    join(directory, "private-receipt.json"),
    "private malformed content",
    { mode: 0o600 },
  );
  await assert.rejects(reopened.read(), {
    message: "Comparison receipt is invalid or unsafe",
  });
  await reopened.close();

  const link = join(directory, "symlink");

  await symlink(directory, link);
  await assert.rejects(openComparisonState(link), {
    message: "Unsafe comparison receipt directory",
  });
});

test("comparison HTTP discards raw diagnostics and rejects redirects, foreign origins and oversized data", async () => {
  const http = comparisonHttp(
    "https://gateway.example.test",
    async (_url, init) => {
      assert.equal(init.redirect, "error");

      return new Response("private provider or server diagnostics", {
        status: 503,
      });
    },
  );

  await assert.rejects(http("/v1/evaluations", "synthetic-key"), {
    message:
      "Comparison API operation failed; inspect the saved receipt before retrying",
  });
  await assert.rejects(http("https://foreign.example.test", "synthetic-key"), {
    message: "Invalid comparison API path",
  });

  const oversized = comparisonHttp(
    "https://gateway.example.test",
    async () => new Response("x".repeat(1_048_577)),
  );

  await assert.rejects(oversized("/report", "synthetic-key"), {
    message:
      "Comparison API operation failed; inspect the saved receipt before retrying",
  });
});

test("private environment preserves JSON values and rejects dotenv injection", () => {
  assert.equal(
    comparisonEnvironment({
      PRICING_CONFIG_JSON:
        '{"label":"test","value":"https://example.test/#section"}',
    }),
    `PRICING_CONFIG_JSON='{"label":"test","value":"https://example.test/#section"}'\n`,
  );
  assert.throws(() => comparisonEnvironment({ MODEL: "bad\nINJECTED=value" }));
  assert.throws(() => comparisonEnvironment({ MODEL: "quote'value" }));
});

test("comparison credentials require HTTPS off loopback at both plan and transport boundaries", async () => {
  const config = await comparisonConfig();
  let calls = 0;
  const network = async () => {
    calls += 1;

    return Response.json({ ok: true });
  };

  for (const origin of [
    "http://stage.example.test",
    "http://localhost.example.test",
    "http://192.0.2.10",
  ]) {
    await assert.rejects(prepareComparison({ ...config, origin }), {
      message: "Invalid comparison configuration",
    });
    assert.throws(() => comparisonHttp(origin, network), {
      message: "Invalid comparison API origin",
    });
  }

  assert.equal(calls, 0);
  assert.deepEqual(
    await comparisonHttp("http://127.0.0.1:4010", network)(
      "/healthz",
      "synthetic",
    ),
    { ok: true },
  );
  assert.deepEqual(
    await comparisonHttp("https://stage.example.test", network)(
      "/healthz",
      "synthetic",
    ),
    { ok: true },
  );
  assert.equal(calls, 2);
});
