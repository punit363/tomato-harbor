import OpenAI, { type ClientOptions } from "openai";
import { z } from "zod";
import { completionSchema, type AgentGateway } from "./agent-protocol.js";

const asRequestId = (value: unknown) => z.uuid().safeParse(value).data;

export const createAgentGateway = (
  {
    origin,
    teamKey,
    model = "auto",
    allowComposeGateway = false,
  }: {
    origin: string;
    teamKey: string;
    model?: string;
    allowComposeGateway?: boolean;
  },
  transport: NonNullable<ClientOptions["fetch"]> = fetch,
): AgentGateway => {
  const url = new URL(origin);
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  const compose = allowComposeGateway && url.origin === "http://gateway:4000";

  if (
    !(
      url.protocol === "https:" ||
      (local && url.protocol === "http:") ||
      compose
    ) ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  ) {
    throw new Error(
      "Refund agent requires a bare HTTPS gateway origin or a loopback HTTP origin",
    );
  }

  if (!/^tm_[A-Za-z0-9_-]{43}$/.test(teamKey)) {
    throw new Error("Refund agent requires a gateway team key");
  }

  const client = new OpenAI({
    apiKey: teamKey,
    baseURL: new URL("/v1", url).toString(),
    organization: null,
    project: null,
    defaultHeaders: { "openai-organization": null, "openai-project": null },
    logLevel: "off",
    maxRetries: 0,
    timeout: 35_000,
    fetch: (target, options) =>
      transport(target, { ...options, redirect: "error" }),
  });

  return async ({ messages, tools, sessionId, signal }) => {
    try {
      const { data, response } = await client.chat.completions
        .create(
          {
            model,
            messages,
            stream: false,
            max_completion_tokens: 512,
            ...(tools.length
              ? { tools, tool_choice: "auto", parallel_tool_calls: false }
              : {}),
          },
          {
            headers: {
              "x-tomato-session-id": sessionId,
              "cache-control": "no-store",
            },
            signal,
          },
        )
        .withResponse();

      const requestId = asRequestId(response.headers.get("x-request-id"));
      const parsed = completionSchema.safeParse(data);

      if (!parsed.success)
        return { ok: false, code: "invalid_response", requestId };

      return { ok: true, turn: parsed.data.choices[0], requestId };
    } catch (error) {
      const requestId =
        error instanceof OpenAI.APIError
          ? asRequestId(error.requestID)
          : undefined;

      return { ok: false, code: "gateway_error", requestId };
    }
  };
};
