import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import { openDatabase } from '../../persistence/db.js';
import { SqliteReviewStore } from '../../persistence/review-store.js';
import { PersistentCache } from '../../persistence/cache.js';
import { aggregateOperationUsage, emptyTelemetry, runAiOperation, trackAiCompletion } from '../../integrations/ai/execution.js';
import { AiTransportError, type AiCompletionRequest, type AiCompletionResult } from '../../integrations/ai/transport.js';
import { buildUsageOverview } from './report.js';
import { userPreferencesSchema } from '@pr-studio/contracts';

describe('persistent cache and consumption accounting', () => {
  let db: Database.Database;
  let store: SqliteReviewStore;
  const scope = { scopeKind: 'stack' as const, scopeKey: 'stack-1', operation: 'recap' as const, relatedPrKeys: ['acme/app#10', 'acme/app#11'] };
  const request: AiCompletionRequest = {
    aiConfig: { ...userPreferencesSchema.parse({}).aiConfig, provider: 'copilot-cli' },
    modelOverride: 'test-model', effort: 'low', expectJson: true, systemPrompt: 'Analyze code',
    userPrompt: 'Exact snapshot and linked requirements', stage: 'map:1/2',
  };
  const completion: AiCompletionResult = {
    text: '{"valid":true}', provider: 'copilot-cli', model: 'test-model',
    telemetry: { ...emptyTelemetry(), inputTokens: 100, outputTokens: 20, aiCredits: 1.5, premiumRequests: 1, durationMs: 200 },
  };
  beforeEach(() => {
    db = openDatabase(':memory:');
    store = new SqliteReviewStore(db);
  });
  afterEach(() => {
    vi.useRealTimers();
    db.close();
  });

  it('coalesces reads, caches empty discovery across service instances, and respects explicit refresh', async () => {
    const cache = new PersistentCache(store);
    const load = vi.fn(async () => ({ prs: [] }));
    await Promise.all([
      cache.load('stack-discovery', 'acme/app#10', ['acme/app#10'], null, load),
      cache.load('stack-discovery', 'acme/app#10', ['acme/app#10'], null, load),
    ]);
    vi.useFakeTimers();
    vi.setSystemTime(new Date(Date.now() + 86_400_000));
    await new PersistentCache(new SqliteReviewStore(db)).load('stack-discovery', 'acme/app#10', [], null, load);
    expect(load).toHaveBeenCalledTimes(1);
    await cache.load('stack-discovery', 'acme/app#10', [], null, load, true);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('does not repopulate purged caches from in-flight requests and retries failures', async () => {
    const cache = new PersistentCache(store);
    let release!: (value: string) => void;
    const pending = cache.load('api', 'key', ['acme/app#10'], null, () => new Promise<string>((resolve) => { release = resolve; }));
    store.purgeCache({ owner: 'acme', repo: 'app', number: 10 });
    release('old result');
    await pending;
    expect(store.getCache('api', 'key')).toBeNull();
    const fail = vi.fn(async () => { throw new Error('network unavailable'); });
    await expect(cache.load('api', 'key', [], null, fail)).rejects.toThrow('network unavailable');
    await expect(cache.load('api', 'key', [], null, async () => 'fresh')).resolves.toBe('fresh');
  });

  it('reuses exact AI inputs, records free cache hits, and invalidates shared stack results by any member PR', async () => {
    const execute = vi.fn(async () => completion);
    await runAiOperation(store, scope, () => trackAiCompletion(request, execute));
    const cached = await runAiOperation(new SqliteReviewStore(db), scope, () => trackAiCompletion(request, execute));
    expect(execute).toHaveBeenCalledTimes(1);
    expect(aggregateOperationUsage(cached.records)?.aiCredits).toBe(0);
    expect(cached.records[0]?.status).toBe('cache-hit');
    await runAiOperation(store, scope, () => trackAiCompletion({ ...request, effort: 'high' }, execute));
    await runAiOperation(store, scope, () => trackAiCompletion({ ...request, userPrompt: 'Changed code' }, execute));
    expect(execute).toHaveBeenCalledTimes(3);
    store.purgeCache({ owner: 'ACME', repo: 'APP', number: 11 });
    await runAiOperation(store, scope, () => trackAiCompletion(request, execute));
    expect(execute).toHaveBeenCalledTimes(4);
    expect(store.getAiUsageSummary('pr', 'acme/app#10').totalAiCredits).toBe(6);
    expect(store.getAiUsageSummary('pr', 'acme/app#11').totalAiCredits).toBe(6);
    const month = new Date().toISOString().slice(0, 7);
    const global = buildUsageOverview(month, store.listAiUsage());
    expect(global.totals.aiCredits).toBe(6);
    expect(global.totals.calls).toBe(4);
    expect(global.totals.cacheHits).toBe(1);
  });

  it('records completed map work before a later failure, preserves reusable maps, and flags unknown cancelled usage', async () => {
    const failed = { ...request, stage: 'reduce', userPrompt: 'Synthesize batch' };
    await expect(runAiOperation(store, scope, async () => {
      await trackAiCompletion(request, async () => completion);
      return trackAiCompletion(failed, async () => {
        throw new AiTransportError('Reduce failed', 'PARSE', { ...emptyTelemetry(), aiCredits: 0.5 });
      });
    })).rejects.toThrow('Reduce failed');
    const reuse = vi.fn(async () => completion);
    await runAiOperation(store, scope, () => trackAiCompletion(request, reuse));
    expect(reuse).not.toHaveBeenCalled();
    expect(store.getAiUsageSummary('stack', scope.scopeKey).totalAiCredits).toBe(2);
    await expect(runAiOperation(store, scope, () => trackAiCompletion(failed, async () => {
      throw new AiTransportError('Cancelled', 'ABORTED');
    }))).rejects.toThrow('Cancelled');
    expect(store.listAiUsage().some((record) => record.status === 'failed' && record.usageKnown === false)).toBe(true);
  });

  it('never caches chat answers and coalesces identical concurrent explanations without double counting spend', async () => {
    const execute = vi.fn(async () => completion);
    const chat = { ...scope, scopeKind: 'pr' as const, scopeKey: 'acme/app#10', operation: 'chat' as const };
    await runAiOperation(store, chat, () => trackAiCompletion(request, execute));
    await runAiOperation(store, chat, () => trackAiCompletion(request, execute));
    expect(execute).toHaveBeenCalledTimes(2);
    const explain = { ...chat, operation: 'explain' as const };
    await Promise.all([
      runAiOperation(store, explain, () => trackAiCompletion(request, execute)),
      runAiOperation(store, explain, () => trackAiCompletion(request, execute)),
    ]);
    expect(execute).toHaveBeenCalledTimes(3);
    expect(store.getAiUsageSummary('pr', chat.scopeKey).totalAiCredits).toBe(4.5);
  });

  it('does not replay invalid AI output and expires volatile API caches', async () => {
    const execute = vi.fn(async () => ({ ...completion, text: 'not JSON' }));
    await expect(runAiOperation(store, scope, async () => {
      const result = await trackAiCompletion(request, execute);
      return JSON.parse(result.text);
    })).rejects.toThrow();
    execute.mockResolvedValue(completion);
    await runAiOperation(store, scope, () => trackAiCompletion(request, execute));
    expect(execute).toHaveBeenCalledTimes(2);
    expect(store.listAiUsage().some((record) => record.status === 'failed')).toBe(true);
    vi.useFakeTimers();
    const cache = new PersistentCache(store);
    const read = vi.fn(async () => []);
    await cache.load('conversations', 'key', [], 1000, read);
    await cache.load('conversations', 'key', [], 1000, read);
    expect(read).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1001);
    await cache.load('conversations', 'key', [], 1000, read);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('counts all historical calls, applies UTC month boundaries, includes empty days, and preserves usage after global purge', () => {
    vi.useFakeTimers();
    const record = (date: string) => {
      vi.setSystemTime(new Date(date));
      store.recordAiUsage({
        ...emptyTelemetry(), scopeKind: 'pr', scopeKey: 'acme/app#10', operation: 'chat',
        provider: 'claude-cli', model: 'sonnet', aiCredits: 1, costUsd: 0.01, usageKnown: true,
      });
    };
    record('2026-11-30T23:59:59.999Z');
    for (let i = 0; i < 205; i++) record('2026-12-01T00:00:00.000Z');
    record('2026-12-31T23:59:59.999Z');
    record('2027-01-01T00:00:00.000Z');
    const report = buildUsageOverview('2026-12', store.listAiUsage('2026-12-01T00:00:00.000Z', '2027-01-01T00:00:00.000Z'));
    expect(report.totals.calls).toBe(206);
    expect(report.days).toHaveLength(31);
    expect(report.days[0]?.totals.calls).toBe(205);
    expect(report.days[1]?.totals.calls).toBe(0);
    expect(report.days[30]?.totals.calls).toBe(1);
    expect(store.getAiUsageSummary('pr', 'acme/app#10').callCount).toBe(208);
    store.purgeCache({ all: true });
    expect(store.listAiUsage()).toHaveLength(208);
  });
});
