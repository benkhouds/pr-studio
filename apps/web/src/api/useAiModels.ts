import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { AiModelCatalogEntry, AiModelsCatalog } from '@pr-studio/contracts';
import { api } from './client';

export const FALLBACK_COPILOT_MODELS: AiModelCatalogEntry[] = [
  { id: 'auto', name: 'Auto', description: 'Let Copilot pick automatically', costTier: 'unknown' },
  { id: 'claude-haiku-5.5', name: 'Claude Haiku 5.5', description: 'Lightweight · Low cost', costTier: 'low', usageMultiplier: '1x', recommendedFor: 'fast' },
  { id: 'gpt-6-luna', name: 'GPT-6 Luna', description: 'Lightweight · Low cost', costTier: 'low', usageMultiplier: '1x', recommendedFor: 'fast' },
  { id: 'gpt-6.1-terra', name: 'GPT-6.1 Terra', description: 'Versatile · Low cost', costTier: 'low', usageMultiplier: '1x', recommendedFor: 'fast' },
  { id: 'gpt-5.6-luna', name: 'GPT-5.6 Luna', description: 'Lightweight · Low cost', costTier: 'low', usageMultiplier: '1x', recommendedFor: 'fast' },
  { id: 'mai-code-2-flash', name: 'MAI Code 2 Flash', description: 'Lightweight · Low cost', costTier: 'low', usageMultiplier: '1x', recommendedFor: 'fast' },
  { id: 'mai-code-2', name: 'MAI Code 2', description: 'Powerful · Low cost', costTier: 'low', usageMultiplier: '1x', recommendedFor: 'balanced' },
  { id: 'claude-sonnet-5.5', name: 'Claude Sonnet 5.5', description: 'Versatile · Medium cost', costTier: 'medium', usageMultiplier: '1x', recommendedFor: 'balanced', isDefault: true },
  { id: 'claude-sonnet-5', name: 'Claude Sonnet 5', description: 'Versatile · Medium cost', costTier: 'medium', usageMultiplier: '1x', recommendedFor: 'balanced' },
  { id: 'gpt-6.2-sol', name: 'GPT-6.2 Sol', description: 'Powerful · Medium cost', costTier: 'medium', usageMultiplier: '1x', recommendedFor: 'balanced' },
  { id: 'gpt-6.1-sol', name: 'GPT-6.1 Sol', description: 'Powerful · Medium cost', costTier: 'medium', usageMultiplier: '1x', recommendedFor: 'balanced' },
  { id: 'gpt-6-sol', name: 'GPT-6 Sol', description: 'Powerful · Medium cost', costTier: 'medium', usageMultiplier: '1x', recommendedFor: 'balanced' },
  { id: 'gpt-5.3-codex', name: 'GPT-5.3-Codex', description: 'Powerful · Medium cost', costTier: 'medium', usageMultiplier: '1x', recommendedFor: 'balanced' },
  { id: 'gemini-4-neon', name: 'Gemini 4 Neon', description: 'Versatile · Medium cost', costTier: 'medium', usageMultiplier: '1x', recommendedFor: 'balanced' },
  { id: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen', description: 'Versatile · Medium cost', costTier: 'medium', usageMultiplier: '1x', recommendedFor: 'balanced' },
  { id: 'gpt-6.2-astra', name: 'GPT-6.2 Astra', description: 'Powerful · Very high cost', costTier: 'very_high', usageMultiplier: '1x', recommendedFor: 'reasoning' },
  { id: 'gpt-6-astra', name: 'GPT-6 Astra', description: 'Powerful · Very high cost', costTier: 'very_high', usageMultiplier: '1x', recommendedFor: 'reasoning' },
  { id: 'gpt-5.6-sol', name: 'GPT-5.6 Sol', description: 'Powerful · High cost', costTier: 'high', usageMultiplier: '1x', recommendedFor: 'reasoning' },
  { id: 'claude-opus-5.5', name: 'Claude Opus 5.5', description: 'Powerful · High cost', costTier: 'high', usageMultiplier: '15x', recommendedFor: 'reasoning' },
  { id: 'gemini-4-carbon', name: 'Gemini 4 Carbon', description: 'Powerful · High cost', costTier: 'high', usageMultiplier: '1x', recommendedFor: 'reasoning' },
  { id: 'gemini-4-argon', name: 'Gemini 4 Argon', description: 'Powerful · High cost', costTier: 'high', usageMultiplier: '1x', recommendedFor: 'reasoning' },
  { id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash', description: 'Versatile · Low cost', costTier: 'low', usageMultiplier: '14x', recommendedFor: 'fast' },
];

export const FALLBACK_CLAUDE_MODELS: AiModelCatalogEntry[] = [
  { id: 'haiku', name: 'Haiku (latest alias)', description: 'Fast', costTier: 'low', recommendedFor: 'fast' },
  { id: 'sonnet', name: 'Sonnet (latest alias)', description: 'Balanced', costTier: 'medium', recommendedFor: 'balanced', isDefault: true },
  { id: 'opus', name: 'Opus (latest alias)', description: 'Reasoning', costTier: 'high', recommendedFor: 'reasoning' },
  { id: 'fable', name: 'Fable (latest alias)', description: 'Reasoning', costTier: 'high', recommendedFor: 'reasoning' },
  { id: 'claude-haiku-5-5', name: 'Haiku 5.5', description: '1M ctx', costTier: 'low', recommendedFor: 'fast' },
  { id: 'claude-sonnet-5-5', name: 'Sonnet 5.5', description: '1M ctx', costTier: 'medium', recommendedFor: 'balanced' },
  { id: 'claude-sonnet-5', name: 'Sonnet 5', description: '1M ctx', costTier: 'medium', recommendedFor: 'balanced' },
  { id: 'claude-opus-5-5', name: 'Opus 5.5', description: '1M ctx', costTier: 'high', recommendedFor: 'reasoning' },
  { id: 'claude-opus-5', name: 'Opus 5', description: '1M ctx', costTier: 'high', recommendedFor: 'reasoning' },
  { id: 'claude-fable-5-2', name: 'Fable 5.2', description: '1M ctx', costTier: 'high', recommendedFor: 'reasoning' },
  { id: 'claude-fable-5-1', name: 'Fable 5.1', description: '1M ctx', costTier: 'high', recommendedFor: 'reasoning' },
  { id: 'claude-fable-5', name: 'Fable 5', description: '1M ctx', costTier: 'high', recommendedFor: 'reasoning' },
];

export function formatModelOptionLabel(entry: AiModelCatalogEntry): string {
  const meta: string[] = [];
  if (entry.recommendedFor) meta.push(entry.recommendedFor);
  if (entry.usageMultiplier) meta.push(entry.usageMultiplier);
  if (entry.costTier && entry.costTier !== 'unknown') {
    meta.push(entry.costTier.replace('_', ' '));
  }
  const base = entry.name !== entry.id ? `${entry.name} (${entry.id})` : entry.id;
  return meta.length > 0 ? `${base} — ${meta.join(' · ')}` : base;
}

export function useAiModels() {
  const queryClient = useQueryClient();
  const query = useQuery<AiModelsCatalog>({
    queryKey: ['ai-models'],
    queryFn: () => api.getAiModels(false),
    staleTime: 5 * 60_000,
    retry: 0,
  });

  const refreshModels = async () => {
    const fresh = await api.getAiModels(true);
    queryClient.setQueryData(['ai-models'], fresh);
    return fresh;
  };

  return {
    copilotModels: query.data?.copilot ?? FALLBACK_COPILOT_MODELS,
    claudeModels: query.data?.claude ?? FALLBACK_CLAUDE_MODELS,
    catalog: query.data,
    isLoading: query.isLoading,
    refreshModels,
  };
}
