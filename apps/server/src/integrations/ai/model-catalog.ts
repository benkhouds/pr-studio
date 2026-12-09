import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AiModelCatalogEntry, AiModelsCatalog } from '@pr-studio/contracts';
import { classifyModelTier } from '../../features/review/complexity-scorer.js';

export const DEFAULT_COPILOT_MODEL_TIERS = {
  low: 'claude-haiku-5.5',
  medium: 'claude-sonnet-5.5',
  high: 'gpt-6.2-astra',
} as const;

export const DEFAULT_CLAUDE_MODEL_TIERS = {
  low: 'haiku',
  medium: 'sonnet',
  high: 'opus',
} as const;

const FALLBACK_COPILOT_MODELS: AiModelCatalogEntry[] = [
  { id: 'auto', name: 'Auto', description: 'Let Copilot pick automatically', costTier: 'unknown' },
  {
    id: 'claude-haiku-5.5',
    name: 'Claude Haiku 5.5',
    description: 'Lightweight · Low cost',
    costTier: 'low',
    usageMultiplier: '1x',
    recommendedFor: 'fast',
  },
  {
    id: 'gpt-6-luna',
    name: 'GPT-6 Luna',
    description: 'Lightweight · Low cost',
    costTier: 'low',
    usageMultiplier: '1x',
    recommendedFor: 'fast',
  },
  {
    id: 'gpt-6.1-terra',
    name: 'GPT-6.1 Terra',
    description: 'Versatile · Low cost',
    costTier: 'low',
    usageMultiplier: '1x',
    recommendedFor: 'fast',
  },
  {
    id: 'gpt-5.6-luna',
    name: 'GPT-5.6 Luna',
    description: 'Lightweight · Low cost',
    costTier: 'low',
    usageMultiplier: '1x',
    recommendedFor: 'fast',
  },
  {
    id: 'mai-code-2-flash',
    name: 'MAI Code 2 Flash',
    description: 'Lightweight · Low cost',
    costTier: 'low',
    usageMultiplier: '1x',
    recommendedFor: 'fast',
  },
  {
    id: 'mai-code-2',
    name: 'MAI Code 2',
    description: 'Powerful · Low cost',
    costTier: 'low',
    usageMultiplier: '1x',
    recommendedFor: 'balanced',
  },
  {
    id: 'claude-sonnet-5.5',
    name: 'Claude Sonnet 5.5',
    description: 'Versatile · Medium cost',
    costTier: 'medium',
    usageMultiplier: '1x',
    recommendedFor: 'balanced',
    isDefault: true,
  },
  {
    id: 'claude-sonnet-5',
    name: 'Claude Sonnet 5',
    description: 'Versatile · Medium cost',
    costTier: 'medium',
    usageMultiplier: '1x',
    recommendedFor: 'balanced',
  },
  {
    id: 'gpt-6.2-sol',
    name: 'GPT-6.2 Sol',
    description: 'Powerful · Medium cost',
    costTier: 'medium',
    usageMultiplier: '1x',
    recommendedFor: 'balanced',
  },
  {
    id: 'gpt-6.1-sol',
    name: 'GPT-6.1 Sol',
    description: 'Powerful · Medium cost',
    costTier: 'medium',
    usageMultiplier: '1x',
    recommendedFor: 'balanced',
  },
  {
    id: 'gpt-6-sol',
    name: 'GPT-6 Sol',
    description: 'Powerful · Medium cost',
    costTier: 'medium',
    usageMultiplier: '1x',
    recommendedFor: 'balanced',
  },
  {
    id: 'gpt-5.3-codex',
    name: 'GPT-5.3-Codex',
    description: 'Powerful · Medium cost',
    costTier: 'medium',
    usageMultiplier: '1x',
    recommendedFor: 'balanced',
  },
  {
    id: 'gemini-4-neon',
    name: 'Gemini 4 Neon',
    description: 'Versatile · Medium cost',
    costTier: 'medium',
    usageMultiplier: '1x',
    recommendedFor: 'balanced',
  },
  {
    id: 'gemini-4-hydrogen',
    name: 'Gemini 4 Hydrogen',
    description: 'Versatile · Medium cost',
    costTier: 'medium',
    usageMultiplier: '1x',
    recommendedFor: 'balanced',
  },
  {
    id: 'gpt-6.2-astra',
    name: 'GPT-6.2 Astra',
    description: 'Powerful · Very high cost',
    costTier: 'very_high',
    usageMultiplier: '1x',
    recommendedFor: 'reasoning',
  },
  {
    id: 'gpt-6-astra',
    name: 'GPT-6 Astra',
    description: 'Powerful · Very high cost',
    costTier: 'very_high',
    usageMultiplier: '1x',
    recommendedFor: 'reasoning',
  },
  {
    id: 'gpt-5.6-sol',
    name: 'GPT-5.6 Sol',
    description: 'Powerful · High cost',
    costTier: 'high',
    usageMultiplier: '1x',
    recommendedFor: 'reasoning',
  },
  {
    id: 'claude-opus-5.5',
    name: 'Claude Opus 5.5',
    description: 'Powerful · High cost',
    costTier: 'high',
    usageMultiplier: '15x',
    recommendedFor: 'reasoning',
  },
  {
    id: 'gemini-4-carbon',
    name: 'Gemini 4 Carbon',
    description: 'Powerful · High cost',
    costTier: 'high',
    usageMultiplier: '1x',
    recommendedFor: 'reasoning',
  },
  {
    id: 'gemini-4-argon',
    name: 'Gemini 4 Argon',
    description: 'Powerful · High cost',
    costTier: 'high',
    usageMultiplier: '1x',
    recommendedFor: 'reasoning',
  },
  {
    id: 'gemini-3.8-flash',
    name: 'Gemini 3.8 Flash',
    description: 'Versatile · Low cost',
    costTier: 'low',
    usageMultiplier: '14x',
    recommendedFor: 'fast',
  },
];

