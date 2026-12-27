/** Operational responses shared with future control-plane consumers. */
export interface HealthResponse {
  status: "ok";
  service: "gateway";
}

export interface ReadinessResponse {
  status: "not_ready";
  reason: "inference_not_configured";
}

export interface ApiErrorResponse {
  error: {
    message: string;
    type:
      | "invalid_request_error"
      | "authentication_error"
      | "rate_limit_error"
      | "server_error";
    code: string;
    param: string | null;
  };
}

export { traceEventSchema, type TraceEvent } from "./trace-events.js";
export { judgeDemo } from "./judge-demo.js";

export {
  routeNameSchema,
  routingStrategySchema,
  routingPolicySchema,
  routingConfigurationSchema,
  type RoutingPolicy,
  type RoutingConfiguration,
} from "./routing-policies.js";

export {
  normalizeTopicText,
  topicPolicySchema,
  type BlockedTopic,
  type TopicPolicy,
} from "./topic-policies.js";

export {
  EMBEDDING_DIMENSIONS,
  embeddingProfileIdSchema,
  embeddingVectorSchema,
  vectorScopeSchema,
  vectorKeySchema,
  vectorPutSchema,
  vectorSearchSchema,
} from "./embeddings.js";

export {
  faqIntentSchema,
  semanticCachePutSchema,
  semanticCacheSearchSchema,
  semanticCacheMatchSchema,
  type FaqIntent,
  type SemanticCachePut,
  type SemanticCacheSearch,
  type SemanticCacheEntry,
  type SemanticCacheMatch,
} from "./semantic-cache.js";

export {
  cacheTtlSchema,
  cacheSettingsSchema,
  cacheSettingsViewSchema,
  defaultCacheSettings,
  type CacheSettings,
  type CacheSettingsView,
} from "./cache-settings.js";

export {
  promptNameSchema,
  promptTemplateInputSchema,
  promptVariablesSchema,
  compilePrompt,
  renderPrompt,
  PromptTemplateError,
} from "./prompt-templates.js";

export {
  promptVersionSchema,
  promptVersionPathSchema,
  promptVersionInputSchema,
} from "./prompt-templates.js";

export { promptPromotionInputSchema } from "./prompt-templates.js";

export {
  getRefundEvaluationDataset,
  evaluationVariables,
  refundEvaluationPrompt,
} from "./evaluations/refund-dataset.js";
export {
  evaluationCaseSchema,
  evaluationDatasetSchema,
  evaluationPredictionSchema,
  evaluationOutputJsonSchema,
  type EvaluationCase,
  type EvaluationPrediction,
} from "./evaluations/dataset.schemas.js";

export {
  evaluationTargetSchema,
  evaluationRunInputSchema,
  evaluationDefinitionSchema,
  evaluationResultSchema,
  type EvaluationRunInput,
  type EvaluationDefinition,
  type EvaluationResult,
  type EvaluationTarget,
} from "./evaluations/run.schemas.js";

export {
  scoreEvaluationRun,
  evaluationScorerVersion,
  type EvaluationScoreReport,
} from "./evaluations/scoring.js";
export {
  evaluationScoreRowSchema,
  type EvaluationScoreRow,
} from "./evaluations/scoring.schemas.js";
