import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type {
  GhDiagnostics,
  PrConversations,
  PullRequestSummary,
  RecapRecord,
} from '@pr-studio/contracts';
import {
  type CommitComparison,
  type GitHubGateway,
  GitHubGatewayError,
  type PublishReviewGatewayPayload,
  type RawFileContent,
  type RawPrSnapshot,
  type RemoteReviewSummary,
} from '../integrations/github/types.js';
import { openDatabase } from '../persistence/db.js';
import { SqliteReviewStore } from '../persistence/review-store.js';
import { createServerConfig } from './config.js';
import { createApp } from './server.js';
import { LocalAnalyzerRecapProvider } from '../integrations/ai/providers.js';
import type { ChatCompletionFn } from '../features/chat/service.js';
import { PrCheckoutPool } from '../features/chat/pr-checkouts.js';
import * as explainSelection from '../integrations/ai/explain-selection.js';
import { extractStackReferences } from '../integrations/github/gh-cli-gateway.js';
import { analyzeOrderedSnapshots, StackService } from '../features/stacks/service.js';
import { PullRequestService } from '../features/pull-requests/service.js';
import { cacheGitHubGateway } from '../integrations/github/cached-gateway.js';

class FakeGitHubGateway implements GitHubGateway {
  public headShaByPr = new Map<number, string>([
    [10, 'head-sha-10'],
    [11, 'head-sha-11'],
  ]);
  public blobShaByFile = new Map<string, string>([
    ['src/service.ts', 'blob-v1'],
    ['src/ui.tsx', 'blob-ui-v1'],
  ]);
  public publishMode: 'ok' | 'timeout_then_accepted' | 'error' = 'ok';
  public publishedPayloads: PublishReviewGatewayPayload[] = [];
  public remoteReviews: RemoteReviewSummary[] = [];

  async getStackNeighbors(
    _owner: string,
    _repo: string,
    snapshot: { number: number },
  ): Promise<{ parents: number[]; children: number[] }> {
    return snapshot.number === 10
      ? { parents: [], children: [11] }
      : { parents: [10], children: [] };
  }

  async getDiagnostics(): Promise<GhDiagnostics> {
    return {
      installed: true,
      version: 'gh version 2.102.0',
      authenticated: true,
      host: 'github.com',
      login: 'reviewer',
      scopes: ['repo'],
      remediation: [],
    };
  }

  async listPullRequests(owner: string, repo: string): Promise<PullRequestSummary[]> {
    return [
      {
        owner,
        repo,
        number: 10,
        title: 'Base PR: core service',
        state: 'OPEN',
        draft: false,
        author: 'alice',
        baseRef: 'main',
        headRef: 'feat/base',
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T02:00:00Z',
        url: `https://github.com/${owner}/${repo}/pull/10`,
      },
      {
        owner,
        repo,
        number: 11,
        title: 'Child PR: UI integration',
        state: 'OPEN',
        draft: false,
        author: 'alice',
        baseRef: 'feat/base',
        headRef: 'feat/ui',
        createdAt: '2026-01-01T03:00:00Z',
        updatedAt: '2026-01-01T04:00:00Z',
        url: `https://github.com/${owner}/${repo}/pull/11`,
      },
    ];
  }

  async searchPullRequests(query: string): Promise<PullRequestSummary[]> {
    const prs = await this.listPullRequests('acme', 'app');
    return prs.filter((pr) => query.includes(`author:${pr.author}`));
  }

  async getPullRequestSnapshot(
    owner: string,
    repo: string,
    prNumber: number,
  ): Promise<RawPrSnapshot> {
    const headSha = this.headShaByPr.get(prNumber) ?? `head-sha-${prNumber}`;
    if (prNumber === 10) {
      return {
        owner,
        repo,
        number: 10,
        title: 'Base PR: core service',
        body: 'Introduces core service logic.',
        state: 'OPEN',
        draft: false,
        author: 'alice',
        baseRef: 'main',
        baseSha: 'main-sha',
        mergeBaseSha: 'merge-base-10',
        headRef: 'feat/base',
        headSha,
        url: `https://github.com/${owner}/${repo}/pull/10`,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T02:00:00Z',
        additions: 3,
        deletions: 1,
        changedFilesCount: 1,
        files: [
          {
            path: 'src/service.ts',
            previousPath: null,
            status: 'modified',
            additions: 3,
            deletions: 1,
            changes: 4,
            blobSha: this.blobShaByFile.get('src/service.ts') ?? 'blob-v1',
            patch: [
              '@@ -1,4 +1,6 @@',
              ' export function compute(n: number) {',
              '-  return n;',
              '+  const doubled = n * 2;',
              '+  return doubled + 1;',
              ' }',
              ' export const VERSION = 1;',
            ].join('\n'),
          },
        ],
      };
    }

    return {
      owner,
      repo,
      number: 11,
      title: 'Child PR: UI integration',
      body: 'Builds on #10 and adds UI component.',
      state: 'OPEN',
      draft: false,
      author: 'alice',
      baseRef: 'feat/base',
      baseSha: this.headShaByPr.get(10) ?? 'head-sha-10',
      mergeBaseSha: this.headShaByPr.get(10) ?? 'head-sha-10',
      headRef: 'feat/ui',
      headSha,
      url: `https://github.com/${owner}/${repo}/pull/11`,
      createdAt: '2026-01-01T03:00:00Z',
      updatedAt: '2026-01-01T04:00:00Z',
      additions: 6,
      deletions: 1,
      changedFilesCount: 2,
      files: [
        // Inherited file from PR #10
        {
          path: 'src/service.ts',
          previousPath: null,
          status: 'modified',
          additions: 3,
          deletions: 1,
          changes: 4,
          blobSha: this.blobShaByFile.get('src/service.ts') ?? 'blob-v1',
          patch: '@@ -1,4 +1,6 @@\n export function compute(n: number) {\n-  return n;\n+  const doubled = n * 2;\n+  return doubled + 1;\n }',
        },
        // Newly introduced file in PR #11
        {
          path: 'src/ui.tsx',
          previousPath: null,
          status: 'added',
          additions: 3,
          deletions: 0,
          changes: 3,
          blobSha: this.blobShaByFile.get('src/ui.tsx') ?? 'blob-ui-v1',
          patch: '@@ -0,0 +1,3 @@\n+export function Panel() {\n+  return <div>OK</div>;\n+}',
        },
      ],
    };
  }

  async getFileContent(
    _owner: string,
    _repo: string,
    filePath: string,
    ref: string,
  ): Promise<RawFileContent> {
    if (filePath === 'src/service.ts' && ref === 'merge-base-10') {
      return {
        kind: 'text',
        content: 'export function compute(n: number) {\n  return n;\n}\nexport const VERSION = 1;\n',
        size: 74,
      };
    }
    if (filePath === 'src/service.ts') {
      return {
        kind: 'text',
        content:
          'export function compute(n: number) {\n  const doubled = n * 2;\n  return doubled + 1;\n}\nexport const VERSION = 1;\n',
        size: 108,
      };
    }
    return {
      kind: 'text',
      content: 'export function Panel() {\n  return <div>OK</div>;\n}\n',
      size: 55,
    };
  }

  async getPullRequestConversations(): Promise<PrConversations> {
    return {
      reviewThreads: [],
      generalComments: [],
      fetchedAt: '2026-01-01T05:00:00Z',
    };
  }

  async getPullRequestHeadSha(_owner: string, _repo: string, prNumber: number): Promise<string> {
    return this.headShaByPr.get(prNumber) ?? `head-sha-${prNumber}`;
  }

  async publishReview(
    _owner: string,
    _repo: string,
    _prNumber: number,
    payload: PublishReviewGatewayPayload,
  ): Promise<{ reviewId: string; reviewUrl: string }> {
    this.publishedPayloads.push(payload);
    if (this.publishMode === 'timeout_then_accepted') {
      this.remoteReviews.push({
        id: 'rev-999',
        author: 'reviewer',
        commitId: payload.commitId,
        body: payload.body,
        state: payload.event === 'APPROVE' ? 'APPROVED' : payload.event === 'REQUEST_CHANGES' ? 'CHANGES_REQUESTED' : 'COMMENTED',
        submittedAt: new Date().toISOString(),
        url: 'https://github.com/acme/app/pull/10#pullrequestreview-999',
      });
      throw new GitHubGatewayError('Timed out', 'TIMEOUT', undefined, true);
    }
    if (this.publishMode === 'error') {
      throw new GitHubGatewayError('422 Unprocessable', 'VALIDATION', 422, false);
    }
    return {
      reviewId: 'rev-100',
      reviewUrl: 'https://github.com/acme/app/pull/10#pullrequestreview-100',
    };
  }

