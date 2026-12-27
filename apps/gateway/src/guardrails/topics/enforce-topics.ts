import { topicPolicySchema } from "@tomato/contracts";
import type { TopicPolicyStore } from "@tomato/database";
import type { ChatRequest } from "../../providers/provider.types.js";
import { assertTextBillingProfile } from "../../budgets/execution/billing-profile.js";
import { traceContext } from "../../tracing/trace.context.js";
import { TopicGuardError } from "./topic-error.js";
import { createTopicMatcher } from "./match-topics.js";
import { inspectTopicContent } from "./inspect-content.js";

export const TOPIC_MATCH_VERSION = "literal-v1" as const;

export const enforceTopics = async (
  request: ChatRequest,
  teamId: string,
  store?: TopicPolicyStore,
  signal?: AbortSignal,
  snapshot?: { revision: number; config: unknown } | null,
) => {
  signal?.throwIfAborted();
  assertTextBillingProfile(request);

  const trace = traceContext.getStore();

  if (trace)
    trace.topics = {
      topicsVersion: TOPIC_MATCH_VERSION,
      topicsStatus: "pending",
    };

  try {
    const saved = snapshot === undefined ? await store?.get(teamId) : undefined;
    const revision =
      snapshot === undefined ? saved?.revision : (snapshot?.revision ?? 0);
    const config =
      snapshot === undefined
        ? { schemaVersion: 1, topics: saved?.topics }
        : snapshot === null
          ? { schemaVersion: 1, topics: [] }
          : snapshot.config;

    signal?.throwIfAborted();

    if (
      (snapshot === undefined && saved?.teamId !== teamId) ||
      revision === undefined ||
      !Number.isInteger(revision) ||
      revision < 0 ||
      revision > 2147483647
    )
      throw new Error("Invalid topic policy snapshot");

    const policy = topicPolicySchema.safeParse(config);

    if (!policy.success) throw new Error("Invalid topic policy configuration");

    if (trace)
      trace.topics = {
        topicsVersion: TOPIC_MATCH_VERSION,
        topicsRevision: revision,
        topicsStatus: "rejected",
      };

    if (policy.data.topics.length)
      inspectTopicContent(request, createTopicMatcher(policy.data.topics));

    if (trace)
      trace.topics = {
        topicsVersion: TOPIC_MATCH_VERSION,
        topicsRevision: revision,
        topicsStatus: "allowed",
      };
  } catch (error) {
    if (signal?.aborted) throw error;

    if (error instanceof TopicGuardError) {
      if (trace?.topics && error.code === "topic_blocked")
        trace.topics.topicsStatus = "blocked";

      throw error;
    }

    if (trace)
      trace.topics = {
        topicsVersion: TOPIC_MATCH_VERSION,
        topicsStatus: "unavailable",
      };

    throw new TopicGuardError("topics_unavailable", 503);
  }
};
