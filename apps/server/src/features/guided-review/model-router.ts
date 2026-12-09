import type {
  AiConfig,
  AiModelCatalogEntry,
  AiModelsCatalog,
  AiProviderKind,
  GuidedDepthEstimate,
  GuidedReviewDepth,
  ReasoningEffort,
} from '@pr-studio/contracts';
import {
  DEFAULT_CLAUDE_MODEL_TIERS,
  DEFAULT_COPILOT_MODEL_TIERS,
} from '../../integrations/ai/model-catalog.js';

export interface GuidedStagePlan {
  provider: AiProviderKind;
  stage1Model: string;
  stage1Effort: ReasoningEffort;
  mapModel: string;
  mapEffort: ReasoningEffort;
  stage2Model: string;
  stage2Effort: ReasoningEffort;
  runStage2DeepAudit: boolean;
}

const COPILOT_FAST_PREFS = ['claude-haiku-5.5', 'gpt-6.1-terra', 'mai-code-2', 'gpt-6-luna'];
const COPILOT_BALANCED_PREFS = ['claude-sonnet-5.5', 'gpt-6.2-sol', 'gpt-5.3-codex', 'claude-sonnet-5'];
const COPILOT_REASONING_PREFS = ['gpt-6.2-astra', 'gpt-5.6-sol', 'claude-sonnet-5.5', 'gpt-6.2-sol'];

export function parseUsageMultiplier(multiplier?: string | null): number {
  if (!multiplier) return 1;
  const match = /([0-9]+(?:\.[0-9]+)?)\s*x/i.exec(multiplier.trim());
  if (!match) return 1;
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) ? parsed : 1;
}

export function isSafeAutoModel(
  provider: AiProviderKind,
  entry: AiModelCatalogEntry,
): boolean {
  const id = entry.id.trim().toLowerCase();
  if (!id || id === 'auto') return false;
  if (parseUsageMultiplier(entry.usageMultiplier) > 1) return false;
  if (provider === 'copilot-cli') {
    // Hard safeguard against high-multiplier Copilot models even if multiplier metadata is absent
    if (id.includes('opus') || id.includes('gemini-3.8-flash')) {
      return false;
    }
  }
  return true;
}

function pickPreferredCatalogModel(
  provider: AiProviderKind,
  catalogEntries: AiModelCatalogEntry[],
  preferredIds: string[],
  fallbackId: string,
): string {
  const safeEntries = catalogEntries.filter((entry) => isSafeAutoModel(provider, entry));
  for (const pref of preferredIds) {
    const found = safeEntries.find((e) => e.id.toLowerCase() === pref.toLowerCase());
    if (found) return found.id;
  }
  if (safeEntries.length > 0) {
    return safeEntries[0]!.id;
  }
  return fallbackId;
}

