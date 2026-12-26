import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";

test("component tests and inherited executable subprocesses run under pinned Bun", () => {
  assert.equal(process.versions.bun, "1.4.3");

  const childRuntime = execFileSync(
    process.execPath,
    ["--no-env-file", "-e", "console.log(process.versions.bun)"],
    { encoding: "utf8" },
  ).trim();

  assert.equal(childRuntime, "1.4.3");
});

test("embedding smoke requires explicit live opt-in before any provider work", async () => {
  const { spawnSync } = await import("node:child_process");
  const { fileURLToPath } = await import("node:url");
  const result = spawnSync(
    process.execPath,
    [
      "--no-env-file",
      fileURLToPath(
        new URL("../scripts/verify-embeddings.ts", import.meta.url),
      ),
    ],
    {
      encoding: "utf8",
      timeout: 5000,
      env: { ...process.env, GEMINI_API_KEY: "synthetic-must-not-be-used" },
    },
  );

  assert.equal(result.status, 2);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /Add --live/);
  assert.doesNotMatch(result.stderr, /synthetic-must-not-be-used/);
});
