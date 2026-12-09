import type { ReviewableLines } from '@pr-studio/contracts';
import {
  cacheHighlightedCodeLine,
  computeFullFileDiff,
  type ComputedFileDiff,
} from './diff-engine';

type PendingRequest = {
  resolve: (value: ComputedFileDiff) => void;
  reject: (error: Error) => void;
  languageHint: string;
};

let worker: Worker | null = null;
let requestId = 0;
const pending = new Map<number, PendingRequest>();

function getWorker(): Worker | null {
  if (typeof Worker === 'undefined') return null;
  if (worker) return worker;

  try {
    worker = new Worker(new URL('./diff.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (event: MessageEvent<{
      id: number;
      result?: ComputedFileDiff;
      highlightedLines?: Array<[string, string]>;
      error?: string;
    }>) => {
      const request = pending.get(event.data.id);
      if (!request) return;
      pending.delete(event.data.id);
      if (event.data.result) {
        for (const [line, html] of event.data.highlightedLines ?? []) {
          cacheHighlightedCodeLine(line, request.languageHint, html);
        }
        request.resolve(event.data.result);
      }
      else request.reject(new Error(event.data.error ?? 'Diff worker failed.'));
    };
    worker.onerror = () => {
      const failedRequests = [...pending.values()];
      pending.clear();
      worker?.terminate();
      worker = null;
      for (const request of failedRequests) {
        request.reject(new Error('Diff worker failed.'));
      }
    };
    return worker;
  } catch {
    worker = null;
    return null;
  }
}

export function computeFullFileDiffAsync(
  baseContent: string | null,
  headContent: string | null,
  reviewableLines: ReviewableLines,
  languageHint = 'plaintext',
): Promise<ComputedFileDiff> {
  const activeWorker = getWorker();
  if (!activeWorker) {
    return Promise.resolve().then(() =>
      computeFullFileDiff(baseContent, headContent, reviewableLines),
    );
  }

  const id = ++requestId;
  return new Promise<ComputedFileDiff>((resolve, reject) => {
    pending.set(id, { resolve, reject, languageHint });
    activeWorker.postMessage({ id, baseContent, headContent, reviewableLines, languageHint });
  }).catch(() => computeFullFileDiff(baseContent, headContent, reviewableLines));
}
