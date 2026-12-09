import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PullRequestSnapshot } from '@pr-studio/contracts';
import { openDatabase } from '../../persistence/db.js';
import { SqliteReviewStore } from '../../persistence/review-store.js';
import type { AiCompletionRequest, AiCompletionResult } from '../../integrations/ai/transport.js';
import { GuidedReviewService } from './service.js';
import type { PullRequestService } from '../pull-requests/service.js';

function makeSnapshot(headSha = 'head-1', authBlobSha = 'blob-auth-1'): PullRequestSnapshot {
  return {
    snapshotId: `snap-${headSha}`,
    owner: 'acme',
    repo: 'app',
    number: 77,
    title: 'Add auth guard and util helper',
    body: 'Secures endpoint and adds helper.',
    state: 'OPEN',
    draft: false,
    author: 'alice',
    baseRef: 'main',
    baseSha: 'main-sha',
    mergeBaseSha: 'mb-sha',
    headRef: 'feat/auth-guard',
    headSha,
    url: 'https://github.com/acme/app/pull/77',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    additions: 6,
    deletions: 1,
    changedFilesCount: 3,
    fetchedAt: headSha === 'head-1' ? '2026-01-01T00:00:00Z' : '2026-01-01T00:05:00Z',
    files: [
      {
        path: 'src/auth/guard.ts',
        previousPath: null,
        status: 'modified',
        additions: 3,
        deletions: 1,
        changes: 4,
        blobSha: authBlobSha,
        patch: [
          '@@ -1,3 +1,5 @@',
          ' export function checkAuth(token: string) {',
          '-  return Boolean(token);',
          '+  if (!token) return false;',
          '+  return token.startsWith("Bearer ");',
          ' }',
        ].join('\n'),
        hasPatch: true,
        isTruncatedPatch: false,
        reviewableLines: { left: [1, 2, 3], right: [1, 2, 3, 4, 5], hunks: [] },
        viewed: false,
        viewedRevisionMatch: true,
      },
      {
        path: 'src/utils/format.ts',
        previousPath: null,
        status: 'added',
        additions: 3,
        deletions: 0,
        changes: 3,
        blobSha: 'blob-util-1',
        patch: ['@@ -0,0 +1,3 @@', '+export function trimUpper(s: string) {', '+  return s.trim().toUpperCase();', '+}'].join('\n'),
        hasPatch: true,
        isTruncatedPatch: false,
        reviewableLines: { left: [], right: [1, 2, 3], hunks: [] },
        viewed: false,
        viewedRevisionMatch: true,
      },
      {
        path: 'package-lock.json',
        previousPath: null,
        status: 'modified',
        additions: 1,
        deletions: 1,
        changes: 2,
        blobSha: 'blob-lock-1',
        patch: '@@ -1,1 +1,1 @@\n-  "version": "1.0.0"\n+  "version": "1.0.1"',
        hasPatch: true,
        isTruncatedPatch: false,
        reviewableLines: { left: [1], right: [1], hunks: [] },
        viewed: false,
        viewedRevisionMatch: true,
      },
    ],
  };
}

