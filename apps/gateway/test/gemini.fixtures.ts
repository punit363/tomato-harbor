export const geminiOptions = {
  apiKey: "synthetic-gemini-key",
  model: "configured-gemini-model",
};

export const geminiRequest = {
  messages: [{ role: "user" as const, content: "Check my order" }],
};

export const signatureMetadata = {
  google: { thought_signature: "synthetic-opaque-signature" },
};

export const geminiToolCall = {
  id: "gemini-call-1",
  type: "function" as const,
  function: { name: "get_order", arguments: '{"id":"193"}' },
  extra_content: signatureMetadata,
};

export const geminiUsage = {
  prompt_tokens: 12,
  completion_tokens: 8,
  total_tokens: 20,
  prompt_tokens_details: { cached_tokens: 3 },
  completion_tokens_details: { reasoning_tokens: 4 },
};

export const geminiCompletion = {
  id: "gemini-completion-1",
  object: "chat.completion",
  created: 1,
  model: geminiOptions.model,
  choices: [
    {
      index: 0,
      finish_reason: "tool_calls",
      logprobs: null,
      message: {
        role: "assistant",
        content: null,
        tool_calls: [geminiToolCall],
      },
    },
  ],
  usage: geminiUsage,
};

export const geminiChunk = {
  id: "gemini-stream-1",
  object: "chat.completion.chunk",
  created: 1,
  model: geminiOptions.model,
  choices: [{ index: 0, delta: { content: "Hello" }, finish_reason: null }],
};

export const geminiSSE = (events: unknown[]): Response => {
  const data =
    events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("") +
    "data: [DONE]\n\n";
  const bytes = new TextEncoder().encode(data);
  const body = new ReadableStream<Uint8Array>({
    start: (controller) => {
      // Exercise SDK parsing across arbitrary network boundaries.
      for (let offset = 0; offset < bytes.length; offset += 17) {
        controller.enqueue(bytes.slice(offset, offset + 17));
      }

      controller.close();
    },
  });

  return new Response(body, {
    headers: { "content-type": "text/event-stream" },
  });
};
