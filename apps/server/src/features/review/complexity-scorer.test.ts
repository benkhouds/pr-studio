import { describe, expect, it } from 'vitest';
import type { PullRequestSnapshot, StackAnalysis } from '@pr-studio/contracts';
import {
  estimatePrSummaryMetrics,
  isTranslationFile,
  scorePrComplexity,
  scoreStackComplexity,
} from './complexity-scorer.js';

function makeSnapshot(overrides: Partial<PullRequestSnapshot>): PullRequestSnapshot {
  return {
    snapshotId: 'snap-1',
    owner: 'acme',
    repo: 'app',
    number: 1,
    title: 'fix: resolve null check in parser',
    body: '',
    state: 'OPEN',
    draft: false,
    author: 'alice',
    baseRef: 'main',
    baseSha: 'base',
    mergeBaseSha: 'mb',
    headRef: 'fix/null-check',
    headSha: 'head',
    url: 'https://github.com/acme/app/pull/1',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    fetchedAt: '2026-01-01T00:00:00Z',
    additions: 10,
    deletions: 2,
    changedFilesCount: 1,
    files: [],
    ...overrides,
  };
}

function makeFile(path: string, additions: number, deletions: number) {
  return {
    path,
    previousPath: null,
    status: 'modified' as const,
    additions,
    deletions,
    changes: additions + deletions,
    blobSha: `blob-${path}`,
    patch: '@@ -1,1 +1,2 @@\n+x',
    hasPatch: true,
    isTruncatedPatch: false,
    reviewableLines: { left: [1], right: [1, 2], hunks: [] },
    viewed: false,
    viewedRevisionMatch: true,
  };
}

describe('complexity-scorer', () => {
  it('excludes translation files from functional counts and recommends fast tier for small bugfixes', () => {
    const snap = makeSnapshot({
      title: 'fix: handle empty display label',
      files: [
        makeFile('src/utils/format.ts', 12, 4),
        makeFile('src/utils/format.test.ts', 25, 0),
        makeFile('locales/fr.json', 800, 120),
        makeFile('i18n/de/messages.yaml', 600, 80),
      ],
    });

    const result = scorePrComplexity(snap);
    expect(result.prKind).toBe('bugfix');
    expect(result.functionalFileCount).toBe(2);
    expect(result.excludedTranslationCount).toBe(2);
    expect(result.functionalAdditions).toBe(37);
    expect(result.hasTests).toBe(true);
    expect(result.tier).toBe('low');
    expect(result.optimization.recommendedTier).toBe('fast');
  });

  it('detects Localization-medius/*.ts as translation files and estimates PR summary metrics', () => {
    expect(isTranslationFile('ExpensyaWeb/Localization-medius/da.ts')).toBe(true);
    expect(isTranslationFile('ExpensyaWeb/Localization-medius/fr-FR.ts')).toBe(true);
    expect(isTranslationFile('src/features/auth/service.ts')).toBe(false);

    const small = estimatePrSummaryMetrics({
      additions: 40,
      deletions: 10,
      changedFiles: 2,
    });
    expect(small.complexityTier).toBe('low');
    expect(small.estimatedReviewMinutes).toBeGreaterThanOrEqual(2);
    expect(small.estimatedReviewMinutes).toBeLessThanOrEqual(15);

    const large = estimatePrSummaryMetrics({
      additions: 1400,
      deletions: 500,
      changedFiles: 28,
    });
    expect(['high', 'critical']).toContain(large.complexityTier);
    expect(large.complexityScore).toBeGreaterThan(small.complexityScore);
    expect(large.estimatedReviewMinutes).toBeGreaterThan(small.estimatedReviewMinutes);
  });

  it('scores cross-layer migrations/auth changes as high/critical and recommends reasoning tier', () => {
    const snap = makeSnapshot({
      number: 42,
      headRef: 'feat/auth-migration',
      title: 'feat: migrate auth tokens and multi-tenant billing schema',
      files: [
        makeFile('db/migrations/009_auth_tokens.sql', 240, 40),
        makeFile('apps/api/src/auth/jwt-verifier.ts', 310, 90),
        makeFile('apps/api/src/routes/billing.ts', 220, 60),
        makeFile('packages/contracts/src/auth.ts', 120, 20),
        makeFile('apps/web/src/features/auth/LoginFlow.tsx', 290, 50),
        makeFile('infra/terraform/iam.tf', 110, 15),
      ],
    });

    const result = scorePrComplexity(snap);
    expect(result.prKind).toBe('feature');
    expect(result.score).toBeGreaterThanOrEqual(55);
    expect(['high', 'critical']).toContain(result.tier);
    expect(result.optimization.recommendedTier).toBe('reasoning');
    expect(result.riskFlags.length).toBeGreaterThan(0);
  });

  it('computes full-stack complexity with per-PR breakdown and cross-PR hotspot files', () => {
    const pr1 = makeSnapshot({
      number: 10,
      title: 'feat: core api contract',
      files: [makeFile('src/shared.ts', 60, 10), makeFile('src/api.ts', 120, 20)],
    });
    const pr2 = makeSnapshot({
      number: 11,
      title: 'feat: ui consuming api contract',
      files: [makeFile('src/shared.ts', 40, 5), makeFile('src/ui/Page.tsx', 180, 10)],
    });

    const analysis: StackAnalysis = {
      stack: {
        id: 'stack-1',
        name: 'Auth stack',
        owner: 'acme',
        repo: 'app',
        orderedPrNumbers: [10, 11],
        notes: '',
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      },
      hasCycle: false,
      warnings: [],
      canComputeCombinedDiff: true,
      suggestedOrder: [10, 11],
      entries: [
        {
          prNumber: 10,
          title: pr1.title,
          state: 'OPEN',
          baseRef: 'main',
          headRef: 'feat/1',
          baseSha: 'b0',
          mergeBaseSha: 'b0',
          headSha: 'h1',
          suggestedParentPrNumber: null,
          dependencyStatus: 'ok',
          introducedFiles: ['src/shared.ts', 'src/api.ts'],
          inheritedFiles: [],
          totalChangedFiles: 2,
          snapshotId: 's1',
        },
        {
          prNumber: 11,
          title: pr2.title,
          state: 'OPEN',
          baseRef: 'feat/1',
          headRef: 'feat/2',
          baseSha: 'h1',
          mergeBaseSha: 'h1',
          headSha: 'h2',
          suggestedParentPrNumber: 10,
          dependencyStatus: 'ok',
          introducedFiles: ['src/shared.ts', 'src/ui/Page.tsx'],
          inheritedFiles: ['src/api.ts'],
          totalChangedFiles: 3,
          snapshotId: 's2',
        },
      ],
    };

    const stackScore = scoreStackComplexity(analysis, [pr1, pr2]);
    expect(stackScore.scopeKind).toBe('stack');
    expect(stackScore.prCount).toBe(2);
    expect(stackScore.perPrScores).toHaveLength(2);
    expect(stackScore.crossPrHotspotFiles).toContain('src/shared.ts');
    expect(stackScore.uniqueFunctionalFiles).toBe(3);
  });
});
