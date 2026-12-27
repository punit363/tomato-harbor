import { createHash } from "node:crypto";
import { z } from "zod";
import {
  evaluationVariables,
  evaluationOutputJsonSchema,
  evaluationPredictionSchema,
  evaluationResultSchema,
  renderPrompt,
  type EvaluationCase,
  type EvaluationResult,
  type EvaluationTarget,
} from "@tomato/contracts";

const readBody = async (response: Response) => {
  const reader = response.body?.getReader();

  if (!reader) throw new Error("Missing completion");

  let bytes = 0;
  const chunks: Uint8Array[] = [];

  try {
    for (;;) {
      const next = await reader.read();

      if (next.done) break;

      bytes += next.value.byteLength;

      if (bytes > 65536) throw new Error("Completion too large");

      chunks.push(next.value);
    }

    const value = new Uint8Array(bytes);
    let offset = 0;

    for (const chunk of chunks) {
      value.set(chunk, offset);
      offset += chunk.byteLength;
    }

    return JSON.parse(new TextDecoder().decode(value)) as unknown;
  } finally {
    await reader.cancel().catch(() => undefined);
  }
};

const accounting = (response: Response) => {
  const status = response.headers.get("x-tomato-eval-cost-status");
  const cost = response.headers.get("x-tomato-eval-cost-nanorupees");
  const valid = evaluationResultSchema.shape.costNanorupees.safeParse(cost);
  const known = status === "confirmed" && valid.success && valid.data !== null;
  const version = z
    .string()
    .min(1)
    .max(128)
    .safeParse(response.headers.get("x-tomato-eval-pricing-version"));
  const requestId = z.uuid().safeParse(response.headers.get("x-request-id"));

  return {
    costStatus: known
      ? ("confirmed" as const)
      : status === "uncertain"
        ? ("uncertain" as const)
        : ("unknown" as const),
    costNanorupees: known ? valid.data! : null,
    pricingVersion: version.success ? version.data : null,
    requestId: requestId.success ? requestId.data : null,
  };
};

const completion = z.looseObject({
  choices: z
    .array(
      z.looseObject({
        finish_reason: z.literal("stop"),
        message: z.looseObject({ content: z.string().min(1).max(16384) }),
      }),
    )
    .length(1),
  usage: z
    .looseObject({
      prompt_tokens: z.number(),
      completion_tokens: z.number(),
      total_tokens: z.number(),
    })
    .optional(),
});

export const executeEvaluationCase = async (
  input: {
    origin: string;
    apiKey: string;
    template: string;
    entry: EvaluationCase;
    policy: string;
    target: EvaluationTarget;
    maxOutputTokens: number;
    signal: AbortSignal;
  },

  transport: (input: URL, init: RequestInit) => Promise<Response> = fetch,
): Promise<EvaluationResult> => {
  const start = performance.now();
  let submitted = false;
  let fields: Pick<
    EvaluationResult,
    "requestId" | "costStatus" | "costNanorupees" | "pricingVersion"
  > = {
    requestId: null,
    costStatus: "unknown",
    costNanorupees: null,
    pricingVersion: null,
  };
  const result = (
    status: EvaluationResult["status"],
    errorCode: EvaluationResult["errorCode"],
    prediction: EvaluationResult["prediction"] = null,
    usage: EvaluationResult["usage"] = null,
  ) =>
    evaluationResultSchema.parse({
      ...fields,
      status,
      errorCode,
      prediction,
      usage,
      durationMs: Math.min(3_600_000, Math.round(performance.now() - start)),
    });

  try {
    const rendered = renderPrompt(
      input.template,
      evaluationVariables(input.entry, input.policy),
    );
    submitted = true;

    const response = await transport(
      new URL("/v1/chat/completions", input.origin),
      {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.any([input.signal, AbortSignal.timeout(75_000)]),
        headers: {
          authorization: `Bearer ${input.apiKey}`,
          "content-type": "application/json",
          "cache-control": "no-store",
          "x-tomato-eval": "pinned",
          "x-tomato-eval-provider": input.target.provider,
        },
        body: JSON.stringify({
          model: input.target.model,
          stream: false,
          max_completion_tokens: input.maxOutputTokens,
          ...(input.target.provider === "gemini" &&
          input.target.model === "gemini-3.1-flash-lite"
            ? { reasoning_effort: "minimal" }
            : {}),
          messages: [
            { role: "system", content: rendered.rendered },
            {
              role: "user",
              content:
                "Evaluate the synthetic refund case above and return the JSON decision.",
            },
          ],
          response_format: {
            type: "json_schema",
            json_schema: {
              name: "refund_evaluation_v1",
              strict: true,
              schema: evaluationOutputJsonSchema,
            },
          },
        }),
      },
    );

    fields = accounting(response);

    if (!response.ok) {
      await response.body?.cancel();

      return result("failed", "gateway_rejected");
    }

    if (
      response.headers.get("x-tomato-provider") !== input.target.provider ||
      response.headers.get("x-tomato-model-hash") !==
        createHash("sha256").update(input.target.model).digest("hex") ||
      response.headers.get("x-tomato-fallback") !== "false" ||
      response.headers.get("x-tomato-cache") !== "BYPASS"
    ) {
      await response.body?.cancel();

      return result("failed", "configuration_mismatch");
    }

    const parsed = completion.safeParse(await readBody(response));

    if (!parsed.success) return result("failed", "invalid_response");

    const prediction = evaluationPredictionSchema.safeParse(
      JSON.parse(parsed.data.choices[0]!.message.content),
    );
    const usage = parsed.data.usage
      ? evaluationResultSchema.shape.usage.safeParse({
          prompt_tokens: parsed.data.usage.prompt_tokens,
          completion_tokens: parsed.data.usage.completion_tokens,
          total_tokens: parsed.data.usage.total_tokens,
        })
      : undefined;

    if (!prediction.success) return result("failed", "invalid_response");

    return result(
      "succeeded",
      null,
      prediction.data,
      usage?.success ? usage.data : null,
    );
  } catch {
    if (!submitted) {
      fields = { ...fields, costStatus: "confirmed", costNanorupees: "0" };

      return result("failed", "configuration_mismatch");
    }

    return result(
      fields.requestId ? "failed" : "uncertain",
      fields.requestId ? "invalid_response" : "network_unknown",
    );
  }
};
