import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDatabase } from '../../persistence/db.js';
import { SqliteReviewStore } from '../../persistence/review-store.js';
import type { GitHubGateway, RawPrSnapshot } from '../../integrations/github/types.js';
import { PullRequestService } from './service.js';

let tmp: string;
const git = (root: string, ...args: string[]) =>
  execFileSync(
    'git',
    [
      '-C', root, '-c', 'core.hooksPath=/dev/null',
      '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
      ...args,
    ],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  ).trim();

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-service-fastpath-'));
});

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('PullRequestService.getFileContent local git fast-path', () => {
  it('reads merge-base and head directly from a linked local git repo without calling GitHub API and bypasses stale oversized cache entries', async () => {
    const repoDir = path.join(tmp, 'repo');
    fs.mkdirSync(repoDir);
    git(repoDir, 'init', '-q');
    fs.mkdirSync(path.join(repoDir, 'src'), { recursive: true });
    const baseText = `// base\n${'const a = 1;\n'.repeat(120_000)}`; // ~1.6 MB
    fs.writeFileSync(path.join(repoDir, 'src/InvoiceDetails.ts'), baseText);
    git(repoDir, 'add', '-A');
    git(repoDir, 'commit', '-qm', 'base');
    const mergeBaseSha = git(repoDir, 'rev-parse', 'HEAD');

    const headText = `${baseText}export const edited = true;\n`;
    fs.writeFileSync(path.join(repoDir, 'src/InvoiceDetails.ts'), headText);
    git(repoDir, 'add', '-A');
    git(repoDir, 'commit', '-qm', 'head');
    const headSha = git(repoDir, 'rev-parse', 'HEAD');

    const db = openDatabase(path.join(tmp, 'test.db'));
    const store = new SqliteReviewStore(db);
    store.updatePreferences({
      repositoryWorkspaces: { 'acme/app': repoDir },
    });

    const getFileContentSpy = vi.fn().mockRejectedValue(new Error('Should not call GitHub API'));
    const rawSnapshot: RawPrSnapshot = {
      owner: 'acme',
      repo: 'app',
      number: 42,
      title: 'Large file edit',
      body: '',
      state: 'OPEN',
      draft: false,
      author: 'dev',
      url: 'https://github.com/acme/app/pull/42',
      createdAt: '2026-04-01T00:00:00Z',
      baseRef: 'main',
      headRef: 'feat',
      baseSha: mergeBaseSha,
      mergeBaseSha,
      headSha,
      updatedAt: '2026-04-01T00:00:00Z',
      additions: 1,
      deletions: 0,
      changedFilesCount: 1,
      files: [
        {
          path: 'src/InvoiceDetails.ts',
          previousPath: null,
          status: 'modified',
          additions: 1,
          deletions: 0,
          changes: 1,
          blobSha: 'blob-head',
          patch: '@@ -120001,1 +120001,2 @@\n const a = 1;\n+export const edited = true;',
        },
      ],
    };

    const github = {
      getPullRequestSnapshot: vi.fn().mockResolvedValue(rawSnapshot),
      getFileContent: getFileContentSpy,
    } as unknown as GitHubGateway;

    const service = new PullRequestService(github, store);
    const snapshot = await service.loadPullRequestSnapshot('acme', 'app', 42);

    // Seed a stale 'oversized' cached entry to verify it gets bypassed and refreshed
    store.putCachedFileContent({
      snapshotId: snapshot.snapshotId,
      path: 'src/InvoiceDetails.ts',
      previousPath: null,
      status: 'modified',
      baseKind: 'oversized',
      headKind: 'oversized',
      baseContent: null,
      headContent: null,
      baseSize: baseText.length,
      headSize: headText.length,
      lineEnding: 'LF',
      languageHint: 'typescript',
      patch: rawSnapshot.files[0]!.patch,
      reviewableLines: { left: [], right: [], hunks: [] },
      permalinkUrl: 'https://github.com/acme/app/blob/head/src/InvoiceDetails.ts',
    });

    const payload = await service.getFileContent(
      'acme',
      'app',
      42,
      snapshot.snapshotId,
      'src/InvoiceDetails.ts',
    );

    expect(getFileContentSpy).not.toHaveBeenCalled();
    expect(payload.baseKind).toBe('text');
    expect(payload.headKind).toBe('text');
    expect(payload.baseContent).toBe(baseText);
    expect(payload.headContent).toBe(headText);
    db.close();
  });
});