const CLAUDE_ALIAS_ENTRIES: AiModelCatalogEntry[] = [
  {
    id: 'haiku',
    name: 'Haiku (latest alias)',
    description: 'Fast & lightweight',
    costTier: 'low',
    recommendedFor: 'fast',
  },
  {
    id: 'sonnet',
    name: 'Sonnet (latest alias)',
    description: 'Balanced speed & reasoning',
    costTier: 'medium',
    recommendedFor: 'balanced',
    isDefault: true,
  },
  {
    id: 'opus',
    name: 'Opus (latest alias)',
    description: 'Deep frontier reasoning',
    costTier: 'high',
    recommendedFor: 'reasoning',
  },
  {
    id: 'fable',
    name: 'Fable (latest alias)',
    description: 'Reasoning & prose',
    costTier: 'high',
    recommendedFor: 'reasoning',
  },
];

const FALLBACK_CLAUDE_MODELS: AiModelCatalogEntry[] = [
  ...CLAUDE_ALIAS_ENTRIES,
  {
    id: 'claude-haiku-5-5',
    name: 'Haiku 5.5',
    description: '1M context · Fast',
    costTier: 'low',
    recommendedFor: 'fast',
  },
  {
    id: 'claude-sonnet-5-5',
    name: 'Sonnet 5.5',
    description: '1M context · Balanced',
    costTier: 'medium',
    recommendedFor: 'balanced',
  },
  {
    id: 'claude-sonnet-5',
    name: 'Sonnet 5',
    description: '1M context · Balanced',
    costTier: 'medium',
    recommendedFor: 'balanced',
  },
  {
    id: 'claude-opus-5-5',
    name: 'Opus 5.5',
    description: '1M context · Frontier reasoning',
    costTier: 'high',
    recommendedFor: 'reasoning',
  },
  {
    id: 'claude-opus-5',
    name: 'Opus 5',
    description: '1M context · Deep reasoning',
    costTier: 'high',
    recommendedFor: 'reasoning',
  },
  {
    id: 'claude-fable-5-2',
    name: 'Fable 5.2',
    description: '1M context · Reasoning',
    costTier: 'high',
    recommendedFor: 'reasoning',
  },
  {
    id: 'claude-fable-5-1',
    name: 'Fable 5.1',
    description: '1M context · Reasoning',
    costTier: 'high',
    recommendedFor: 'reasoning',
  },
  {
    id: 'claude-fable-5',
    name: 'Fable 5',
    description: '1M context · Reasoning',
    costTier: 'high',
    recommendedFor: 'reasoning',
  },
];

let cachedCatalog: { value: AiModelsCatalog; fetchedAtMs: number } | null = null;
const CACHE_TTL_MS = 5 * 60 * 1000;

export async function getAiModelsCatalog(forceRefresh = false): Promise<AiModelsCatalog> {
  if (!forceRefresh && cachedCatalog && Date.now() - cachedCatalog.fetchedAtMs < CACHE_TTL_MS) {
    return cachedCatalog.value;
  }

  const [copilotRes, claudeRes] = await Promise.all([
    discoverCopilotModelsFromAcp(),
    discoverClaudeModelsFromLocalCache(),
  ]);

  const catalog: AiModelsCatalog = {
    copilot: copilotRes.models,
    claude: claudeRes.models,
    copilotSource: copilotRes.source,
    claudeSource: claudeRes.source,
    fetchedAt: new Date().toISOString(),
  };

  cachedCatalog = { value: catalog, fetchedAtMs: Date.now() };
  return catalog;
}

