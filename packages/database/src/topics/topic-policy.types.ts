import type { BlockedTopic } from "@tomato/contracts";

export interface TopicPolicyView {
  teamId: string;
  revision: number;
  topics: BlockedTopic[];
  updatedAt: string | null;
}

export interface TopicPolicyStore {
  get: (teamId: string) => Promise<TopicPolicyView | undefined>;
  configure: (
    teamId: string,
    expectedRevision: number,
    topics: BlockedTopic[],
  ) => Promise<TopicPolicyView | undefined>;
}

export class TopicPolicyError extends Error {
  constructor(
    readonly code: "topics_revision_conflict" | "invalid_topic_policy",
  ) {
    super(code);
    this.name = "TopicPolicyError";
  }
}
