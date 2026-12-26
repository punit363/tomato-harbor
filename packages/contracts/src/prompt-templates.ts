import { z } from "zod";

export const promptNameSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z][a-z0-9_-]*$/)
  .refine((name) => name.trim() === name);
export const promptTemplateInputSchema = z.strictObject({
  name: promptNameSchema,
  template: z.string().min(1).max(16384),
});
export const promptVariablesSchema = z.record(
  z.string().regex(/^[a-z][a-z0-9_]{0,63}$/),
  z.string().max(16384),
);

const forbidden = new Set(["__proto__", "prototype", "constructor"]);

export class PromptTemplateError extends Error {
  constructor(
    readonly code:
      | "invalid_prompt_template"
      | "invalid_prompt_variables"
      | "prompt_output_limit",
  ) {
    super(code);
    this.name = "PromptTemplateError";
  }
}

export const compilePrompt = (template: string) => {
  if (
    typeof template !== "string" ||
    !template.trim() ||
    /{{{|}}}/.test(template) ||
    new TextEncoder().encode(template).length > 16384
  )
    throw new PromptTemplateError("invalid_prompt_template");

  const parts: { literal: string; variable?: string }[] = [];
  const variables = new Set<string>();
  const pattern = /{{([a-z][a-z0-9_]{0,63})}}/g;
  let end = 0;

  for (const match of template.matchAll(pattern)) {
    const literal = template.slice(end, match.index);
    const variable = match[1]!;

    if (/{{|}}/.test(literal) || forbidden.has(variable))
      throw new PromptTemplateError("invalid_prompt_template");

    parts.push({ literal, variable });
    variables.add(variable);
    end = match.index + match[0].length;
  }

  const tail = template.slice(end);

  if (/{{|}}/.test(tail) || variables.size > 32)
    throw new PromptTemplateError("invalid_prompt_template");

  parts.push({ literal: tail });

  return { parts, variables: [...variables].sort() };
};

export const renderPrompt = (template: string, values: unknown) => {
  const compiled = compilePrompt(template);
  const parsed = promptVariablesSchema.safeParse(values);

  if (
    !parsed.success ||
    Object.keys(parsed.data).length !== compiled.variables.length ||
    compiled.variables.some((name) => !Object.hasOwn(parsed.data, name)) ||
    Object.keys(parsed.data).some((name) => forbidden.has(name))
  )
    throw new PromptTemplateError("invalid_prompt_variables");

  let rendered = "";

  for (const part of compiled.parts) {
    rendered +=
      part.literal + (part.variable ? parsed.data[part.variable]! : "");

    if (new TextEncoder().encode(rendered).length > 65536)
      throw new PromptTemplateError("prompt_output_limit");
  }

  return { rendered, variables: compiled.variables };
};

export const promptVersionSchema = z.number().int().min(1).max(2147483647);
export const promptVersionPathSchema = z
  .string()
  .regex(/^[1-9][0-9]{0,9}$/)
  .refine((value) => value.trim() === value)
  .transform(Number)
  .pipe(promptVersionSchema);
export const promptVersionInputSchema = z.strictObject({
  expectedLatestVersion: promptVersionSchema.max(2147483646),
  template: z.string().min(1).max(16384),
});

export const promptPromotionInputSchema = z.strictObject({
  version: promptVersionSchema,
  expectedRevision: promptVersionSchema.max(2147483646),
});
