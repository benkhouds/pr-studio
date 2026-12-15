import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PullRequestSnapshot } from '@pr-studio/contracts';
import { openDatabase } from '../../persistence/db.js';
import { SqliteReviewStore } from '../../persistence/review-store.js';
import { CommentService } from '../comments/service.js';
import type { RecapService } from '../recaps/service.js';
import type { GitHubGateway } from '../../integrations/github/types.js';
import { ReviewAgentService, ReviewAgentServiceError, type AgentCompletionFn } from './service.js';
import { parsePatchReviewableLines } from '../../integrations/github/patch-parser.js';
import { PrCheckoutPool } from '../chat/pr-checkouts.js';

function makeSnapshot(): PullRequestSnapshot {
  const patch = [
    '@@ -1,2 +1,5 @@',
    ' export async function getInvoices(db: any, tenantId: string) {',
    '+  const rows = await db.query("SELECT * FROM invoices");',
    '+  return rows.filter((r: any) => r.tenantId === tenantId);',
    '+}',
    ' ',
  ].join('\n');

  return {
    snapshotId: 'snap-1',
    owner: 'acme',
    repo: 'app',
    number: 42,
    title: 'Add tenant query endpoint',
    body: 'Adds endpoint to fetch tenant invoices.',
    state: 'OPEN',
    draft: false,
    author: 'alice',
    baseRef: 'main',
    baseSha: 'base-sha',
    mergeBaseSha: 'merge-base-sha',
    headRef: 'feat/invoices',
    headSha: 'head-sha-42',
    url: 'https://github.com/acme/app/pull/42',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T01:00:00Z',
    fetchedAt: '2026-01-01T01:05:00Z',
    additions: 3,
    deletions: 0,
    changedFilesCount: 1,
    files: [
      {
        path: 'src/invoices.ts',
        previousPath: null,
        status: 'modified',
        additions: 3,
        deletions: 0,
        changes: 3,
        blobSha: 'blob-1',
        patch,
        hasPatch: true,
        isTruncatedPatch: false,
        reviewableLines: parsePatchReviewableLines(patch),
        viewed: false,
        viewedRevisionMatch: false,
      },
    ],
  };
}

