import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PullRequestSnapshot } from '@pr-studio/contracts';
import type { GitHubGateway, RawFileContent, RawGitHubIssue } from '../../integrations/github/types.js';
import { openDatabase } from '../../persistence/db.js';
import { SqliteReviewStore } from '../../persistence/review-store.js';
import { discoverAndStoreLinkedSpecs } from './spec-linker.js';

describe('spec-linker', () => {
  let tmpDir: string;
  let store: SqliteReviewStore;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-studio-spec-test-'));
    const db = openDatabase(path.join(tmpDir, 'test.sqlite'));
    store = new SqliteReviewStore(db);
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('discovers GitHub issues, follows 1-hop tech spec links inside issues, and extracts acceptance criteria', async () => {
    const fakeGithub = {
      async getIssue(_owner: string, _repo: string, issueNumber: number): Promise<RawGitHubIssue> {
        expect(issueNumber).toBe(55);
        return {
          number: 55,
          title: 'User Story: Multi-currency invoicing',
          body: [
            'Implements currency rounding rules.',
            'Tech spec: https://acme.atlassian.net/wiki/spaces/ENG/pages/999/Billing-RFC',
            '- [ ] Support EUR and USD rounding',
            '- [x] Store ISO currency code on invoice',
          ].join('\n'),
          state: 'open',
          url: 'https://github.com/acme/app/issues/55',
          labels: ['user-story'],
        };
      },
      async getFileContent(): Promise<RawFileContent> {
        return {
          kind: 'text',
          content: '# Billing Spec\n\n## Acceptance Criteria\n- Preserve backward compatibility\n',
          size: 70,
        };
      },
    } as unknown as GitHubGateway;

    const snapshot: PullRequestSnapshot = {
      snapshotId: 'snap-55',
      owner: 'acme',
      repo: 'app',
      number: 12,
      title: 'feat: add multi-currency support',
      body: 'Closes #55\nSee also docs/specs/billing-spec.md',
      state: 'OPEN',
      draft: false,
      author: 'alice',
      baseRef: 'main',
      baseSha: 'b',
      mergeBaseSha: 'm',
      headRef: 'feat/currency',
      headSha: 'h',
      url: 'https://github.com/acme/app/pull/12',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
      fetchedAt: '2026-01-01T00:00:00Z',
      additions: 20,
      deletions: 2,
      changedFilesCount: 1,
      files: [
        {
          path: 'docs/specs/billing-spec.md',
          previousPath: null,
          status: 'added',
          additions: 20,
          deletions: 0,
          changes: 20,
          blobSha: 'b-spec',
          patch: '@@ -0,0 +1,2 @@\n+# Billing Spec',
          hasPatch: true,
          isTruncatedPatch: false,
          reviewableLines: { left: [], right: [1, 2], hunks: [] },
          viewed: false,
          viewedRevisionMatch: true,
        },
      ],
    };

    const specs = await discoverAndStoreLinkedSpecs({
      snapshot,
      github: fakeGithub,
      store,
    });

    expect(specs.some((s) => s.externalId === 'acme/app#55')).toBe(true);
    expect(specs.some((s) => s.repoPath === 'docs/specs/billing-spec.md')).toBe(true);
    // 1-hop Confluence tech spec discovered from inside Issue #55 body!
    expect(specs.some((s) => s.url?.includes('Billing-RFC'))).toBe(true);

    const issueSpec = specs.find((s) => s.externalId === 'acme/app#55')!;
    expect(issueSpec.acceptanceCriteria).toContain('Support EUR and USD rounding');
  });
});
