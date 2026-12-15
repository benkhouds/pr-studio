import { z } from 'zod';
import { codeCitationSchema, diffSideSchema } from './identifiers.js';
import { aiProviderKindSchema } from './system.js';

export const aiOperationKindSchema = z.enum([
  'recap',
  'explain',
  'chat',
  'guided-review',
  'agent-review',
]);
export type AiOperationKind = z.infer<typeof aiOperationKindSchema>;

export const complexityTierSchema = z.enum(['low', 'medium', 'high', 'critical']);
export type ComplexityTier = z.infer<typeof complexityTierSchema>;

export const prKindSchema = z.enum(['bugfix', 'feature', 'refactor', 'chore', 'mixed']);
export type PrKind = z.infer<typeof prKindSchema>;

export const modelRoutingTierSchema = z.enum(['local', 'fast', 'balanced', 'reasoning']);
export type ModelRoutingTier = z.infer<typeof modelRoutingTierSchema>;

export const reasoningEffortSchema = z.enum(['low', 'medium', 'high', 'xhigh']);
export type ReasoningEffort = z.infer<typeof reasoningEffortSchema>;

export const aiModelUsageBreakdownSchema = z.object({
  model: z.string(),
  inputTokens: z.number().int().nonnegative().default(0),
  outputTokens: z.number().int().nonnegative().default(0),
  cacheReadTokens: z.number().int().nonnegative().default(0),
  cacheWriteTokens: z.number().int().nonnegative().default(0),
  reasoningTokens: z.number().int().nonnegative().default(0),
  premiumRequests: z.number().nonnegative().default(0),
  aiCredits: z.number().nonnegative().default(0),
  costUsd: z.number().nonnegative().default(0),
});
export type AiModelUsageBreakdown = z.infer<typeof aiModelUsageBreakdownSchema>;

export const aiUsageRecordSchema = z.object({
  id: z.string().min(1),
  scopeKind: z.enum(['pr', 'stack']),
  scopeKey: z.string().min(1),
  operation: aiOperationKindSchema,
  provider: z.string(),
  model: z.string(),
  inputTokens: z.number().int().nonnegative().default(0),
  outputTokens: z.number().int().nonnegative().default(0),
  cacheReadTokens: z.number().int().nonnegative().default(0),
  cacheWriteTokens: z.number().int().nonnegative().default(0),
  reasoningTokens: z.number().int().nonnegative().default(0),
  premiumRequests: z.number().nonnegative().default(0),
  aiCredits: z.number().nonnegative().default(0),
  costUsd: z.number().nonnegative().default(0),
  durationMs: z.number().int().nonnegative().default(0),
  complexityScore: z.number().int().min(0).max(100).optional(),
  recommendedTier: modelRoutingTierSchema.optional(),
  usedTier: modelRoutingTierSchema.optional(),
  modelBreakdown: z.array(aiModelUsageBreakdownSchema).default([]),
  status: z.enum(['completed', 'failed', 'cache-hit']).optional(),
  usageKnown: z.boolean().optional(),
  stage: z.string().optional(),
  relatedPrKeys: z.array(z.string()).optional(),
  error: z.string().optional(),
  createdAt: z.string(),
});
export type AiUsageRecord = z.infer<typeof aiUsageRecordSchema>;

export const aiUsageSummarySchema = z.object({
  scopeKind: z.enum(['pr', 'stack']),
  scopeKey: z.string().min(1),
  callCount: z.number().int().nonnegative(),
  totalInputTokens: z.number().int().nonnegative(),
  totalOutputTokens: z.number().int().nonnegative(),
  totalCacheReadTokens: z.number().int().nonnegative(),
  totalCacheWriteTokens: z.number().int().nonnegative(),
  totalReasoningTokens: z.number().int().nonnegative(),
  totalPremiumRequests: z.number().nonnegative(),
  totalAiCredits: z.number().nonnegative(),
  totalCostUsd: z.number().nonnegative(),
  byModel: z.array(aiModelUsageBreakdownSchema),
  records: z.array(aiUsageRecordSchema),
});
export type AiUsageSummary = z.infer<typeof aiUsageSummarySchema>;

export const complexityFactorSchema = z.object({
  label: z.string(),
  score: z.number().nonnegative(),
  maxScore: z.number().positive(),
  detail: z.string(),
});
export type ComplexityFactor = z.infer<typeof complexityFactorSchema>;

export const modelOptimizationSuggestionSchema = z.object({
  recommendedTier: modelRoutingTierSchema,
  recommendedCopilotModel: z.string(),
  recommendedClaudeModel: z.string(),
  recommendedEffort: reasoningEffortSchema,
  rationale: z.string(),
  potentialSavingsHint: z.string().optional(),
  usedTier: modelRoutingTierSchema.optional(),
  isOverProvisioned: z.boolean().optional(),
});
export type ModelOptimizationSuggestion = z.infer<typeof modelOptimizationSuggestionSchema>;

