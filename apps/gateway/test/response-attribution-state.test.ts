import assert from "node:assert/strict";
import { test } from "node:test";
import { createResponseAttribution } from "../src/routing/response-attribution.js";
import { hash } from "./response-attribution.fixtures.js";

// Late completion of a cancelled transport must not rewrite finalized request state.
test("closed attribution ignores late candidate attempts and responses", () => {
  const preferred = { name: "openai" as const, model: "openai-model" };
  const late = { name: "gemini" as const, model: "gemini-model" };
  const attribution = createResponseAttribution("auto", preferred);

  attribution.observer.attempt(preferred);
  attribution.close();
  attribution.observer.attempt(late);
  attribution.observer.response(late, "late-model");

  assert.deepEqual(attribution.snapshot(), {
    requestedModelHash: hash("auto"),
    preferredProvider: "openai",
    preferredModelHash: hash("openai-model"),
    routeAttempts: 1,
    fallbackAttempted: false,
  });
});
