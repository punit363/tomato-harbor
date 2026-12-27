import { normalizeTopicText, topicPolicySchema } from "@tomato/contracts";
import type { ContestTeamStore } from "@tomato/database";
import type { RequestHandler } from "express";
import { z } from "zod";
import { inrLimit } from "../budgets/budget.schemas.js";
import type { GatewayConfig } from "../config.js";
import { generateKey } from "../services/api-keys.service.js";

type Config = Pick<
  GatewayConfig,
  "EVAL_MAX_TEAMS" | "EVAL_TOTAL_BUDGET_INR" | "EVAL_DEFAULT_TEAM_BUDGET_INR"
>;

const teamInput = z
  .strictObject({
    rpm: z.number().int().min(0).max(120).default(60),
    budget_inr: z
      .union([z.number().nonnegative(), z.string()])
      .transform(String)
      .pipe(inrLimit)
      .optional(),
    blocked_topics: z.array(z.string().max(160)).max(20).default([]),
  })
  .transform(({ blocked_topics, ...rest }) => ({
    ...rest,
    topicPolicy: {
      schemaVersion: 1 as const,
      topics: [...new Set(blocked_topics.map(normalizeTopicText))].map(
        (phrase, index) => ({ id: `contest-${index + 1}`, phrases: [phrase] }),
      ),
    },
  }))
  .pipe(
    z.object({
      rpm: z.number(),
      budget_inr: z.bigint().optional(),
      topicPolicy: topicPolicySchema,
    }),
  );

export const createContestTeamController =
  (config: Config, store?: ContestTeamStore): RequestHandler =>
  async (request, reply) => {
    reply.set("cache-control", "no-store");

    const input = teamInput.safeParse(
      request.body === undefined ? {} : request.body,
    );

    if (!input.success) {
      reply.status(400).json({ error: { code: "invalid_contest_team" } });

      return;
    }

    if (!store) {
      reply
        .status(503)
        .json({ error: { code: "contest_enrollment_unavailable" } });

      return;
    }

    const key = generateKey();
    const allocation =
      input.data.budget_inr ?? config.EVAL_DEFAULT_TEAM_BUDGET_INR;

    try {
      const created = await store.create({
        key: {
          digest: key.digest,
          prefix: key.prefix,
          name: "Contest key",
          rpm: input.data.rpm,
        },
        topicPolicy: input.data.topicPolicy,
        allocation,
        totalBudget: config.EVAL_TOTAL_BUDGET_INR,
        maxTeams: config.EVAL_MAX_TEAMS,
      });

      if (!created) {
        reply.status(429).json({ error: { code: "contest_enrollment_limit" } });

        return;
      }

      reply.status(201).json({ api_key: key.apiKey });
    } catch {
      reply
        .status(503)
        .json({ error: { code: "contest_enrollment_unavailable" } });
    }
  };
