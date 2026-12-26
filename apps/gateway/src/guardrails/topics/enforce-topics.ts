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
    if (!store) throw new Error("No topic policy storage");

    const saved = await store.get(teamId);

    signal?.throwIfAborted();

    if (
      !saved ||
      saved.teamId !== teamId ||
      !Number.isInteger(saved.revision) ||
      saved.revision < 0 ||
      saved.revision > 2147483647
    )
      throw new Error("Invalid topic policy snapshot");

    const policy = topicPolicySchema.safeParse({
      schemaVersion: 1,
      topics: saved.topics,
    });

    if (!policy.success) throw new Error("Invalid topic policy configuration");

    if (trace)
      trace.topics = {
        topicsVersion: TOPIC_MATCH_VERSION,
        topicsRevision: saved.revision,
        topicsStatus: "rejected",
      };

    if (policy.data.topics.length)
      inspectTopicContent(request, createTopicMatcher(policy.data.topics));

    if (trace)
      trace.topics = {
        topicsVersion: TOPIC_MATCH_VERSION,
        topicsRevision: saved.revision,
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