export const prComplexityScoreSchema = z.object({
  scopeKind: z.literal('pr'),
  scopeKey: z.string(),
  score: z.number().int().min(0).max(100),
  tier: complexityTierSchema,
  prKind: prKindSchema,
  functionalFileCount: z.number().int().nonnegative(),
  excludedTranslationCount: z.number().int().nonnegative(),
  functionalAdditions: z.number().int().nonnegative(),
  functionalDeletions: z.number().int().nonnegative(),
  layerCount: z.number().int().nonnegative(),
  hasTests: z.boolean(),
  riskFlags: z.array(z.string()),
  factors: z.array(complexityFactorSchema),
  estimatedPromptTokens: z.number().int().nonnegative(),
  optimization: modelOptimizationSuggestionSchema,
});
export type PrComplexityScore = z.infer<typeof prComplexityScoreSchema>;

export const stackComplexityScoreSchema = z.object({
  scopeKind: z.literal('stack'),
  scopeKey: z.string(),
  score: z.number().int().min(0).max(100),
  tier: complexityTierSchema,
  prCount: z.number().int().positive(),
  uniqueFunctionalFiles: z.number().int().nonnegative(),
  netFunctionalAdditions: z.number().int().nonnegative(),
  netFunctionalDeletions: z.number().int().nonnegative(),
  crossPrHotspotFiles: z.array(z.string()),
  layerCount: z.number().int().nonnegative(),
  hasDivergenceOrCycle: z.boolean(),
  riskFlags: z.array(z.string()),
  factors: z.array(complexityFactorSchema),
  perPrScores: z.array(
    z.object({
      prNumber: z.number().int().positive(),
      title: z.string(),
      score: z.number().int().min(0).max(100),
      tier: complexityTierSchema,
      prKind: prKindSchema,
    }),
  ),
  estimatedPromptTokens: z.number().int().nonnegative(),
  optimization: modelOptimizationSuggestionSchema,
});
export type StackComplexityScore = z.infer<typeof stackComplexityScoreSchema>;

export const linkedSpecKindSchema = z.enum([
  'tech-spec',
  'user-story',
  'github-issue',
  'ado-work-item',
  'repo-doc',
  'external-doc',
]);
export type LinkedSpecKind = z.infer<typeof linkedSpecKindSchema>;

