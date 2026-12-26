import type { EmbeddingResult } from "../src/embeddings/embedding-profile.js";
import { readConfig } from "../src/config.js";
import { createConfiguredEmbeddings } from "../src/embeddings/configured-embeddings.js";
import { EmbeddingError } from "../src/embeddings/embedding-error.js";

if (!process.argv.includes("--live")) {
  console.error(
    "Add --live to authorize the bounded Gemini embedding smoke test.",
  );
  process.exit(2);
}

try {
  const service = createConfiguredEmbeddings(
    readConfig({
      GEMINI_API_KEY: process.env.GEMINI_API_KEY,
      GEMINI_EMBEDDING_MODEL: process.env.GEMINI_EMBEDDING_MODEL,
    }),
  );

  if (!service) throw new EmbeddingError("embedding_not_configured");

  const inputs = [
    "How long does a refund take?",
    "When should I receive my refund?",
    "How do I bake a chocolate cake?",
    "मुझे रिफंड कितने दिनों में मिलेगा?",
  ];
  const results: EmbeddingResult[] = [];

  for (const input of inputs) results.push(await service.embed(input));

  const first = results[0]!;
  const similarity = (index: number) =>
    first.vector.reduce(
      (sum, value, coordinate) =>
        sum + value * results[index]!.vector[coordinate]!,
      0,
    );
  const scores = {
    paraphrase: similarity(1),
    unrelated: similarity(2),
    hindi: similarity(3),
  };

  if (scores.paraphrase <= scores.unrelated)
    throw new EmbeddingError("embedding_invalid_response");

  let oversizedRejected = false;

  try {
    await service.embed("refund ".repeat(2300));
  } catch (error) {
    if (
      !(error instanceof EmbeddingError) ||
      error.code !== "embedding_input_too_long"
    )
      throw error;

    oversizedRejected = true;
  }

  if (!oversizedRejected)
    throw new EmbeddingError("embedding_invalid_response");

  console.log(
    JSON.stringify(
      {
        observedAt: new Date().toISOString(),
        profile: service.profile,
        requests: results.length,
        countedInputTokens: results.map((result) => result.countedInputTokens),
        dimensions: results.map((result) => result.vector.length),
        norms: results.map((result) => Math.hypot(...result.vector)),
        durationMs: results.map((result) => Math.round(result.durationMs)),
        cosineSimilarity: scores,
        oversizedRejected,
        note: "Synthetic smoke only; similarity is not proof of safe answer reuse. No billing tier was changed.",
      },
      null,
      2,
    ),
  );
} catch (error) {
  console.error(
    JSON.stringify({
      status: "failed",
      code:
        error instanceof EmbeddingError ? error.code : "verification_failed",
    }),
  );
  process.exit(1);
}
