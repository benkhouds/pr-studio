import type {
  AiConfig,
  AiProviderKind,
  ReasoningEffort,
} from '@pr-studio/contracts';
import {
  LocalCliError,
  runClaudeCli,
  runCopilotCli,
  type AiTelemetry,
} from './cli-runner.js';
import { isRemoteAiConfig, resolveModelName } from './context-builder.js';
import { trackAiCompletion } from './execution.js';

export class AiTransportError extends Error {
  constructor(
    message: string,
    public readonly code: 'CONFIG' | 'APPROVAL_REQUIRED' | 'NETWORK' | 'PARSE' | 'ABORTED',
    public readonly telemetry?: AiTelemetry,
  ) {
    super(message);
    this.name = 'AiTransportError';
  }
}

export interface AiCompletionRequest {
  aiConfig: AiConfig;
  providerOverride?: AiProviderKind;
  modelOverride?: string;
  effort?: ReasoningEffort;
  requireEffort?: boolean;
  systemPrompt: string;
  userPrompt: string;
  expectJson?: boolean;
  maxTokens?: number;
  signal?: AbortSignal;
  stage?: string;
  /** Local CLI providers only: allow read-only search of this verified checkout. */
  readOnlyWorkspace?: string;
  extraReadDirs?: string[];
}

export interface AiCompletionResult {
  text: string;
  provider: AiProviderKind;
  model: string;
  telemetry: AiTelemetry;
}

export async function completeWithAi(req: AiCompletionRequest): Promise<AiCompletionResult> {
  return trackAiCompletion(req, () => executeWithAi(req));
}

