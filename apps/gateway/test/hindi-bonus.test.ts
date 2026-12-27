import assert from "node:assert/strict";
import { test } from "node:test";
import type { TraceEvent } from "@tomato/contracts";
import type { ChatRequest } from "../src/providers/provider.types.js";
import { chatFixture, completion, fakeProvider } from "./chat.fixtures.js";

test("Hindi and Hinglish identifiers are redacted before the provider, with counts only in the trace", async (t) => {
  const traces: TraceEvent[] = [];
  const requests: ChatRequest[] = [];
  const provider = fakeProvider({
    complete: async (request) => {
      requests.push(request);

      return completion;
    },
  });
  const fixture = chatFixture(
    [provider],
    false,
    undefined,
    undefined,
    60,
    undefined,
    undefined,
    { emit: (event) => traces.push(event) },
  );

  t.after(() => fixture.client.close());

  const content =
    "नमस्ते। Mobile +९१ ९८७६५ ४३२१०, आधार १२३४ ५६७८ ९०१२, PAN ABCDE१२३४F, email demo@example.com। ऑर्डर १९३ की राशि ₹४९९ है।";
  const expected =
    "नमस्ते। Mobile [PHONE], आधार [AADHAAR], PAN [PAN], email [EMAIL]। ऑर्डर १९३ की राशि ₹४९९ है।";
  const response = await fixture.client.request({
    method: "POST",
    url: "/v1/chat/completions",
    headers: fixture.headers,
    payload: { model: "auto", messages: [{ role: "user", content }] },
  });

  assert.equal(response.statusCode, 200);
  assert.equal(requests.length, 1);
  assert.equal(requests[0]?.messages[0]?.content, expected);
  assert.equal(
    traces.find((event) => event.kind === "request")?.piiStatus,
    "redacted",
  );
  assert.deepEqual(
    traces.find((event) => event.kind === "request")?.redactions,
    {
      phone: 1,
      aadhaar: 1,
      pan: 1,
      email: 1,
    },
  );
  assert.doesNotMatch(
    JSON.stringify(traces),
    /९८७६५|१२३४ ५६७८|ABCDE|demo@example.com|ऑर्डर/,
  );
});
