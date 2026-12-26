import type { Response } from "express";
import type { ServerResponse } from "node:http";
import type { ChatCompletionChunk } from "openai/resources/chat/completions";

const waitForDrain = (
  reply: ServerResponse,
  signal: AbortSignal,
): Promise<void> =>
  new Promise((resolve, reject) => {
    const cleanup = () => {
      reply.off("drain", drained);
      signal.removeEventListener("abort", aborted);
    };

    const drained = () => {
      cleanup();
      resolve();
    };

    const aborted = () => {
      cleanup();
      reject(new Error("Stream cancelled"));
    };

    reply.once("drain", drained);
    signal.addEventListener("abort", aborted, { once: true });

    if (signal.aborted) {
      aborted();
    }
  });

export const writeSSE = async (
  reply: ServerResponse,
  data: unknown,
  signal: AbortSignal,
): Promise<void> => {
  signal.throwIfAborted();

  if (
    !reply.write(
      `data: ${typeof data === "string" ? data : JSON.stringify(data)}\n\n`,
    )
  ) {
    await waitForDrain(reply, signal);
  }
};

const startSSE = (reply: Response, beforeStart?: () => void) => {
  if (reply.headersSent) {
    return;
  }

  beforeStart?.();
  reply.status(200);
  reply.set({
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-store",
    "x-accel-buffering": "no",
  });
};

export const streamChat = async (
  reply: Response,
  source: AsyncIterable<ChatCompletionChunk>,
  signal: AbortSignal,
  includeUsage: boolean,
  beforeStart?: () => void,
): Promise<void> => {
  let received = false;

  for await (const chunk of source) {
    signal.throwIfAborted();
    received = true;

    if (!includeUsage && chunk.choices.length === 0) {
      continue;
    }

    const event = includeUsage ? chunk : { ...chunk, usage: null };

    // Delay SSE headers until there is an event to send to this client.
    startSSE(reply, beforeStart);
    await writeSSE(reply, event, signal);
  }

  if (!received) {
    throw new Error("Empty provider stream");
  }

  startSSE(reply, beforeStart);
  await writeSSE(reply, "[DONE]", signal);
  reply.end();
};
