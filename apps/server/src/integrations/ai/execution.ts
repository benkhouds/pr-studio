import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';
import type { AiOperationKind, AiUsageRecord } from '@pr-studio/contracts';
import type { ReviewStore } from '../../persistence/review-store.js';
import type { AiCompletionRequest, AiCompletionResult } from './transport.js';
import type { AiTelemetry } from './cli-runner.js';

interface ExecutionContext {
  store: ReviewStore;
  scopeKind: 'pr' | 'stack';
  scopeKey: string;
  operation: AiOperationKind;
  relatedPrKeys: string[];
  records: AiUsageRecord[];
  cacheKeys: string[];
  epoch: number;
}

const executions = new AsyncLocalStorage<ExecutionContext>();
const pendingCompletions = new WeakMap<ReviewStore, Map<string, Promise<AiCompletionResult>>>();

export async function runAiOperation<T>(
  store: ReviewStore,
  scope: Pick<ExecutionContext, 'scopeKind' | 'scopeKey' | 'operation' | 'relatedPrKeys'>,
  action: () => Promise<T>,
): Promise<{ result: T; records: AiUsageRecord[] }> {
  const context: ExecutionContext = { ...scope, store, records: [], cacheKeys: [], epoch: store.getCacheEpoch() };
  return executions.run(context, async () => {
    try {
      return { result: await action(), records: context.records };
    } catch (error) {
      // Do not replay an invalid completion on the next attempt. Completed map batches remain reusable.
      const lastKey = context.cacheKeys.at(-1);
      const lastRecord = context.records.at(-1);
      const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
      if (lastKey && lastRecord?.status !== 'failed' && (code === 'PARSE' || code === undefined)) {
        store.deleteCache('ai-completion', lastKey);
      }
      if (lastRecord?.status === 'completed' && (code === 'PARSE' || code === undefined)) {
        store.markAiUsageFailed(lastRecord.id, error instanceof Error ? error.message : 'AI operation failed.');
      }
      throw error;
    }
  });
}

export const emptyTelemetry = (): AiTelemetry => ({
  inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0,
  reasoningTokens: 0, premiumRequests: 0, aiCredits: 0, costUsd: 0,
  durationMs: 0, modelBreakdown: [],
});

export async function trackAiCompletion(
  request: AiCompletionRequest,
  execute: () => Promise<AiCompletionResult>,
): Promise<AiCompletionResult> {
  const context = executions.getStore();
  if (!context) return execute();
  const { store } = context;
  const key = crypto.createHash('sha256').update(JSON.stringify({
    version: 1,
    provider: request.providerOverride ?? request.aiConfig.provider,
    model: request.modelOverride ?? request.aiConfig.model,
    baseUrl: request.aiConfig.baseUrl,
    effort: request.effort,
    maxTokens: request.maxTokens,
    expectJson: request.expectJson,
    system: request.systemPrompt,
    user: request.userPrompt,
  })).digest('hex');
  const cacheable = context.operation !== 'chat';
  const cached = cacheable ? store.getCache<AiCompletionResult>('ai-completion', key) : null;
  const record = (result: AiCompletionResult, status: AiUsageRecord['status'], usageKnown: boolean, error?: string) => {
    const telemetry = status === 'cache-hit' ? emptyTelemetry() : result.telemetry;
    context.records.push(store.recordAiUsage({
      ...telemetry,
      scopeKind: context.scopeKind,
      scopeKey: context.scopeKey,
      operation: context.operation,
      provider: result.provider,
      model: result.model,
      status,
      usageKnown,
      stage: request.stage ?? context.operation,
      relatedPrKeys: context.relatedPrKeys,
      error,
    }));
  };
  request.signal?.throwIfAborted();
  if (cached) {
    store.associateCache('ai-completion', key, context.relatedPrKeys);
    context.cacheKeys.push(key);
    record(cached, 'cache-hit', true);
    return { ...cached, telemetry: emptyTelemetry() };
  }
  let pending = pendingCompletions.get(store);
  if (!pending) {
    pending = new Map();
    pendingCompletions.set(store, pending);
  }
  const pendingKey = `${context.epoch}:${key}`;
  const running = cacheable ? pending.get(pendingKey) : undefined;
  if (running) {
    const shared = await running;
    request.signal?.throwIfAborted();
    store.associateCache('ai-completion', key, context.relatedPrKeys);
    context.cacheKeys.push(key);
    record(shared, 'cache-hit', true);
    return { ...shared, telemetry: emptyTelemetry() };
  }
  const started = Date.now();
  let result: AiCompletionResult;
  const promise = execute();
  if (cacheable) pending.set(pendingKey, promise);
  try {
    result = await promise;
  } catch (error) {
    const telemetry = error && typeof error === 'object' && 'telemetry' in error
      ? error.telemetry as AiTelemetry | undefined : undefined;
    record({
      text: '',
      provider: request.providerOverride ?? request.aiConfig.provider,
      model: request.modelOverride ?? request.aiConfig.model ?? 'auto',
      telemetry: telemetry ?? { ...emptyTelemetry(), durationMs: Date.now() - started },
    }, 'failed', telemetry !== undefined && telemetry.usageKnown !== false, error instanceof Error ? error.message : 'AI execution failed.');
    throw error;
  } finally {
    if (cacheable) pending.delete(pendingKey);
  }
  record(result, 'completed', result.telemetry.usageKnown !== false);
  if (cacheable) {
    store.setCache('ai-completion', key, result, context.relatedPrKeys, 30 * 86_400_000, context.epoch);
    context.cacheKeys.push(key);
  }
  return result;
}

export function aggregateOperationUsage(records: AiUsageRecord[]): AiUsageRecord | undefined {
  const first = records[0];
  if (!first) return undefined;
  const result = { ...first, ...emptyTelemetry(), modelBreakdown: records.flatMap((record) => record.modelBreakdown) };
  result.status = records.every((record) => record.status === 'cache-hit') ? 'cache-hit' : 'completed';
  result.usageKnown = records.every((record) => record.usageKnown !== false);
  result.stage = 'aggregate';
  for (const record of records) {
    result.inputTokens += record.inputTokens;
    result.outputTokens += record.outputTokens;
    result.cacheReadTokens += record.cacheReadTokens;
    result.cacheWriteTokens += record.cacheWriteTokens;
    result.reasoningTokens += record.reasoningTokens;
    result.premiumRequests += record.premiumRequests;
    result.aiCredits += record.aiCredits;
    result.costUsd += record.costUsd;
    result.durationMs += record.durationMs;
  }
  return result;
}
