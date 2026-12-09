import { z } from 'zod';
import { aiUsageRecordSchema, reasoningEffortSchema } from './ai-workspace.js';
import { codeCitationSchema } from './identifiers.js';
import { aiProviderKindSchema } from './system.js';

export const guidedReviewDepthSchema = z.enum(['quick', 'standard', 'deep']);
export type GuidedReviewDepth = z.infer<typeof guidedReviewDepthSchema>;

export const guidedStopKindSchema = z.enum(['functional', 'structural', 'both', 'mechanical']);
export type GuidedStopKind = z.infer<typeof guidedStopKindSchema>;

export const guidedAttentionTierSchema = z.enum([
  'needs_attention',
  'spot_check',
  'ai_cleared',
  'unassessed',
]);
export type GuidedAttentionTier = z.infer<typeof guidedAttentionTierSchema>;

export const guidedEvidenceStrengthSchema = z.enum(['strong', 'partial', 'insufficient']);
export type GuidedEvidenceStrength = z.infer<typeof guidedEvidenceStrengthSchema>;

export const guidedImpactLevelSchema = z.enum(['low', 'medium', 'high', 'critical']);
export type GuidedImpactLevel = z.infer<typeof guidedImpactLevelSchema>;

export const guidedScoreValueSchema = z.union([
  z.literal(1),
  z.literal(2),
  z.literal(3),
  z.literal(4),
  z.literal(5),
  z.literal('unknown'),
]);
export type GuidedScoreValue = z.infer<typeof guidedScoreValueSchema>;

export const guidedScoreDimensionSchema = z.object({
  score: guidedScoreValueSchema,
  summary: z.string(),
  reasons: z.array(z.string()).default([]),
  gaps: z.array(z.string()).default([]),
  missingFiles: z.array(z.string()).optional(),
});
export type GuidedScoreDimension = z.infer<typeof guidedScoreDimensionSchema>;

export const guidedWaypointRoleSchema = z.enum([
  'entry',
  'logic',
  'data',
  'contract',
  'ui',
  'test',
  'config',
  'other',
]);
export type GuidedWaypointRole = z.infer<typeof guidedWaypointRoleSchema>;

export const guidedWaypointSchema = z.object({
  id: z.string().min(1),
  order: z.number().int().nonnegative(),
  label: z.string(),
  role: guidedWaypointRoleSchema.default('other'),
  citation: codeCitationSchema,
  note: z.string(),
});
export type GuidedWaypoint = z.infer<typeof guidedWaypointSchema>;

export const guidedFindingSeveritySchema = z.enum(['blocking', 'suggestion']);
export type GuidedFindingSeverity = z.infer<typeof guidedFindingSeveritySchema>;

export const guidedFindingCertaintySchema = z.enum(['demonstrated', 'hypothesis']);
export type GuidedFindingCertainty = z.infer<typeof guidedFindingCertaintySchema>;

export const guidedFindingOriginSchema = z.enum(['introduced', 'pre_existing']);
export type GuidedFindingOrigin = z.infer<typeof guidedFindingOriginSchema>;

export const guidedFindingStatusSchema = z.enum([
  'open',
  'drafted',
  'accepted_risk',
  'rejected',
  'deferred',
]);
export type GuidedFindingStatus = z.infer<typeof guidedFindingStatusSchema>;

export const guidedFindingSchema = z.object({
  id: z.string().min(1),
  severity: guidedFindingSeveritySchema,
  certainty: guidedFindingCertaintySchema,
  origin: guidedFindingOriginSchema,
  title: z.string(),
  claim: z.string(),
  triggerScenario: z.string(),
  expectedVsActual: z.string(),
  consequence: z.string(),
  suggestedResolution: z.string(),
  suggestedCommentBody: z.string(),
  citation: codeCitationSchema,
  status: guidedFindingStatusSchema.default('open'),
  reviewerNote: z.string().nullable().optional(),
  linkedDraftId: z.string().nullable().optional(),
});
export type GuidedFinding = z.infer<typeof guidedFindingSchema>;

export const guidedDecisionPromptSchema = z.object({
  id: z.string().min(1),
  question: z.string(),
  consequences: z.string(),
  options: z.array(z.string()).default([]),
  selectedAnswer: z.string().nullable().optional(),
  status: z.enum(['open', 'decided', 'deferred']).default('open'),
  decidedAt: z.string().nullable().optional(),
});
export type GuidedDecisionPrompt = z.infer<typeof guidedDecisionPromptSchema>;

