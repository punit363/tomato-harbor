import { Router } from "express";
import type { TopicPolicyStore } from "@tomato/database";
import { topicPolicyController } from "../controllers/topic-policies.controller.js";

export const createTopicPoliciesRouter = (store?: TopicPolicyStore) => {
  const router = Router({ mergeParams: true });

  router.get("/", topicPolicyController("get", store));
  router.put("/", topicPolicyController("configure", store));

  return router;
};
