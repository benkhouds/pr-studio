import { diffLines, diffWordsWithSpace } from 'diff';
import hljs from 'highlight.js/lib/core';
import bash from 'highlight.js/lib/languages/bash';
import csharp from 'highlight.js/lib/languages/csharp';
import css from 'highlight.js/lib/languages/css';
import dockerfile from 'highlight.js/lib/languages/dockerfile';
import go from 'highlight.js/lib/languages/go';
import java from 'highlight.js/lib/languages/java';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import markdown from 'highlight.js/lib/languages/markdown';
import python from 'highlight.js/lib/languages/python';
import rust from 'highlight.js/lib/languages/rust';
import sql from 'highlight.js/lib/languages/sql';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';
import type { FileScopeMode, ReviewableLines } from '@pr-studio/contracts';

hljs.registerLanguage('typescript', typescript);
hljs.registerLanguage('javascript', javascript);
hljs.registerLanguage('json', json);
hljs.registerLanguage('css', css);
hljs.registerLanguage('scss', css);
hljs.registerLanguage('xml', xml);
hljs.registerLanguage('yaml', yaml);
hljs.registerLanguage('markdown', markdown);
hljs.registerLanguage('bash', bash);
hljs.registerLanguage('python', python);
hljs.registerLanguage('go', go);
hljs.registerLanguage('rust', rust);
hljs.registerLanguage('csharp', csharp);
hljs.registerLanguage('java', java);
hljs.registerLanguage('sql', sql);
hljs.registerLanguage('dockerfile', dockerfile);

export interface WordSegment {
  text: string;
  changed: boolean;
}

export interface UnifiedDiffRow {
  index: number;
  kind: 'context' | 'added' | 'removed';
  oldLine: number | null;
  newLine: number | null;
  text: string;
  segments?: WordSegment[];
  leftReviewable: boolean;
  rightReviewable: boolean;
}

export interface SplitDiffRow {
  index: number;
  left: {
    line: number | null;
    kind: 'context' | 'removed' | 'empty';
    text: string;
    segments?: WordSegment[];
    reviewable: boolean;
  };
  right: {
    line: number | null;
    kind: 'context' | 'added' | 'empty';
    text: string;
    segments?: WordSegment[];
    reviewable: boolean;
  };
  isChanged: boolean;
}

export interface ComputedFileDiff {
  unified: UnifiedDiffRow[];
  split: SplitDiffRow[];
  changeRowIndicesUnified: number[];
  changeRowIndicesSplit: number[];
  totalLines: number;
  lastLeftLine: number;
  lastRightLine: number;
  patchOnly?: boolean;
}

export type DisplayBlock<T> =
  | { type: 'row'; row: T }
  | { type: 'collapsed'; id: string; startIdx: number; endIdx: number; hiddenCount: number };

