import type { AiUsageOverview, AiUsageRecord, UsageGroup, UsageTotals } from '@pr-studio/contracts';

export function usageTotals(records: AiUsageRecord[]): UsageTotals {
  const total: UsageTotals = {
    calls: 0, cacheHits: 0, failedCalls: 0, unknownUsageCalls: 0, inputTokens: 0, outputTokens: 0,
    cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0, aiCredits: 0, premiumRequests: 0, costUsd: 0, durationMs: 0,
  };
  for (const record of records) {
    if (record.status === 'cache-hit') {
      total.cacheHits++;
      continue;
    }
    total.calls++;
    if (record.status === 'failed') total.failedCalls++;
    if (record.usageKnown === false || record.usageKnown === undefined) total.unknownUsageCalls++;
    for (const key of ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'reasoningTokens',
      'aiCredits', 'premiumRequests', 'costUsd', 'durationMs'] as const) {
      total[key] += record[key];
    }
  }
  return total;
}

function groupUsage(records: AiUsageRecord[], keyOf: (record: AiUsageRecord) => string): UsageGroup[] {
  const groups = new Map<string, AiUsageRecord[]>();
  for (const record of records) {
    const key = keyOf(record);
    const group = groups.get(key) ?? [];
    group.push(record);
    groups.set(key, group);
  }
  return [...groups].map(([key, records]) => ({ key, totals: usageTotals(records) }));
}

export function buildUsageOverview(month: string, records: AiUsageRecord[]): AiUsageOverview {
  const start = new Date(`${month}-01T00:00:00.000Z`);
  const daysInMonth = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0)).getUTCDate();
  const byDay = new Map(groupUsage(records, (r) => r.createdAt.slice(0, 10)).map((group) => [group.key, group]));
  const modelRecords = records.flatMap((record) => record.modelBreakdown.length > 0
    ? record.modelBreakdown.map((model) => ({ ...record, ...model, model: `${record.provider}/${model.model}` }))
    : [{ ...record, model: `${record.provider}/${record.model}` }]);
  return {
    month,
    timezone: 'UTC',
    totals: usageTotals(records),
    days: Array.from({ length: daysInMonth }, (_, i) => {
      const key = `${month}-${String(i + 1).padStart(2, '0')}`;
      return byDay.get(key) ?? { key, totals: usageTotals([]) };
    }),
    scopes: groupUsage(records, (r) => `${r.scopeKind}:${r.scopeKey}`),
    operations: groupUsage(records, (r) => `${r.scopeKind}/${r.operation}`),
    providers: groupUsage(records, (r) => r.provider),
    models: groupUsage(modelRecords, (r) => r.model),
    records,
  };
}