async function executeWithAi(req: AiCompletionRequest): Promise<AiCompletionResult> {
  const provider = req.providerOverride ?? req.aiConfig.provider;
  const effectiveConfig: AiConfig = {
    ...req.aiConfig,
    provider,
    model: req.modelOverride ?? req.aiConfig.model,
  };
  const model = resolveModelName(effectiveConfig);

  if (provider === 'copilot-cli') {
    try {
      const result = await runCopilotCli({
        systemPrompt: req.systemPrompt,
        userPrompt: req.userPrompt,
        model: req.modelOverride ?? req.aiConfig.model,
        effort: req.effort,
        requireEffort: req.requireEffort,
        maxAiCredits: req.aiConfig.maxAiCreditsPerCall,
        signal: req.signal,
        readOnlyWorkspace: req.readOnlyWorkspace,
        extraReadDirs: req.extraReadDirs,
        timeoutMs: req.readOnlyWorkspace ? 360_000 : undefined,
      });
      return {
        text: result.text,
        provider: 'copilot-cli',
        model: result.model,
        telemetry: result.telemetry,
      };
    } catch (error) {
      throw mapCliError(error);
    }
  }

  if (provider === 'claude-cli') {
    try {
      const result = await runClaudeCli({
        systemPrompt: req.systemPrompt,
        userPrompt: req.userPrompt,
        model: req.modelOverride ?? req.aiConfig.model,
        effort: req.effort,
        maxBudgetUsd: req.aiConfig.maxUsdPerCall,
        signal: req.signal,
        readOnlyWorkspace: req.readOnlyWorkspace,
        extraReadDirs: req.extraReadDirs,
        timeoutMs: req.readOnlyWorkspace ? 360_000 : undefined,
      });
      return {
        text: result.text,
        provider: 'claude-cli',
        model: result.model,
        telemetry: result.telemetry,
      };
    } catch (error) {
      throw mapCliError(error);
    }
  }

  if (provider === 'anthropic') {
    const apiKey = process.env.ANTHROPIC_API_KEY ?? process.env.PR_STUDIO_AI_API_KEY;
    if (!apiKey) {
      throw new AiTransportError(
        'Missing ANTHROPIC_API_KEY in your shell environment.',
        'CONFIG',
      );
    }
    const startedAt = Date.now();
    let response: Response;
    try {
      response = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        signal: req.signal,
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model,
          max_tokens: req.maxTokens ?? 4096,
          temperature: 0.2,
          system: req.systemPrompt,
          messages: [{ role: 'user', content: req.userPrompt }],
        }),
      });
    } catch (error) {
      if (req.signal?.aborted) {
        throw new AiTransportError('AI request cancelled.', 'ABORTED');
      }
      throw new AiTransportError(
        `Failed to reach Anthropic API: ${error instanceof Error ? error.message : 'network error'}`,
        'NETWORK',
      );
    }

    if (!response.ok) {
      throw new AiTransportError(`Anthropic returned HTTP ${response.status}.`, 'NETWORK');
    }

    const json = (await response.json()) as {
      content?: Array<{ type?: string; text?: string }>;
      usage?: {
        input_tokens?: number;
        output_tokens?: number;
        cache_read_input_tokens?: number;
        cache_creation_input_tokens?: number;
      };
    };
    const text = json.content?.find((c) => c.type === 'text')?.text?.trim() ?? '';
    const inputTokens = json.usage?.input_tokens ?? 0;
    const outputTokens = json.usage?.output_tokens ?? 0;
    const cacheReadTokens = json.usage?.cache_read_input_tokens ?? 0;
    const cacheWriteTokens = json.usage?.cache_creation_input_tokens ?? 0;
    const costUsd = estimateHttpCostUsd(model, inputTokens, outputTokens);
    const completion: AiCompletionResult = {
      text,
      provider: 'anthropic',
      model,
      telemetry: {
        usageKnown: json.usage !== undefined,
        inputTokens,
        outputTokens,
        cacheReadTokens,
        cacheWriteTokens,
        reasoningTokens: 0,
        premiumRequests: 0,
        aiCredits: 0,
        costUsd,
        durationMs: Date.now() - startedAt,
        resolvedModel: model,
        modelBreakdown: [
          {
            model,
            inputTokens,
            outputTokens,
            cacheReadTokens,
            cacheWriteTokens,
            reasoningTokens: 0,
            premiumRequests: 0,
            aiCredits: 0,
            costUsd,
          },
        ],
      },
    };
    if (!text) throw new AiTransportError('Anthropic returned no text content.', 'PARSE', completion.telemetry);
    return completion;
  }

  // ollama, openai-compatible, openai
  const isRemote = isRemoteAiConfig(effectiveConfig);
  const apiKey =
    provider === 'ollama'
      ? process.env.PR_STUDIO_AI_API_KEY
      : process.env.OPENAI_API_KEY ?? process.env.PR_STUDIO_AI_API_KEY;
  if (isRemote && !apiKey) {
    throw new AiTransportError(
      `Missing API key in environment for ${provider}. Set OPENAI_API_KEY or PR_STUDIO_AI_API_KEY.`,
      'CONFIG',
    );
  }

  const base =
    effectiveConfig.baseUrl ??
    (provider === 'openai' ? 'https://api.openai.com/v1' : 'http://127.0.0.1:11434/v1');
  const trimmed = base.replace(/\/+$/, '');
  const endpoint = trimmed.endsWith('/chat/completions') ? trimmed : `${trimmed}/chat/completions`;

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const startedAt = Date.now();
  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers,
      signal: req.signal,
      body: JSON.stringify({
        model,
        temperature: 0.2,
        ...(req.expectJson ? { response_format: { type: 'json_object' } } : {}),
        messages: [
          { role: 'system', content: req.systemPrompt },
          { role: 'user', content: req.userPrompt },
        ],
      }),
    });
  } catch (error) {
    if (req.signal?.aborted) {
      throw new AiTransportError('AI request cancelled.', 'ABORTED');
    }
    throw new AiTransportError(
      `Failed to reach ${provider} endpoint: ${error instanceof Error ? error.message : 'network error'}`,
      'NETWORK',
    );
  }

  if (!response.ok) {
    throw new AiTransportError(
      `${provider} returned HTTP ${response.status}. Verify URL, model name, and credentials.`,
      'NETWORK',
    );
  }

  const json = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
    usage?: {
      prompt_tokens?: number;
      completion_tokens?: number;
      prompt_tokens_details?: { cached_tokens?: number };
      completion_tokens_details?: { reasoning_tokens?: number };
    };
  };
  const text = json.choices?.[0]?.message?.content?.trim() ?? '';

  const inputTokens = json.usage?.prompt_tokens ?? 0;
  const outputTokens = json.usage?.completion_tokens ?? 0;
  const cacheReadTokens = json.usage?.prompt_tokens_details?.cached_tokens ?? 0;
  const reasoningTokens = json.usage?.completion_tokens_details?.reasoning_tokens ?? 0;
  const costUsd = provider === 'ollama' ? 0 : estimateHttpCostUsd(model, inputTokens, outputTokens);

  const completion: AiCompletionResult = {
    text,
    provider,
    model,
    telemetry: {
      usageKnown: json.usage !== undefined,
      inputTokens,
      outputTokens,
      cacheReadTokens,
      cacheWriteTokens: 0,
      reasoningTokens,
      premiumRequests: 0,
      aiCredits: 0,
      costUsd,
      durationMs: Date.now() - startedAt,
      resolvedModel: model,
      modelBreakdown: [
        {
          model,
          inputTokens,
          outputTokens,
          cacheReadTokens,
          cacheWriteTokens: 0,
          reasoningTokens,
          premiumRequests: 0,
          aiCredits: 0,
          costUsd,
        },
      ],
    },
  };
  if (!text) throw new AiTransportError(`${provider} returned an empty completion.`, 'PARSE', completion.telemetry);
  return completion;
}

function mapCliError(error: unknown): AiTransportError {
  if (error instanceof AiTransportError) return error;
  if (error instanceof LocalCliError) {
    if (error.code === 'ABORTED') return new AiTransportError(error.message, 'ABORTED', error.telemetry);
    if (error.code === 'NOT_INSTALLED' || error.code === 'AUTH') {
      return new AiTransportError(error.message, 'CONFIG', error.telemetry);
    }
    return new AiTransportError(error.message, 'NETWORK', error.telemetry);
  }
  return new AiTransportError(
    error instanceof Error ? error.message : 'Local AI CLI execution failed.',
    'NETWORK',
  );
}

function estimateHttpCostUsd(model: string, inputTokens: number, outputTokens: number): number {
  const lower = model.toLowerCase();
  // Conservative per-1M token estimates for direct HTTP API usage
  let inPerM = 2.5;
  let outPerM = 10.0;
  if (lower.includes('mini') || lower.includes('haiku') || lower.includes('flash')) {
    inPerM = 0.25;
    outPerM = 1.25;
  } else if (lower.includes('opus')) {
    inPerM = 15.0;
    outPerM = 75.0;
  } else if (lower.includes('sonnet')) {
    inPerM = 3.0;
    outPerM = 15.0;
  }
  const usd = (inputTokens / 1_000_000) * inPerM + (outputTokens / 1_000_000) * outPerM;
  return Math.round(usd * 1_000_000) / 1_000_000;
}