describe('GuidedReviewService', () => {
  let tmpDir: string;
  let db: ReturnType<typeof openDatabase>;
  let store: SqliteReviewStore;
  let currentSnapshot: PullRequestSnapshot;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-studio-guided-test-'));
    db = openDatabase(path.join(tmpDir, 'test.sqlite'));
    store = new SqliteReviewStore(db);
    currentSnapshot = makeSnapshot();
    store.saveSnapshot(currentSnapshot);
  });

  afterEach(() => {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  function createService(
    completionFn?: (req: AiCompletionRequest) => Promise<AiCompletionResult>,
  ): GuidedReviewService {
    const prService = {
      loadPullRequestSnapshot: async () => currentSnapshot,
    } as unknown as PullRequestService;
    return new GuidedReviewService(store, prService, completionFn);
  }

  it('enforces citation validation, honesty invariants, uncovered file stops, budget caps, usage ledger, state patching, and staleness', async () => {
    currentSnapshot = {
      ...currentSnapshot,
      changedFilesCount: 4,
      files: currentSnapshot.files.map((file) =>
        file.path === 'src/auth/guard.ts'
          ? { ...file, patch: null, hasPatch: false, isTruncatedPatch: true }
          : file,
      ),
    };
    store.saveSnapshot(currentSnapshot);
    store.updatePreferences({
      aiConfig: {
        ...store.getPreferences().aiConfig,
        provider: 'copilot-cli',
        model: 'claude-sonnet-5.5',
      },
    });

    const aiCalls: string[] = [];
    const aiPrompts: string[] = [];
    const service = createService(async (req) => {
      aiCalls.push(req.stage ?? 'unknown');
      aiPrompts.push(req.userPrompt);
      // Return a response that intentionally tries to:
      // 1) mark high-risk src/auth/guard.ts as ai_cleared with score 5
      // 2) include one valid waypoint and one bogus out-of-range waypoint
      // 3) omit src/utils/format.ts completely (must be caught and added as uncovered stop)
      return {
        text: JSON.stringify({
          executiveSummary: 'Adds bearer prefix validation to checkAuth.',
          stops: [
            {
              id: 'stop-auth',
              order: 0,
              kind: 'functional',
              title: 'Auth token guard',
              layer: 'server',
              attentionTier: 'ai_cleared',
              impact: 'high',
              evidenceStrength: 'strong',
              intentSource: 'stated',
              whyItChanged: 'Require Bearer prefix on auth tokens.',
              beforeBehavior: 'Accepted any non-empty string.',
              afterBehavior: 'Requires Bearer prefix.',
              safety: { score: 5, summary: 'Looks fine', reasons: ['prefix check'], gaps: [] },
              quality: { score: 5, summary: 'Clean', reasons: ['simple'], gaps: [] },
              coveredFiles: ['src/auth/guard.ts'],
              waypoints: [
                {
                  id: 'wp-valid',
                  order: 0,
                  label: 'Bearer check',
                  role: 'logic',
                  note: 'Checks Bearer prefix.',
                  citation: { path: 'src/auth/guard.ts', side: 'RIGHT', startLine: 2, endLine: 4 },
                },
                {
                  id: 'wp-bogus',
                  order: 1,
                  label: 'Hallucinated line',
                  role: 'logic',
                  note: 'Does not exist.',
                  citation: { path: 'src/auth/guard.ts', side: 'RIGHT', startLine: 999, endLine: 1005 },
                },
              ],
              findings: [],
            },
          ],
        }),
        provider: 'copilot-cli',
        model: req.modelOverride ?? req.aiConfig.model ?? 'claude-sonnet-5.5',
        telemetry: {
          usageKnown: true,
          inputTokens: 1200,
          outputTokens: 300,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          reasoningTokens: 0,
          premiumRequests: 1,
          aiCredits: 1,
          costUsd: 0,
          durationMs: 250,
          modelBreakdown: [],
        },
      };
    });

    const preview = await service.previewPrGuidedReview('acme', 'app', 77, currentSnapshot.snapshotId);
    expect(preview.missingPatchFiles).toEqual(['src/auth/guard.ts']);
    expect(preview.omittedFileCount).toBe(1);

    // Generate with depth=deep and budgetCapCredits=1 -> Stage 1 consumes 1 credit, Stage 2 must be skipped with budgetReached=true
    const session = await service.generatePrGuidedReview('acme', 'app', 77, {
      snapshotId: currentSnapshot.snapshotId,
      depth: 'deep',
      budgetCapCredits: 1,
      approveRemoteTransmission: true,
    });

    // Stage 2 skipped due to budget cap
    expect(aiCalls).toEqual(['guided-stage1']);
    expect(session.budgetReached).toBe(true);

    // Bogus waypoint filtered & counted
    expect(session.rejectedCitationsCount).toBe(1);
    const authStop = session.stops.find((s) => s.id === 'stop-auth')!;
    expect(authStop.waypoints).toHaveLength(1);
    expect(authStop.waypoints[0]!.id).toBe('wp-valid');

    // Honesty invariant: high-risk path cannot remain ai_cleared
    expect(authStop.attentionTier).not.toBe('ai_cleared');
    expect(authStop.evidenceStrength).toBe('insufficient');
    expect(authStop.whyAttentionNeeded).toContain('GitHub omitted the patch');
    expect(aiPrompts[0]).toContain('"isTruncatedPatch":true');
    expect(aiPrompts[0]).toContain('"omittedFileCount":1');

    // Uncovered functional file src/utils/format.ts must be synthesized into an unassessed stop
    const uncoveredStop = session.stops.find((s) => s.coveredFiles.includes('src/utils/format.ts'));
    expect(uncoveredStop).toBeDefined();
    expect(uncoveredStop?.attentionTier).toBe('unassessed');
    expect(uncoveredStop?.safety.score).toBe('unknown');

    // Mechanical lockfile must appear as mechanical stop
    const mechStop = session.stops.find((s) => s.kind === 'mechanical');
    expect(mechStop?.coveredFiles).toEqual(['package-lock.json']);

    // Usage ledger recorded with operation='guided-review'
    const usageSummary = store.getAiUsageSummary('pr', 'acme/app#77');
    expect(usageSummary.callCount).toBe(1);
    expect(usageSummary.records[0]?.operation).toBe('guided-review');

    // State patching: reviewStatus + note + batchClear
    const patched = service.updateReviewState(session.id, {
      activeStopId: authStop.id,
      activeWaypointId: 'wp-valid',
      stopId: authStop.id,
      reviewStatus: 'confirmed',
      reviewerNote: 'Checked bearer validation',
      batchClearStopIds: mechStop ? [mechStop.id] : [],
      batchStatus: 'batch_cleared',
    });
    expect(patched.activeStopId).toBe(authStop.id);
    expect(patched.stops.find((s) => s.id === authStop.id)?.reviewStatus).toBe('confirmed');
    expect(patched.stops.find((s) => s.id === authStop.id)?.reviewerNote).toBe(
      'Checked bearer validation',
    );
    expect(patched.stops.find((s) => s.kind === 'mechanical')?.reviewStatus).toBe('batch_cleared');

    // Simulate a new commit touching src/auth/guard.ts only -> only stop-auth becomes stale
    currentSnapshot = makeSnapshot('head-2', 'blob-auth-2');
    store.saveSnapshot(currentSnapshot);
    const latestAfterCommit = await service.getLatestPrGuidedReview('acme', 'app', 77);
    expect(latestAfterCommit?.isStale).toBe(true);
    expect(latestAfterCommit?.staleStopIds).toContain(authStop.id);
    expect(latestAfterCommit?.staleStopIds).not.toContain(mechStop?.id);
  }, 15_000);
});