function normalizeCostTier(
  raw: unknown,
  fallbackTier: 'fast' | 'balanced' | 'reasoning',
): AiModelCatalogEntry['costTier'] {
  if (raw === 'low' || raw === 'medium' || raw === 'high' || raw === 'very_high') {
    return raw;
  }
  if (fallbackTier === 'fast') return 'low';
  if (fallbackTier === 'reasoning') return 'high';
  return 'medium';
}

function mapRecommendedFor(
  provider: 'copilot-cli' | 'claude-cli',
  id: string,
  costTier?: string,
): 'fast' | 'balanced' | 'reasoning' | undefined {
  if (id === 'auto') return undefined;
  const tier = classifyModelTier(provider, id);
  if (tier === 'fast' || tier === 'balanced' || tier === 'reasoning') return tier;
  if (costTier === 'low') return 'fast';
  if (costTier === 'high' || costTier === 'very_high') return 'reasoning';
  return 'balanced';
}

export function parseCopilotAcpModelsResult(result: unknown): AiModelCatalogEntry[] {
  const modelsObj = (result as { models?: { availableModels?: unknown[]; currentModelId?: string } })
    ?.models;
  const rawList = Array.isArray(modelsObj?.availableModels) ? modelsObj.availableModels : [];
  const currentModelId =
    typeof modelsObj?.currentModelId === 'string' ? modelsObj.currentModelId : undefined;

  const byId = new Map<string, AiModelCatalogEntry>();
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as {
      modelId?: unknown;
      name?: unknown;
      description?: unknown;
      _meta?: {
        copilotUsage?: unknown;
        copilotEnablement?: unknown;
        copilotPriceCategory?: unknown;
      };
    };
    const id = typeof rec.modelId === 'string' ? rec.modelId.trim() : '';
    if (!id) continue;
    if (rec._meta?.copilotEnablement && rec._meta.copilotEnablement !== 'enabled') {
      continue;
    }

    const name = typeof rec.name === 'string' && rec.name.trim() ? rec.name.trim() : id;
    const description =
      typeof rec.description === 'string' && rec.description.trim()
        ? rec.description.trim()
        : undefined;
    const usageMultiplier =
      typeof rec._meta?.copilotUsage === 'string' && rec._meta.copilotUsage.trim()
        ? rec._meta.copilotUsage.trim()
        : undefined;
    const rawCost = rec._meta?.copilotPriceCategory;
    const recommendedFor = mapRecommendedFor(
      'copilot-cli',
      id,
      typeof rawCost === 'string' ? rawCost : undefined,
    );
    const costTier =
      id === 'auto'
        ? 'unknown'
        : normalizeCostTier(rawCost, recommendedFor ?? 'balanced');

    // Merge duplicates (e.g. two `auto` entries where the second has `_meta`)
    const existing = byId.get(id);
    if (!existing) {
      byId.set(id, {
        id,
        name,
        description,
        costTier,
        usageMultiplier,
        recommendedFor,
        isDefault: currentModelId === id || undefined,
      });
    } else {
      byId.set(id, {
        ...existing,
        usageMultiplier: existing.usageMultiplier ?? usageMultiplier,
        costTier: existing.costTier === 'unknown' ? costTier : existing.costTier,
        description:
          existing.description && existing.description.length >= (description?.length ?? 0)
            ? existing.description
            : description,
      });
    }
  }

  return Array.from(byId.values());
}

