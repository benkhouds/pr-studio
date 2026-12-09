import { describe, expect, it } from 'vitest';
import type { GuidedStop, PullRequestFileSummary, PullRequestSnapshot } from '@pr-studio/contracts';
import { isMechanicalFile, matchHighRiskPath, runMechanicalPreTriage } from './pre-triage.js';
import { enforceStopHonestyInvariants } from './prompts.js';

function makeFile(overrides: Partial<PullRequestFileSummary>): PullRequestFileSummary {
  return {
    path: 'src/app.ts',
    previousPath: null,
    status: 'modified',
    additions: 2,
    deletions: 1,
    changes: 3,
    blobSha: 'blob-1',
    patch: '@@ -1,2 +1,3 @@\n const a = 1;\n-const b = 2;\n+const b = 3;\n+const c = 4;',
    hasPatch: true,
    isTruncatedPatch: false,
    reviewableLines: {
      left: [1, 2],
      right: [1, 2, 3],
      hunks: [],
    },
    viewed: false,
    viewedRevisionMatch: true,
    ...overrides,
  };
}

function makeSnapshot(files: PullRequestFileSummary[]): PullRequestSnapshot {
  return {
    snapshotId: 'snap-1',
    owner: 'acme',
    repo: 'app',
    number: 42,
    title: 'Test PR',
    body: 'Body',
    state: 'OPEN',
    draft: false,
    author: 'alice',
    baseRef: 'main',
    baseSha: 'base-sha',
    mergeBaseSha: 'mb-sha',
    headRef: 'feat/test',
    headSha: 'head-sha',
    url: 'https://github.com/acme/app/pull/42',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    additions: files.reduce((s, f) => s + f.additions, 0),
    deletions: files.reduce((s, f) => s + f.deletions, 0),
    changedFilesCount: files.length,
    files,
    fetchedAt: '2026-01-01T00:00:00Z',
  };
}

describe('guided-review mechanical pre-triage', () => {
  it('classifies lockfiles, snapshots, pure renames, and formatting-only diffs as mechanical', () => {
    expect(isMechanicalFile(makeFile({ path: 'package-lock.json' }))).toMatch(/lockfile/i);
    expect(isMechanicalFile(makeFile({ path: 'src/__snapshots__/App.test.tsx.snap' }))).toMatch(
      /snapshot/i,
    );
    expect(
      isMechanicalFile(
        makeFile({ path: 'src/new.ts', previousPath: 'src/old.ts', status: 'renamed', additions: 0, deletions: 0 }),
      ),
    ).toMatch(/rename/i);
    expect(
      isMechanicalFile(
        makeFile({
          path: 'src/format.ts',
          patch: '@@ -1,2 +1,2 @@\n-const x=1;\n+const x = 1;',
        }),
      ),
    ).toMatch(/whitespace|formatting/i);
  });

  it('never classifies high-risk paths as mechanical even for whitespace-only diffs', () => {
    expect(matchHighRiskPath('src/auth/jwt-middleware.ts')).toMatch(/auth/i);
    expect(matchHighRiskPath('db/migrations/005_roles.sql')).toMatch(/migration/i);
    expect(
      isMechanicalFile(
        makeFile({
          path: 'src/auth/session.ts',
          patch: '@@ -1,1 +1,1 @@\n-const x=1;\n+const x = 1;',
        }),
      ),
    ).toBeNull();
  });

  it('excludes secret files, partitions mechanical vs functional files, and builds a 0-token mechanical stop', () => {
    const snap = makeSnapshot([
      makeFile({ path: '.env.production', patch: '@@ -0,0 +1,1 @@\n+SECRET=1' }),
      makeFile({ path: 'package-lock.json', blobSha: 'lock-sha' }),
      makeFile({ path: 'src/auth/guard.ts', blobSha: 'auth-sha' }),
      makeFile({ path: 'src/auth/guard.test.ts', blobSha: 'test-sha' }),
    ]);

    const triage = runMechanicalPreTriage(snap, 120_000);
    expect(triage.excludedFiles.some((e) => e.path === '.env.production')).toBe(true);
    expect(triage.mechanicalFiles.map((m) => m.file.path)).toEqual(['package-lock.json']);
    expect(triage.functionalFiles.map((f) => f.file.path)).toEqual([
      'src/auth/guard.ts',
      'src/auth/guard.test.ts',
    ]);
    expect(triage.highRiskZones.length).toBeGreaterThan(0);
    expect(triage.mechanicalStop).not.toBeNull();
    expect(triage.mechanicalStop?.kind).toBe('mechanical');
    expect(triage.mechanicalStop?.coveredFiles).toEqual(['package-lock.json']);
  });

  it('excludes Localization-medius translation files in pre-triage and keeps low-risk stops selectively triaged', () => {
    const snap = makeSnapshot([
      makeFile({ path: 'ExpensyaWeb/Localization-medius/da.ts', additions: 40, deletions: 2 }),
      makeFile({ path: 'src/ui/Button.tsx', additions: 5, deletions: 2 }),
    ]);
    const triage = runMechanicalPreTriage(snap, 120_000);
    expect(triage.excludedFiles.some((e) => e.path === 'ExpensyaWeb/Localization-medius/da.ts')).toBe(
      true,
    );
    expect(triage.functionalFiles.map((f) => f.file.path)).toEqual(['src/ui/Button.tsx']);

    const baseStop: GuidedStop = {
      id: 'stop-1',
      order: 0,
      kind: 'functional',
      title: 'Simple label rename',
      layer: 'ui',
      prNumber: 42,
      attentionTier: 'ai_cleared',
      impact: 'low',
      evidenceStrength: 'strong',
      intentSource: 'stated',
      whyItChanged: 'Updates button label.',
      beforeBehavior: 'Old label',
      afterBehavior: 'New label',
      safety: { score: 5, summary: 'Safe text change.', reasons: [], gaps: [] },
      quality: { score: 5, summary: 'Clean.', reasons: [], gaps: [] },
      coveredFiles: ['src/ui/Button.tsx'],
      coveredFileShas: { 'src/ui/Button.tsx': 'sha-1' },
      waypoints: [],
      findings: [],
      reviewStatus: 'pending',
    };

    // Routine low-risk stop stays ai_cleared
    expect(enforceStopHonestyInvariants(baseStop).attentionTier).toBe('ai_cleared');

    // Low safety score cannot remain ai_cleared
    const riskyStop: GuidedStop = {
      ...baseStop,
      id: 'stop-2',
      safety: { score: 2, summary: 'Missing null guard.', reasons: ['Null deref'], gaps: ['Guard null'] },
    };
    expect(enforceStopHonestyInvariants(riskyStop).attentionTier).toBe('needs_attention');
  });
});
