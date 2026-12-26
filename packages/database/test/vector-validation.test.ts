import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import type { PrismaClient } from "../src/generated/prisma/client.js";
import { createVectorStore } from "../src/vectors/vector.store.js";
import { VectorStoreError } from "../src/vectors/vector.types.js";
import {
  vectorKey,
  vectorLiteral,
  vectorPut,
  vectorSearch,
} from "../src/vectors/vector.validation.js";

const vector = () => [3, 4, ...Array<number>(766).fill(0)];

const scope = () => ({
  teamId: randomUUID(),
  profileId: `embedding-v1-${"a".repeat(64)}`,
  candidateId: randomUUID(),
});

const invalid = (error: unknown) =>
  error instanceof VectorStoreError && error.code === "invalid_vector_input";

test("canonical vectors are normalized/float32 encoded without mutating caller input", () => {
  const input = vector();
  const before = [...input];
  const encoded = JSON.parse(vectorLiteral(input)) as number[];

  assert.equal(encoded.length, 768);
  assert.ok(Math.abs(encoded[0]! - 0.6) < 1e-7);
  assert.ok(Math.abs(encoded[1]! - 0.8) < 1e-7);
  assert.deepEqual(input, before);
  assert.equal(
    vectorLiteral(input),
    vectorLiteral(input.map((value) => value * 10)),
  );
});

test("finite extreme directions cannot overflow or underflow to a zero vector", () => {
  for (const value of [Number.MIN_VALUE, Number.MAX_VALUE]) {
    const encoded = JSON.parse(
      vectorLiteral(Array<number>(768).fill(value)),
    ) as number[];

    assert.ok(encoded.every(Number.isFinite));
    assert.ok(Math.abs(Math.hypot(...encoded) - 1) < 1e-6);
  }
});

test("wrong dimension, nonnumeric/nonfinite, sparse and zero vectors fail validation", () => {
  for (const value of [
    [],
    Array(767).fill(1),
    Array(769).fill(1),
    Array(768).fill(0),
    Array(768),
    [...vector().slice(1), "1"],
    [...vector().slice(1), NaN],
    [...vector().slice(1), Infinity],
    null,
  ])
    assert.throws(() => vectorLiteral(value as number[]), invalid);
});

test("scopes are required, strict and canonical; profile formats reject injection and trailing newlines", () => {
  const key = scope();

  assert.equal(
    vectorKey({ ...key, teamId: key.teamId.toUpperCase() }).teamId,
    key.teamId,
  );
  assert.equal(
    vectorSearch({
      teamId: key.teamId,
      profileId: key.profileId,
      vector: vector(),
    }).limit,
    5,
  );
  assert.equal(
    vectorPut({ ...key, vector: vector() }).literal,
    vectorLiteral(vector()),
  );

  for (const value of [
    { ...key, profileId: undefined },
    { ...key, profileId: key.profileId + "\n" },
    { ...key, profileId: "'; DROP TABLE teams; --" },
    { ...key, teamId: "invalid" },
    { ...key, candidateId: key.candidateId + "\n" },
    { ...key, unexpected: "field" },
  ])
    assert.throws(() => vectorKey(value), invalid);

  for (const limit of [0, 21, -1, 1.5, NaN, "5", null])
    assert.throws(
      () =>
        vectorSearch({
          teamId: key.teamId,
          profileId: key.profileId,
          vector: vector(),
          limit,
        }),
      invalid,
    );
});

test("all public vector operations reject malformed scope before touching storage", async () => {
  let transactions = 0;
  const db = {
    $transaction: async () => {
      transactions += 1;
      throw new Error("Unexpected database call");
    },
  } as unknown as PrismaClient;
  const store = createVectorStore(db);
  const key = { ...scope(), profileId: "unscoped" };

  await assert.rejects(store.put({ ...key, vector: vector() }), invalid);
  await assert.rejects(
    store.search({
      teamId: key.teamId,
      profileId: key.profileId,
      vector: vector(),
    }),
    invalid,
  );
  await assert.rejects(store.remove(key), invalid);
  assert.equal(transactions, 0);
});

test("storage failures cannot leak connection details, SQL or vector diagnostics", async () => {
  const db = {
    $transaction: async () => {
      throw new Error(
        "postgresql://private:secret@host/database vector=[private]",
      );
    },
  } as unknown as PrismaClient;
  const store = createVectorStore(db);
  const key = scope();
  const unavailable = (error: unknown) => {
    assert.ok(error instanceof VectorStoreError);
    assert.equal(error.code, "vector_store_unavailable");
    assert.doesNotMatch(
      String(error) + JSON.stringify(error),
      /postgresql|private|secret/,
    );

    return true;
  };

  await assert.rejects(store.put({ ...key, vector: vector() }), unavailable);
  await assert.rejects(
    store.search({
      teamId: key.teamId,
      profileId: key.profileId,
      vector: vector(),
    }),
    unavailable,
  );
  await assert.rejects(store.remove(key), unavailable);
});
