import { z } from "zod";

export const normalizeTopicText = (value: string) =>
  value
    .normalize("NFKC")
    .toLowerCase()
    .normalize("NFKC")
    .replace(/\s+/gu, " ")
    .trim();

const phrase = z
  .string()
  .max(160)
  .transform(normalizeTopicText)
  .pipe(z.string().min(1).max(160));
const topic = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/),
  phrases: z
    .array(phrase)
    .min(1)
    .max(20)
    .refine((phrases) => new Set(phrases).size === phrases.length),
});

export const topicPolicySchema = z
  .strictObject({ schemaVersion: z.literal(1), topics: z.array(topic).max(20) })
  .refine(
    (policy) =>
      new Set(policy.topics.map((entry) => entry.id)).size ===
      policy.topics.length,
  )
  .refine(
    (policy) =>
      policy.topics.reduce((sum, entry) => sum + entry.phrases.length, 0) <=
      100,
  );

export type BlockedTopic = z.infer<typeof topic>;
export type TopicPolicy = z.infer<typeof topicPolicySchema>;
