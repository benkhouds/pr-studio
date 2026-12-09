import { describe, expect, it } from 'vitest';
import type { AiConfig, AiModelsCatalog } from '@pr-studio/contracts';
import {
  estimateDepthPlans,
  isSafeAutoModel,
  parseUsageMultiplier,
  resolveGuidedStagePlan,
} from './model-router.js';

const baseAiConfig: AiConfig = {
  provider: 'copilot-cli',
  model: 'claude-sonnet-5.5',
  maxContextChars: 120_000,
  remoteEnabled: false,
  autoRouteByComplexity: true,
  maxAiCreditsPerCall: 120,
  maxUsdPerCall: 1.5,
  prCreditWarningThreshold: 3,
};

const sampleCatalog: AiModelsCatalog = {
  copilot: [
    { id: 'claude-opus-5.5', name: 'Claude Opus 5.5', usageMultiplier: '15x', costTier: 'very_high' },
    { id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash', usageMultiplier: '14x', costTier: 'very_high' },
    { id: 'claude-haiku-5.5', name: 'Claude Haiku 5.5', usageMultiplier: '0.33x', costTier: 'low' },
    { id: 'claude-sonnet-5.5', name: 'Claude Sonnet 5.5', usageMultiplier: '1x', costTier: 'medium' },
    { id: 'gpt-6.2-astra', name: 'GPT-6.2 Astra', usageMultiplier: '1x', costTier: 'high' },
  ],
  claude: [
    { id: 'haiku', name: 'Haiku', costTier: 'low' },
    { id: 'sonnet', name: 'Sonnet', costTier: 'medium' },
    { id: 'opus', name: 'Opus', costTier: 'high' },
  ],
  copilotSource: 'fallback',
  claudeSource: 'fallback',
  fetchedAt: '2026-01-01T00:00:00Z',
};

describe('guided-review model router', () => {
  it('parses usage multipliers and blocks >1x / opus / gemini-3.8-flash from auto routing', () => {
    expect(parseUsageMultiplier('0.33x')).toBe(0.33);
    expect(parseUsageMultiplier('15x')).toBe(15);
    expect(parseUsageMultiplier(undefined)).toBe(1);

    expect(
      isSafeAutoModel('copilot-cli', { id: 'claude-opus-5.5', name: 'Opus', usageMultiplier: '15x', costTier: 'very_high' }),
    ).toBe(false);
    expect(
      isSafeAutoModel('copilot-cli', { id: 'gemini-3.8-flash', name: 'Flash', usageMultiplier: '14x', costTier: 'very_high' }),
    ).toBe(false);
    expect(
      isSafeAutoModel('copilot-cli', { id: 'claude-sonnet-5.5', name: 'Sonnet', usageMultiplier: '1x', costTier: 'medium' }),
    ).toBe(true);
    expect(
      isSafeAutoModel('copilot-cli', { id: 'claude-haiku-5.5', name: 'Haiku', usageMultiplier: '0.33x', costTier: 'low' }),
    ).toBe(true);
  });

  it('routes quick/standard/deep depths exclusively to <=1x Copilot models by default', () => {
    const quick = resolveGuidedStagePlan(baseAiConfig, 'quick', sampleCatalog);
    expect(quick.stage1Model).toBe('claude-haiku-5.5');
    expect(quick.runStage2DeepAudit).toBe(false);

    const standard = resolveGuidedStagePlan(baseAiConfig, 'standard', sampleCatalog);
    expect(standard.stage1Model).toBe('claude-sonnet-5.5');
    expect(standard.mapModel).toBe('claude-haiku-5.5');
    expect(standard.runStage2DeepAudit).toBe(false);

    const deep = resolveGuidedStagePlan(baseAiConfig, 'deep', sampleCatalog);
    expect(deep.stage1Model).toBe('claude-sonnet-5.5');
    expect(deep.stage2Model).toBe('gpt-6.2-astra');
    expect(deep.runStage2DeepAudit).toBe(true);
  });

  it('respects explicit user model overrides even when >1x', () => {
    const plan = resolveGuidedStagePlan(baseAiConfig, 'standard', sampleCatalog, {
      modelOverride: 'claude-opus-5.5',
      effortOverride: 'high',
    });
    expect(plan.stage1Model).toBe('claude-opus-5.5');
    expect(plan.stage1Effort).toBe('high');
  });

  it('builds depth estimates with credit projections', () => {
    const estimates = estimateDepthPlans(baseAiConfig, sampleCatalog, {
      willUseMapReduce: false,
      functionalFileCount: 5,
      totalFunctionalPatchChars: 5000,
      highRiskCount: 2,
    });
    expect(estimates.quick.estimatedCredits).toBeLessThanOrEqual(estimates.standard.estimatedCredits);
    expect(estimates.standard.estimatedCredits).toBeLessThan(estimates.deep.estimatedCredits);
  });
});
