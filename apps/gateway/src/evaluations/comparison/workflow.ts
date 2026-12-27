import { randomUUID } from "node:crypto";
import { z } from "zod";
import { comparisonPrompts, type ComparisonPlan } from "./plan.js";
import type { ComparisonState } from "./state.js";
import type { comparisonHttp } from "./http.js";
import { decimalUnits } from "../../pricing/decimal.js";
import { routingConfigurationSchema } from "@tomato/contracts";

export interface ComparisonReceipt {
  read: () => Promise<ComparisonState | undefined>;
  write: (state: ComparisonState) => Promise<void>;
}

export const configureComparison = async (
  plan: ComparisonPlan,
  receipt: ComparisonReceipt,
  http: ReturnType<typeof comparisonHttp>,
  admin: string,
) => {
  if (admin.length < 32)
    throw new Error(
      "Comparison setup requires the gateway administrator credential",
    );

  const pricing = z
    .object({ version: z.string() })
    .parse(await http("/api/admin/pricing", admin));

  if (pricing.version !== plan.catalog.version)
    throw new Error(
      "Gateway pricing does not match the reviewed comparison plan",
    );

  let state = await receipt.read();

  if (state && state.configDigest !== plan.public.configDigest)
    throw new Error("Comparison receipt belongs to another plan");

  state ??= {
    configDigest: plan.public.configDigest,
    idempotencyKey: randomUUID(),
    phase: "new",
  };

  if (["ready", "launched"].includes(state.phase)) return state;

  if (state.phase === "creating_team")
    throw new Error(
      "Team creation was interrupted; reconcile the previous request instead of creating another team",
    );

  if (!state.teamId) {
    state.phase = "creating_team";
    await receipt.write(state);

    const team = z
      .object({
        teamId: z.uuid(),
        api_key: z.string().regex(/^tm_[A-Za-z0-9_-]{43}$/),
      })
      .parse(
        await http("/api/admin/teams", admin, "POST", {
          name: `Refund comparison ${state.idempotencyKey}`,
          rpm: 30,
        }),
      );

    state = {
      ...state,
      phase: "configuring",
      teamId: team.teamId,
      apiKey: team.api_key,
    };
    await receipt.write(state);
  }

  if (!state.teamId || !state.apiKey)
    throw new Error("Comparison receipt lacks dedicated team credentials");

  const base = `/api/admin/teams/${state.teamId}`;

  await http(`${base}/budget`, admin, "PUT", {
    token_limit: null,
    budget_inr: plan.config.budgetInr,
  });

  const desired = routingConfigurationSchema.parse({
    schemaVersion: 1,
    defaultPolicy: { strategy: "priority", candidates: plan.config.targets },
    routes: [],
  });
  const routing = z
    .object({
      revision: z.number(),
      config: routingConfigurationSchema.nullable(),
    })
    .parse(await http(`${base}/routing`, admin));

  if (routing.config === null) {
    await http(`${base}/routing`, admin, "PUT", {
      expectedRevision: routing.revision,
      config: desired,
    });
  } else if (JSON.stringify(routing.config) !== JSON.stringify(desired)) {
    throw new Error(
      "Dedicated comparison routing changed; refusing to overwrite it",
    );
  }

  await http(`${base}/prompts`, admin, "POST", {
    name: "refund-comparison",
    template: comparisonPrompts[0],
  });

  const versions = z
    .object({ items: z.array(z.object({ version: z.number() })) })
    .parse(await http(`${base}/prompts/refund-comparison/versions`, admin));

  if (!versions.items.some((item) => item.version === 2)) {
    await http(`${base}/prompts/refund-comparison/versions`, admin, "POST", {
      expectedLatestVersion: 1,
      template: comparisonPrompts[1],
    });
  }

  for (const version of [1, 2]) {
    const source = z
      .object({ template: z.string() })
      .parse(
        await http(
          `${base}/prompts/refund-comparison/versions/${version}`,
          admin,
        ),
      );

    if (source.template !== comparisonPrompts[version - 1])
      throw new Error(
        "Comparison prompt source differs from the reviewed plan",
      );
  }

  const ready: ComparisonState = { ...state, phase: "ready" };

  await receipt.write(ready);

  return ready;
};

export const launchComparison = async (
  plan: ComparisonPlan,
  receipt: ComparisonReceipt,
  http: ReturnType<typeof comparisonHttp>,
  admin: string,
) => {
  const state = await receipt.read();

  if (
    !state ||
    state.configDigest !== plan.public.configDigest ||
    !state.teamId ||
    !state.apiKey ||
    !["ready", "launched"].includes(state.phase)
  )
    throw new Error("Comparison setup is incomplete");

  const pricing = z
    .object({ version: z.string() })
    .parse(await http("/api/admin/pricing", admin));

  if (pricing.version !== plan.catalog.version)
    throw new Error("Gateway pricing changed since comparison setup");

  const budget = z
    .object({ limits: z.object({ inr: z.string().nullable() }) })
    .parse(await http(`/api/admin/teams/${state.teamId}/budget`, admin));

  if (
    budget.limits.inr === null ||
    decimalUnits(budget.limits.inr) !== decimalUnits(plan.config.budgetInr)
  )
    throw new Error("Comparison spending cap differs from the reviewed plan");

  const identity = z
    .object({ teamId: z.uuid(), rpm: z.number().nullable() })
    .parse(await http("/v1/auth/me", state.apiKey));

  if (identity.teamId !== state.teamId || identity.rpm !== 30)
    throw new Error("Comparison access no longer matches the dedicated team");

  const saved = z.object({ runId: z.uuid() }).parse(
    await http("/v1/evaluations", state.apiKey, "POST", {
      idempotencyKey: state.idempotencyKey,
      datasetId: plan.public.dataset.id,
      datasetVersion: plan.public.dataset.version,
      promptName: "refund-comparison",
      promptVersions: [1, 2],
      targets: plan.config.targets,
      maxOutputTokens: plan.config.maxOutputTokens,
    }),
  );

  if (state.runId && state.runId !== saved.runId)
    throw new Error("Idempotent run identity changed");

  await receipt.write({ ...state, phase: "launched", runId: saved.runId });

  return {
    runId: saved.runId,
    teamId: state.teamId,
    primaryRequests: plan.public.primaryRequests,
  };
};
