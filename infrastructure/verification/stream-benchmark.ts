import assert from "node:assert/strict";
import type { GatewayFixture } from "./gateway-fixture.js";

const levels = [1, 10, 25, 50];
const waves = 5;

const percentiles = (values: number[]) => {
  const sorted = values.toSorted((left, right) => left - right);
  const at = (fraction: number) =>
    Number(sorted[Math.ceil(sorted.length * fraction) - 1]!.toFixed(1));

  return { p50: at(0.5), p95: at(0.95) };
};

const streamOnce = async (fixture: GatewayFixture, key: string) => {
  const start = performance.now();
  const response = await fixture.request("/v1/chat/completions", {
    key,
    timing: true,
    body: {
      model: "openai-fixture",
      stream: true,
      max_completion_tokens: 4,
      messages: [{ role: "user", content: "Local streaming fixture" }],
    },
  });

  if (!response.ok)
    throw new Error(
      `Stream failed with HTTP ${response.status} (${(await response.json()).error?.code})`,
    );

  assert.match(
    response.headers.get("content-type") ?? "",
    /^text\/event-stream/,
  );

  const decoder = new TextDecoder();
  let output = "";
  let firstEventMs: number | undefined;

  for await (const bytes of response.body!) {
    output += decoder.decode(bytes, { stream: true });

    if (firstEventMs === undefined && output.includes("\n\n"))
      firstEventMs = performance.now() - start;
  }

  assert.notEqual(firstEventMs, undefined);
  assert.match(output, /"content":"First"/);
  assert.match(output, /"content":" second"/);
  assert.ok(output.endsWith("data: [DONE]\n\n"));

  const timing = fixture.takeTiming(response.headers.get("x-request-id") ?? "");

  assert.ok(timing);

  return {
    ...timing,
    firstEventMs: firstEventMs!,
    totalMs: performance.now() - start,
  };
};

export const benchmarkStreams = async (fixture: GatewayFixture) => {
  await streamOnce(fixture, await fixture.regularKey());

  const measurements = [];

  for (const concurrency of levels) {
    const keys = await Promise.all(
      Array.from({ length: waves }, () => fixture.regularKey()),
    );
    const results: Awaited<ReturnType<typeof streamOnce>>[] = [];
    const start = performance.now();
    let failures = 0;

    fixture.calls.peak = 0;

    for (let wave = 0; wave < waves; wave++) {
      // Each wave shares a team budget and an RPM bucket.
      const waveKey = keys[wave]!;
      const streamed = await Promise.allSettled(
        Array.from({ length: concurrency }, () => streamOnce(fixture, waveKey)),
      );

      for (const result of streamed) {
        if (result.status === "fulfilled") results.push(result.value);
        else {
          failures += 1;
          if (failures === 1) console.error(result.reason);
        }
      }
    }

    measurements.push({
      concurrency,
      requests: concurrency * waves,
      failures,
      peakFixtureStreams: fixture.calls.peak,
      firstEventMs: results.length
        ? percentiles(results.map((item) => item.firstEventMs))
        : null,
      gatewayMs: results.length
        ? percentiles(results.map((item) => item.gatewayMs))
        : null,
      providerMs: results.length
        ? percentiles(results.map((item) => item.providerMs))
        : null,
      totalMs: results.length
        ? percentiles(results.map((item) => item.totalMs))
        : null,
      successfulPerSecond: Number(
        ((results.length * 1000) / (performance.now() - start)).toFixed(1),
      ),
    });
  }

  console.log(
    JSON.stringify(
      {
        benchmark: {
          provider: "deterministic local",
          delayPerContentChunkMs: 120,
          waves,
          measurements,
        },
      },
      null,
      2,
    ),
  );

  assert.ok(measurements.every((row) => row.failures === 0));
};
