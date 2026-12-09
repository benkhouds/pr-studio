import crypto from 'node:crypto';
import type {
  CodeCitation,
  PullRequestSnapshot,
  RecapDocument,
} from '@pr-studio/contracts';

export interface CitationValidationResult {
  document: RecapDocument;
  rejectedCount: number;
}

export function validateAndSanitizeRecapCitations(
  document: RecapDocument,
  snapshots: PullRequestSnapshot[],
): CitationValidationResult {
  const snapshotByPr = new Map<number, PullRequestSnapshot>();
  const snapshotById = new Map<string, PullRequestSnapshot>();
  for (const snap of snapshots) {
    snapshotByPr.set(snap.number, snap);
    snapshotById.set(snap.snapshotId, snap);
  }

  let rejectedCount = 0;

  const validatedChangeMap = document.changeMap.map((item) => {
    const validCitations: CodeCitation[] = [];

    for (const rawCitation of item.citations) {
      const check = validateSingleCitation(rawCitation, snapshotById, snapshotByPr);
      if (check.valid) {
        validCitations.push(check.citation);
      } else {
        rejectedCount += 1;
      }
    }

    return {
      ...item,
      id: item.id || crypto.randomUUID(),
      citations: validCitations,
    };
  });

  return {
    document: {
      ...document,
      changeMap: validatedChangeMap,
    },
    rejectedCount,
  };
}

export function validateSingleCitation(
  citation: CodeCitation,
  snapshotById: Map<string, PullRequestSnapshot>,
  snapshotByPr: Map<number, PullRequestSnapshot>,
): { valid: true; citation: CodeCitation } | { valid: false; reason: string } {
  const snapshot = snapshotById.get(citation.snapshotId) ?? snapshotByPr.get(citation.prNumber);
  if (!snapshot) {
    return { valid: false, reason: `Unknown PR #${citation.prNumber} or snapshot.` };
  }

  if (snapshot.owner !== citation.owner || snapshot.repo !== citation.repo) {
    return { valid: false, reason: 'Citation repository does not match snapshot.' };
  }

  const file = snapshot.files.find(
    (f) => f.path === citation.path || (f.previousPath !== null && f.previousPath === citation.path),
  );
  if (!file) {
    return { valid: false, reason: `File "${citation.path}" not found in PR #${snapshot.number}.` };
  }

  if (
    !Number.isInteger(citation.startLine) ||
    !Number.isInteger(citation.endLine) ||
    citation.startLine < 1 ||
    citation.endLine < citation.startLine
  ) {
    return { valid: false, reason: 'Invalid line range.' };
  }

  // Side consistency with file status
  if (file.status === 'added' && citation.side === 'LEFT') {
    return { valid: false, reason: 'Cannot cite LEFT side on a newly added file.' };
  }
  if (file.status === 'removed' && citation.side === 'RIGHT') {
    return { valid: false, reason: 'Cannot cite RIGHT side on a removed file.' };
  }

  // Verify line range against patch hunk bounds when patch lines are present
  const sideLines =
    citation.side === 'LEFT' ? file.reviewableLines.left : file.reviewableLines.right;
  if (sideLines.length > 0) {
    const maxReviewableLine = sideLines[sideLines.length - 1]!;
    // Allow citing any line up to the furthest known hunk line (or inside hunks),
    // rejecting clearly fabricated lines beyond the observed file hunks when no full line count exists.
    const inHunkRange = file.reviewableLines.hunks.some((h) => {
      const start = citation.side === 'LEFT' ? h.oldStart : h.newStart;
      const count = citation.side === 'LEFT' ? h.oldCount : h.newCount;
      const end = Math.max(start, start + count - 1);
      return citation.startLine <= end && citation.endLine >= start;
    });
    if (!inHunkRange && citation.startLine > maxReviewableLine + 200) {
      return {
        valid: false,
        reason: `Cited lines ${citation.startLine}-${citation.endLine} do not match any observed diff range in ${file.path}.`,
      };
    }
  }

  return {
    valid: true,
    citation: {
      ...citation,
      id: citation.id || crypto.randomUUID(),
      prNumber: snapshot.number,
      snapshotId: snapshot.snapshotId,
      path: file.path,
      verified: true,
      invalidReason: undefined,
    },
  };
}
