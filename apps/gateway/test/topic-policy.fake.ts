import type { BlockedTopic } from "@tomato/contracts";
import {
  TopicPolicyError,
  type TopicPolicyStore,
  type TopicPolicyView,
} from "@tomato/database";

export const emptyTopicStore = (): TopicPolicyStore => ({
  get: async (teamId) => ({ teamId, revision: 0, topics: [], updatedAt: null }),
  configure: async () => {
    throw new Error("Not used");
  },
});

export const fakeTopicStore = () => {
  const views = new Map<string, TopicPolicyView>();
  const configure = async (
    teamId: string,
    expectedRevision: number,
    topics: BlockedTopic[],
  ) => {
    const previous = views.get(teamId);

    if (!previous) return undefined;
    if (previous.revision !== expectedRevision)
      throw new TopicPolicyError("topics_revision_conflict");

    const saved = {
      teamId,
      revision: expectedRevision + 1,
      topics: structuredClone(topics),
      updatedAt: new Date().toISOString(),
    };

    views.set(teamId, saved);

    return saved;
  };
  const store: TopicPolicyStore = {
    get: async (teamId) => views.get(teamId),
    configure,
  };

  return { store, views };
};
