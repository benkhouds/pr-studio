import { z } from 'zod';
import { diffSideSchema } from './identifiers.js';
import { aiProviderKindSchema } from './system.js';
import { reasoningEffortSchema } from './ai-workspace.js';

export const reviewAgentIconSchema = z.enum([
  'security',
  'perf',
  'api',
  'tests',
  'architecture',
  'custom',
]);
export type ReviewAgentIcon = z.infer<typeof reviewAgentIconSchema>;

export const reviewAgentSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(120),
  role: z.string().min(1).max(80),
  description: z.string().max(600),
  systemInstructions: z.string().max(12000),
  recommendedTriggers: z.array(z.string().min(1).max(120)).max(20).default([]),
  recommendedModel: z.string().min(1).max(200).nullable().default(null),
  defaultEnabled: z.boolean().default(true),
  icon: reviewAgentIconSchema.default('custom'),
  isBuiltIn: z.boolean().default(false),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ReviewAgent = z.infer<typeof reviewAgentSchema>;

export const createReviewAgentInputSchema = z.object({
  name: z.string().min(1).max(120),
  role: z.string().min(1).max(80).default('Specialist'),
  description: z.string().max(600).default(''),
  systemInstructions: z.string().min(1).max(12000),
  recommendedTriggers: z.array(z.string().min(1).max(120)).max(20).default([]),
  recommendedModel: z.string().min(1).max(200).nullable().optional(),
  defaultEnabled: z.boolean().default(true),
  icon: reviewAgentIconSchema.default('custom'),
});
export type CreateReviewAgentInput = z.infer<typeof createReviewAgentInputSchema>;

export const updateReviewAgentInputSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  role: z.string().min(1).max(80).optional(),
  description: z.string().max(600).optional(),
  systemInstructions: z.string().min(1).max(12000).optional(),
  recommendedTriggers: z.array(z.string().min(1).max(120)).max(20).optional(),
  recommendedModel: z.string().min(1).max(200).nullable().optional(),
  defaultEnabled: z.boolean().optional(),
  icon: reviewAgentIconSchema.optional(),
});
export type UpdateReviewAgentInput = z.infer<typeof updateReviewAgentInputSchema>;

export const draftAgentWithAiInputSchema = z.object({
  intent: z.string().min(3).max(4000),
  currentDraft: z
    .object({
      name: z.string().max(120).optional(),
      role: z.string().max(80).optional(),
      description: z.string().max(600).optional(),
      systemInstructions: z.string().max(12000).optional(),
      recommendedTriggers: z.array(z.string().max(120)).max(20).optional(),
    })
    .optional(),
  providerOverride: aiProviderKindSchema.optional(),
  modelOverride: z.string().min(1).max(200).optional(),
  approveRemoteTransmission: z.boolean().default(false),
});
export type DraftAgentWithAiInput = z.infer<typeof draftAgentWithAiInputSchema>;

export const draftAgentWithAiResultSchema = z.object({
  name: z.string().min(1),
  role: z.string().min(1),
  description: z.string(),
  systemInstructions: z.string().min(1),
  recommendedTriggers: z.array(z.string()).default([]),
  icon: reviewAgentIconSchema.default('custom'),
  provider: aiProviderKindSchema,
  model: z.string(),
});
export type DraftAgentWithAiResult = z.infer<typeof draftAgentWithAiResultSchema>;

export const agentFindingSeveritySchema = z.enum(['critical', 'warning', 'suggestion']);
export type AgentFindingSeverity = z.infer<typeof agentFindingSeveritySchema>;

export const agentFindingStatusSchema = z.enum(['active', 'dismissed']);
export type AgentFindingStatus = z.infer<typeof agentFindingStatusSchema>;

export const agentReviewFindingSchema = z.object({
  id: z.string().min(1),
  runId: z.string().min(1),
  severity: agentFindingSeveritySchema,
  title: z.string().min(1),
  explanation: z.string(),
  commentBody: z.string(),
  path: z.string().nullable().default(null),
  side: diffSideSchema.nullable().default(null),
  startLine: z.number().int().positive().nullable().default(null),
  endLine: z.number().int().positive().nullable().default(null),
  outsidePr: z.boolean().default(false),
  anchorNote: z.string().nullable().default(null),
  draftId: z.string().nullable().default(null),
  draftActive: z.boolean().default(false),
  status: agentFindingStatusSchema.default('active'),
});
export type AgentReviewFinding = z.infer<typeof agentReviewFindingSchema>;

export const agentReviewRunStatusSchema = z.enum([
  'running',
  'completed',
  'failed',
  'cancelled',
]);
export type AgentReviewRunStatus = z.infer<typeof agentReviewRunStatusSchema>;

export const agentReviewRunSchema = z.object({
  id: z.string().min(1),
  owner: z.string().min(1),
  repo: z.string().min(1),
  prNumber: z.number().int().positive(),
  snapshotId: z.string().min(1),
  headSha: z.string().min(1),
  agentId: z.string().min(1),
  agentName: z.string().min(1),
  agentRole: z.string().min(1),
  agentIcon: reviewAgentIconSchema.default('custom'),
  status: agentReviewRunStatusSchema,
  codeAccessMode: z.enum(['pr-checkout', 'diff-only']).default('pr-checkout'),
  codeView: z
    .enum(['pr-checkout', 'pr-head-copies', 'working-tree', 'diff-only'])
    .nullable()
    .default(null),
  provider: aiProviderKindSchema,
  model: z.string(),
  summary: z.string().nullable().default(null),
  findings: z.array(agentReviewFindingSchema).default([]),
  error: z.string().nullable().default(null),
  aiCredits: z.number().nonnegative().default(0),
  costUsd: z.number().nonnegative().default(0),
  durationMs: z.number().int().nonnegative().default(0),
  createdAt: z.string(),
  updatedAt: z.string(),
  completedAt: z.string().nullable().default(null),
});
export type AgentReviewRun = z.infer<typeof agentReviewRunSchema>;

export const launchAgentReviewsInputSchema = z.object({
  agentIds: z.array(z.string().min(1)).min(1).max(10),
  snapshotId: z.string().min(1).optional(),
  usePrCheckout: z.boolean().default(true),
  modelOverrides: z.record(z.string(), z.string().min(1).max(200)).optional(),
  effortOverride: reasoningEffortSchema.optional(),
  providerOverride: aiProviderKindSchema.optional(),
  approveRemoteTransmission: z.boolean().default(false),
});
export type LaunchAgentReviewsInput = z.infer<typeof launchAgentReviewsInputSchema>;

export const updateAgentFindingInputSchema = z.object({
  action: z.enum(['dismiss', 'restore-draft', 'update-comment']),
  commentBody: z.string().min(1).max(16000).optional(),
});
export type UpdateAgentFindingInput = z.infer<typeof updateAgentFindingInputSchema>;
