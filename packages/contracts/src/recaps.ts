import { z } from 'zod';
import {
  aiUsageRecordSchema,
  prComplexityScoreSchema,
  prKindSchema,
  reasoningEffortSchema,
  stackComplexityScoreSchema,
} from './ai-workspace.js';
import { codeCitationSchema, diffSideSchema, repoSegmentSchema } from './identifiers.js';
import { aiProviderKindSchema } from './system.js';

export const recapArchitectureLayerSchema = z.object({
  name: z.string().min(1),
  summary: z.string(),
  modules: z.array(z.string()),
  dataFlow: z.string().optional(),
});
export type RecapArchitectureLayer = z.infer<typeof recapArchitectureLayerSchema>;

export const recapChangeMapItemSchema = z.object({
  id: z.string().min(1),
  functionalChange: z.string().min(1),
  layer: z.string().min(1),
  explanation: z.string(),
  uncertainty: z.string().optional(),
  citations: z.array(codeCitationSchema),
});
export type RecapChangeMapItem = z.infer<typeof recapChangeMapItemSchema>;

export const recapReviewGuidanceSchema = z.object({
  entryPoints: z.array(z.string()),
  crossLayerInteractions: z.array(z.string()),
  testCoverage: z.array(z.string()),
  risks: z.array(z.string()),
});
export type RecapReviewGuidance = z.infer<typeof recapReviewGuidanceSchema>;

export const recapStackEntrySchema = z.object({
  prNumber: z.number().int().positive(),
  title: z.string(),
  contribution: z.string(),
  dependsOnPrNumbers: z.array(z.number().int().positive()),
  introducedFilesCount: z.number().int().nonnegative(),
  inheritedFilesCount: z.number().int().nonnegative(),
});
export type RecapStackEntry = z.infer<typeof recapStackEntrySchema>;

export const recapHumanJudgmentItemSchema = z.object({
  path: z.string().min(1),
  priority: z.enum(['high', 'medium', 'low']),
  reason: z.string(),
  citations: z.array(codeCitationSchema).default([]),
});
export type RecapHumanJudgmentItem = z.infer<typeof recapHumanJudgmentItemSchema>;

export const recapSpecAlignmentItemSchema = z.object({
  requirement: z.string().min(1),
  status: z.enum(['covered', 'partial', 'missing', 'out-of-scope', 'unclear']),
  notes: z.string(),
  citations: z.array(codeCitationSchema).default([]),
});
export type RecapSpecAlignmentItem = z.infer<typeof recapSpecAlignmentItemSchema>;

export const recapDocumentSchema = z.object({
  prKind: prKindSchema.optional(),
  functionalIntent: z.object({
    summary: z.string(),
    behavioralChanges: z.array(z.string()),
    uncertainties: z.array(z.string()),
  }),
  architecture: z.object({
    overview: z.string(),
    layers: z.array(recapArchitectureLayerSchema),
    flowNotes: z.array(z.string()),
  }),
  changeMap: z.array(recapChangeMapItemSchema),
  reviewGuidance: recapReviewGuidanceSchema,
  humanJudgmentFocus: z.array(recapHumanJudgmentItemSchema).optional(),
  lowRiskMechanicalFiles: z.array(z.string()).optional(),
  specAlignment: z.array(recapSpecAlignmentItemSchema).optional(),
  stackBreakdown: z.array(recapStackEntrySchema).optional(),
});
export type RecapDocument = z.infer<typeof recapDocumentSchema>;

export const recapContextPreviewSchema = z.object({
  scopeKind: z.enum(['pr', 'stack']),
  scopeKey: z.string(),
  provider: z.string(),
  model: z.string(),
  isRemoteProvider: z.boolean(),
  requiresRemoteApproval: z.boolean(),
  totalChars: z.number().int().nonnegative(),
  maxContextChars: z.number().int().positive(),
  truncated: z.boolean(),
  excludedFiles: z.array(
    z.object({
      path: z.string(),
      reason: z.string(),
    }),
  ),
  includedItems: z.array(
    z.object({
      prNumber: z.number().int().positive(),
      path: z.string(),
      chars: z.number().int().nonnegative(),
      attribution: z.enum(['introduced', 'inherited']).optional(),
    }),
  ),
  complexity: z.union([prComplexityScoreSchema, stackComplexityScoreSchema]).optional(),
  estimatedInputTokens: z.number().int().nonnegative().optional(),
  linkedSpecsCount: z.number().int().nonnegative().optional(),
  willUseMapReduce: z.boolean().optional(),
});
export type RecapContextPreview = z.infer<typeof recapContextPreviewSchema>;