export function splitContentLines(content: string | null): string[] {
  if (content === null || content === '') {
    return [];
  }
  const normalized = content.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  // Standard trailing newline doesn't produce an extra visual blank line
  if (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines;
}

export function computeFullFileDiff(
  baseContent: string | null,
  headContent: string | null,
  reviewableLines: ReviewableLines,
): ComputedFileDiff {
  const leftReviewableSet = new Set(reviewableLines.left);
  const rightReviewableSet = new Set(reviewableLines.right);

  const baseNormalized = (baseContent ?? '').replace(/\r\n/g, '\n');
  const headNormalized = (headContent ?? '').replace(/\r\n/g, '\n');

  const changes = diffLines(baseNormalized, headNormalized);
  const unified: UnifiedDiffRow[] = [];
  const split: SplitDiffRow[] = [];

  let oldLine = 1;
  let newLine = 1;

  let i = 0;
  while (i < changes.length) {
    const part = changes[i]!;
    const partLines = extractChunkLines(part.value);

    // Pair consecutive removed + added blocks to align side-by-side and compute intra-line word diffs
    const nextPart = changes[i + 1];
    if (part.removed && nextPart?.added) {
      const removedLines = partLines;
      const addedLines = extractChunkLines(nextPart.value);
      const pairCount = Math.min(removedLines.length, addedLines.length);

      const leftWordSegs: Array<WordSegment[] | undefined> = [];
      const rightWordSegs: Array<WordSegment[] | undefined> = [];
      const computeWordDiffs = pairCount <= 250;

      for (let k = 0; k < pairCount; k += 1) {
        const lText = removedLines[k]!;
        const rText = addedLines[k]!;
        if (computeWordDiffs && lText.length + rText.length <= 1200) {
          const words = diffWordsWithSpace(lText, rText);
          const lSegs: WordSegment[] = [];
          const rSegs: WordSegment[] = [];
          for (const w of words) {
            if (w.removed) {
              lSegs.push({ text: w.value, changed: true });
            } else if (w.added) {
              rSegs.push({ text: w.value, changed: true });
            } else {
              lSegs.push({ text: w.value, changed: false });
              rSegs.push({ text: w.value, changed: false });
            }
          }
          leftWordSegs.push(lSegs);
          rightWordSegs.push(rSegs);
        } else {
          leftWordSegs.push(undefined);
          rightWordSegs.push(undefined);
        }
      }

      const startOld = oldLine;
      const startNew = newLine;

      for (let k = 0; k < removedLines.length; k += 1) {
        const ln = oldLine++;
        unified.push({
          index: unified.length,
          kind: 'removed',
          oldLine: ln,
          newLine: null,
          text: removedLines[k]!,
          segments: leftWordSegs[k],
          leftReviewable: leftReviewableSet.has(ln),
          rightReviewable: false,
        });
      }

      for (let k = 0; k < addedLines.length; k += 1) {
        const ln = newLine++;
        unified.push({
          index: unified.length,
          kind: 'added',
          oldLine: null,
          newLine: ln,
          text: addedLines[k]!,
          segments: rightWordSegs[k],
          leftReviewable: false,
          rightReviewable: rightReviewableSet.has(ln),
        });
      }

      const maxLen = Math.max(removedLines.length, addedLines.length);
      for (let k = 0; k < maxLen; k += 1) {
        const hasLeft = k < removedLines.length;
        const hasRight = k < addedLines.length;
        const lNum = hasLeft ? startOld + k : null;
        const rNum = hasRight ? startNew + k : null;
        split.push({
          index: split.length,
          left: {
            line: lNum,
            kind: hasLeft ? 'removed' : 'empty',
            text: hasLeft ? removedLines[k]! : '',
            segments: leftWordSegs[k],
            reviewable: lNum !== null && leftReviewableSet.has(lNum),
          },
          right: {
            line: rNum,
            kind: hasRight ? 'added' : 'empty',
            text: hasRight ? addedLines[k]! : '',
            segments: rightWordSegs[k],
            reviewable: rNum !== null && rightReviewableSet.has(rNum),
          },
          isChanged: true,
        });
      }

      i += 2;
      continue;
    }

    if (part.removed) {
      for (const text of partLines) {
        const ln = oldLine++;
        unified.push({
          index: unified.length,
          kind: 'removed',
          oldLine: ln,
          newLine: null,
          text,
          leftReviewable: leftReviewableSet.has(ln),
          rightReviewable: false,
        });
        split.push({
          index: split.length,
          left: {
            line: ln,
            kind: 'removed',
            text,
            reviewable: leftReviewableSet.has(ln),
          },
          right: {
            line: null,
            kind: 'empty',
            text: '',
            reviewable: false,
          },
          isChanged: true,
        });
      }
    } else if (part.added) {
      for (const text of partLines) {
        const ln = newLine++;
        unified.push({
          index: unified.length,
          kind: 'added',
          oldLine: null,
          newLine: ln,
          text,
          leftReviewable: false,
          rightReviewable: rightReviewableSet.has(ln),
        });
        split.push({
          index: split.length,
          left: {
            line: null,
            kind: 'empty',
            text: '',
            reviewable: false,
          },
          right: {
            line: ln,
            kind: 'added',
            text,
            reviewable: rightReviewableSet.has(ln),
          },
          isChanged: true,
        });
      }
    } else {
      for (const text of partLines) {
        const lNum = oldLine++;
        const rNum = newLine++;
        unified.push({
          index: unified.length,
          kind: 'context',
          oldLine: lNum,
          newLine: rNum,
          text,
          leftReviewable: leftReviewableSet.has(lNum),
          rightReviewable: rightReviewableSet.has(rNum),
        });
        split.push({
          index: split.length,
          left: {
            line: lNum,
            kind: 'context',
            text,
            reviewable: leftReviewableSet.has(lNum),
          },
          right: {
            line: rNum,
            kind: 'context',
            text,
            reviewable: rightReviewableSet.has(rNum),
          },
          isChanged: false,
        });
      }
    }

    i += 1;
  }

  const changeRowIndicesUnified = findChangeStarts(unified, (r) => r.kind !== 'context');
  const changeRowIndicesSplit = findChangeStarts(split, (r) => r.isChanged);

  return {
    unified,
    split,
    changeRowIndicesUnified,
    changeRowIndicesSplit,
    totalLines: Math.max(oldLine - 1, newLine - 1),
    lastLeftLine: oldLine - 1,
    lastRightLine: newLine - 1,
  };
}

export function computePatchOnlyDiff(
  patch: string,
  reviewableLines: ReviewableLines,
): ComputedFileDiff {
  const leftReviewableSet = new Set(reviewableLines.left);
  const rightReviewableSet = new Set(reviewableLines.right);
  const unified: UnifiedDiffRow[] = [];
  const split: SplitDiffRow[] = [];

  const lines = patch.replace(/\r\n/g, '\n').split('\n');
  let oldLine = 0;
  let newLine = 0;
  let maxOldLine = 0;
  let maxNewLine = 0;
  let i = 0;

  while (i < lines.length) {
    const raw = lines[i]!;
    const hunkMatch = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw);
    if (hunkMatch) {
      oldLine = Number(hunkMatch[1]);
      newLine = Number(hunkMatch[2]);
      i += 1;
      continue;
    }

    if (oldLine === 0 && newLine === 0) {
      i += 1;
      continue;
    }

    if (raw.startsWith('\\')) {
      i += 1;
      continue;
    }

    if (raw.startsWith('-')) {
      const removedBatch: Array<{ line: number; text: string }> = [];
      while (i < lines.length && lines[i]!.startsWith('-') && !lines[i]!.startsWith('---')) {
        const ln = oldLine++;
        maxOldLine = Math.max(maxOldLine, ln);
        removedBatch.push({ line: ln, text: lines[i]!.slice(1) });
        i += 1;
      }
      const addedBatch: Array<{ line: number; text: string }> = [];
      while (i < lines.length && lines[i]!.startsWith('+') && !lines[i]!.startsWith('+++')) {
        const ln = newLine++;
        maxNewLine = Math.max(maxNewLine, ln);
        addedBatch.push({ line: ln, text: lines[i]!.slice(1) });
        i += 1;
      }

      const pairCount = Math.min(removedBatch.length, addedBatch.length);
      const computeWordDiffs = pairCount <= 250;
      const leftWordSegs: Array<WordSegment[] | undefined> = [];
      const rightWordSegs: Array<WordSegment[] | undefined> = [];
      for (let k = 0; k < pairCount; k += 1) {
        const lText = removedBatch[k]!.text;
        const rText = addedBatch[k]!.text;
        if (computeWordDiffs && lText.length + rText.length <= 1200) {
          const words = diffWordsWithSpace(lText, rText);
          const lSegs: WordSegment[] = [];
          const rSegs: WordSegment[] = [];
          for (const w of words) {
            if (w.removed) lSegs.push({ text: w.value, changed: true });
            else if (w.added) rSegs.push({ text: w.value, changed: true });
            else {
              lSegs.push({ text: w.value, changed: false });
              rSegs.push({ text: w.value, changed: false });
            }
          }
          leftWordSegs.push(lSegs);
          rightWordSegs.push(rSegs);
        } else {
          leftWordSegs.push(undefined);
          rightWordSegs.push(undefined);
        }
      }

      for (let k = 0; k < removedBatch.length; k += 1) {
        const item = removedBatch[k]!;
        unified.push({
          index: unified.length,
          kind: 'removed',
          oldLine: item.line,
          newLine: null,
          text: item.text,
          segments: leftWordSegs[k],
          leftReviewable: leftReviewableSet.has(item.line),
          rightReviewable: false,
        });
      }
      for (let k = 0; k < addedBatch.length; k += 1) {
        const item = addedBatch[k]!;
        unified.push({
          index: unified.length,
          kind: 'added',
          oldLine: null,
          newLine: item.line,
          text: item.text,
          segments: rightWordSegs[k],
          leftReviewable: false,
          rightReviewable: rightReviewableSet.has(item.line),
        });
      }
      const maxLen = Math.max(removedBatch.length, addedBatch.length);
      for (let k = 0; k < maxLen; k += 1) {
        const left = removedBatch[k];
        const right = addedBatch[k];
        split.push({
          index: split.length,
          left: left
            ? {
                line: left.line,
                kind: 'removed',
                text: left.text,
                segments: leftWordSegs[k],
                reviewable: leftReviewableSet.has(left.line),
              }
            : { line: null, kind: 'empty', text: '', reviewable: false },
          right: right
            ? {
                line: right.line,
                kind: 'added',
                text: right.text,
                segments: rightWordSegs[k],
                reviewable: rightReviewableSet.has(right.line),
              }
            : { line: null, kind: 'empty', text: '', reviewable: false },
          isChanged: true,
        });
      }
      continue;
    }

    if (raw.startsWith('+')) {
      const ln = newLine++;
      maxNewLine = Math.max(maxNewLine, ln);
      const text = raw.slice(1);
      unified.push({
        index: unified.length,
        kind: 'added',
        oldLine: null,
        newLine: ln,
        text,
        leftReviewable: false,
        rightReviewable: rightReviewableSet.has(ln),
      });
      split.push({
        index: split.length,
        left: { line: null, kind: 'empty', text: '', reviewable: false },
        right: { line: ln, kind: 'added', text, reviewable: rightReviewableSet.has(ln) },
        isChanged: true,
      });
      i += 1;
      continue;
    }

    if (raw.startsWith(' ')) {
      const lNum = oldLine++;
      const rNum = newLine++;
      maxOldLine = Math.max(maxOldLine, lNum);
      maxNewLine = Math.max(maxNewLine, rNum);
      const text = raw.slice(1);
      unified.push({
        index: unified.length,
        kind: 'context',
        oldLine: lNum,
        newLine: rNum,
        text,
        leftReviewable: leftReviewableSet.has(lNum),
        rightReviewable: rightReviewableSet.has(rNum),
      });
      split.push({
        index: split.length,
        left: { line: lNum, kind: 'context', text, reviewable: leftReviewableSet.has(lNum) },
        right: { line: rNum, kind: 'context', text, reviewable: rightReviewableSet.has(rNum) },
        isChanged: false,
      });
    }
    i += 1;
  }

  return {
    unified,
    split,
    changeRowIndicesUnified: findChangeStarts(unified, (r) => r.kind !== 'context'),
    changeRowIndicesSplit: findChangeStarts(split, (r) => r.isChanged),
    totalLines: Math.max(unified.length, split.length),
    lastLeftLine: maxOldLine,
    lastRightLine: maxNewLine,
    patchOnly: true,
  };
}