async function waitForRunsToFinish(
  service: ReviewAgentService,
  owner: string,
  repo: string,
  prNumber: number,
) {
  for (let i = 0; i < 60; i += 1) {
    const runs = service.listRuns(owner, repo, prNumber);
    if (runs.length > 0 && runs.every((r) => r.status !== 'running')) {
      return runs;
    }
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
  throw new Error('Timed out waiting for agent runs to finish');
}

describe('ReviewAgentService', () => {
  let tempDir: string;
  let store: SqliteReviewStore;
  let commentService: CommentService;
  let dbClose: () => void;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-studio-agents-'));
    const db = openDatabase(path.join(tempDir, 'test.sqlite'));
    dbClose = () => db.close();
    store = new SqliteReviewStore(db);
    // Configure copilot-cli provider so agents & AI drafting are enabled
    const prefs = store.getPreferences();
    store.updatePreferences({
      ...prefs,
      aiConfig: {
        ...prefs.aiConfig,
        provider: 'copilot-cli',
        model: 'claude-sonnet-5.5',
      },
    });
    commentService = new CommentService({} as GitHubGateway, store);
  });

  afterEach(() => {
    dbClose();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('seeds built-in specialist agents and supports CRUD', () => {
    const service = new ReviewAgentService(
      store,
      {} as RecapService,
      commentService,
    );

    const initial = service.listAgents();
    expect(initial.length).toBeGreaterThanOrEqual(4);
    expect(initial.some((a) => a.isBuiltIn)).toBe(true);

    const created = service.createAgent({
      name: 'EF Core Query Guard',
      role: 'Data Layer',
      description: 'Checks tracking, N+1 loops, and tenant filters.',
      systemInstructions: 'Verify all queries filter by tenantId at the SQL level.',
      recommendedTriggers: ['EF Core', 'Repositories'],
      defaultEnabled: true,
      icon: 'perf',
    });
    expect(created.isBuiltIn).toBe(false);
    expect(created.name).toBe('EF Core Query Guard');

    const updated = service.updateAgent(created.id, {
      name: 'EF Core & SQL Guard',
      defaultEnabled: false,
    });
    expect(updated.name).toBe('EF Core & SQL Guard');
    expect(updated.defaultEnabled).toBe(false);

    service.deleteAgent(created.id);
    expect(service.listAgents().some((a) => a.id === created.id)).toBe(false);
  });

  it('honors per-launch model and effort and uses the requested checkout scope', async () => {
      const repo = path.join(tempDir, 'repo');
      fs.mkdirSync(repo);
      const git = (...args: string[]) => execFileSync('git', [
        '-C', repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
        '-c', 'core.hooksPath=/dev/null', ...args,
      ], { encoding: 'utf8' }).trim();
      git('init', '-q');
      fs.writeFileSync(path.join(repo, 'related.ts'), 'export const related = true;');
      git('add', '.');
      git('commit', '-qm', 'test');
      const snapshot = { ...makeSnapshot(), headSha: git('rev-parse', 'HEAD') };
      const prefs = store.getPreferences();
      store.updatePreferences({ ...prefs, repositoryWorkspaces: { ...prefs.repositoryWorkspaces, 'acme/app': repo } });
      const requests: Parameters<AgentCompletionFn>[0][] = [];
      const completionFn: AgentCompletionFn = async (request) => {
        requests.push(request);
        return {
          text: JSON.stringify({ summary: 'Reviewed.', findings: [] }),
          provider: 'copilot-cli',
          model: request.modelOverride ?? 'auto',
          telemetry: {
            inputTokens: 0, outputTokens: 0, reasoningTokens: 0, cacheReadTokens: 0,
            cacheWriteTokens: 0, premiumRequests: 0, aiCredits: 0, costUsd: 0,
            durationMs: 0, estimated: false, modelBreakdown: [],
          },
        };
      };
      const service = new ReviewAgentService(
        store,
        { resolvePrSnapshot: async () => snapshot } as unknown as RecapService,
        commentService,
        completionFn,
        { checkouts: new PrCheckoutPool(path.join(tempDir, 'checkouts')) },
      );
      const agent = service.listAgents()[0]!;
      await service.launchAgentReviews('acme', 'app', 42, {
        agentIds: [agent.id], usePrCheckout: true, modelOverrides: { [agent.id]: 'chosen-model' },
        effortOverride: 'high', approveRemoteTransmission: false,
      });
      let runs = await waitForRunsToFinish(service, 'acme', 'app', 42);
      expect(runs[0]?.codeView).toBe('pr-checkout');
      expect(requests[0]).toMatchObject({ modelOverride: 'chosen-model', effort: 'high' });
      expect(requests[0]?.systemPrompt).toContain('searchable repository code files');
      expect(fs.readFileSync(path.join(requests[0]!.readOnlyWorkspace!, 'related.ts'), 'utf8')).toContain('related');

      await service.launchAgentReviews('acme', 'app', 42, {
        agentIds: [agent.id], usePrCheckout: false, effortOverride: 'low',
        approveRemoteTransmission: false,
      });
      runs = await waitForRunsToFinish(service, 'acme', 'app', 42);
      expect(runs.find((run) => run.codeAccessMode === 'diff-only')?.codeView).toBe('diff-only');
      expect(requests[1]?.effort).toBe('low');
      expect(requests[1]?.readOnlyWorkspace).toBeUndefined();
      expect(requests[1]?.systemPrompt).toContain('strictly from the provided PR diff');
    });

  it('fails a repository review rather than silently falling back to the diff', async () => {
      const service = new ReviewAgentService(
        store,
        { resolvePrSnapshot: async () => makeSnapshot() } as unknown as RecapService,
        commentService,
        async () => { throw new Error('Should not invoke the model'); },
      );
      await service.launchAgentReviews('acme', 'app', 42, {
        agentIds: [service.listAgents()[0]!.id], usePrCheckout: true,
        approveRemoteTransmission: false,
      });
      const [run] = await waitForRunsToFinish(service, 'acme', 'app', 42);
      expect(run?.status).toBe('failed');
      expect(run?.codeView).toBeNull();
      expect(run?.error).toContain('Could not prepare the PR head checkout');
    });
  it('drafts and refines an agent using the configured AI CLI', async () => {
    const completionFn: AgentCompletionFn = async (params) => {
      expect(params.userPrompt).toContain('EF Core');
      return {
        text: [
          '```json',
          JSON.stringify({
            name: 'EF Core Safety Auditor',
            role: 'Database',
            description: 'Catches unbounded queries and missing tenant filters.',
            recommendedTriggers: ['EF Core', 'SQL'],
            icon: 'perf',
            systemInstructions:
              'Check every DB query for tenant filtering in SQL, AsNoTracking on read paths, and N+1 loops. Ignore formatting.',
          }),
          '```',
        ].join('\n'),
        provider: 'copilot-cli',
        model: 'claude-sonnet-5.5',
        telemetry: {
          inputTokens: 120,
          outputTokens: 80,
          reasoningTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          premiumRequests: 1,
          aiCredits: 1,
          costUsd: 0.01,
          durationMs: 250,
          estimated: false,
          modelBreakdown: [],
        },
      };
    };

    const service = new ReviewAgentService(
      store,
      {} as RecapService,
      commentService,
      completionFn,
    );

    const drafted = await service.draftAgentWithAi({
      intent: 'Check EF Core queries for missing tenant filters and N+1 loops',
      approveRemoteTransmission: false,
    });

    expect(drafted.name).toBe('EF Core Safety Auditor');
    expect(drafted.icon).toBe('perf');
    expect(drafted.recommendedTriggers).toEqual(['EF Core', 'SQL']);
    expect(drafted.systemInstructions).toContain('AsNoTracking');

    // Rejects when provider is local-analyzer
    const prefs = store.getPreferences();
    store.updatePreferences({
      ...prefs,
      aiConfig: { ...prefs.aiConfig, provider: 'local-analyzer' },
    });
    await expect(
      service.draftAgentWithAi({
        intent: 'Check auth',
        approveRemoteTransmission: false,
      }),
    ).rejects.toBeInstanceOf(ReviewAgentServiceError);
  });

  it('launches multiple agents in parallel, auto-creates drafts, and syncs finding edits/dismissals', async () => {
    const snapshot = makeSnapshot();
    const fakeRecapService = {
      resolvePrSnapshot: async () => snapshot,
    } as unknown as RecapService;

    const completionFn: AgentCompletionFn = async (params) => {
      if (params.systemPrompt.includes('Security')) {
        return {
          text: JSON.stringify({
            summary: 'Found one tenant data isolation issue.',
            findings: [
              {
                severity: 'critical',
                title: 'Full-table invoice read before tenant filter',
                explanation:
                  'Loading all tenants into memory risks cross-tenant data exposure and OOM.',
                commentBody:
                  'Please filter by `tenantId` inside the SQL query instead of reading all rows from `invoices`.',
                path: 'src/invoices.ts',
                side: 'RIGHT',
                startLine: 2,
                endLine: 3,
                outsidePr: false,
              },
            ],
          }),
          provider: 'copilot-cli',
          model: 'claude-sonnet-5.5',
          telemetry: {
            inputTokens: 200,
            outputTokens: 100,
            reasoningTokens: 0,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
            premiumRequests: 1,
            aiCredits: 1,
            costUsd: 0.01,
            durationMs: 120,
            estimated: false,
            modelBreakdown: [],
          },
        };
      }

      return {
        text: JSON.stringify({
          summary: 'Checked related caller outside the PR.',
          findings: [
            {
              severity: 'warning',
              title: 'Caller passes unvalidated tenantId',
              explanation: 'The caller does not verify tenant membership.',
              commentBody: 'Ensure the caller verifies tenant ownership before invoking `getInvoices`.',
              path: 'src/routes/billing.ts',
              side: null,
              startLine: 18,
              endLine: 20,
              outsidePr: true,
            },
          ],
        }),
        provider: 'copilot-cli',
        model: 'claude-sonnet-5.5',
        telemetry: {
          inputTokens: 180,
          outputTokens: 90,
          reasoningTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          premiumRequests: 1,
          aiCredits: 1,
          costUsd: 0.01,
          durationMs: 100,
          estimated: false,
          modelBreakdown: [],
        },
      };
    };

    const service = new ReviewAgentService(
      store,
      fakeRecapService,
      commentService,
      completionFn,
    );

    const agents = service.listAgents();
    const securityAgent = agents.find((a) => a.role.toLowerCase().includes('security'))!;
    const perfAgent = agents.find((a) => a.id !== securityAgent.id)!;

    const launched = await service.launchAgentReviews('acme', 'app', 42, {
      agentIds: [securityAgent.id, perfAgent.id],
      snapshotId: snapshot.snapshotId,
      usePrCheckout: false,
      approveRemoteTransmission: false,
    });
    expect(launched).toHaveLength(2);

    const finished = await waitForRunsToFinish(service, 'acme', 'app', 42);
    expect(finished.map((r) => ({ status: r.status, error: r.error }))).toEqual([
      { status: 'completed', error: null },
      { status: 'completed', error: null },
    ]);

    const securityRun = finished.find((r) => r.agentId === securityAgent.id)!;
    const perfRun = finished.find((r) => r.agentId === perfAgent.id)!;

    expect(securityRun.findings).toHaveLength(1);
    const inlineFinding = securityRun.findings[0]!;
    expect(inlineFinding.draftId).toBeTruthy();
    expect(inlineFinding.draftActive).toBe(true);
    expect(inlineFinding.outsidePr).toBe(false);

    expect(perfRun.findings).toHaveLength(1);
    const outsideFinding = perfRun.findings[0]!;
    expect(outsideFinding.draftId).toBeTruthy();
    expect(outsideFinding.draftActive).toBe(true);
    expect(outsideFinding.outsidePr).toBe(true);

    // Both findings were auto-created as local drafts visible in Review / Publish
    const drafts = commentService.listDrafts('acme', 'app', 42);
    expect(drafts).toHaveLength(2);
    const inlineDraft = drafts.find((d) => d.id === inlineFinding.draftId)!;
    expect(inlineDraft.kind).toBe('inline');
    expect(inlineDraft.path).toBe('src/invoices.ts');
    expect(inlineDraft.endLine).toBe(3);

    const outsideDraft = drafts.find((d) => d.id === outsideFinding.draftId)!;
    expect(outsideDraft.kind).toBe('general');
    expect(outsideDraft.body).toContain('`src/routes/billing.ts:18-20`');

    // Editing finding comment updates the linked draft automatically
    const edited = await service.updateFinding(inlineFinding.id, {
      action: 'update-comment',
      commentBody: 'Updated comment: move tenant filter into WHERE clause.',
    });
    expect(edited.commentBody).toBe('Updated comment: move tenant filter into WHERE clause.');
    const refreshedInlineDraft = commentService
      .listDrafts('acme', 'app', 42)
      .find((d) => d.id === inlineFinding.draftId)!;
    expect(refreshedInlineDraft.body).toContain('move tenant filter into WHERE clause');

    // Dismissing finding deletes its linked draft
    const dismissed = await service.updateFinding(inlineFinding.id, { action: 'dismiss' });
    expect(dismissed.status).toBe('dismissed');
    expect(dismissed.draftId).toBeNull();
    expect(dismissed.draftActive).toBe(false);
    expect(commentService.listDrafts('acme', 'app', 42)).toHaveLength(1);

    // Restoring finding recreates the draft
    const restored = await service.updateFinding(inlineFinding.id, { action: 'restore-draft' });
    expect(restored.status).toBe('active');
    expect(restored.draftId).toBeTruthy();
    expect(restored.draftActive).toBe(true);
    expect(commentService.listDrafts('acme', 'app', 42)).toHaveLength(2);

    // Deleting a draft directly from Review reflects draftActive = false on next listRuns
    commentService.deleteDraft(outsideDraft.id);
    const afterExternalDelete = service.listRuns('acme', 'app', 42);
    const updatedPerfRun = afterExternalDelete.find((r) => r.id === perfRun.id)!;
    expect(updatedPerfRun.findings[0]!.draftActive).toBe(false);
  });
});