export const guidedProbeKindSchema = z.enum([
  'failure_scenarios',
  'trace_callers',
  'audit_tests',
  'challenge_ai',
  'fetch_missing_file',
]);
export type GuidedProbeKind = z.infer<typeof guidedProbeKindSchema>;

export const guidedProbeResultSchema = z.object({
  id: z.string().min(1),
  kind: guidedProbeKindSchema,
  prompt: z.string().optional(),
  answer: z.string(),
  citations: z.array(codeCitationSchema).default([]),
  cached: z.boolean().default(false),
  createdAt: z.string(),
});
export type GuidedProbeResult = z.infer<typeof guidedProbeResultSchema>;

export const guidedStopReviewStatusSchema = z.enum([
  'pending',
  'confirmed',
  'deferred',
  'batch_cleared',
]);
export type GuidedStopReviewStatus = z.infer<typeof guidedStopReviewStatusSchema>;

export const guidedStopSchema = z.object({
  id: z.string().min(1),
  order: z.number().int().nonnegative(),
  kind: guidedStopKindSchema,
  title: z.string(),
  layer: z.string(),
  prNumber: z.number().int().positive(),
  attentionTier: guidedAttentionTierSchema,
  impact: guidedImpactLevelSchema,
  evidenceStrength: guidedEvidenceStrengthSchema,
  intentSource: z.enum(['stated', 'inferred', 'mixed']),
  whyItChanged: z.string(),
  beforeBehavior: z.string(),
  afterBehavior: z.string(),
  structuralImpact: z.string().nullable().optional(),
  whyAttentionNeeded: z.string().nullable().optional(),
  safety: guidedScoreDimensionSchema,
  quality: guidedScoreDimensionSchema,
  waypoints: z.array(guidedWaypointSchema).default([]),
  coveredFiles: z.array(z.string()).default([]),
  fileDescriptions: z.record(z.string(), z.string().max(2000)).optional(),
  coveredFileShas: z.record(z.string(), z.string().nullable()).default({}),
  findings: z.array(guidedFindingSchema).default([]),
  decisionPrompt: guidedDecisionPromptSchema.nullable().optional(),
  reviewStatus: guidedStopReviewStatusSchema.default('pending'),
  reviewerNote: z.string().nullable().optional(),
  isStaleSinceCommit: z.boolean().optional(),
  staleReason: z.string().nullable().optional(),
  deepAudited: z.boolean().optional(),
  probeHistory: z.array(guidedProbeResultSchema).optional(),
});
export type GuidedStop = z.infer<typeof guidedStopSchema>;

export const guidedFileNoticeSchema = z.object({
  path: z.string(),
  reason: z.string(),
});
export type GuidedFileNotice = z.infer<typeof guidedFileNoticeSchema>;

export const guidedDepthEstimateSchema = z.object({
  provider: aiProviderKindSchema,
  model: z.string(),
  effort: reasoningEffortSchema,
  estimatedCredits: z.number().nonnegative(),
  willUseMapReduce: z.boolean(),
});
export type GuidedDepthEstimate = z.infer<typeof guidedDepthEstimateSchema>;

export const guidedReviewPreviewSchema = z.object({
  scopeKind: z.enum(['pr', 'stack']),
  scopeKey: z.string().min(1),
  snapshotIds: z.array(z.string()),
  provider: aiProviderKindSchema,
  requiresRemoteApproval: z.boolean(),
  functionalFileCount: z.number().int().nonnegative(),
  missingPatchFiles: z.array(z.string()),
  omittedFileCount: z.number().int().nonnegative(),
  mechanicalFiles: z.array(guidedFileNoticeSchema),
  excludedFiles: z.array(guidedFileNoticeSchema),
  highRiskZones: z.array(z.string()),
  hasReusableRecap: z.boolean(),
  linkedSpecsCount: z.number().int().nonnegative(),
  estimatedInputTokens: z.number().int().nonnegative(),
  estimatesByDepth: z.object({
    quick: guidedDepthEstimateSchema,
    standard: guidedDepthEstimateSchema,
    deep: guidedDepthEstimateSchema,
  }),
});
export type GuidedReviewPreview = z.infer<typeof guidedReviewPreviewSchema>;

export const guidedReviewDocumentSchema = z.object({
  executiveSummary: z.string(),
  stops: z.array(guidedStopSchema),
  excludedFiles: z.array(guidedFileNoticeSchema).default([]),
  budgetCapCredits: z.number().positive().nullable().optional(),
});
export type GuidedReviewDocument = z.infer<typeof guidedReviewDocumentSchema>;

