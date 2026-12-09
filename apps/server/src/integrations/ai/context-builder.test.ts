import { describe, expect, it } from 'vitest';
import type { AiConfig, PullRequestSnapshot } from '@pr-studio/contracts';
import { isTranslationFile } from '../../features/review/complexity-scorer.js';
import {
  annotatePatchWithLineNumbers,
  buildRecapContext,
} from './context-builder.js';
import { buildLlmPrompts, partitionContextBatches } from './providers.js';
import type { RecapContextItem } from './types.js';

const baseAiConfig: AiConfig = {
  provider: 'copilot-cli',
  maxContextChars: 12_000,
  remoteEnabled: false,
  autoRouteByComplexity: true,
  maxAiCreditsPerCall: 120,
  maxUsdPerCall: 1.5,
  prCreditWarningThreshold: 15,
};

describe('context-builder v2 policies', () => {
  it('tells the reduction pass to cite batch summaries rather than missing raw diffs', () => {
    const built = buildRecapContext({
      scopeKind: 'stack',
      scopeKey: 'stack',
      snapshots: [],
      aiConfig: baseAiConfig,
    });
    const input = {
      scopeKind: 'stack' as const,
      scopeKey: 'stack',
      snapshots: [],
      contextItems: built.items,
      preview: built.preview,
    };
    const reduce = buildLlmPrompts(input, [{
      batchIndex: 1,
      layers: ['Service'],
      filePaths: ['src/service.ts'],
      summaryJson: '{}',
    }]);
    expect(reduce.systemPrompt).toContain('raw diffs are not included');
    expect(reduce.systemPrompt).toContain('copy exact citation coordinates');
    expect(buildLlmPrompts(input).systemPrompt).toContain('line markers from the diff');
  });

  it('partitions very large diffs without dropping code or overfilling a final batch', () => {
    const excerpt = Array.from({ length: 20 }, (_, i) => `[R${i + 1}] +line ${i}\n`).join('');
    const item: RecapContextItem = {
      prNumber: 1,
      snapshotId: 'snapshot',
      owner: 'acme',
      repo: 'app',
      path: 'src/feature.ts',
      previousPath: null,
      status: 'modified',
      additions: 20,
      deletions: 0,
      excerpt,
      hunks: [],
    };
    const batches = partitionContextBatches([item], 25);
    expect(batches.length).toBeGreaterThan(6);
    expect(batches.every((batch) => batch.reduce((sum, part) => sum + part.excerpt.length, 0) <= 25)).toBe(true);
    expect(batches.flat().map((part) => part.excerpt).join('')).toBe(excerpt);
  });

  it('identifies translation/locale files accurately while keeping functional code', () => {
    expect(isTranslationFile('locales/fr.json')).toBe(true);
    expect(isTranslationFile('src/i18n/de/messages.yaml')).toBe(true);
    expect(isTranslationFile('app/translations/en-US.po')).toBe(true);
    expect(isTranslationFile('lib/l10n/app_es.arb')).toBe(true);
    expect(isTranslationFile('src/i18n/translate-helper.ts')).toBe(false);
    expect(isTranslationFile('src/services/invoice.ts')).toBe(false);
  });

  it('annotates unified diffs with exact [L#] and [R#] line numbers', () => {
    const patch = [
      '@@ -10,3 +10,4 @@ export function run() {',
      ' const a = 1;',
      '-const b = 2;',
      '+const b = 3;',
      '+const c = 4;',
      ' return a + b;',
    ].join('\n');

    const numbered = annotatePatchWithLineNumbers(patch);
    expect(numbered).toContain('[L10/R10]  const a = 1;');
    expect(numbered).toContain('[L11] -const b = 2;');
    expect(numbered).toContain('[R11] +const b = 3;');
    expect(numbered).toContain('[R12] +const c = 4;');
    expect(numbered).toContain('[L12/R13]  return a + b;');
  });

  it('retains large functional files without truncation and triggers map-reduce when over single-pass budget', () => {
    const bigLines = Array.from({ length: 400 }, (_, i) => `+export const line_${i} = ${i};`);
    const bigPatch = `@@ -1,1 +1,400 @@\n${bigLines.join('\n')}`;

    const snapshot: PullRequestSnapshot = {
      snapshotId: 'snap-big',
      owner: 'acme',
      repo: 'app',
      number: 99,
      title: 'feat: large functional module',
      body: 'Full logic change.',
      state: 'OPEN',
      draft: false,
      author: 'alice',
      baseRef: 'main',
      baseSha: 'b',
      mergeBaseSha: 'm',
      headRef: 'feat/big',
      headSha: 'h',
      url: 'https://github.com/acme/app/pull/99',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
      fetchedAt: '2026-01-01T00:00:00Z',
      additions: 400,
      deletions: 0,
      changedFilesCount: 3,
      files: [
        {
          path: 'src/core/engine.ts',
          previousPath: null,
          status: 'modified',
          additions: 400,
          deletions: 0,
          changes: 400,
          blobSha: 'b1',
          patch: bigPatch,
          hasPatch: true,
          isTruncatedPatch: false,
          reviewableLines: { left: [1], right: [1, 2], hunks: [] },
          viewed: false,
          viewedRevisionMatch: true,
        },
        {
          path: 'locales/fr.json',
          previousPath: null,
          status: 'modified',
          additions: 50,
          deletions: 10,
          changes: 60,
          blobSha: 'b2',
          patch: '@@ -1,1 +1,2 @@\n+  "hello": "bonjour"',
          hasPatch: true,
          isTruncatedPatch: false,
          reviewableLines: { left: [1], right: [1, 2], hunks: [] },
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
          blobSha: 'b3',
          patch: '@@ -1,1 +1,2 @@\n+SECRET=123',
          hasPatch: true,
          isTruncatedPatch: false,
          reviewableLines: { left: [1], right: [1, 2], hunks: [] },
          viewed: false,
          viewedRevisionMatch: true,
        },
      ],
    };

    const built = buildRecapContext({
      scopeKind: 'pr',
      scopeKey: 'acme/app#99',
      snapshots: [snapshot],
      aiConfig: baseAiConfig,
    });
    // Functional file MUST be included in full, never dropped
    expect(built.items.map((i) => i.path)).toEqual(['src/core/engine.ts']);
    expect(built.items[0]!.excerpt).toContain('line_399');
    expect(built.preview.willUseMapReduce).toBe(true);

    // Only translation + secret file excluded
    const excludedPaths = built.preview.excludedFiles.map((e) => e.path).sort();
    expect(excludedPaths).toEqual(['.env.production', 'locales/fr.json']);
  });
});