export const recapRecordSchema = z.object({
  id: z.string().min(1),
  scopeKind: z.enum(['pr', 'stack']),
  scopeKey: z.string().min(1),
  revisionNumber: z.number().int().positive(),
  snapshotIds: z.array(z.string()),
  provider: z.string(),
  model: z.string(),
  generatedDocument: recapDocumentSchema,
  editedDocument: recapDocumentSchema.nullable(),
  hasUserEdits: z.boolean(),
  isStale: z.boolean(),
  staleReason: z.string().optional(),
  rejectedCitationsCount: z.number().int().nonnegative(),
  usage: aiUsageRecordSchema.nullable().optional(),
  complexity: z.union([prComplexityScoreSchema, stackComplexityScoreSchema]).nullable().optional(),
  optimizationHint: z.string().nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type RecapRecord = z.infer<typeof recapRecordSchema>;

export const recapGenerationStatusSchema = z.object({
  scopeKind: z.enum(['pr', 'stack']),
  scopeKey: z.string().min(1),
  status: z.enum(['in_progress', 'succeeded', 'failed']),
  startedAt: z.string(),
  updatedAt: z.string(),
  error: z.string().nullable().optional(),
});
export type RecapGenerationStatus = z.infer<typeof recapGenerationStatusSchema>;

export const generatePrRecapInputSchema = z.object({
  snapshotId: z.string().min(1),
  architecturalNotes: z.string().max(4000).optional(),
  providerOverride: aiProviderKindSchema.optional(),
  modelOverride: z.string().max(200).optional(),
  effortOverride: reasoningEffortSchema.optional(),
  approveRemoteTransmission: z.boolean().default(false),
});
export type GeneratePrRecapInput = z.infer<typeof generatePrRecapInputSchema>;

export const generateStackRecapInputSchema = z.object({
  architecturalNotes: z.string().max(4000).optional(),
  providerOverride: aiProviderKindSchema.optional(),
  modelOverride: z.string().max(200).optional(),
  effortOverride: reasoningEffortSchema.optional(),
  approveRemoteTransmission: z.boolean().default(false),
});
export type GenerateStackRecapInput = z.infer<typeof generateStackRecapInputSchema>;

export const saveRecapEditsInputSchema = z.object({
  editedDocument: recapDocumentSchema,
});
export type SaveRecapEditsInput = z.infer<typeof saveRecapEditsInputSchema>;

export const prStackSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(120),
  owner: repoSegmentSchema,
  repo: repoSegmentSchema,
  orderedPrNumbers: z.array(z.number().int().positive()).min(1).max(20),
  notes: z.string().max(4000).default(''),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type PrStack = z.infer<typeof prStackSchema>;

export const createStackInputSchema = z.object({
  name: z.string().min(1).max(120),
  owner: repoSegmentSchema,
  repo: repoSegmentSchema,
  orderedPrNumbers: z.array(z.number().int().positive()).min(1).max(20),
  notes: z.string().max(4000).default(''),
});
export type CreateStackInput = z.infer<typeof createStackInputSchema>;

export const updateStackInputSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  orderedPrNumbers: z.array(z.number().int().positive()).min(1).max(20).optional(),
  notes: z.string().max(4000).optional(),
});
export type UpdateStackInput = z.infer<typeof updateStackInputSchema>;

export const stackEntryAnalysisSchema = z.object({
  prNumber: z.number().int().positive(),
  title: z.string(),
  state: z.string(),
  baseRef: z.string(),
  headRef: z.string(),
  baseSha: z.string(),
  mergeBaseSha: z.string(),
  headSha: z.string(),
  snapshotId: z.string(),
  suggestedParentPrNumber: z.number().int().positive().nullable(),
  dependencyStatus: z.enum(['ok', 'missing_parent', 'divergent', 'cycle']),
  introducedFiles: z.array(z.string()),
  inheritedFiles: z.array(z.string()),
  totalChangedFiles: z.number().int().nonnegative(),
});
export type StackEntryAnalysis = z.infer<typeof stackEntryAnalysisSchema>;

export const stackAnalysisSchema = z.object({
  stack: prStackSchema,
  entries: z.array(stackEntryAnalysisSchema),
  suggestedOrder: z.array(z.number().int().positive()),
  hasCycle: z.boolean(),
  warnings: z.array(z.string()),
  canComputeCombinedDiff: z.boolean(),
});
export type StackAnalysis = z.infer<typeof stackAnalysisSchema>;

export const discoveredStackSchema = z.object({
  owner: repoSegmentSchema,
  repo: repoSegmentSchema,
  prs: z.array(z.object({
    number: z.number().int().positive(),
    title: z.string(),
    state: z.string(),
    baseRef: z.string(),
    headRef: z.string(),
    dependsOn: z.array(z.number().int().positive()),
  })),
  warnings: z.array(z.string()),
});
export type DiscoveredStack = z.infer<typeof discoveredStackSchema>;

export const explainSelectionInputSchema = z.object({
  snapshotId: z.string().min(1),
  path: z.string().min(1),
  side: diffSideSchema,
  startLine: z.number().int().positive(),
  endLine: z.number().int().positive(),
  selectedCode: z.string().min(1).max(20000),
  question: z.string().max(1000).optional(),
  approveRemoteTransmission: z.boolean().default(false),
});
export type ExplainSelectionInput = z.infer<typeof explainSelectionInputSchema>;

export const codeUsageReferenceSchema = z.object({
  path: z.string().min(1),
  side: diffSideSchema,
  line: z.number().int().positive(),
  preview: z.string(),
  symbol: z.string(),
  kind: z.enum(['definition', 'call', 'import', 'reference']),
  inCurrentFile: z.boolean(),
});
export type CodeUsageReference = z.infer<typeof codeUsageReferenceSchema>;

export const codeExplanationSchema = z.object({
  provider: z.string(),
  model: z.string(),
  path: z.string().min(1),
  side: diffSideSchema,
  startLine: z.number().int().positive(),
  endLine: z.number().int().positive(),
  summary: z.string(),
  detailedExplanation: z.array(z.string()),
  keySymbols: z.array(
    z.object({
      name: z.string(),
      role: z.string(),
    }),
  ),
  usageSummary: z.string(),
  usages: z.array(codeUsageReferenceSchema),
  potentialGotchas: z.array(z.string()),
  usage: aiUsageRecordSchema.nullable().optional(),
});
export type CodeExplanation = z.infer<typeof codeExplanationSchema>;