export const guidedReviewSessionSchema = z.object({
  id: z.string().min(1),
  scopeKind: z.enum(['pr', 'stack']),
  scopeKey: z.string().min(1),
  revisionNumber: z.number().int().positive(),
  snapshotIds: z.array(z.string()),
  depth: guidedReviewDepthSchema,
  provider: z.string(),
  model: z.string(),
  executiveSummary: z.string(),
  stops: z.array(guidedStopSchema),
  excludedFiles: z.array(guidedFileNoticeSchema),
  activeStopId: z.string().nullable(),
  activeWaypointId: z.string().nullable(),
  isStale: z.boolean(),
  staleStopIds: z.array(z.string()),
  rejectedCitationsCount: z.number().int().nonnegative(),
  budgetCapCredits: z.number().positive().nullable().optional(),
  budgetReached: z.boolean(),
  usage: aiUsageRecordSchema.nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type GuidedReviewSession = z.infer<typeof guidedReviewSessionSchema>;

export const guidedReviewGenerationStatusSchema = z.object({
  status: z.enum(['idle', 'in_progress', 'succeeded', 'failed']),
  scopeKind: z.enum(['pr', 'stack']),
  scopeKey: z.string(),
  depth: guidedReviewDepthSchema.optional(),
  provider: z.string().optional(),
  model: z.string().optional(),
  stageLabel: z.string().optional(),
  startedAt: z.string().optional(),
  updatedAt: z.string().optional(),
  elapsedMs: z.number().int().nonnegative().optional(),
  reviewId: z.string().optional(),
  error: z.string().optional(),
});
export type GuidedReviewGenerationStatus = z.infer<typeof guidedReviewGenerationStatusSchema>;

export const generateGuidedReviewInputSchema = z.object({
  snapshotId: z.string().min(1).optional(),
  depth: guidedReviewDepthSchema.default('standard'),
  focusNotes: z.string().max(4000).optional(),
  approveRemoteTransmission: z.boolean().default(false),
  providerOverride: aiProviderKindSchema.optional(),
  modelOverride: z.string().min(1).max(120).optional(),
  effortOverride: reasoningEffortSchema.optional(),
  budgetCapCredits: z.number().positive().max(1000).optional(),
});
export type GenerateGuidedReviewInput = z.infer<typeof generateGuidedReviewInputSchema>;

export const updateGuidedStopStateInputSchema = z.object({
  activeStopId: z.string().nullable().optional(),
  activeWaypointId: z.string().nullable().optional(),
  stopId: z.string().min(1).optional(),
  reviewStatus: guidedStopReviewStatusSchema.optional(),
  reviewerNote: z.string().max(4000).nullable().optional(),
  batchClearStopIds: z.array(z.string().min(1)).optional(),
  batchStatus: guidedStopReviewStatusSchema.optional(),
});
export type UpdateGuidedStopStateInput = z.infer<typeof updateGuidedStopStateInputSchema>;

export const updateGuidedFindingInputSchema = z.object({
  status: guidedFindingStatusSchema,
  reviewerNote: z.string().max(4000).nullable().optional(),
  linkedDraftId: z.string().nullable().optional(),
});
export type UpdateGuidedFindingInput = z.infer<typeof updateGuidedFindingInputSchema>;

export const answerGuidedDecisionInputSchema = z.object({
  selectedAnswer: z.string().max(2000).nullable().optional(),
  status: z.enum(['open', 'decided', 'deferred']),
});
export type AnswerGuidedDecisionInput = z.infer<typeof answerGuidedDecisionInputSchema>;

export const runGuidedProbeInputSchema = z.object({
  kind: guidedProbeKindSchema,
  prompt: z.string().max(2000).optional(),
  filePath: z.string().max(500).optional(),
  approveRemoteTransmission: z.boolean().default(false),
});
export type RunGuidedProbeInput = z.infer<typeof runGuidedProbeInputSchema>;

export const reanalyzeGuidedStopsInputSchema = z.object({
  snapshotId: z.string().min(1).optional(),
  stopIds: z.array(z.string().min(1)).optional(),
  approveRemoteTransmission: z.boolean().default(false),
});
export type ReanalyzeGuidedStopsInput = z.infer<typeof reanalyzeGuidedStopsInputSchema>;
