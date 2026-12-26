import { safeSchemaFeedback } from "./repair-feedback.js";
import { parentPort, workerData } from "node:worker_threads";
import { Ajv } from "ajv";
import { inspectJsonSource } from "../pii/inspect-json-source.js";
import type { SchemaJob } from "./schema-job.js";

const job = workerData as SchemaJob;

const bounded = (value: unknown) => {
  const queue = [{ value, depth: 0 }];
  let nodes = 0;

  while (queue.length) {
    const item = queue.pop()!;

    nodes += 1;

    if (nodes > 2048 || item.depth > 32) throw new Error("Limit");

    if (item.value && typeof item.value === "object")
      for (const child of Object.values(item.value))
        queue.push({ value: child, depth: item.depth + 1 });
  }
};

const run = (): unknown => {
  let validate;

  try {
    const schema = JSON.parse(job.schema);

    bounded(schema);

    // No loader, plugins or shared schema registry: compilation performs no network I/O.
    const ajv = new Ajv({
      strict: true,
      strictTypes: false,
      strictTuples: false,
      strictRequired: false,
      allowUnionTypes: true,
      allErrors: false,
      coerceTypes: false,
      useDefaults: false,
      removeAdditional: false,
      ownProperties: true,
      logger: false,
      inlineRefs: false,
      loopRequired: 32,
      loopEnum: 32,
      code: { optimize: false },
    });

    validate = ajv.compile(schema);

    if ("$async" in validate && validate.$async) return "invalid_schema";
  } catch {
    return "invalid_schema";
  }

  if (job.content === undefined) return "ok";

  let data: unknown;

  try {
    data = JSON.parse(job.content);
  } catch {
    return "invalid_json";
  }

  try {
    let nodes = 0;

    inspectJsonSource(job.content, (depth) => {
      nodes += 1;

      if (depth > 32 || nodes > 10000) throw new Error("Limit");
    });

    return validate(data)
      ? "ok"
      : {
          outcome: "schema_mismatch",
          keyword: safeSchemaFeedback(validate.errors?.[0]?.keyword),
        };
  } catch {
    return "invalid_output";
  }
};

parentPort?.postMessage(run());