async function discoverCopilotModelsFromAcp(): Promise<{
  models: AiModelCatalogEntry[];
  source: 'live-acp' | 'fallback';
}> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (models: AiModelCatalogEntry[], source: 'live-acp' | 'fallback') => {
      if (settled) return;
      settled = true;
      resolve({ models, source });
    };

    let child: ReturnType<typeof spawn>;
    try {
      child = spawn('copilot', ['--acp'], {
        stdio: ['pipe', 'pipe', 'ignore'],
        env: { ...process.env, NO_COLOR: '1' },
      });
    } catch {
      finish(FALLBACK_COPILOT_MODELS, 'fallback');
      return;
    }

    const timer = setTimeout(() => {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
      finish(FALLBACK_COPILOT_MODELS, 'fallback');
    }, 6500);

    let buffer = '';
    child.on('error', () => {
      clearTimeout(timer);
      finish(FALLBACK_COPILOT_MODELS, 'fallback');
    });

    child.on('close', () => {
      clearTimeout(timer);
      finish(FALLBACK_COPILOT_MODELS, 'fallback');
    });

    child.stdout?.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const msg = JSON.parse(trimmed) as { id?: number; result?: unknown };
          if (msg.id === 1) {
            child.stdin?.write(
              `${JSON.stringify({
                jsonrpc: '2.0',
                id: 2,
                method: 'session/new',
                params: { cwd: process.cwd(), mcpServers: [] },
              })}\n`,
            );
          } else if (msg.id === 2) {
            clearTimeout(timer);
            try {
              child.kill('SIGTERM');
            } catch {
              // ignore
            }
            const parsed = parseCopilotAcpModelsResult(msg.result);
            if (parsed.length > 0) {
              finish(parsed, 'live-acp');
            } else {
              finish(FALLBACK_COPILOT_MODELS, 'fallback');
            }
          }
        } catch {
          // ignore non-JSON lines
        }
      }
    });

    child.stdin?.write(
      `${JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: 1,
          clientInfo: { name: 'pr-studio', version: '1.0.0' },
          clientCapabilities: {},
        },
      })}\n`,
    );
  });
}

export function parseClaudeCatalogJson(raw: string): AiModelCatalogEntry[] {
  try {
    const parsed = JSON.parse(raw) as {
      catalog?: {
        config?: {
          models?: Array<{
            id?: string;
            name?: string;
            section?: string;
            runtime?: { family?: string; max_input_tokens?: number };
            min_claude_code_version?: string;
          }>;
        };
      };
    };
    const rawModels = parsed.catalog?.config?.models;
    if (!Array.isArray(rawModels) || rawModels.length === 0) return [];

    const byId = new Map<string, AiModelCatalogEntry>();
    for (const alias of CLAUDE_ALIAS_ENTRIES) {
      byId.set(alias.id, alias);
    }

    for (const m of rawModels) {
      const id = typeof m.id === 'string' ? m.id.trim() : '';
      if (!id || byId.has(id)) continue;
      const name = typeof m.name === 'string' && m.name.trim() ? m.name.trim() : id;
      const ctxLabel =
        typeof m.runtime?.max_input_tokens === 'number' && m.runtime.max_input_tokens >= 1_000_000
          ? '1M ctx'
          : typeof m.runtime?.max_input_tokens === 'number'
            ? `${Math.round(m.runtime.max_input_tokens / 1000)}k ctx`
            : undefined;
      const minVerNote = m.min_claude_code_version
        ? `CLI >= ${m.min_claude_code_version}`
        : undefined;
      const descParts = [
        ctxLabel,
        m.section === 'overflow' ? 'Previous gen' : undefined,
        minVerNote,
      ].filter(Boolean);

      const recommendedFor = mapRecommendedFor('claude-cli', id);
      const costTier = normalizeCostTier(undefined, recommendedFor ?? 'balanced');
      byId.set(id, {
        id,
        name,
        description: descParts.length > 0 ? descParts.join(' · ') : undefined,
        costTier,
        recommendedFor,
      });
    }

    return Array.from(byId.values());
  } catch {
    return [];
  }
}

async function discoverClaudeModelsFromLocalCache(): Promise<{
  models: AiModelCatalogEntry[];
  source: 'local-cache' | 'fallback';
}> {
  const cacheDir = path.join(os.homedir(), '.claude', 'cache', 'model-catalog');
  try {
    const entries = await fs.readdir(cacheDir);
    const jsonFiles = entries.filter((f) => f.endsWith('.json'));
    if (jsonFiles.length === 0) {
      return { models: FALLBACK_CLAUDE_MODELS, source: 'fallback' };
    }

    const withStats = await Promise.all(
      jsonFiles.map(async (file) => {
        const full = path.join(cacheDir, file);
        const st = await fs.stat(full);
        return { full, mtimeMs: st.mtimeMs };
      }),
    );
    withStats.sort((a, b) => b.mtimeMs - a.mtimeMs);

    for (const candidate of withStats) {
      const raw = await fs.readFile(candidate.full, 'utf8');
      const parsed = parseClaudeCatalogJson(raw);
      if (parsed.length > CLAUDE_ALIAS_ENTRIES.length) {
        return { models: parsed, source: 'local-cache' };
      }
    }
  } catch {
    // ignore missing cache dir
  }
  return { models: FALLBACK_CLAUDE_MODELS, source: 'fallback' };
}
