export const request = {
  messages: [{ role: "user" as const, content: "Check order" }],
};

export const completion = {
  id: "chat-test",
  object: "chat.completion",
  created: 1,
  model: "configured-model",
  choices: [
    {
      index: 0,
      message: {
        role: "assistant",
        content: null,
        tool_calls: [
          {
            id: "call-1",
            type: "function",
            function: { name: "get_order", arguments: '{"id":"193"}' },
          },
        ],
      },
      finish_reason: "tool_calls",
      logprobs: null,
    },
  ],
  usage: { prompt_tokens: 12, completion_tokens: 5, total_tokens: 17 },
};

export const chunk = {
  id: "chat-test",
  object: "chat.completion.chunk",
  created: 1,
  model: "configured-model",
  choices: [
    {
      index: 0,
      delta: { role: "assistant", content: "Hello" },
      finish_reason: null,
    },
  ],
};

export const sse = (events: unknown[]): Response =>
  new Response(
    events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("") +
      "data: [DONE]\n\n",
    { headers: { "content-type": "text/event-stream" } },
  );
