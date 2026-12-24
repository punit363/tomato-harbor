import { z } from "zod";

const textPart = z.looseObject({ type: z.literal("text"), text: z.string() });
const instructionContent = z.union([z.string(), z.array(textPart).min(1)]);
const toolCall = z.looseObject({
  id: z.string().min(1),
  type: z.literal("function"),
  function: z.looseObject({ name: z.string().min(1), arguments: z.string() }),
});

// Keep opaque provider extensions, including Gemini tool signature metadata.
export const chatMessageSchema = z.discriminatedUnion("role", [
  z.looseObject({
    role: z.literal("system"),
    content: instructionContent,
    name: z.string().optional(),
  }),
  z.looseObject({
    role: z.literal("developer"),
    content: instructionContent,
    name: z.string().optional(),
  }),
  z.looseObject({
    role: z.literal("user"),
    content: z.union([
      z.string(),
      z
        .array(
          z.union([
            textPart,
            z.looseObject({
              type: z.literal("image_url"),
              image_url: z.looseObject({
                url: z.string().min(1),
                detail: z.enum(["auto", "low", "high"]).optional(),
              }),
            }),
          ]),
        )
        .min(1),
    ]),
    name: z.string().optional(),
  }),
  z
    .looseObject({
      role: z.literal("assistant"),
      content: instructionContent.nullable().optional(),
      tool_calls: z.array(toolCall).min(1).optional(),
      refusal: z.string().nullable().optional(),
      name: z.string().optional(),
    })
    .refine(
      (message) =>
        message.content != null ||
        !!message.tool_calls?.length ||
        !!message.refusal,
    ),
  z.looseObject({
    role: z.literal("tool"),
    content: instructionContent,
    tool_call_id: z.string().min(1),
  }),
]);
