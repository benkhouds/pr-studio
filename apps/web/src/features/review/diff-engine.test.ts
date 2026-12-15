import { describe, expect, it } from 'vitest';
import { buildDisplayBlocks, computeFullFileDiff, computePatchOnlyDiff } from './diff-engine';
import { computeFullFileDiffAsync } from './diff-worker-client';

describe('diff-engine', () => {
  it('computes full-file unified and split diffs with intra-line word segments', () => {
    const base = [
      'line 1',
      'const value = compute(1);',
      'line 3',
      'line 4',
      'line 5',
      'line 6',
      'line 7',
      'line 8',
      'line 9',
      'line 10',
    ].join('\n');

    const head = [
      'line 1',
      'const value = compute(2);',
      'line 3',
      'line 4',
      'line 5',
      'line 6',
      'line 7',
      'line 8',
      'line 9',
      'line 10',
    ].join('\n');

    const diff = computeFullFileDiff(base, head, {
      left: [1, 2, 3],
      right: [1, 2, 3],
      hunks: [],
    });

    expect(diff.split).toHaveLength(10);
    expect(diff.split[1]?.left.kind).toBe('removed');
    expect(diff.split[1]?.right.kind).toBe('added');
    expect(diff.split[1]?.left.segments?.some((s) => s.changed && s.text === '1')).toBe(true);
    expect(diff.split[1]?.right.segments?.some((s) => s.changed && s.text === '2')).toBe(true);
    expect(diff.split[1]?.right.reviewable).toBe(true);
    expect(diff.split[9]?.right.reviewable).toBe(false);
  });

  it('collapses unchanged regions in changes mode and expands all in full mode', () => {
    const lines = Array.from({ length: 30 }, (_, idx) => `const line${idx + 1} = ${idx + 1};`);
    const modified = [...lines];
    modified[2] = 'const line3 = 999;';

    const diff = computeFullFileDiff(lines.join('\n'), modified.join('\n'), {
      left: [1, 2, 3, 4, 5],
      right: [1, 2, 3, 4, 5],
      hunks: [],
    });

    const collapsedBlocks = buildDisplayBlocks(
      diff.split,
      'changes',
      (row) => row.isChanged,
      new Set(),
      2,
    );
    expect(collapsedBlocks.some((b) => b.type === 'collapsed')).toBe(true);

    const fullBlocks = buildDisplayBlocks(
      diff.split,
      'full',
      (row) => row.isChanged,
      new Set(),
      2,
    );
    expect(fullBlocks.every((b) => b.type === 'row')).toBe(true);
    expect(fullBlocks).toHaveLength(30);
  });

  it('computes a diff asynchronously when a worker is unavailable', async () => {
    const diff = await computeFullFileDiffAsync('before\n', 'after\n', {
      left: [1],
      right: [1],
      hunks: [],
    });
    expect(diff.unified.map((row) => row.text)).toEqual(['before', 'after']);
  });

  it('computes a patch-only diff with line numbers and intra-line segments', () => {
    const patch = [
      '@@ -10,3 +10,3 @@ export class InvoiceDetailsController {',
      '   const tax = getTax();',
      '-  return total + tax;',
      '+  return total + tax + fee;',
      ' }',
    ].join('\n');
    const diff = computePatchOnlyDiff(patch, {
      left: [10, 11, 12],
      right: [10, 11, 12],
      hunks: [],
    });
    expect(diff.patchOnly).toBe(true);
    expect(diff.split).toHaveLength(3);
    expect(diff.split[1]?.left.line).toBe(11);
    expect(diff.split[1]?.right.line).toBe(11);
    expect(diff.split[1]?.right.segments?.some((s) => s.changed && s.text.includes('fee'))).toBe(true);
    expect(diff.lastLeftLine).toBe(12);
    expect(diff.lastRightLine).toBe(12);
  });
});
