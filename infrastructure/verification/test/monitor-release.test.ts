import assert from "node:assert/strict";
import { test } from "node:test";
import { monitorRelease, readMonitorArguments } from "../monitor-release.js";
import { verifyPublicEndpoints } from "../release-probes.js";

test("monitor records degradation and recovery without discarding earlier failures", async () => {
  const responses = ["passed", "failed", "failed", "passed"] as const;
  const steps: string[] = [];
  const pauses: number[] = [];
  const origin = readMonitorArguments(["https://stage.example.com"]).origin;
  let index = 0;

  const summary = await monitorRelease(
    { samples: 4, intervalSeconds: 60, signal: new AbortController().signal },
    async () => {
      const status = responses[index++]!;

      return {
        checkedAt: new Date().toISOString(),
        origin: origin.origin,
        hooks: "enabled",
        status,
        probes: [],
        paidInferenceRequests: 0,
      };
    },
    (tick) => steps.push(tick.transition),
    async (ms) => {
      pauses.push(ms);
    },
  );

  assert.deepEqual(steps, ["healthy", "degraded", "unchanged", "recovered"]);
  assert.deepEqual(pauses, [60_000, 60_000, 60_000]);
  assert.deepEqual(summary, {
    samplesCompleted: 4,
    failedSamples: 2,
    lastStatus: "passed",
    interrupted: false,
    paidInferenceRequests: 0,
  });
});

test("manual stop between samples skips the next network check", async () => {
  const abort = new AbortController();
  const origin = new URL("http://127.0.0.1:4091");
  let probes = 0;
  const check = () =>
    verifyPublicEndpoints(origin, "disabled", async () => {
      probes += 1;

      return Response.json({ unavailable: true }, { status: 503 });
    });

  const summary = await monitorRelease(
    { samples: 5, intervalSeconds: 60, signal: abort.signal },
    check,
    () => undefined,
    async () => {
      abort.abort();
    },
  );

  assert.equal(probes, 5);
  assert.equal(summary.samplesCompleted, 1);
  assert.equal(summary.failedSamples, 1);
  assert.equal(summary.interrupted, true);
});

test("monitor accepts bounded explicit settings and rejects unsafe or ambiguous inputs", () => {
  const options = readMonitorArguments([
    "https://stage.example.com",
    "--hooks-disabled",
    "--samples=3",
    "--interval-seconds=120",
  ]);

  assert.equal(options.hooks, "disabled");
  assert.equal(options.samples, 3);
  assert.equal(options.intervalSeconds, 120);

  for (const args of [
    [],
    ["http://stage.example.com"],
    ["https://user:pass@example.com"],
    ["https://stage.example.com", "--samples=0"],
    ["https://stage.example.com", "--interval-seconds=1"],
    ["https://stage.example.com", "--samples=120", "--interval-seconds=300"],
    ["https://stage.example.com", "--samples=7", "--samples=8"],
  ])
    assert.throws(() => readMonitorArguments(args));
});