export function resolveGuidedStagePlan(
  aiConfig: AiConfig,
  depth: GuidedReviewDepth,
  catalog: AiModelsCatalog,
  overrides?: {
    providerOverride?: AiProviderKind;
    modelOverride?: string;
    effortOverride?: ReasoningEffort;
  },
): GuidedStagePlan {
  const provider = overrides?.providerOverride ?? aiConfig.provider;
  const explicitModel = overrides?.modelOverride?.trim();
  const explicitEffort = overrides?.effortOverride;

  if (provider === 'local-analyzer') {
    return {
      provider: 'local-analyzer',
      stage1Model: 'structural-v1',
      stage1Effort: 'low',
      mapModel: 'structural-v1',
      mapEffort: 'low',
      stage2Model: 'structural-v1',
      stage2Effort: 'low',
      runStage2DeepAudit: false,
    };
  }

  if (provider === 'copilot-cli') {
    const fast = pickPreferredCatalogModel(
      'copilot-cli',
      catalog.copilot,
      COPILOT_FAST_PREFS,
      DEFAULT_COPILOT_MODEL_TIERS.low,
    );
    const balanced = pickPreferredCatalogModel(
      'copilot-cli',
      catalog.copilot,
      COPILOT_BALANCED_PREFS,
      DEFAULT_COPILOT_MODEL_TIERS.medium,
    );
    const reasoning = pickPreferredCatalogModel(
      'copilot-cli',
      catalog.copilot,
      COPILOT_REASONING_PREFS,
      DEFAULT_COPILOT_MODEL_TIERS.high,
    );

    if (depth === 'quick') {
      return {
        provider,
        stage1Model: explicitModel || fast,
        stage1Effort: explicitEffort ?? 'low',
        mapModel: fast,
        mapEffort: 'low',
        stage2Model: reasoning,
        stage2Effort: 'medium',
        runStage2DeepAudit: false,
      };
    }

    if (depth === 'deep') {
      return {
        provider,
        stage1Model: explicitModel || balanced,
        stage1Effort: explicitEffort ?? 'medium',
        mapModel: fast,
        mapEffort: 'low',
        stage2Model: explicitModel || reasoning,
        stage2Effort: explicitEffort ?? 'high',
        runStage2DeepAudit: true,
      };
    }

    return {
      provider,
      stage1Model: explicitModel || balanced,
      stage1Effort: explicitEffort ?? 'medium',
      mapModel: fast,
      mapEffort: 'low',
      stage2Model: reasoning,
      stage2Effort: 'high',
      runStage2DeepAudit: false,
    };
  }

  if (provider === 'claude-cli') {
    const fast = DEFAULT_CLAUDE_MODEL_TIERS.low;
    const balanced = DEFAULT_CLAUDE_MODEL_TIERS.medium;
    const reasoning = DEFAULT_CLAUDE_MODEL_TIERS.high;

    if (depth === 'quick') {
      return {
        provider,
        stage1Model: explicitModel || fast,
        stage1Effort: explicitEffort ?? 'low',
        mapModel: fast,
        mapEffort: 'low',
        stage2Model: reasoning,
        stage2Effort: 'medium',
        runStage2DeepAudit: false,
      };
    }
    if (depth === 'deep') {
      return {
        provider,
        stage1Model: explicitModel || balanced,
        stage1Effort: explicitEffort ?? 'medium',
        mapModel: fast,
        mapEffort: 'low',
        stage2Model: explicitModel || reasoning,
        stage2Effort: explicitEffort ?? 'high',
        runStage2DeepAudit: true,
      };
    }
    return {
      provider,
      stage1Model: explicitModel || balanced,
      stage1Effort: explicitEffort ?? 'medium',
      mapModel: fast,
      mapEffort: 'low',
      stage2Model: reasoning,
      stage2Effort: 'high',
      runStage2DeepAudit: false,
    };
  }

  const fallbackModel =
    explicitModel ||
    aiConfig.model ||
    (provider === 'anthropic' ? 'claude-sonnet-4-20250514' : 'gpt-4.1-mini');
  const defaultEffort: ReasoningEffort =
    depth === 'quick' ? 'low' : depth === 'deep' ? 'high' : 'medium';

  return {
    provider,
    stage1Model: fallbackModel,
    stage1Effort: explicitEffort ?? defaultEffort,
    mapModel: fallbackModel,
    mapEffort: 'low',
    stage2Model: fallbackModel,
    stage2Effort: explicitEffort ?? 'high',
    runStage2DeepAudit: depth === 'deep',
  };
}

export function estimateDepthPlans(
  aiConfig: AiConfig,
  catalog: AiModelsCatalog,
  opts: {
    functionalFileCount: number;
    willUseMapReduce: boolean;
    totalFunctionalPatchChars: number;
    highRiskCount: number;
  },
): Record<GuidedReviewDepth, GuidedDepthEstimate> {
  const mapBatches = opts.willUseMapReduce
    ? Math.max(2, Math.ceil(opts.totalFunctionalPatchChars / Math.max(40_000, aiConfig.maxContextChars * 0.72)))
    : 0;

  const estimateFor = (depth: GuidedReviewDepth): GuidedDepthEstimate => {
    const plan = resolveGuidedStagePlan(aiConfig, depth, catalog);
    if (plan.provider === 'local-analyzer') {
      return {
        provider: plan.provider,
        model: plan.stage1Model,
        effort: plan.stage1Effort,
        estimatedCredits: 0,
        willUseMapReduce: false,
      };
    }

    const baseCredits = opts.functionalFileCount === 0 ? 0 : 1 + mapBatches;
    const stage2Extra =
      depth === 'deep' && opts.functionalFileCount > 0
        ? Math.min(2, Math.max(1, opts.highRiskCount))
        : 0;

    return {
      provider: plan.provider,
      model: depth === 'deep' ? `${plan.stage1Model} → ${plan.stage2Model}` : plan.stage1Model,
      effort: plan.stage1Effort,
      estimatedCredits: Number((baseCredits + stage2Extra).toFixed(2)),
      willUseMapReduce: opts.willUseMapReduce,
    };
  };

  return {
    quick: estimateFor('quick'),
    standard: estimateFor('standard'),
    deep: estimateFor('deep'),
  };
}
