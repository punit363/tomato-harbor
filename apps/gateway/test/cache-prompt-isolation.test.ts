import assert from "node:assert/strict";
import { test } from "node:test";
import { publicFaqInstructions } from "../src/cache/cache-prompt.js";
import { exactFixture, memoryExactCache } from "./exact-cache.fixtures.js";
import {
  semanticFixture,
  fakeSemantic,
  paraphrase,
} from "./semantic-cache.fixtures.js";
import { fakeProvider, completion } from "./chat.fixtures.js";
import { prompted, promptHeaders } from "./cache-prompt.fixtures.js";

test("compatible prompt context supports exact/semantic reuse without changing provider instructions", async (t) => {
  let calls = 0;
  const payload = prompted();
  const f = semanticFixture({
    providers: [
      fakeProvider({
        complete: async (input) => {
          calls += 1;
          assert.deepEqual(input.messages, payload.messages);

          return completion;
        },
      }),
    ],
  });

  t.after(() => f.client.close());

  assert.equal(
    (await f.ask(payload, promptHeaders)).headers["x-tomato-cache"],
    "MISS",
  );
  assert.equal(
    (await f.ask(payload, promptHeaders)).headers["x-tomato-cache"],
    "HIT",
  );

  const semantic = await f.ask(
    prompted(paraphrase.messages[0]!.content),
    promptHeaders,
  );

  assert.equal(semantic.headers["x-tomato-cache"], "SEMANTIC_HIT");
  assert.equal(calls, 1);
  assert.equal(f.semantic.embedded.length, 2);
  assert.equal(f.semantic.writes.length, 1);
});

test("prompt ID/version, actual instruction content and instruction role isolate both cache identities", async (t) => {
  let calls = 0;
  const f = semanticFixture({
    providers: [
      fakeProvider({
        complete: async () => {
          calls += 1;

          return {
            ...completion,
            choices: [
              {
                ...completion.choices[0]!,
                message: {
                  role: "assistant",
                  content: `Answer variant ${calls}`,
                  refusal: null,
                },
              },
            ],
          };
        },
      }),
    ],
  });
  const variants = [
    { payload: prompted(), headers: promptHeaders },
    {
      payload: prompted(undefined, publicFaqInstructions[1]),
      headers: promptHeaders,
    },
    {
      payload: prompted(undefined, publicFaqInstructions[1]),
      headers: { ...promptHeaders, "x-tomato-prompt-version": "2" },
    },
    {
      payload: prompted(undefined, publicFaqInstructions[1]),
      headers: {
        ...promptHeaders,
        "x-tomato-prompt-id": "other-public-support",
      },
    },
    {
      payload: prompted(undefined, publicFaqInstructions[1], "developer"),
      headers: promptHeaders,
    },
  ];

  t.after(() => f.client.close());

  for (const [index, variant] of variants.entries()) {
    const response = await f.ask(variant.payload, variant.headers);

    assert.equal(response.headers["x-tomato-cache"], "MISS");
    assert.equal(response.headers["x-tomato-semantic-cache"], "MISS");
    assert.equal(
      response.json().choices[0].message.content,
      `Answer variant ${index + 1}`,
    );
  }

  assert.equal(
    new Set(f.semantic.queries.map((query) => query.contextHash)).size,
    variants.length,
  );

  for (const [index, variant] of variants.entries()) {
    const response = await f.ask(variant.payload, variant.headers);

    assert.equal(response.headers["x-tomato-cache"], "HIT");
    assert.equal(
      response.json().choices[0].message.content,
      `Answer variant ${index + 1}`,
    );
  }

  assert.equal(calls, variants.length);
});

test("authenticated team scope defeats spoofed team headers while compatible keys in one team share public answers", async (t) => {
  const cache = memoryExactCache();
  const semantic = fakeSemantic();
  let calls = 0;
  const providers = [
    fakeProvider({
      complete: async () => {
        calls += 1;

        return completion;
      },
    }),
  ];
  const first = exactFixture({ providers, cache: cache.store, semantic });
  const second = exactFixture({
    providers,
    cache: cache.store,
    semantic,
    teamId: "12345678-1234-4234-8234-123456789abc",
  });
  const sameTeam = exactFixture({ providers, cache: cache.store, semantic });

  t.after(() =>
    Promise.all([
      first.client.close(),
      second.client.close(),
      sameTeam.client.close(),
    ]),
  );

  assert.equal(
    (await first.ask(prompted(), promptHeaders)).headers["x-tomato-cache"],
    "MISS",
  );
  assert.equal(
    (
      await second.ask(prompted(), {
        ...promptHeaders,
        "x-tomato-team-id": "2adf1ca1-a123-4234-9123-12abcdef5678",
      })
    ).headers["x-tomato-cache"],
    "MISS",
  );
  assert.equal(
    (await sameTeam.ask(prompted(), promptHeaders)).headers["x-tomato-cache"],
    "HIT",
  );
  assert.equal(calls, 2);
  assert.notEqual(
    semantic.queries[0]?.contextHash,
    semantic.queries[1]?.contextHash,
  );

  first.store.authenticate = async () => undefined;

  assert.equal((await first.ask(prompted(), promptHeaders)).statusCode, 401);
});

test("version labels partition ordinary FAQ requests too, without enabling arbitrary system prompts", async (t) => {
  const f = semanticFixture();
  const plain = {
    model: "auto",
    messages: [{ role: "user", content: "How long does a refund take?" }],
  };

  t.after(() => f.client.close());

  assert.equal((await f.ask(plain)).headers["x-tomato-cache"], "MISS");
  assert.equal(
    (await f.ask(plain, promptHeaders)).headers["x-tomato-cache"],
    "MISS",
  );
  assert.equal(
    (await f.ask(plain, { ...promptHeaders, "x-tomato-prompt-version": "2" }))
      .headers["x-tomato-cache"],
    "MISS",
  );
  assert.equal(
    (
      await f.ask(
        prompted(undefined, "Use customer-private information"),
        promptHeaders,
      )
    ).headers["x-tomato-cache"],
    "BYPASS",
  );
});
