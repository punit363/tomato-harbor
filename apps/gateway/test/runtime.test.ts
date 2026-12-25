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