function extractChunkLines(value: string): string[] {
  if (value === '') return [];
  const lines = value.split('\n');
  if (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines;
}

function findChangeStarts<T>(rows: T[], isChanged: (row: T) => boolean): number[] {
  const starts: number[] = [];
  let inChange = false;
  for (let idx = 0; idx < rows.length; idx += 1) {
    const changed = isChanged(rows[idx]!);
    if (changed && !inChange) {
      starts.push(idx);
      inChange = true;
    } else if (!changed) {
      inChange = false;
    }
  }
  return starts;
}

export function buildDisplayBlocks<T>(
  rows: T[],
  scopeMode: FileScopeMode,
  isRowVisibleAnchor: (row: T) => boolean,
  expandedRowIndices: Set<number>,
  contextRadius = 3,
): DisplayBlock<T>[] {
  if (scopeMode === 'full' || rows.length === 0) {
    return rows.map((row) => ({ type: 'row', row }));
  }

  const visible = new Array<boolean>(rows.length).fill(false);
  let hasAnyAnchor = false;

  for (let i = 0; i < rows.length; i += 1) {
    if (isRowVisibleAnchor(rows[i]!) || expandedRowIndices.has(i)) {
      hasAnyAnchor = true;
      const start = Math.max(0, i - contextRadius);
      const end = Math.min(rows.length - 1, i + contextRadius);
      for (let j = start; j <= end; j += 1) {
        visible[j] = true;
      }
    }
  }

  // If no changes exist in this file (e.g. pure rename), show first 30 lines or full file
  if (!hasAnyAnchor) {
    return rows.map((row) => ({ type: 'row', row }));
  }

  const blocks: DisplayBlock<T>[] = [];
  let i = 0;
  while (i < rows.length) {
    if (visible[i]) {
      blocks.push({ type: 'row', row: rows[i]! });
      i += 1;
      continue;
    }
    const startIdx = i;
    while (i < rows.length && !visible[i]) {
      i += 1;
    }
    const endIdx = i - 1;
    const hiddenCount = endIdx - startIdx + 1;
    // Don't collapse tiny 1-2 line gaps
    if (hiddenCount <= 2) {
      for (let k = startIdx; k <= endIdx; k += 1) {
        blocks.push({ type: 'row', row: rows[k]! });
      }
    } else {
      blocks.push({
        type: 'collapsed',
        id: `collapse-${startIdx}-${endIdx}`,
        startIdx,
        endIdx,
        hiddenCount,
      });
    }
  }

  return blocks;
}

export function highlightCodeLine(line: string, languageHint: string): string {
  if (line === '') return '';
  if (line.length > 2048) return escapeHtml(line);
  if (languageHint === 'plaintext' || !hljs.getLanguage(languageHint)) {
    return escapeHtml(line);
  }
  const cacheKey = `${languageHint}\0${line}`;
  const cached = highlightedLines.get(cacheKey);
  if (cached !== undefined) {
    highlightedLines.delete(cacheKey);
    highlightedLines.set(cacheKey, cached);
    return cached;
  }
  try {
    const result = hljs.highlight(line, { language: languageHint, ignoreIllegals: true }).value;
    highlightedLines.set(cacheKey, result);
    if (highlightedLines.size > MAX_HIGHLIGHTED_LINES) {
      const oldest = highlightedLines.keys().next().value;
      if (oldest !== undefined) highlightedLines.delete(oldest);
    }
    return result;
  } catch {
    return escapeHtml(line);
  }
}

const MAX_HIGHLIGHTED_LINES = 20_000;
const highlightedLines = new Map<string, string>();

export function cacheHighlightedCodeLine(
  line: string,
  languageHint: string,
  html: string,
): void {
  if (line.length > 2048) return;
  const cacheKey = `${languageHint}\0${line}`;
  if (highlightedLines.has(cacheKey)) return;
  highlightedLines.set(cacheKey, html);
  if (highlightedLines.size > MAX_HIGHLIGHTED_LINES) {
    const oldest = highlightedLines.keys().next().value;
    if (oldest !== undefined) highlightedLines.delete(oldest);
  }
}

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
