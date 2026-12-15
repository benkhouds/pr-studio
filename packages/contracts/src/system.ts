import { z } from 'zod';
import {
  diffViewModeSchema,
  fileListModeSchema,
  fileScopeModeSchema,
  repoSegmentSchema,
  themePreferenceSchema,
} from './identifiers.js';

export const prWorkspaceTabSchema = z.enum([
  'overview',
  'story',
  'review',
  'agents',
  'chat',
  'stack',
]);
export type PrWorkspaceTab = z.infer<typeof prWorkspaceTabSchema>;

export const savedPrQueryPresetSchema = z.enum([
  'repo',
  'review_requested',
  'team_review',
  'authored',
  'custom',
]);
export type SavedPrQueryPreset = z.infer<typeof savedPrQueryPresetSchema>;

export const prAuthorListSchema = z.array(z.string().regex(/^[a-z\d][a-z\d-]{0,38}$/i)).max(5);
export const prInboxStateSchema = z.enum(['open', 'closed', 'merged', 'all']);

export const savedPrQuerySchema = z.object({
  id: z.string().min(1).max(80),
  name: z.string().min(1).max(80),
  preset: savedPrQueryPresetSchema.default('custom'),
  repo: z.string().max(160).optional(),
  owner: z.string().max(80).optional(),
  author: z.string().max(80).optional(),
  authors: prAuthorListSchema.optional(),
  team: z.string().max(120).optional(),
  state: prInboxStateSchema.default('open'),
  text: z.string().max(200).optional(),
});
export type SavedPrQuery = z.infer<typeof savedPrQuerySchema>;

export const openPrTabSchema = z.object({
  owner: repoSegmentSchema,
  repo: repoSegmentSchema,
  number: z.number().int().positive(),
  title: z.string().optional(),
  state: z.enum(['OPEN', 'CLOSED', 'MERGED']).optional(),
  draft: z.boolean().optional(),
  stackId: z.string().optional(),
});
export type OpenPrTab = z.infer<typeof openPrTabSchema>;

export const recentPrEntrySchema = z.object({
  owner: repoSegmentSchema,
  repo: repoSegmentSchema,
  number: z.number().int().positive(),
  title: z.string(),
  state: z.enum(['OPEN', 'CLOSED', 'MERGED']),
  draft: z.boolean().default(false),
  author: z.string(),
  viewedAt: z.string(),
});
export type RecentPrEntry = z.infer<typeof recentPrEntrySchema>;

export const aiProviderKindSchema = z.enum([
  'local-analyzer',
  'copilot-cli',
  'claude-cli',
  'ollama',
  'openai-compatible',
  'openai',
  'anthropic',
]);
export type AiProviderKind = z.infer<typeof aiProviderKindSchema>;

export const modelTierMappingSchema = z.object({
  low: z.string().min(1).max(200).optional(),
  medium: z.string().min(1).max(200).optional(),
  high: z.string().min(1).max(200).optional(),
});
export type ModelTierMapping = z.infer<typeof modelTierMappingSchema>;

export const aiConfigSchema = z.object({
  provider: aiProviderKindSchema.default('copilot-cli'),
  baseUrl: z.string().url().optional(),
  model: z.string().min(1).max(200).optional(),
  maxContextChars: z.number().int().min(4000).max(600000).default(240000),
  remoteEnabled: z.boolean().default(false),
  autoRouteByComplexity: z.boolean().default(true),
  maxAiCreditsPerCall: z.number().min(30).max(5000).default(120),
  maxUsdPerCall: z.number().min(0.05).max(50).default(1.5),
  prCreditWarningThreshold: z.number().min(1).max(1000).default(15),
  modelTiers: z
    .object({
      copilot: modelTierMappingSchema.optional(),
      claude: modelTierMappingSchema.optional(),
    })
    .optional(),
});
export type AiConfig = z.infer<typeof aiConfigSchema>;