  async listRecentReviews(): Promise<RemoteReviewSummary[]> {
    return this.remoteReviews;
  }

  async compareCommits(
    _owner: string,
    _repo: string,
    base: string,
    head: string,
  ): Promise<CommitComparison> {
    if (base === 'head-sha-10' && head === 'head-sha-11') {
      return {
        mergeBaseSha: 'head-sha-10',
        status: 'ahead',
        aheadBy: 1,
        behindBy: 0,
        files: [{ filename: 'src/ui.tsx', status: 'added', sha: 'blob-ui-v1' }],
      };
    }
    return {
      mergeBaseSha: base,
      status: 'ahead',
      aheadBy: 1,
      behindBy: 0,
      files: [],
    };
  }
}

describe('PR Studio server integration', () => {
  let tmpDir: string;
  let app: FastifyInstance;
  let gateway: FakeGitHubGateway;
  let store: SqliteReviewStore;
  let token: string;
  let chatCompletion: ChatCompletionFn;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-studio-test-'));
    const config = createServerConfig({
      dataDir: tmpDir,
      dbPath: path.join(tmpDir, 'test.db'),
      sessionToken: 'test-session-token',
      webDistDir: path.join(tmpDir, 'nonexistent-dist'),
    });
    token = config.sessionToken;
    const db = openDatabase(config.dbPath);
    store = new SqliteReviewStore(db);
    gateway = new FakeGitHubGateway();
    chatCompletion = vi.fn<ChatCompletionFn>(async (request) => ({
      text: 'Mocked grounded chat response.',
      provider: 'copilot-cli',
      model: request.modelOverride ?? 'test-model',
      telemetry: {
        inputTokens: 10,
        outputTokens: 5,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        reasoningTokens: 0,
        premiumRequests: 0,
        aiCredits: 0,
        costUsd: 0,
        durationMs: 1,
        resolvedModel: 'test-model',
        modelBreakdown: [],
      },
    }));
    app = createApp({
      config,
      store,
      github: gateway,
      recapProviderFactory: () => new LocalAnalyzerRecapProvider('test-local-analyzer'),
      chatCompletionFn: chatCompletion,
      logger: false,
    });
    await app.ready();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('combines status, repository and team with any of the selected authors', async () => {
    const search = vi.spyOn(gateway, 'searchPullRequests');
    const query = new URLSearchParams({
      preset: 'repo', repo: 'acme/app', state: 'merged', team: 'acme/reviewers', authors: 'alice,bob',
    });
    const response = await app.inject({
      url: `/api/pull-requests/search?${query}`, headers: { host: '127.0.0.1:4318' },
    });
    expect(response.statusCode).toBe(200);
    expect(search.mock.calls.map(([value]) => value)).toEqual([
      'is:pr sort:updated-desc is:merged repo:acme/app team-review-requested:acme/reviewers author:alice',
      'is:pr sort:updated-desc is:merged repo:acme/app team-review-requested:acme/reviewers author:bob',
    ]);
    expect(response.json().items.map((pr: PullRequestSummary) => pr.number)).toEqual([11, 10]);
  });

  it('persists discovery across service restarts and only rediscovers after an explicit refresh or member purge', async () => {
    const neighbors = vi.spyOn(gateway, 'getStackNeighbors');
    const snapshots = vi.spyOn(gateway, 'getPullRequestSnapshot');
    const root = '/api/repos/acme/app/pulls';
    const headers = { host: '127.0.0.1:4318', 'x-pr-studio-token': token };
    expect((await app.inject({ url: `${root}/10/stack`, headers })).json().prs).toHaveLength(2);
    expect(neighbors).toHaveBeenCalledTimes(2);
    const restarted = new StackService(gateway, store, new PullRequestService(gateway, store));
    expect((await restarted.discoverStack('acme', 'app', 11)).prs).toHaveLength(2);
    expect(neighbors).toHaveBeenCalledTimes(2);
    expect(snapshots).toHaveBeenCalledTimes(2);
    expect((await app.inject({ url: `${root}/10/stack?refresh=true`, headers })).statusCode).toBe(200);
    expect(neighbors).toHaveBeenCalledTimes(4);
    expect(snapshots).toHaveBeenCalledTimes(4);
    const purge = await app.inject({ method: 'POST', url: '/api/cache/purge', headers,
      payload: { owner: 'acme', repo: 'app', number: 11 } });
    expect(purge.statusCode).toBe(200);
    await app.inject({ url: `${root}/10/stack`, headers });
    expect(neighbors).toHaveBeenCalledTimes(6);
  });

  it('purges derived PR data without deleting saved recaps, manual specs or historical usage', async () => {
    const headers = { host: '127.0.0.1:4318', 'x-pr-studio-token': token };
    const root = '/api/repos/acme/app/pulls/10';
    const snapshot = (await app.inject({ url: `${root}/snapshot`, headers })).json();
    const recap = await app.inject({ method: 'POST', url: `${root}/recaps/generate`, headers, payload: { snapshotId: snapshot.snapshotId } });
    expect(recap.statusCode).toBe(201);
    await app.inject({ method: 'POST', url: `${root}/specs`, headers, payload: { title: 'Saved spec', content: 'Keep me' } });
    gateway.headShaByPr.set(10, 'refreshed-head');
    const purge = await app.inject({ method: 'POST', url: '/api/cache/purge', headers, payload: { owner: 'acme', repo: 'app', number: 10 } });
    expect(purge.statusCode).toBe(200);
    expect(store.getSnapshot(snapshot.snapshotId)).not.toBeNull();
    expect(store.listRecaps('pr', 'acme/app#10')).toHaveLength(1);
    expect(store.listLinkedSpecs('pr', 'acme/app#10').some((spec) => spec.title === 'Saved spec')).toBe(true);
    expect((await app.inject({ url: `${root}/snapshot`, headers })).json().headSha).toBe('refreshed-head');
    expect((await app.inject({ url: '/api/usage?month=2026-13', headers })).statusCode).toBe(400);
    const month = new Date().toISOString().slice(0, 7);
    expect((await app.inject({ url: `/api/usage?month=${month}`, headers })).json().timezone).toBe('UTC');
    expect((await app.inject({ method: 'POST', url: '/api/cache/purge', headers: { host: headers.host }, payload: { all: true } })).statusCode).toBe(403);
  });

  it('shares cached conversations across consumers and never caches publish head checks', async () => {
    const conversations = vi.spyOn(gateway, 'getPullRequestConversations');
    const heads = vi.spyOn(gateway, 'getPullRequestHeadSha');
    const cached = cacheGitHubGateway(gateway, store);
    await Promise.all([cached.getPullRequestConversations('acme', 'app', 10), cached.getPullRequestConversations('acme', 'app', 10)]);
    await cached.getPullRequestConversations('acme', 'app', 10);
    expect(conversations).toHaveBeenCalledTimes(1);
    await cached.getPullRequestHeadSha('acme', 'app', 10);
    gateway.headShaByPr.set(10, 'new-head');
    expect(await cached.getPullRequestHeadSha('acme', 'app', 10)).toBe('new-head');
    expect(heads).toHaveBeenCalledTimes(2);
    const snapshots = vi.spyOn(gateway, 'getPullRequestSnapshot');
    const usage = await app.inject({ url: '/api/repos/acme/app/pulls/99/usage', headers: { host: '127.0.0.1:4318' } });
    expect(usage.statusCode).toBe(200);
    expect(snapshots).not.toHaveBeenCalled();
    store.purgeCache({ owner: 'acme', repo: 'app', number: 10 });
    await cached.getPullRequestConversations('acme', 'app', 10);
    expect(conversations).toHaveBeenCalledTimes(2);
  });

  it('serves frontend assets added after startup and never answers a missing asset with the SPA shell', async () => {
    const webDistDir = path.join(tmpDir, 'web');
    fs.mkdirSync(path.join(webDistDir, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(webDistDir, 'index.html'), '<div id="root"></div>');
    const webApp = createApp({ config: createServerConfig({ dataDir: tmpDir, sessionToken: token, webDistDir }), store, github: gateway, logger: false });
    const headers = { host: '127.0.0.1:4318' };
    try {
      await webApp.ready();
      fs.writeFileSync(path.join(webDistDir, 'assets', 'index-rebuilt.js'), 'console.log(1);');
      const asset = await webApp.inject({ url: '/assets/index-rebuilt.js', headers });
      expect(asset.statusCode).toBe(200);
      expect(asset.body).toBe('console.log(1);');
      expect((await webApp.inject({ url: '/assets/gone.js', headers })).statusCode).toBe(404);
      const spa = await webApp.inject({ url: '/pr/acme/app/10', headers });
      expect(spa.statusCode).toBe(200);
      expect(spa.body).toContain('id="root"');
    } finally {
      await webApp.close();
    }
  });

  it('records map/reduce spend even on failure and reuses a completed map on retry through the HTTP pipeline', async () => {
    const config = createServerConfig({ dataDir: tmpDir, sessionToken: token, webDistDir: path.join(tmpDir, 'no-web') });
    const trackedApp = createApp({ config, store, github: gateway, logger: false });
    const headers = { host: '127.0.0.1:4318', 'x-pr-studio-token': token };
    const root = '/api/repos/acme/app/pulls/10';
    try {
      await trackedApp.ready();
      const snapshot = (await trackedApp.inject({ url: `${root}/snapshot`, headers })).json();
      snapshot.files[0].patch += `\n+// ${'context '.repeat(800)}`;
      store.saveSnapshot(snapshot);
      store.updatePreferences({ aiConfig: { ...store.getPreferences().aiConfig, provider: 'ollama', model: 'test-model', maxContextChars: 4000 } });
      const local = await new LocalAnalyzerRecapProvider('test-model').generate({
        scopeKind: 'pr', scopeKey: 'acme/app#10', snapshots: [snapshot], contextItems: [],
        preview: { scopeKind: 'pr', scopeKey: 'acme/app#10', provider: 'ollama', model: 'test-model',
          isRemoteProvider: false, requiresRemoteApproval: false, totalChars: 0, maxContextChars: 4000,
          truncated: false, includedItems: [], excludedFiles: [] },
      });
      let reduceAttempts = 0;
      const fetchAi = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as { messages: Array<{ content: string }> };
        const isMap = body.messages[0]!.content.includes('one layer-grouped batch');
        if (!isMap && ++reduceAttempts === 1) return new Response('unavailable', { status: 503 });
        return new Response(JSON.stringify({
          choices: [{ message: { content: JSON.stringify(isMap ? { changes: [], layerNotes: [], risks: [] } : local.document) } }],
          usage: { prompt_tokens: 100, completion_tokens: 20 },
        }), { status: 200 });
      });
      const first = await trackedApp.inject({ method: 'POST', url: `${root}/recaps/generate`, headers, payload: { snapshotId: snapshot.snapshotId } });
      expect(first.statusCode).toBe(502);
      expect(store.getAiUsageSummary('pr', 'acme/app#10').totalInputTokens).toBe(100);
      const second = await trackedApp.inject({ method: 'POST', url: `${root}/recaps/generate`, headers, payload: { snapshotId: snapshot.snapshotId } });
      expect(second.statusCode).toBe(201);
      expect(fetchAi).toHaveBeenCalledTimes(3);
      const usage = store.getAiUsageSummary('pr', 'acme/app#10');
      expect(usage.callCount).toBe(3);
      expect(usage.totalInputTokens).toBe(200);
      expect(usage.records.filter((record) => record.status === 'cache-hit')).toHaveLength(1);
      expect(usage.records.some((record) => record.stage === 'reduce' && record.status === 'failed')).toBe(true);
    } finally {
      await trackedApp.close();
    }
  });

  it('enforces loopback host, origin, and mutation token security', async () => {
    const badHost = await app.inject({
      method: 'GET',
      url: '/api/health',
      headers: { host: 'evil.example.com' },
    });

    expect(badHost.statusCode).toBe(403);

    const badOrigin = await app.inject({
      method: 'GET',
      url: '/api/health',
      headers: { host: '127.0.0.1:4318', origin: 'https://evil.example.com' },
    });
    expect(badOrigin.statusCode).toBe(403);

    const noToken = await app.inject({
      method: 'PUT',
      url: '/api/preferences',
      headers: { host: '127.0.0.1:4318' },
      payload: { theme: 'dark' },
    });
    expect(noToken.statusCode).toBe(403);

    const withToken = await app.inject({
      method: 'PUT',
      url: '/api/preferences',
      headers: { host: '127.0.0.1:4318', 'x-pr-studio-token': token },
      payload: { theme: 'dark', diffViewMode: 'inline' },
    });
    expect(withToken.statusCode).toBe(200);
    expect(withToken.json().theme).toBe('dark');
  });

  it('discovers a stack from either PR and reuses the recap scope', async () => {
    const headers = { host: '127.0.0.1:4318' };
    for (const number of [10, 11]) {
      const response = await app.inject({
        method: 'GET',
        url: `/api/repos/acme/app/pulls/${number}/stack`,
        headers,
      });
      expect(response.statusCode).toBe(200);
      expect(response.json().prs.map((pr: { number: number }) => pr.number)).toEqual([10, 11]);
      expect(response.json().prs[1].dependsOn).toEqual([10]);
    }
    const createScope = () => app.inject({
      method: 'POST',
      url: '/api/repos/acme/app/pulls/10/stack/recap-scope',
      headers: { ...headers, 'x-pr-studio-token': token },
    });
    const first = await createScope();
    const second = await createScope();
    expect(first.statusCode).toBe(201);
    expect(second.json().id).toBe(first.json().id);
  });

  it('recognizes explicit stack references without treating unrelated PR mentions as dependencies', () => {
    const refs = extractStackReferences(
      'Stacked on #10 and https://github.com/acme/app/pull/11.\nBackend counterpart: #12\nBase is #13 (stacked on #10).\nStacked on other/repo#14',
      'acme',
      'app',
    );
    expect(refs).toEqual([10, 11, 13]);
  });

  it('does not drop identical files from unrelated branches in a stack', async () => {
    const snapshot = (await app.inject({
      method: 'GET',
      url: '/api/repos/acme/app/pulls/10/snapshot',
      headers: { host: '127.0.0.1:4318' },
    })).json();
    const sibling = { ...snapshot, number: 12, snapshotId: 'sibling', headRef: 'feat/sibling' };
    const compareCommits = vi.fn();
    const analysis = await analyzeOrderedSnapshots({
      id: 'test',
      name: 'Branching stack',
      owner: 'acme',
      repo: 'app',
      orderedPrNumbers: [10, 12],
      notes: '',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    }, [snapshot, sibling], { compareCommits });
    expect(analysis.entries[1]?.introducedFiles).toEqual(['src/service.ts']);
    expect(analysis.entries[1]?.inheritedFiles).toEqual([]);
    expect(compareCommits).not.toHaveBeenCalled();
  });

  it('loads snapshot, caches full file content, and invalidates viewed state on blob change', async () => {
    const snapRes = await app.inject({
      method: 'GET',
      url: '/api/repos/acme/app/pulls/10/snapshot',
      headers: { host: '127.0.0.1:4318' },
    });
    expect(snapRes.statusCode).toBe(200);
    const snap = snapRes.json();
    expect(snap.mergeBaseSha).toBe('merge-base-10');
    expect(snap.files[0].patch).toBeNull();
    expect(store.getLatestSnapshotMetrics('acme', 'app', 10)).toEqual({
      additions: snap.additions,
      deletions: snap.deletions,
      changedFilesCount: snap.changedFilesCount,
    });

    const contentRes = await app.inject({
      method: 'GET',
      url: `/api/repos/acme/app/pulls/10/file-content?snapshotId=${encodeURIComponent(snap.snapshotId)}&path=${encodeURIComponent('src/service.ts')}`,
      headers: { host: '127.0.0.1:4318' },
    });
    expect(contentRes.statusCode).toBe(200);
    expect(contentRes.json().headContent).toContain('doubled + 1');
    expect(contentRes.json().patch).toContain('const doubled');
    expect(store.getSnapshot(snap.snapshotId)?.files.find((file) => file.path === 'src/service.ts')?.patch)
      .toContain('const doubled');

    const batchRes = await app.inject({
      method: 'PUT',
      url: '/api/repos/acme/app/pulls/10/viewed/batch',
      headers: { host: '127.0.0.1:4318', 'x-pr-studio-token': token },
      payload: [{
        path: 'src/ui.tsx',
        snapshotId: snap.snapshotId,
        blobSha: 'blob-ui-v1',
        viewed: true,
      }],
    });
    expect(batchRes.statusCode).toBe(200);
    expect(store.getViewedFiles('acme', 'app', 10).get('src/ui.tsx')?.viewed).toBe(true);

    await app.inject({
      method: 'PUT',
      url: '/api/repos/acme/app/pulls/10/viewed',
      headers: { host: '127.0.0.1:4318', 'x-pr-studio-token': token },
      payload: {
        path: 'src/service.ts',
        snapshotId: snap.snapshotId,
        blobSha: 'blob-v1',
        viewed: true,
      },
    });

    // Refresh with unchanged blob -> still viewed
    const sameRes = await app.inject({
      method: 'GET',
      url: '/api/repos/acme/app/pulls/10/snapshot?refresh=true',
      headers: { host: '127.0.0.1:4318' },
    });
    expect(sameRes.json().files[0].viewed).toBe(true);

    // File changes in new revision -> viewed automatically invalidated
    gateway.blobShaByFile.set('src/service.ts', 'blob-v2');
    gateway.headShaByPr.set(10, 'head-sha-10-v2');
    const changedRes = await app.inject({
      method: 'GET',
      url: '/api/repos/acme/app/pulls/10/snapshot?refresh=true',
      headers: { host: '127.0.0.1:4318' },
    });
    expect(changedRes.json().files[0].viewed).toBe(false);
  });

  it('publishes decisions without inline drafts and reconciles only the matching event', async () => {
    const headers = { host: '127.0.0.1:4318', 'x-pr-studio-token': token };
    const snapshot = (await app.inject({ url: '/api/repos/acme/app/pulls/10/snapshot', headers })).json();
    const payload = { snapshotId: snapshot.snapshotId, headSha: snapshot.headSha, draftIds: [] };
    const approve = await app.inject({
      method: 'POST', url: '/api/repos/acme/app/pulls/10/publish-review', headers,
      payload: { ...payload, event: 'APPROVE' },
    });
    expect(approve.statusCode).toBe(200);
    expect(approve.json().attempt).toMatchObject({ status: 'published', event: 'APPROVE' });
    expect(gateway.publishedPayloads[0]).toMatchObject({
      event: 'APPROVE', body: expect.stringContaining('pr-studio-review:'), comments: [],
    });
    const emptyChanges = await app.inject({
      method: 'POST', url: '/api/repos/acme/app/pulls/10/publish-review', headers,
      payload: { ...payload, event: 'REQUEST_CHANGES' },
    });
    expect(emptyChanges.statusCode).toBe(400);
    const changes = await app.inject({
      method: 'POST', url: '/api/repos/acme/app/pulls/10/publish-review', headers,
      payload: { ...payload, event: 'REQUEST_CHANGES', overallBody: 'Please handle the missing case.' },
    });
    expect(changes.json().attempt).toMatchObject({ status: 'published', event: 'REQUEST_CHANGES' });
    expect(gateway.publishedPayloads[1]?.event).toBe('REQUEST_CHANGES');

    const attempt = store.createPublishAttempt({
      owner: 'acme', repo: 'app', prNumber: 10, snapshotId: snapshot.snapshotId,
      headSha: snapshot.headSha, draftIds: [], overallBody: '', event: 'APPROVE',
    });
    store.updatePublishAttempt(attempt.id, { status: 'ambiguous' });
    gateway.remoteReviews.push({
      id: 'other', author: 'reviewer', commitId: snapshot.headSha, body: '', state: 'COMMENTED',
      submittedAt: new Date().toISOString(), url: 'https://github.com/acme/app/pull/10#review',
    });
    const reconcile = () => app.inject({
      method: 'POST', url: `/api/publish-attempts/${attempt.id}/resolve`, headers,
      payload: { resolution: 'reconcile' },
    });
    expect((await reconcile()).json().attempt.status).toBe('ambiguous');
    gateway.remoteReviews[0]!.state = 'APPROVED';
    expect((await reconcile()).json().attempt.status).toBe('ambiguous');
    gateway.remoteReviews[0]!.body = `<!-- pr-studio-review:${attempt.id} -->`;
    expect((await reconcile()).json().attempt.status).toBe('published');
    expect(store.getPublishAttempt(attempt.id)?.event).toBe('APPROVE');
  });

  it('guards drafts, blocks stale-head publish, and reconciles uncertain timeouts', async () => {
    const snap = (
      await app.inject({
        method: 'GET',
        url: '/api/repos/acme/app/pulls/10/snapshot',
        headers: { host: '127.0.0.1:4318' },
      })
    ).json();

    // Unreviewable line is rejected
    const badDraft = await app.inject({
      method: 'POST',
      url: '/api/repos/acme/app/pulls/10/drafts',
      headers: { host: '127.0.0.1:4318', 'x-pr-studio-token': token },
      payload: {
        snapshotId: snap.snapshotId,
        headSha: snap.headSha,
        kind: 'inline',
        path: 'src/service.ts',
        side: 'RIGHT',
        startLine: 99,
        endLine: 99,
        body: 'Out of hunk',
      },
    });
    expect(badDraft.statusCode).toBe(400);

    // Valid inline draft succeeds
    const goodDraftRes = await app.inject({
      method: 'POST',
      url: '/api/repos/acme/app/pulls/10/drafts',
      headers: { host: '127.0.0.1:4318', 'x-pr-studio-token': token },
      payload: {
        snapshotId: snap.snapshotId,
        headSha: snap.headSha,
        kind: 'inline',
        path: 'src/service.ts',
        side: 'RIGHT',
        startLine: 2,
        endLine: 3,
        body: 'Consider naming `doubled` more explicitly.',
      },
    });
    expect(goodDraftRes.statusCode).toBe(201);
    const draft = goodDraftRes.json();

    // Stale head blocks publication and preserves drafts
    gateway.headShaByPr.set(10, 'newer-head-sha');
    const staleRes = await app.inject({
      method: 'POST',
      url: '/api/repos/acme/app/pulls/10/publish-review',
      headers: { host: '127.0.0.1:4318', 'x-pr-studio-token': token },
      payload: {
        snapshotId: snap.snapshotId,
        headSha: snap.headSha,
        overallBody: 'Looks close!',
        draftIds: [draft.id],
      },
    });
    expect(staleRes.statusCode).toBe(200);
    expect(staleRes.json().staleHead.currentHeadSha).toBe('newer-head-sha');
    expect(gateway.publishedPayloads).toHaveLength(0);

    // Reset head and test timeout reconciliation (remote actually accepted it)
    gateway.headShaByPr.set(10, snap.headSha);
    gateway.publishMode = 'timeout_then_accepted';
    const reconciledRes = await app.inject({
      method: 'POST',
      url: '/api/repos/acme/app/pulls/10/publish-review',
      headers: { host: '127.0.0.1:4318', 'x-pr-studio-token': token },
      payload: {
        snapshotId: snap.snapshotId,
        headSha: snap.headSha,
        overallBody: 'Looks close!',
        draftIds: [draft.id],
      },
    });
    expect(reconciledRes.statusCode).toBe(200);
    expect(reconciledRes.json().reconciled).toBe(true);
    expect(reconciledRes.json().attempt.status).toBe('published');
    expect(reconciledRes.json().attempt.remoteReviewId).toBe('rev-999');

    // Drafts were cleared only after confirmed reconciliation
    const remainingDrafts = (
      await app.inject({
        method: 'GET',
        url: '/api/repos/acme/app/pulls/10/drafts',
        headers: { host: '127.0.0.1:4318' },
      })
    ).json();
    expect(remainingDrafts.drafts).toHaveLength(0);
  });

  it('generates versioned recaps preserving user edits and analyzes stacked PR attribution', async () => {
    const snap = (
      await app.inject({
        method: 'GET',
        url: '/api/repos/acme/app/pulls/10/snapshot',
        headers: { host: '127.0.0.1:4318' },
      })
    ).json();

    const rev1Res = await app.inject({
      method: 'POST',
      url: '/api/repos/acme/app/pulls/10/recaps/generate',
      headers: { host: '127.0.0.1:4318', 'x-pr-studio-token': token },
      payload: { snapshotId: snap.snapshotId },
    });
    expect(rev1Res.statusCode).toBe(201);
    const rev1 = rev1Res.json() as RecapRecord;
    expect(rev1.revisionNumber).toBe(1);
    expect(rev1.generatedDocument.changeMap.length).toBeGreaterThan(0);

    // Edit rev1
    const editedDoc = {
      ...rev1.generatedDocument,
      specAlignment: [{ requirement: 'Unconfirmed requirement', status: 'unclear', notes: 'Needs review', citations: [] }],
      functionalIntent: {
        ...rev1.generatedDocument.functionalIntent,
        summary: 'Human-edited summary',
      },
    };
    const editRes = await app.inject({
      method: 'PUT',
      url: `/api/recaps/${rev1.id}/edits`,
      headers: { host: '127.0.0.1:4318', 'x-pr-studio-token': token },
      payload: { editedDocument: editedDoc },
    });
    expect(editRes.statusCode).toBe(200);
    expect(editRes.json().hasUserEdits).toBe(true);

    // Regenerate -> creates rev2 without overwriting rev1 edits!
    const rev2Res = await app.inject({
      method: 'POST',
      url: '/api/repos/acme/app/pulls/10/recaps/generate',
      headers: { host: '127.0.0.1:4318', 'x-pr-studio-token': token },
      payload: { snapshotId: snap.snapshotId },
    });
    expect(rev2Res.statusCode).toBe(201);
    expect(rev2Res.json().revisionNumber).toBe(2);

    const listRes = await app.inject({
      method: 'GET',
      url: '/api/repos/acme/app/pulls/10/recaps',
      headers: { host: '127.0.0.1:4318' },
    });
    const list = listRes.json() as RecapRecord[];
    expect(list).toHaveLength(2);
    expect(list.find((r) => r.revisionNumber === 1)?.editedDocument?.functionalIntent.summary).toBe(
      'Human-edited summary',
    );

    // Create stack [#10, #11] and verify inherited-file accounting
    const stackRes = await app.inject({
      method: 'POST',
      url: '/api/stacks',
      headers: { host: '127.0.0.1:4318', 'x-pr-studio-token': token },
      payload: {
        name: 'Core + UI stack',
        owner: 'acme',
        repo: 'app',
        orderedPrNumbers: [10, 11],
        notes: 'UI depends on service',
      },
    });
    expect(stackRes.statusCode).toBe(201);
    const stack = stackRes.json();

    const analysisRes = await app.inject({
      method: 'GET',
      url: `/api/stacks/${stack.id}/analysis`,
      headers: { host: '127.0.0.1:4318' },
    });
    expect(analysisRes.statusCode).toBe(200);
    const analysis = analysisRes.json();
    expect(analysis.hasCycle).toBe(false);
    expect(analysis.canComputeCombinedDiff).toBe(true);
    expect(analysis.entries[1].introducedFiles).toEqual(['src/ui.tsx']);
    expect(analysis.entries[1].inheritedFiles).toEqual(['src/service.ts']);

    const stackRecapRes = await app.inject({
      method: 'POST',
      url: `/api/stacks/${stack.id}/recaps/generate`,
      headers: { host: '127.0.0.1:4318', 'x-pr-studio-token': token },
      payload: {},
    });
    expect(stackRecapRes.statusCode).toBe(201);
    expect(stackRecapRes.json().generatedDocument.stackBreakdown).toHaveLength(2);
  });

  it('detects dependency cycles in stacks and blocks unapproved remote AI recaps', async () => {
    // Configure cyclic PRs #20 (base: branch-b, head: branch-a) and #21 (base: branch-a, head: branch-b)
    const origGetSnap = gateway.getPullRequestSnapshot.bind(gateway);
    gateway.getPullRequestSnapshot = async (owner, repo, prNumber) => {
      if (prNumber === 20 || prNumber === 21) {
        return {
          owner,
          repo,
          number: prNumber,
          title: `Cyclic PR #${prNumber}`,
          body: 'Test cycle',
          state: 'OPEN',
          draft: false,
          author: 'bob',
          baseRef: prNumber === 20 ? 'branch-b' : 'branch-a',
          baseSha: `base-${prNumber}`,
          mergeBaseSha: `mb-${prNumber}`,
          headRef: prNumber === 20 ? 'branch-a' : 'branch-b',
          headSha: `head-${prNumber}`,
          url: `https://github.com/${owner}/${repo}/pull/${prNumber}`,
          createdAt: '2026-01-02T00:00:00Z',
          updatedAt: '2026-01-02T00:00:00Z',
          additions: 2,
          deletions: 0,
          changedFilesCount: 2,
          files: [
            {
              path: '.env.local',
              previousPath: null,
              status: 'added',
              additions: 1,
              deletions: 0,
              changes: 1,
              blobSha: 'secret-blob',
              patch: '@@ -0,0 +1,1 @@\n+API_SECRET=should-never-be-sent',
            },
            {
              path: `src/mod-${prNumber}.ts`,
              previousPath: null,
              status: 'added',
              additions: 1,
              deletions: 0,
              changes: 1,
              blobSha: `blob-${prNumber}`,
              patch: `@@ -0,0 +1,1 @@\n+export const id = ${prNumber};`,
            },
          ],
        };
      }
      return origGetSnap(owner, repo, prNumber);
    };

    const cyclicStackRes = await app.inject({
      method: 'POST',
      url: '/api/stacks',
      headers: { host: '127.0.0.1:4318', 'x-pr-studio-token': token },
      payload: {
        name: 'Cyclic stack',
        owner: 'acme',
        repo: 'app',
        orderedPrNumbers: [20, 21],
        notes: '',
      },
    });
    const cyclicStack = cyclicStackRes.json();

    const analysisRes = await app.inject({
      method: 'GET',
      url: `/api/stacks/${cyclicStack.id}/analysis`,
      headers: { host: '127.0.0.1:4318' },
    });
    expect(analysisRes.statusCode).toBe(200);
    expect(analysisRes.json().hasCycle).toBe(true);
    expect(analysisRes.json().canComputeCombinedDiff).toBe(false);

    // Secret file (.env.local) is transparently excluded from recap preview
    const previewRes = await app.inject({
      method: 'GET',
      url: '/api/repos/acme/app/pulls/20/recap/preview',
      headers: { host: '127.0.0.1:4318' },
    });
    expect(previewRes.statusCode).toBe(200);
    const preview = previewRes.json();
    expect(preview.excludedFiles.some((f: { path: string }) => f.path === '.env.local')).toBe(true);
    expect(preview.includedItems.some((f: { path: string }) => f.path === '.env.local')).toBe(false);

    // Switching to remote provider without enabling remoteEnabled must block recap generation
    await app.inject({
      method: 'PUT',
      url: '/api/preferences',
      headers: { host: '127.0.0.1:4318', 'x-pr-studio-token': token },
      payload: {
        aiConfig: {
          provider: 'openai',
          remoteEnabled: false,
        },
      },
    });

    const pr20SnapshotId = analysisRes.json().entries[0].snapshotId;
    const blockedRes = await app.inject({
      method: 'POST',
      url: '/api/repos/acme/app/pulls/20/recaps/generate',
      headers: { host: '127.0.0.1:4318', 'x-pr-studio-token': token },
      payload: { snapshotId: pr20SnapshotId, approveRemoteTransmission: false },
    });
    expect(blockedRes.statusCode).toBeGreaterThanOrEqual(400);
    expect(blockedRes.json().error).toMatch(/remote/i);
  });

  it('generates recaps over real HTTP without premature 499, tracks recentPrs, and explains selected code', async () => {
    const explain = explainSelection.generateCodeExplanationWithTelemetry;
    vi.spyOn(explainSelection, 'generateCodeExplanationWithTelemetry').mockImplementation((request) =>
      explain({ ...request, aiConfig: { ...request.aiConfig, provider: 'local-analyzer' } }),
    );
    const address = await app.listen({ host: '127.0.0.1', port: 0 });

    const snapResp = await fetch(`${address}/api/repos/acme/app/pulls/10/snapshot`);
    expect(snapResp.status).toBe(200);
    const snap = (await snapResp.json()) as { snapshotId: string; number: number };

    // Recent PRs automatically records visited PRs
    const prefsResp = await fetch(`${address}/api/preferences`);
    expect(prefsResp.status).toBe(200);
    const prefs = (await prefsResp.json()) as {
      recentPrs: Array<{ owner: string; repo: string; number: number }>;
    };
    expect(prefs.recentPrs.some((p) => p.owner === 'acme' && p.repo === 'app' && p.number === 10)).toBe(
      true,
    );

    // Real TCP POST /recaps/generate must return 201 (regression guard for Node 20 request.raw 'close' -> 499)
    const recapResp = await fetch(`${address}/api/repos/acme/app/pulls/10/recaps/generate`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-pr-studio-token': token,
      },
      body: JSON.stringify({ snapshotId: snap.snapshotId }),
    });
    expect(recapResp.status).toBe(201);
    const recap = (await recapResp.json()) as RecapRecord;
    expect(recap.revisionNumber).toBe(1);

    // Explain selected code lines returns explanation, keySymbols, and grounded usages
    const explainResp = await fetch(`${address}/api/repos/acme/app/pulls/10/explain-selection`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-pr-studio-token': token,
      },
      body: JSON.stringify({
        snapshotId: snap.snapshotId,
        path: 'src/service.ts',
        side: 'RIGHT',
        startLine: 1,
        endLine: 4,
        selectedCode: 'export function compute(x: number) {\n  const doubled = x * 2;\n  return doubled + 1;\n}',
      }),
    });
    expect(explainResp.status).toBe(200);
    const explanation = (await explainResp.json()) as {
      summary: string;
      keySymbols: Array<{ name: string }>;
      usageSummary: string;
    };
    expect(explanation.summary.length).toBeGreaterThan(10);
    expect(explanation.keySymbols.some((s) => s.name === 'compute')).toBe(true);
    expect(explanation.usageSummary.length).toBeGreaterThan(0);
  });

  it('continues a recap after client disconnect and blocks duplicate generations', async () => {
    let release!: () => void;
    let started!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const entered = new Promise<void>((resolve) => { started = resolve; });
    const original = LocalAnalyzerRecapProvider.prototype.generate;
    vi.spyOn(LocalAnalyzerRecapProvider.prototype, 'generate').mockImplementation(async function (this: LocalAnalyzerRecapProvider, input) {
      started();
      await gate;
      return original.call(this, input);
    });
    const address = await app.listen({ host: '127.0.0.1', port: 0 });
    const root = `${address}/api/repos/acme/app/pulls/10`;
    const snapshot = await (await fetch(`${root}/snapshot`)).json() as { snapshotId: string };
    const controller = new AbortController();
    const headers = { 'content-type': 'application/json', 'x-pr-studio-token': token };
    const request = fetch(`${root}/recaps/generate`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ snapshotId: snapshot.snapshotId }),
      signal: controller.signal,
    });
    await entered;
    controller.abort();
    await expect(request).rejects.toThrow();
    const status = await (await fetch(`${root}/recaps/generation-status`)).json() as { status: string };
    expect(status.status).toBe('in_progress');
    const duplicate = await fetch(`${root}/recaps/generate`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ snapshotId: snapshot.snapshotId }),
    });
    expect(duplicate.status).toBe(409);
    release();
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const current = await (await fetch(`${root}/recaps/generation-status`)).json() as { status: string };
      if (current.status === 'succeeded') break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const finalStatus = await (await fetch(`${root}/recaps/generation-status`)).json() as { status: string };
    expect(finalStatus.status).toBe('succeeded');
    const recaps = await (await fetch(`${root}/recaps`)).json() as RecapRecord[];
    expect(recaps).toHaveLength(1);
  });

  it('serves v2 complexity scoring, manual linked specs CRUD, context pack, usage telemetry, and chat threads', async () => {
    const snap = (
      await app.inject({
        method: 'GET',
        url: '/api/repos/acme/app/pulls/10/snapshot',
        headers: { host: '127.0.0.1:4318' },
      })
    ).json();

    // Complexity endpoint
    const compRes = await app.inject({
      method: 'GET',
      url: '/api/repos/acme/app/pulls/10/complexity',
      headers: { host: '127.0.0.1:4318' },
    });
    expect(compRes.statusCode).toBe(200);
    const comp = compRes.json();
    expect(comp.score).toBeGreaterThanOrEqual(0);
    expect(comp.optimization.recommendedTier).toBeDefined();

    // Manual linked spec create -> list -> delete
    const addSpecRes = await app.inject({
      method: 'POST',
      url: '/api/repos/acme/app/pulls/10/specs',
      headers: { host: '127.0.0.1:4318', 'x-pr-studio-token': token },
      payload: {
        title: 'Compute Engine RFC',
        content: 'Must double input and add 1.\n- [ ] Handle zero cleanly',
      },
    });
    expect(addSpecRes.statusCode).toBe(201);
    const addedSpec = addSpecRes.json();
    expect(addedSpec.source).toBe('manual');

    const specsListRes = await app.inject({
      method: 'GET',
      url: '/api/repos/acme/app/pulls/10/specs',
      headers: { host: '127.0.0.1:4318' },
    });
    expect(specsListRes.statusCode).toBe(200);
    expect(specsListRes.json().some((s: { id: string }) => s.id === addedSpec.id)).toBe(true);

    // Generating a recap compiles the durable PR Context Pack and records usage
    const genRes = await app.inject({
      method: 'POST',
      url: '/api/repos/acme/app/pulls/10/recaps/generate',
      headers: { host: '127.0.0.1:4318', 'x-pr-studio-token': token },
      payload: { snapshotId: snap.snapshotId },
    });
    expect(genRes.statusCode).toBe(201);

    const packRes = await app.inject({
      method: 'GET',
      url: '/api/repos/acme/app/pulls/10/context-pack',
      headers: { host: '127.0.0.1:4318' },
    });
    expect(packRes.statusCode).toBe(200);
    expect(packRes.json().hasRecap).toBe(true);
    expect(packRes.json().hasSpecs).toBe(true);

    // Record an AI usage event (e.g. from copilot-cli recap) and verify /usage aggregation
    store.recordAiUsage({
      scopeKind: 'pr',
      scopeKey: 'acme/app#10',
      operation: 'recap',
      provider: 'copilot-cli',
      model: 'claude-sonnet-5.5',
      inputTokens: 4000,
      outputTokens: 600,
      cacheReadTokens: 1200,
      cacheWriteTokens: 0,
      reasoningTokens: 0,
      premiumRequests: 1,
      aiCredits: 0.75,
      costUsd: 0,
      durationMs: 1800,
      complexityScore: 25,
      recommendedTier: 'fast',
      usedTier: 'balanced',
      modelBreakdown: [
        {
          model: 'claude-sonnet-5.5',
          inputTokens: 4000,
          outputTokens: 600,
          cacheReadTokens: 1200,
          cacheWriteTokens: 0,
          reasoningTokens: 0,
          premiumRequests: 1,
          aiCredits: 0.75,
          costUsd: 0,
        },
      ],
    });

    const usageRes = await app.inject({
      method: 'GET',
      url: '/api/repos/acme/app/pulls/10/usage',
      headers: { host: '127.0.0.1:4318' },
    });
    expect(usageRes.statusCode).toBe(200);
    expect(usageRes.json().callCount).toBe(1);
    expect(usageRes.json().totalInputTokens).toBe(4000);
    expect(usageRes.json().totalAiCredits).toBe(0.75);
    expect(usageRes.json().byModel[0].model).toBe('claude-sonnet-5.5');

    // Live / fallback AI models endpoint returns current Copilot & Claude catalogs
    const modelsRes = await app.inject({
      method: 'GET',
      url: '/api/ai/models',
      headers: { host: '127.0.0.1:4318' },
    });
    expect(modelsRes.statusCode).toBe(200);
    const modelsBody = modelsRes.json();
    expect(Array.isArray(modelsBody.copilot)).toBe(true);
    expect(Array.isArray(modelsBody.claude)).toBe(true);
    expect(modelsBody.copilot.some((m: { id: string }) => m.id === 'claude-sonnet-5.5')).toBe(true);
    expect(modelsBody.claude.some((m: { id: string }) => m.id === 'sonnet')).toBe(true);

    // Chat thread creation + mid-thread provider switch (copilot-cli <-> claude-cli) + delete
    const threadRes = await app.inject({
      method: 'POST',
      url: '/api/repos/acme/app/pulls/10/chat/threads',
      headers: { host: '127.0.0.1:4318', 'x-pr-studio-token': token },
      payload: { title: 'Review compute logic', provider: 'copilot-cli', model: 'claude-haiku-5.5' },
    });
    expect(threadRes.statusCode).toBe(201);
    const thread = threadRes.json();
    expect(thread.activeProvider).toBe('copilot-cli');

    const switchRes = await app.inject({
      method: 'PATCH',
      url: `/api/chat/threads/${thread.id}`,
      headers: { host: '127.0.0.1:4318', 'x-pr-studio-token': token },
      payload: { activeProvider: 'claude-cli', activeModel: 'sonnet' },
    });
    expect(switchRes.statusCode).toBe(200);
    expect(switchRes.json().activeProvider).toBe('claude-cli');
    expect(switchRes.json().activeModel).toBe('sonnet');

    const messageHeaders = { host: '127.0.0.1:4318', 'x-pr-studio-token': token };
    const messageUrl = `/api/repos/acme/app/pulls/10/chat/threads/${thread.id}/messages`;
    for (const reviewLens of ['functional', 'technical'] as const) {
      const result = await app.inject({
        method: 'POST', url: messageUrl, headers: messageHeaders,
        payload: { content: 'Review this change', reviewLens, pinnedPaths: ['src/service.ts'] },
      });
      expect(result.statusCode).toBe(201);
    }
    expect(chatCompletion).toHaveBeenNthCalledWith(1, expect.objectContaining({
      systemPrompt: expect.stringContaining('Needs confirmation'),
    }));
    expect(chatCompletion).toHaveBeenNthCalledWith(2, expect.objectContaining({
      userPrompt: expect.stringContaining('Technical reference search'),
    }));

    const delSpecRes = await app.inject({
      method: 'DELETE',
      url: `/api/specs/${addedSpec.id}`,
      headers: { host: '127.0.0.1:4318', 'x-pr-studio-token': token },
    });
    expect(delSpecRes.statusCode).toBe(204);

    const delThreadRes = await app.inject({
      method: 'DELETE',
      url: `/api/chat/threads/${thread.id}`,
      headers: { host: '127.0.0.1:4318', 'x-pr-studio-token': token },
    });
    expect(delThreadRes.statusCode).toBe(204);
  });

  it('resumes the newest PR conversation and carries focused sources into a follow-up', async () => {
    const root = path.join(tmpDir, 'checkout');
    fs.mkdirSync(path.join(root, 'src'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src/service.ts'), 'export const ComputeResult = 42;');
    const git = (...args: string[]) => execFileSync('git', [
      '-C', root, '-c', 'core.hooksPath=/dev/null', '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args,
    ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    git('init'); git('remote', 'add', 'origin', 'https://github.com/acme/app.git');
    git('add', '.'); git('commit', '-m', 'Workspace fixture');
    const revision = git('rev-parse', 'HEAD');
    gateway.headShaByPr.set(10, revision);
    const headers = { host: '127.0.0.1:4318', 'x-pr-studio-token': token };
    const prefix = '/api/repos/acme/app/pulls/10/chat/threads';
    expect((await app.inject({ method: 'PUT', url: '/api/repos/acme/app/workspace', headers, payload: { path: root } })).statusCode).toBe(200);
    const create = async (payload: object, url = prefix) => (await app.inject({ method: 'POST', url, headers, payload })).json();
    const older = await create({ title: 'Older conversation' });
    const current = await create({ title: 'Current conversation' });
    const reused = await create({ reuseExisting: true }, '/api/repos/Acme/App/pulls/10/chat/threads');
    expect(reused.id).toBe(current.id);
    expect((await app.inject({ url: prefix, headers })).json().map((thread: { id: string }) => thread.id)).toEqual([current.id, older.id]);
    const url = `${prefix}/${current.id}/messages`;
    const messageId = 'e2f7cf1b-26dd-4e3f-9003-d97cbc1c4e55';
    const first = await app.inject({ method: 'POST', url, headers, payload: {
      messageId, content: 'Review `ComputeResult`', pinnedPaths: ['src/service.ts'],
      attachment: { path: 'src/service.ts', side: 'RIGHT', startLine: 1, endLine: 1, selectedCode: 'const ComputeResult = 42;' },
    } });
    expect(first.statusCode).toBe(201);
    expect(first.json().userMessage.id).toBe(messageId);
    expect(first.json().assistantMessage.workspaceContext).toEqual({
      matchesPrHead: true, revision, paths: ['src/service.ts'], codeView: 'pr-checkout',
    });
    const followUp = await app.inject({ method: 'POST', url, headers, payload: { content: 'Does that persist?' } });
    expect(followUp.statusCode).toBe(201);
    expect(chatCompletion).toHaveBeenLastCalledWith(expect.objectContaining({
      systemPrompt: expect.stringMatching(new RegExp(`checkout was read successfully at ${revision}[\\s\\S]*read-only checkout of the PR head ${revision}`)),
      userPrompt: expect.stringContaining('Previously attached Code Selection (src/service.ts'),
      readOnlyWorkspace: expect.stringContaining(path.join('pr-checkouts', 'acme__app', 'slot-')),
    }));
    const verify = await app.inject({ method: 'POST', url, headers, payload: { content: 'Check the repo, it is linked' } });
    expect(verify.statusCode).toBe(201);
    expect(verify.json().assistantMessage.workspaceContext.paths).toContain('src/service.ts');
    expect(chatCompletion).toHaveBeenLastCalledWith(expect.objectContaining({
      userPrompt: expect.stringContaining('`src/service.ts:1` export const ComputeResult = 42;'),
    }));
    const savedMessages = await app.inject({ url: `/api/chat/threads/${current.id}/messages`, headers });
    expect(savedMessages.json()[0].id).toBe(messageId);
    expect(savedMessages.json()[1].workspaceContext.revision).toBe(revision);

    const otherUrl = '/api/repos/acme/other/pulls/10/chat/threads';
    const other = await create({}, otherUrl);
    const otherReply = await app.inject({
      method: 'POST', url: `${otherUrl}/${other.id}/messages`, headers, payload: { content: 'Check the repo' },
    });
    expect(otherReply.statusCode).toBe(201);
    expect(otherReply.json().assistantMessage.workspaceContext).toBeNull();
    expect(chatCompletion).toHaveBeenLastCalledWith(expect.objectContaining({
      systemPrompt: expect.not.stringContaining('Conversation-wide repository context'),
      readOnlyWorkspace: undefined,
    }));

    const completeNormally = vi.mocked(chatCompletion).getMockImplementation()!;
    vi.mocked(chatCompletion).mockImplementationOnce(async request => ({
      ...await completeNormally(request), text: '<invoke name="read">not an answer</invoke>',
    }));
    const fakeCall = await app.inject({ method: 'POST', url, headers, payload: { content: 'Verify that' } });
    expect(fakeCall.statusCode).toBe(502);
    expect(fakeCall.json().code).toBe('CHAT_NO_ANSWER');
    const afterFailure = (await app.inject({ url: `/api/chat/threads/${current.id}/messages`, headers })).json();
    expect(afterFailure.at(-1)).toMatchObject({ role: 'user', content: 'Verify that' });
  });

  it('gives workspace search the exact PR head when the linked checkout is behind, with a low-disk fallback', async () => {
    const origin = path.join(tmpDir, 'origin');
    fs.mkdirSync(path.join(origin, 'src'), { recursive: true });
    const git = (root: string, ...args: string[]) => execFileSync('git', [
      '-C', root, '-c', 'core.hooksPath=/dev/null', '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args,
    ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    git(origin, 'init', '-q');
    fs.writeFileSync(path.join(origin, 'src/service.ts'), 'export const OldValue = 1;\n');
    git(origin, 'add', '.'); git(origin, 'commit', '-qm', 'Old');
    const root = path.join(tmpDir, 'behind-checkout');
    execFileSync('git', ['clone', '-q', origin, root]);
    git(root, 'remote', 'set-url', 'origin', 'https://github.com/acme/app.git');
    git(root, 'remote', 'add', 'source', origin);
    fs.writeFileSync(path.join(origin, 'src/service.ts'), 'export const CurrentYearMilesColumn = 2;\n');
    git(origin, 'commit', '-qam', 'PR head');
    const prHead = git(origin, 'rev-parse', 'HEAD');
    git(root, 'fetch', '-q', 'source', prHead);
    gateway.headShaByPr.set(10, prHead);
    const configBefore = fs.readFileSync(path.join(root, '.git/config'), 'utf8');
    const headers = { host: '127.0.0.1:4318', 'x-pr-studio-token': token };
    const prefix = '/api/repos/acme/app/pulls/10/chat/threads';
    expect((await app.inject({ method: 'PUT', url: '/api/repos/acme/app/workspace', headers, payload: { path: root } })).statusCode).toBe(200);
    const ask = async (target: FastifyInstance) => {
      const thread = (await target.inject({ method: 'POST', url: prefix, headers, payload: { provider: 'copilot-cli' } })).json();
      let seen: { cwd?: string; extra?: string; content?: string } = {};
      const completeNormally = vi.mocked(chatCompletion).getMockImplementation()!;
      vi.mocked(chatCompletion).mockImplementationOnce(async request => {
        const dir = request.extraReadDirs?.[0] ?? request.readOnlyWorkspace!;
        seen = { cwd: request.readOnlyWorkspace, extra: request.extraReadDirs?.[0], content: fs.readFileSync(path.join(dir, 'src/service.ts'), 'utf8') };
        return completeNormally(request);
      });
      const reply = await target.inject({
        method: 'POST', url: `${prefix}/${thread.id}/messages`, headers, payload: { content: 'Where is CurrentYearMilesColumn read?' },
      });
      expect(reply.statusCode).toBe(201);
      return { seen, context: reply.json().assistantMessage.workspaceContext };
    };

    const checkout = await ask(app);
    expect(checkout.seen.content).toBe('export const CurrentYearMilesColumn = 2;\n');
    expect(checkout.seen.cwd).toContain(path.join(tmpDir, 'pr-checkouts'));
    expect(checkout.context).toMatchObject({ revision: prHead, matchesPrHead: true, codeView: 'pr-checkout' });
    expect(chatCompletion).toHaveBeenLastCalledWith(expect.objectContaining({
      systemPrompt: expect.stringContaining(`read-only checkout of the PR head ${prHead}`),
    }));
    expect(fs.readFileSync(path.join(root, 'src/service.ts'), 'utf8')).toBe('export const OldValue = 1;\n');
    expect(fs.readFileSync(path.join(root, '.git/config'), 'utf8')).toBe(configBefore);
    expect(git(root, 'rev-parse', 'refs/pr-studio/pull/10')).toBe(prHead);

    await app.close();
    app = createApp({
      config: createServerConfig({
        dataDir: tmpDir, dbPath: path.join(tmpDir, 'test.db'), sessionToken: token, webDistDir: path.join(tmpDir, 'nonexistent-dist'),
      }),
      store, github: gateway, chatCompletionFn: chatCompletion, logger: false,
      recapProviderFactory: () => new LocalAnalyzerRecapProvider('test-local-analyzer'),
      prCheckoutPool: new PrCheckoutPool(path.join(tmpDir, 'full-disk'), { freeBytes: async () => 0 }),
    });
    await app.ready();
    const fallback = await ask(app);
    expect(fallback.seen.cwd).toBe(fs.realpathSync(root));
    expect(fallback.seen.content).toBe('export const CurrentYearMilesColumn = 2;\n');
    expect(fs.existsSync(fallback.seen.extra!)).toBe(false);
    expect(fallback.context).toMatchObject({ codeView: 'pr-head-copies', codeViewNote: expect.stringContaining('disk space') });
  });

  it('turns an agreed chat reply into review comments anchored only to commentable lines', async () => {
    const headers = { host: '127.0.0.1:4318', 'x-pr-studio-token': token };
    const prefix = '/api/repos/acme/app/pulls/10/chat/threads';
    const thread = (await app.inject({ method: 'POST', url: prefix, headers, payload: {} })).json();
    const sent = (await app.inject({
      method: 'POST', url: `${prefix}/${thread.id}/messages`, headers, payload: { content: 'Is doubling correct?' },
    })).json();
    const url = `${prefix}/${thread.id}/review-comments`;
    expect((await app.inject({ method: 'POST', url, headers, payload: { messageId: sent.userMessage.id } })).statusCode).toBe(400);

    const completeNormally = vi.mocked(chatCompletion).getMockImplementation()!;
    vi.mocked(chatCompletion).mockImplementationOnce(async request => ({
      ...await completeNormally(request),
      text: '```json\n' + JSON.stringify({ comments: [
        { path: 'src/service.ts', side: 'RIGHT', startLine: 2, endLine: 3, body: 'The `+ 1` changes the result; is that intended?' },
        { path: 'src/service.ts', side: 'RIGHT', startLine: 99, endLine: 99, body: 'Add a test for negative input.' },
        { path: null, body: 'Please describe the behaviour change in the PR description.' },
        { path: 'src/service.ts', startLine: 2, body: '   ' },
      ] }) + '\n```',
    }));
    const result = await app.inject({ method: 'POST', url, headers, payload: { messageId: sent.assistantMessage.id } });
    expect(result.statusCode).toBe(200);
    expect(chatCompletion).toHaveBeenLastCalledWith(expect.objectContaining({
      expectJson: true,
      userPrompt: expect.stringMatching(/src\/service\.ts RIGHT [\d,-]+[\s\S]*SELECTED AI REPLY\nMocked grounded chat response\./),
    }));
    expect(result.json().comments).toEqual([
      { path: 'src/service.ts', side: 'RIGHT', startLine: 2, endLine: 3, body: 'The `+ 1` changes the result; is that intended?', anchorNote: null },
      {
        path: null, side: null, startLine: null, endLine: null,
        body: '`src/service.ts:99`\n\nAdd a test for negative input.',
        anchorNote: 'Lines are outside the diff; kept as a general comment.',
      },
      { path: null, side: null, startLine: null, endLine: null, body: 'Please describe the behaviour change in the PR description.', anchorNote: null },
    ]);
    const draft = await app.inject({
      method: 'POST', url: '/api/repos/acme/app/pulls/10/drafts', headers,
      payload: { ...result.json().comments[0], kind: 'inline', snapshotId: result.json().snapshotId, headSha: result.json().headSha },
    });
    expect(draft.statusCode).toBe(201);
  });

  it('serves Guided Review Phase 1 routes end-to-end with CSRF token protection and persistent state', async () => {
    const snap = (
      await app.inject({
        method: 'GET',
        url: '/api/repos/acme/app/pulls/10/snapshot',
        headers: { host: '127.0.0.1:4318' },
      })
    ).json();

    // Preview runs 0-token mechanical pre-triage
    const previewRes = await app.inject({
      method: 'GET',
      url: `/api/repos/acme/app/pulls/10/guided-review/preview?snapshotId=${encodeURIComponent(snap.snapshotId)}`,
      headers: { host: '127.0.0.1:4318' },
    });
    expect(previewRes.statusCode).toBe(200);
    const preview = previewRes.json();
    expect(preview.functionalFileCount).toBe(1);
    expect(preview.estimatesByDepth.quick).toBeDefined();
    expect(preview.estimatesByDepth.deep).toBeDefined();

    // POST generate without CSRF token is rejected (403)
    const unauthGen = await app.inject({
      method: 'POST',
      url: '/api/repos/acme/app/pulls/10/guided-review/generate',
      headers: { host: '127.0.0.1:4318' },
      payload: { snapshotId: snap.snapshotId, depth: 'quick' },
    });
    expect(unauthGen.statusCode).toBe(403);

    // POST generate with local-analyzer succeeds and persists session
    const genRes = await app.inject({
      method: 'POST',
      url: '/api/repos/acme/app/pulls/10/guided-review/generate',
      headers: { host: '127.0.0.1:4318', 'x-pr-studio-token': token },
      payload: {
        snapshotId: snap.snapshotId,
        depth: 'quick',
        providerOverride: 'local-analyzer',
      },
    });
    expect(genRes.statusCode).toBe(201);
    const created = genRes.json();
    expect(created.stops.length).toBeGreaterThan(0);

    // GET latest returns the created session
    const latestRes = await app.inject({
      method: 'GET',
      url: '/api/repos/acme/app/pulls/10/guided-review',
      headers: { host: '127.0.0.1:4318' },
    });
    expect(latestRes.statusCode).toBe(200);
    expect(latestRes.json().id).toBe(created.id);

    // GET generation-status returns succeeded
    const statusRes = await app.inject({
      method: 'GET',
      url: '/api/repos/acme/app/pulls/10/guided-review/generation-status',
      headers: { host: '127.0.0.1:4318' },
    });
    expect(statusRes.statusCode).toBe(200);
    expect(statusRes.json().status).toBe('succeeded');

    // PATCH state persists stop status + reviewer note
    const firstStopId = created.stops[0].id as string;
    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/api/guided-reviews/${created.id}/state`,
      headers: { host: '127.0.0.1:4318', 'x-pr-studio-token': token },
      payload: {
        activeStopId: firstStopId,
        stopId: firstStopId,
        reviewStatus: 'confirmed',
        reviewerNote: 'Verified compute logic',
      },
    });
    expect(patchRes.statusCode).toBe(200);
    expect(patchRes.json().stops[0].reviewStatus).toBe('confirmed');
    expect(patchRes.json().stops[0].reviewerNote).toBe('Verified compute logic');

    // Re-fetch confirms durable persistence across requests
    const persistedRes = await app.inject({
      method: 'GET',
      url: '/api/repos/acme/app/pulls/10/guided-review',
      headers: { host: '127.0.0.1:4318' },
    });
    expect(persistedRes.json().stops[0].reviewStatus).toBe('confirmed');
    expect(persistedRes.json().stops[0].reviewerNote).toBe('Verified compute logic');
  });
});
