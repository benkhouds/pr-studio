import { computeFullFileDiff, highlightCodeLine } from './diff-engine';
import type { ReviewableLines } from '@pr-studio/contracts';

self.onmessage = (event: MessageEvent<{
  id: number;
  baseContent: string | null;
  headContent: string | null;
  reviewableLines: ReviewableLines;
  languageHint: string;
}>) => {
  const { id, baseContent, headContent, reviewableLines, languageHint } = event.data;
  try {
    const result = computeFullFileDiff(baseContent, headContent, reviewableLines);
    const textLines = new Set<string>();
    for (const row of result.split) {
      if (!row.left.segments?.length) textLines.add(row.left.text);
      if (!row.right.segments?.length) textLines.add(row.right.text);
    }
    const highlightedLines: Array<[string, string]> = [];
    for (const line of textLines) {
      if (highlightedLines.length >= 20_000) break;
      highlightedLines.push([line, highlightCodeLine(line, languageHint)]);
    }
    self.postMessage({
      id,
      result,
      highlightedLines,
    });
  } catch (error) {
    self.postMessage({
      id,
      error: error instanceof Error ? error.message : 'Failed to compute file diff.',
    });
  }
};

export {};
