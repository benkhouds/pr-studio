import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CLAUDE_MODEL_TIERS,
  DEFAULT_COPILOT_MODEL_TIERS,
  parseClaudeCatalogJson,
  parseCopilotAcpModelsResult,
} from './model-catalog.js';

describe('model-catalog', () => {
  it('parses Copilot ACP availableModels, deduplicates auto, and preserves usage multipliers & cost tiers', () => {
    const entries = parseCopilotAcpModelsResult({
      models: {
        currentModelId: 'claude-sonnet-5.5',
        availableModels: [
          { modelId: 'auto', name: 'Auto', description: 'Let Copilot pick' },
          {
            modelId: 'auto',
            name: 'Auto',
            description: 'Let Copilot pick the best model',
            _meta: { copilotEnablement: 'enabled' },
          },
          {
            modelId: 'claude-haiku-5.5',
            name: 'Claude Haiku 5.5',
            description: 'Lightweight · Low cost',
            _meta: {
              copilotUsage: '1x',
              copilotEnablement: 'enabled',
              copilotPriceCategory: 'low',
            },
          },
          {
            modelId: 'claude-sonnet-5.5',
            name: 'Claude Sonnet 5.5',
            description: 'Versatile · Medium cost',
            _meta: {
              copilotUsage: '1x',
              copilotEnablement: 'enabled',
              copilotPriceCategory: 'medium',
            },
          },
          {
            modelId: 'claude-opus-5.5',
            name: 'Claude Opus 5.5',
            description: 'Powerful · High cost',
            _meta: {
              copilotUsage: '15x',
              copilotEnablement: 'enabled',
              copilotPriceCategory: 'high',
            },
          },
          {
            modelId: 'gpt-6.2-astra',
            name: 'GPT-6.2 Astra',
            description: 'Powerful · Very high cost',
            _meta: {
              copilotUsage: '1x',
              copilotEnablement: 'enabled',
              copilotPriceCategory: 'very_high',
            },
          },
          {
            modelId: 'disabled-model',
            name: 'Disabled',
            _meta: { copilotEnablement: 'disabled' },
          },
        ],
      },
    });

    expect(entries.filter((m) => m.id === 'auto')).toHaveLength(1);
    expect(entries.find((m) => m.id === 'disabled-model')).toBeUndefined();

    const sonnet = entries.find((m) => m.id === 'claude-sonnet-5.5');
    expect(sonnet?.isDefault).toBe(true);
    expect(sonnet?.recommendedFor).toBe('balanced');
    expect(sonnet?.costTier).toBe('medium');

    const opus = entries.find((m) => m.id === 'claude-opus-5.5');
    expect(opus?.usageMultiplier).toBe('15x');
    expect(opus?.recommendedFor).toBe('reasoning');

    const astra = entries.find((m) => m.id === 'gpt-6.2-astra');
    expect(astra?.costTier).toBe('very_high');
    expect(astra?.recommendedFor).toBe('reasoning');
  });

  it('parses Claude Code local model catalog JSON and prepends latest aliases', () => {
    const raw = JSON.stringify({
      catalog: {
        config: {
          models: [
            {
              id: 'claude-opus-5-5',
              name: 'Opus 5.5',
              section: 'main',
              runtime: { family: 'opus', max_input_tokens: 1_000_000 },
              min_claude_code_version: '2.1.280',
            },
            {
              id: 'claude-sonnet-5-5',
              name: 'Sonnet 5.5',
              section: 'main',
              runtime: { family: 'sonnet', max_input_tokens: 1_000_000 },
            },
            {
              id: 'claude-fable-5-2',
              name: 'Fable 5.2',
              section: 'main',
              runtime: { family: 'fable', max_input_tokens: 1_000_000 },
            },
            {
              id: 'claude-haiku-5-5',
              name: 'Haiku 5.5',
              section: 'main',
              runtime: { family: 'haiku', max_input_tokens: 1_000_000 },
            },
            {
              id: 'claude-opus-4-6',
              name: 'Opus 4.6',
              section: 'overflow',
              runtime: { family: 'opus', max_input_tokens: 200_000 },
            },
          ],
        },
      },
    });

    const entries = parseClaudeCatalogJson(raw);
    expect(entries.slice(0, 4).map((e) => e.id)).toEqual(['haiku', 'sonnet', 'opus', 'fable']);

    const opus55 = entries.find((e) => e.id === 'claude-opus-5-5');
    expect(opus55?.recommendedFor).toBe('reasoning');
    expect(opus55?.description).toContain('1M ctx');
    expect(opus55?.description).toContain('CLI >= 2.1.280');

    const fable = entries.find((e) => e.id === 'claude-fable-5-2');
    expect(fable?.recommendedFor).toBe('reasoning');

    const overflow = entries.find((e) => e.id === 'claude-opus-4-6');
    expect(overflow?.description).toContain('Previous gen');
    expect(overflow?.description).toContain('200k ctx');
  });

  it('exposes current default tiers for Copilot and Claude', () => {
    expect(DEFAULT_COPILOT_MODEL_TIERS).toEqual({
      low: 'claude-haiku-5.5',
      medium: 'claude-sonnet-5.5',
      high: 'gpt-6.2-astra',
    });
    expect(DEFAULT_CLAUDE_MODEL_TIERS).toEqual({
      low: 'haiku',
      medium: 'sonnet',
      high: 'opus',
    });
  });
});
