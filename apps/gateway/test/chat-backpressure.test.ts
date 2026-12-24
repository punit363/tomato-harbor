import assert from "node:assert/strict";
import { test } from "node:test";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { writeSSE } from "../src/streaming/chat-stream.js";

test("SSE write waits for drain when the response buffer is full", async () => {
  const socket = new Socket();
  const reply = new ServerResponse(new IncomingMessage(socket));
  const controller = new AbortController();
  let completed = false;

  reply.write = () => false;

  const pending = writeSSE(reply, { event: "fixture" }, controller.signal).then(
    () => {
      completed = true;
    },
  );

  await Promise.resolve();

  assert.equal(completed, false);
  assert.equal(reply.listenerCount("drain"), 1);

  reply.emit("drain");
  await pending;

  assert.equal(completed, true);
  assert.equal(reply.listenerCount("drain"), 0);
  socket.destroy();
});

test("cancelling a backpressured write releases the drain listener", async () => {
  const socket = new Socket();
  const reply = new ServerResponse(new IncomingMessage(socket));
  const controller = new AbortController();

  reply.write = () => false;

  const pending = writeSSE(reply, "fixture", controller.signal);

  controller.abort();

  await assert.rejects(pending, /Stream cancelled/);

  assert.equal(reply.listenerCount("drain"), 0);
  socket.destroy();
});
