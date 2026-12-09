import { z } from 'zod';
import { aiUsageRecordSchema } from './ai-workspace.js';
import { repoSegmentSchema } from './identifiers.js';

export const purgeCacheInputSchema = z.union([
  z.object({ all: z.literal(true) }),
  z.object({ owner: repoSegmentSchema, repo: repoSegmentSchema, number: z.number().int().positive() }),
]);
export type PurgeCacheInput = z.infer<typeof purgeCacheInputSchema>;

export interface UsageTotals {
  calls: number;
  cacheHits: number;
  failedCalls: number;
  unknownUsageCalls: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  reasoningTokens: number;
  aiCredits: number;
  premiumRequests: number;
  costUsd: number;
  durationMs: number;
}

export interface UsageGroup {
  key: string;
  totals: UsageTotals;
}

export interface AiUsageOverview {
  month: string;
  timezone: 'UTC';
  totals: UsageTotals;
  days: UsageGroup[];
  scopes: UsageGroup[];
  operations: UsageGroup[];
  providers: UsageGroup[];
  models: UsageGroup[];
  records: z.infer<typeof aiUsageRecordSchema>[];
}

export interface CacheOverview {
  entries: number;
  fileContents: number;
  contextPacks: number;
  categories: Array<{ name: string; entries: number }>;
}
