import { describe, expect, it } from 'vitest';
import { aiConfigSchema, type PullRequestSnapshot, type RecapDocument } from '@pr-studio/contracts';
import { validateAndSanitizeRecapCitations } from './citation-validator.js';
import { buildRecapContext } from './context-builder.js';

const SNAPSHOT: PullRequestSnapshot = {
  snapshotId: 'acme/app#7@aaaa..bbbb',
  owner: 'acme',
  repo: 'app',
  number: 7,
  title: 'Add auth guard',
  body: 'Protects API routes.',
  state: 'OPEN',
  draft: false,
  author: 'alice',
  baseRef: 'main',
  baseSha: 'aaaa1111',
  mergeBaseSha: 'aaaa1111',
  headRef: 'feat/auth',
  headSha: 'bbbb2222',
  url: 'https://github.com/acme/app/pull/7',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T01:00:00Z',
  additions: 10,
  deletions: 2,
  changedFilesCount: 3,
  fetchedAt: '2026-01-01T01:00:00Z',
  files: [
    {
      path: 'src/auth.ts',
      previousPath: null,
      status: 'added',
      additions: 10,
      deletions: 0,
      changes: 10,
      blobSha: 'blob-1',
      patch: '@@ -0,0 +1,10 @@\n+export function guard() { return true; }',
      hasPatch: true,
      isTruncatedPatch: false,
      reviewableLines: {
        left: [],
        right: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
        hunks: [
          {
            index: 0,
            oldStart: 0,
            oldCount: 0,
            newStart: 1,
            newCount: 10,
            header: '@@ -0,0 +1,10 @@',
            leftLines: [],
            rightLines: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
          },
        ],
      },
      viewed: false,
      viewedRevisionMatch: true,
    },
    {
      path: 'src/old.ts',
      previousPath: null,
      status: 'removed',
      additions: 0,
      deletions: 2,
      changes: 2,
      blobSha: 'blob-2',
      patch: '@@ -1,2 +0,0 @@\n-const x = 1;\n-const y = 2;',
      hasPatch: true,
      isTruncatedPatch: false,
      reviewableLines: {
        left: [1, 2],
        right: [],
        hunks: [
          {
            index: 0,
            oldStart: 1,
            oldCount: 2,
            newStart: 0,
            newCount: 0,
            header: '@@ -1,2 +0,0 @@',
            leftLines: [1, 2],
            rightLines: [],
          },
        ],
      },
      viewed: false,
      viewedRevisionMatch: true,
    },
    {
      path: '.env.production',
      previousPath: null,
      status: 'modified',
      additions: 1,
      deletions: 0,
      changes: 1,
      blobSha: 'blob-3',
      patch: '@@ -1,1 +1,2 @@\n+SECRET=123',
      hasPatch: true,
      isTruncatedPatch: false,
      reviewableLines: { left: [1], right: [1, 2], hunks: [] },
      viewed: false,
      viewedRevisionMatch: true,
    },
  ],
};

describe('AI recap context builder and citation validator', () => {
  it('excludes secret files from recap context transparently', () => {
    const { preview, items } = buildRecapContext({
      scopeKind: 'pr',
      scopeKey: 'acme/app#7',
      snapshots: [SNAPSHOT],
      aiConfig: aiConfigSchema.parse({
        provider: 'local-analyzer',
        maxContextChars: 20000,
        remoteEnabled: false,
      }),
    });

    expect(items.some((i) => i.path === '.env.production')).toBe(false);
    expect(preview.excludedFiles).toEqual([
      expect.objectContaining({ path: '.env.production' }),
    ]);
    expect(preview.isRemoteProvider).toBe(false);
  });

  it('rejects fabricated paths and invalid sides while preserving valid citations', () => {
    const doc: RecapDocument = {
      functionalIntent: { summary: 's', behavioralChanges: [], uncertainties: [] },
      architecture: { overview: 'o', layers: [], flowNotes: [] },
      reviewGuidance: { entryPoints: [], crossLayerInteractions: [], testCoverage: [], risks: [] },
      changeMap: [
        {
          id: 'c1',
          functionalChange: 'Guard added',
          layer: 'Domain',
          explanation: 'Adds guard',
          citations: [
            {
              id: 'valid-right',
              owner: 'acme',
              repo: 'app',
              prNumber: 7,
              snapshotId: SNAPSHOT.snapshotId,
              path: 'src/auth.ts',
              side: 'RIGHT',
              startLine: 1,
              endLine: 5,
              verified: true,
            },
            {
              id: 'invalid-left-on-added',
              owner: 'acme',
              repo: 'app',
              prNumber: 7,
              snapshotId: SNAPSHOT.snapshotId,
              path: 'src/auth.ts',
              side: 'LEFT',
              startLine: 1,
              endLine: 2,
              verified: true,
            },
            {
              id: 'invalid-fabricated-file',
              owner: 'acme',
              repo: 'app',
              prNumber: 7,
              snapshotId: SNAPSHOT.snapshotId,
              path: 'src/does-not-exist.ts',
              side: 'RIGHT',
              startLine: 1,
              endLine: 3,
              verified: true,
            },
            {
              id: 'valid-deleted-left',
              owner: 'acme',
              repo: 'app',
              prNumber: 7,
              snapshotId: SNAPSHOT.snapshotId,
              path: 'src/old.ts',
              side: 'LEFT',
              startLine: 1,
              endLine: 2,
              verified: true,
            },
          ],
        },
      ],
    };

    const result = validateAndSanitizeRecapCitations(doc, [SNAPSHOT]);
    expect(result.rejectedCount).toBe(2);
    expect(result.document.changeMap[0]?.citations.map((c) => c.id)).toEqual([
      'valid-right',
      'valid-deleted-left',
    ]);
  });
});
