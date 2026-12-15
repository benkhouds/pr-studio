import { computeFullFileDiff, computePatchOnlyDiff } from './diff-engine';
import type { ReviewableLines } from '@pr-studio/contracts';

self.onmessage = (event: MessageEvent<{
  id: number;
  baseContent: string | null;
  headContent: string | null;
  reviewableLines: ReviewableLines;
  patchOnlyPatch?: string | null;
}>) => {
  const { id, baseContent, headContent, reviewableLines, patchOnlyPatch } = event.data;
  try {
    const result = patchOnlyPatch
      ? computePatchOnlyDiff(patchOnlyPatch, reviewableLines)
      : computeFullFileDiff(baseContent, headContent, reviewableLines);
    self.postMessage({
      id,
      result,
    });
  } catch (error) {
    self.postMessage({
      id,
      error: error instanceof Error ? error.message : 'Failed to compute file diff.',
    });
  }
};

export {};