export const userPreferencesSchema = z.object({
  theme: themePreferenceSchema.default('system'),
  defaultPrTab: prWorkspaceTabSchema.default('story'),
  diffViewMode: diffViewModeSchema.default('split'),
  fileScopeMode: fileScopeModeSchema.default('changes'),
  fileListMode: fileListModeSchema.default('tree'),
  codeFontSize: z.number().min(11).max(20).default(12.5),
  leftPanelWidth: z.number().int().min(200).max(520).default(280),
  rightPanelWidth: z.number().int().min(260).max(560).default(340),
  leftPanelCollapsed: z.boolean().default(false),
  rightPanelCollapsed: z.boolean().default(false),
  recentRepos: z.array(z.string()).max(20).default([]),
  recentPrs: z.array(recentPrEntrySchema).max(15).default([]),
  savedQueries: z.array(savedPrQuerySchema).max(30).default([]),
  openPrTabs: z.array(openPrTabSchema).max(20).default([]),
  repositoryWorkspaces: z.record(z.string(), z.string().min(1).max(1000)).default({}),
  /** Lowercase owner/repo slugs that use a PR Studio-managed clone when no local checkout is linked. */
  managedCloneRepos: z.array(z.string().min(3).max(200)).max(50).default([]),
  aiConfig: aiConfigSchema.default({
    provider: 'copilot-cli',
    maxContextChars: 240000,
    remoteEnabled: false,
    autoRouteByComplexity: true,
    maxAiCreditsPerCall: 120,
    maxUsdPerCall: 1.5,
    prCreditWarningThreshold: 15,
  }),
});
export type UserPreferences = z.infer<typeof userPreferencesSchema>;

export const updatePreferencesSchema = userPreferencesSchema.partial().extend({
  aiConfig: aiConfigSchema.partial().optional(),
});
export type UpdatePreferencesInput = z.infer<typeof updatePreferencesSchema>;

export const ghDiagnosticsSchema = z.object({
  installed: z.boolean(),
  version: z.string().optional(),
  authenticated: z.boolean(),
  host: z.string(),
  login: z.string().optional(),
  scopes: z.array(z.string()),
  error: z.string().optional(),
  remediation: z.array(z.string()),
});
export type GhDiagnostics = z.infer<typeof ghDiagnosticsSchema>;

export const localCliStatusSchema = z.object({
  installed: z.boolean(),
  version: z.string().optional(),
});
export type LocalCliStatus = z.infer<typeof localCliStatusSchema>;

export const aiModelCatalogEntrySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string().optional(),
  costTier: z.enum(['low', 'medium', 'high', 'very_high', 'unknown']).default('unknown'),
  usageMultiplier: z.string().optional(),
  recommendedFor: z.enum(['fast', 'balanced', 'reasoning']).optional(),
  isDefault: z.boolean().optional(),
});
export type AiModelCatalogEntry = z.infer<typeof aiModelCatalogEntrySchema>;

export const aiModelsCatalogSchema = z.object({
  copilot: z.array(aiModelCatalogEntrySchema),
  claude: z.array(aiModelCatalogEntrySchema),
  copilotSource: z.enum(['live-acp', 'fallback']),
  claudeSource: z.enum(['local-cache', 'fallback']),
  fetchedAt: z.string(),
});
export type AiModelsCatalog = z.infer<typeof aiModelsCatalogSchema>;

export const sessionInfoSchema = z.object({
  token: z.string().min(1),
  dataDir: z.string(),
  host: z.string(),
  port: z.number().int(),
  aiEnvConfigured: z.object({
    openai: z.boolean(),
    anthropic: z.boolean(),
    customKey: z.boolean(),
  }),
  localClis: z
    .object({
      copilot: localCliStatusSchema,
      claude: localCliStatusSchema,
    })
    .optional(),
  adoPatConfigured: z.boolean().optional(),
});
export type SessionInfo = z.infer<typeof sessionInfoSchema>;

export const apiErrorSchema = z.object({
  error: z.string(),
  code: z.string().optional(),
  details: z.unknown().optional(),
});
export type ApiError = z.infer<typeof apiErrorSchema>;
