import path from 'node:path';
import type { DiffHunkRange, DiffSide, ReviewableLines } from '@pr-studio/contracts';

const HUNK_HEADER_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/;

export function parsePatchReviewableLines(patch: string | null): ReviewableLines {
  if (!patch || patch.trim() === '') {
    return { left: [], right: [], hunks: [] };
  }

  const lines = patch.split(/\r?\n/);
  const leftSet = new Set<number>();
  const rightSet = new Set<number>();
  const hunks: DiffHunkRange[] = [];

  let currentHunk: DiffHunkRange | null = null;
  let oldLine = 0;
  let newLine = 0;

  for (const rawLine of lines) {
    const match = rawLine.match(HUNK_HEADER_RE);
    if (match) {
      const oldStart = Number(match[1]);
      const oldCount = match[2] !== undefined ? Number(match[2]) : 1;
      const newStart = Number(match[3]);
      const newCount = match[4] !== undefined ? Number(match[4]) : 1;
      currentHunk = {
        index: hunks.length,
        oldStart,
        oldCount,
        newStart,
        newCount,
        header: rawLine,
        leftLines: [],
        rightLines: [],
      };
      hunks.push(currentHunk);
      oldLine = oldStart;
      newLine = newStart;
      continue;
    }

    if (!currentHunk) {
      continue;
    }

    if (rawLine.startsWith('\\')) {
      // "\ No newline at end of file"
      continue;
    }

    if (rawLine.startsWith('-')) {
      leftSet.add(oldLine);
      currentHunk.leftLines.push(oldLine);
      oldLine += 1;
    } else if (rawLine.startsWith('+')) {
      rightSet.add(newLine);
      currentHunk.rightLines.push(newLine);
      newLine += 1;
    } else if (rawLine.startsWith(' ') || rawLine === '') {
      // Context line present in both left and right sides within the hunk
      if (oldLine > 0 && currentHunk.oldCount > 0) {
        leftSet.add(oldLine);
        currentHunk.leftLines.push(oldLine);
        oldLine += 1;
      }
      if (newLine > 0 && currentHunk.newCount > 0) {
        rightSet.add(newLine);
        currentHunk.rightLines.push(newLine);
        newLine += 1;
      }
    }
  }

  return {
    left: Array.from(leftSet).sort((a, b) => a - b),
    right: Array.from(rightSet).sort((a, b) => a - b),
    hunks,
  };
}

export function validateInlineAnchor(
  reviewableLines: ReviewableLines,
  side: DiffSide,
  startLine: number,
  endLine: number,
): { valid: true } | { valid: false; reason: string } {
  if (!Number.isInteger(startLine) || !Number.isInteger(endLine) || startLine < 1 || endLine < 1) {
    return { valid: false, reason: 'Line numbers must be positive integers.' };
  }
  if (startLine > endLine) {
    return { valid: false, reason: 'Start line must be less than or equal to end line.' };
  }

  const sideLines = new Set(side === 'LEFT' ? reviewableLines.left : reviewableLines.right);
  if (!sideLines.has(endLine)) {
    return {
      valid: false,
      reason: `Line ${endLine} (${side}) is outside GitHub's reviewable diff hunks. Use a general PR comment with a permalink instead.`,
    };
  }
  if (!sideLines.has(startLine)) {
    return {
      valid: false,
      reason: `Start line ${startLine} (${side}) is outside GitHub's reviewable diff hunks.`,
    };
  }

  // GitHub requires multi-line comments to start and end within the same hunk.
  if (startLine !== endLine) {
    const startHunk = reviewableLines.hunks.find((h) =>
      (side === 'LEFT' ? h.leftLines : h.rightLines).includes(startLine),
    );
    const endHunk = reviewableLines.hunks.find((h) =>
      (side === 'LEFT' ? h.leftLines : h.rightLines).includes(endLine),
    );
    if (!startHunk || !endHunk || startHunk.index !== endHunk.index) {
      return {
        valid: false,
        reason: `Multi-line comments (${startLine}-${endLine}) must stay within a single diff hunk.`,
      };
    }
  }

  return { valid: true };
}

export function detectLineEnding(text: string | null): 'LF' | 'CRLF' | 'MIXED' | 'NONE' {
  if (!text) {
    return 'NONE';
  }
  const hasCrlf = /\r\n/.test(text);
  const withoutCrlf = text.replace(/\r\n/g, '');
  const hasLf = /\n/.test(withoutCrlf);
  if (hasCrlf && hasLf) return 'MIXED';
  if (hasCrlf) return 'CRLF';
  if (hasLf) return 'LF';
  return 'NONE';
}

export function isBinaryBuffer(buffer: Buffer): boolean {
  const sampleLength = Math.min(buffer.length, 8192);
  for (let i = 0; i < sampleLength; i += 1) {
    if (buffer[i] === 0) {
      return true;
    }
  }
  return false;
}

export function isLfsPointer(text: string): boolean {
  return (
    text.startsWith('version https://git-lfs.github.com/spec/v1') &&
    text.includes('\noid sha256:')
  );
}

const EXTENSION_LANGUAGES: Record<string, string> = {
  '.ts': 'typescript',
  '.tsx': 'typescript',
  '.mts': 'typescript',
  '.cts': 'typescript',
  '.js': 'javascript',
  '.jsx': 'javascript',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.json': 'json',
  '.md': 'markdown',
  '.css': 'css',
  '.scss': 'scss',
  '.less': 'less',
  '.html': 'xml',
  '.xml': 'xml',
  '.svg': 'xml',
  '.yml': 'yaml',
  '.yaml': 'yaml',
  '.cs': 'csharp',
  '.py': 'python',
  '.go': 'go',
  '.rs': 'rust',
  '.java': 'java',
  '.kt': 'kotlin',
  '.rb': 'ruby',
  '.php': 'php',
  '.sql': 'sql',
  '.sh': 'bash',
  '.bash': 'bash',
  '.zsh': 'bash',
  '.dockerfile': 'dockerfile',
  '.toml': 'ini',
  '.ini': 'ini',
  '.c': 'c',
  '.h': 'c',
  '.cpp': 'cpp',
  '.hpp': 'cpp',
  '.swift': 'swift',
  '.graphql': 'graphql',
  '.gql': 'graphql',
};

export function detectLanguageHint(filePath: string): string {
  const base = path.basename(filePath).toLowerCase();
  if (base === 'dockerfile') return 'dockerfile';
  if (base === 'makefile') return 'makefile';
  const ext = path.extname(base);
  return EXTENSION_LANGUAGES[ext] ?? 'plaintext';
}
