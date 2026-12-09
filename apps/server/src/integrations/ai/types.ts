import type {
  AiConfig,
  LinkedSpecRecord,
  PrComplexityScore,
  PullRequestSnapshot,
  ReasoningEffort,
  RecapContextPreview,
  RecapDocument,
  StackAnalysis,
  StackComplexityScore,
} from '@pr-studio/contracts';
import type { AiTelemetry } from './cli-runner.js';

export interface RecapContextItem {
  prNumber: number;
  snapshotId: string;
  owner: string;
  repo: string;
  path: string;
  previousPath: string | null;
  status: string;
  additions: number;
  deletions: number;
  attribution?: 'introduced' | 'inherited';
  excerpt: string;
  hunks: PullRequestSnapshot['files'][number]['reviewableLines']['hunks'];
}

export interface RecapGenerationInput {
  scopeKind: 'pr' | 'stack';
  scopeKey: string;
  snapshots: PullRequestSnapshot[];
  stackAnalysis?: StackAnalysis;
  complexity?: PrComplexityScore | StackComplexityScore;
  linkedSpecs?: LinkedSpecRecord[];
  architecturalNotes?: string;
  effort?: ReasoningEffort;
  modelOverride?: string;
  contextItems: RecapContextItem[];
  preview: RecapContextPreview;
  signal?: AbortSignal;
}

export interface RecapProviderResult {
  provider: string;
  model: string;
  document: RecapDocument;
  telemetry?: AiTelemetry;
}

export interface RecapProvider {
  readonly id: string;
  readonly model: string;
  readonly isRemote: boolean;
  generate(input: RecapGenerationInput): Promise<RecapProviderResult>;
}

export type RecapProviderFactory = (config: AiConfig) => RecapProvider;