export const linkedSpecRecordSchema = z.object({
  id: z.string().min(1),
  scopeKind: z.enum(['pr', 'stack']),
  scopeKey: z.string().min(1),
  source: z.enum(['auto', 'manual']),
  kind: linkedSpecKindSchema,
  title: z.string().min(1),
  url: z.string().nullable().default(null),
  repoPath: z.string().nullable().default(null),
  externalId: z.string().nullable().default(null),
  discoveredFrom: z.string(),
  contentStatus: z.enum(['fetched', 'excerpt', 'link-only', 'error']),
  summary: z.string().nullable().default(null),
  content: z.string().nullable().default(null),
  acceptanceCriteria: z.array(z.string()).default([]),
  fetchedAt: z.string().nullable().default(null),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type LinkedSpecRecord = z.infer<typeof linkedSpecRecordSchema>;

export const upsertManualSpecInputSchema = z.object({
  title: z.string().min(1).max(200),
  url: z.string().url().optional().or(z.literal('')),
  kind: linkedSpecKindSchema.default('tech-spec'),
  content: z.string().max(40000).optional(),
  acceptanceCriteria: z.array(z.string().min(1).max(500)).max(50).optional(),
});
export type UpsertManualSpecInput = z.infer<typeof upsertManualSpecInputSchema>;

export const chatCodeAttachmentSchema = z.object({
  path: z.string().min(1),
  side: diffSideSchema,
  startLine: z.number().int().positive(),
  endLine: z.number().int().positive(),
  selectedCode: z.string().min(1).max(16000),
});
export type ChatCodeAttachment = z.infer<typeof chatCodeAttachmentSchema>;

export const chatThreadSchema = z.object({
  id: z.string().min(1),
  scopeKind: z.enum(['pr', 'stack']),
  scopeKey: z.string().min(1),
  title: z.string().min(1),
  activeProvider: aiProviderKindSchema,
  activeModel: z.string().nullable().default(null),
  contextPackUpdatedAt: z.string().nullable().default(null),
  messageCount: z.number().int().nonnegative().default(0),
  totalAiCredits: z.number().nonnegative().default(0),
  totalCostUsd: z.number().nonnegative().default(0),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ChatThread = z.infer<typeof chatThreadSchema>;

const chatWorkspaceContextSchema = z.object({
  revision: z.string(),
  matchesPrHead: z.boolean(),
  paths: z.array(z.string()),
  /** Which code the model could search: a PR-head checkout, PR-head copies over the local checkout, or the local checkout only. */
  codeView: z.enum(['pr-checkout', 'pr-head-copies', 'working-tree']).optional(),
  codeViewNote: z.string().optional(),
});

export const chatMessageSchema = z.object({
  id: z.string().min(1),
  threadId: z.string().min(1),
  role: z.enum(['user', 'assistant']),
  content: z.string(),
  provider: z.string().nullable().default(null),
  model: z.string().nullable().default(null),
  citations: z.array(codeCitationSchema).default([]),
  attachedContextPaths: z.array(z.string()).default([]),
  workspaceContext: chatWorkspaceContextSchema.nullable().optional(),
  attachment: chatCodeAttachmentSchema.nullable().default(null),
  usage: aiUsageRecordSchema.nullable().default(null),
  createdAt: z.string(),
});
export type ChatMessage = z.infer<typeof chatMessageSchema>;

export const prContextPackSummarySchema = z.object({
  scopeKind: z.enum(['pr', 'stack']),
  scopeKey: z.string().min(1),
  snapshotId: z.string(),
  updatedAt: z.string(),
  charCount: z.number().int().nonnegative(),
  includedFileCount: z.number().int().nonnegative(),
  hasRecap: z.boolean(),
  hasSpecs: z.boolean(),
  summaryPreview: z.string(),
});
export type PrContextPackSummary = z.infer<typeof prContextPackSummarySchema>;

export const createChatThreadInputSchema = z.object({
  title: z.string().min(1).max(160).optional(),
  provider: aiProviderKindSchema.optional(),
  model: z.string().max(200).optional(),
  reuseExisting: z.boolean().optional(),
});
export type CreateChatThreadInput = z.infer<typeof createChatThreadInputSchema>;

export const updateChatThreadInputSchema = z.object({
  title: z.string().min(1).max(160).optional(),
  activeProvider: aiProviderKindSchema.optional(),
  activeModel: z.string().max(200).nullable().optional(),
});
export type UpdateChatThreadInput = z.infer<typeof updateChatThreadInputSchema>;

export const reviewLensSchema = z.enum(['functional', 'technical']);
export type ReviewLens = z.infer<typeof reviewLensSchema>;

export const sendChatMessageInputSchema = z.object({
  messageId: z.string().uuid().optional(),
  content: z.string().min(1).max(20000),
  provider: aiProviderKindSchema.optional(),
  model: z.string().max(200).optional(),
  effort: reasoningEffortSchema.optional(),
  pinnedPaths: z.array(z.string().min(1)).max(12).optional(),
  attachment: chatCodeAttachmentSchema.optional(),
  reviewLens: reviewLensSchema.optional(),
  snapshotId: z.string().optional(),
  approveRemoteTransmission: z.boolean().default(false),
});
export type SendChatMessageInput = z.infer<typeof sendChatMessageInputSchema>;

export const sendChatMessageResultSchema = z.object({
  thread: chatThreadSchema,
  userMessage: chatMessageSchema,
  assistantMessage: chatMessageSchema,
  contextPack: prContextPackSummarySchema,
});
export type SendChatMessageResult = z.infer<typeof sendChatMessageResultSchema>;

export const proposeChatReviewCommentsInputSchema = z.object({
  messageId: z.string().min(1),
  snapshotId: z.string().optional(),
  approveRemoteTransmission: z.boolean().default(false),
});
export type ProposeChatReviewCommentsInput = z.infer<typeof proposeChatReviewCommentsInputSchema>;

export const proposedReviewCommentSchema = z.object({
  path: z.string().nullable(),
  side: diffSideSchema.nullable(),
  startLine: z.number().int().positive().nullable(),
  endLine: z.number().int().positive().nullable(),
  body: z.string().min(1),
  /** Set when a suggested inline anchor was not commentable and the comment became general. */
  anchorNote: z.string().nullable().default(null),
});
export type ProposedReviewComment = z.infer<typeof proposedReviewCommentSchema>;

export const proposeChatReviewCommentsResultSchema = z.object({
  snapshotId: z.string(),
  headSha: z.string(),
  comments: z.array(proposedReviewCommentSchema),
  usage: aiUsageRecordSchema.nullable(),
});
export type ProposeChatReviewCommentsResult = z.infer<typeof proposeChatReviewCommentsResultSchema>;
