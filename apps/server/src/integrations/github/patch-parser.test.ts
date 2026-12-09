import { describe, expect, it } from 'vitest';
import {
  detectLineEnding,
  isBinaryBuffer,
  isLfsPointer,
  parsePatchReviewableLines,
  validateInlineAnchor,
} from './patch-parser.js';

const SAMPLE_PATCH = [
  '@@ -10,6 +10,7 @@ function calculate(x: number) {',
  '   const base = x * 2;',
  '-  return base + 1;',
  '+  const adjusted = base + 2;',
  '+  return adjusted;',
  ' }',
  '@@ -30,4 +31,4 @@ export function format() {',
  '   const label = "ok";',
  '-  return label;',
  '+  return label.toUpperCase();',
  ' }',
].join('\n');

describe('patch-parser', () => {
  it('parses left and right reviewable lines across multiple hunks', () => {
    const parsed = parsePatchReviewableLines(SAMPLE_PATCH);
    expect(parsed.hunks).toHaveLength(2);
    expect(parsed.left).toEqual([10, 11, 12, 30, 31, 32]);
    expect(parsed.right).toEqual([10, 11, 12, 13, 31, 32, 33]);
  });

  it('validates single-line and same-hunk multi-line anchors', () => {
    const parsed = parsePatchReviewableLines(SAMPLE_PATCH);
    expect(validateInlineAnchor(parsed, 'RIGHT', 11, 12)).toEqual({ valid: true });
    expect(validateInlineAnchor(parsed, 'LEFT', 11, 11)).toEqual({ valid: true });
  });

  it('rejects anchors outside reviewable hunks or spanning two hunks', () => {
    const parsed = parsePatchReviewableLines(SAMPLE_PATCH);
    const outside = validateInlineAnchor(parsed, 'RIGHT', 20, 20);
    expect(outside.valid).toBe(false);

    const crossHunk = validateInlineAnchor(parsed, 'RIGHT', 11, 32);
    expect(crossHunk.valid).toBe(false);
    if (!crossHunk.valid) {
      expect(crossHunk.reason).toContain('single diff hunk');
    }
  });

  it('detects binary content, LFS pointers, and line endings', () => {
    expect(isBinaryBuffer(Buffer.from([0x41, 0x00, 0x42]))).toBe(true);
    expect(isBinaryBuffer(Buffer.from('hello world', 'utf8'))).toBe(false);
    expect(
      isLfsPointer('version https://git-lfs.github.com/spec/v1\noid sha256:abc123\nsize 99\n'),
    ).toBe(true);
    expect(detectLineEnding('a\r\nb\r\n')).toBe('CRLF');
    expect(detectLineEnding('a\nb\n')).toBe('LF');
    expect(detectLineEnding('a\r\nb\nc')).toBe('MIXED');
  });
});
