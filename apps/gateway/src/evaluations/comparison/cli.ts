import { comparisonEnvironment } from "./environment.js";
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import { randomBytes } from "node:crypto";
import { prepareComparison } from "./plan.js";
import { comparisonHttp } from "./http.js";
import { openComparisonState } from "./state.js";
import { configureComparison, launchComparison } from "./workflow.js";

const main = async () => {
  const [command, configPath] = process.argv.slice(2);

  if (
    !["preflight", "write-env", "setup", "launch", "report"].includes(
      command ?? "",
    ) ||
    !configPath
  )
    throw new Error(
      "Use comparison <preflight|write-env|setup|launch|report> <config.json>",
    );

  const plan = await prepareComparison(
    JSON.parse(await readFile(configPath, "utf8")),
  );
  const directory = resolve(process.cwd(), "../../.comparison");

  if (command === "preflight") {
    console.info(JSON.stringify(plan.public, null, 2));

    return;
  }

  const receipt = await openComparisonState(directory);

  try {
    if (command === "write-env") {
      const admin =
        process.env.ADMIN_API_KEY?.trim() ||
        randomBytes(32).toString("base64url");
      const url = new URL(plan.config.origin);
      const env = {
        ADMIN_API_KEY: admin,
        GATEWAY_HOST: url.hostname,
        GATEWAY_PORT: url.port || (url.protocol === "https:" ? "443" : "80"),
        EVAL_GATEWAY_ORIGIN: url.origin,
        EVAL_CONCURRENCY: "1",
        EVAL_REQUEST_INTERVAL_MS: String(plan.config.requestIntervalMs),
        OPENAI_MODEL: plan.config.targets.find(
          (target) => target.provider === "openai",
        )!.model,
        GEMINI_MODEL: plan.config.targets.find(
          (target) => target.provider === "gemini",
        )!.model,
        PRICING_CONFIG_JSON: JSON.stringify(plan.config.pricing),
        BUDGET_MODEL_LIMITS_JSON: JSON.stringify(plan.config.modelLimits),
      };

      await writeFile(
        join(directory, "runtime.env"),
        comparisonEnvironment(env),
        { flag: "wx", mode: 0o600 },
      );
      console.info(
        "Wrote private runtime.env; load it after the existing root .env for gateway, worker and comparison commands. No services started.",
      );

      return;
    }

    const admin = process.env.ADMIN_API_KEY?.trim() ?? "";
    const http = comparisonHttp(plan.config.origin);

    if (command === "setup") {
      const state = await configureComparison(plan, receipt, http, admin);

      console.info(
        JSON.stringify({ phase: state.phase, teamId: state.teamId }),
      );
    } else if (command === "launch") {
      console.info(
        JSON.stringify(await launchComparison(plan, receipt, http, admin)),
      );
    } else {
      const state = await receipt.read();

      if (
        !state?.apiKey ||
        !state.runId ||
        state.configDigest !== plan.public.configDigest
      )
        throw new Error(
          "Comparison launch receipt is missing or belongs to another plan",
        );

      const deadline = Date.now() + 35 * 60_000;

      for (;;) {
        const status = z
          .object({
            status: z.enum([
              "queued",
              "running",
              "completed",
              "completed_with_errors",
              "failed",
            ]),
          })
          .parse(await http(`/v1/evaluations/${state.runId}`, state.apiKey));

        if (!["queued", "running"].includes(status.status)) break;

        if (Date.now() >= deadline)
          throw new Error(
            "Polling deadline reached; the saved run can be inspected later without relaunching",
          );

        console.info(
          JSON.stringify({ runId: state.runId, status: status.status }),
        );
        await sleep(10_000);
      }

      const report = await http(
        `/v1/evaluations/${state.runId}/report`,
        state.apiKey,
      );

      await writeFile(
        join(directory, "report.json"),
        JSON.stringify(
          { exportedAt: new Date().toISOString(), plan: plan.public, report },
          null,
          2,
        ) + "\n",
        { flag: "wx", mode: 0o600 },
      );
      console.info(
        "Saved report.json from the existing run. Inspect completeness, errors and cost coverage before claiming benchmark results.",
      );
    }
  } finally {
    await receipt.close();
  }
};

main().catch(() => {
  console.error(
    "Comparison command failed. Check configuration, service readiness and the private receipt; no raw diagnostics or credentials are printed.",
  );
  process.exitCode = 1;
});
