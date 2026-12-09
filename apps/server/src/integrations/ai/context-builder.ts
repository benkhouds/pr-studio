import type {
  AiConfig,
  PrComplexityScore,
  PullRequestSnapshot,
  RecapContextPreview,
  StackAnalysis,
  StackComplexityScore,
} from '@pr-studio/contracts';
import {
  isBinaryAssetFile,
  isTranslationFile,
  matchSecretFile,
} from '../../features/review/complexity-scorer.js';
import type { RecapContextItem } from './types.js';

export function isRemoteAiConfig(config: AiConfig): boolean {
  if (
    config.provider === 'local-analyzer' ||
    config.provider === 'copilot-cli' ||
    config.provider === 'claude-cli'
  ) {
    return false;
  }
  if (config.provider === 'openai' || config.provider === 'anthropic') return true;
  if (config.provider === 'ollama') {
    if (!config.baseUrl) return false;
    return !isLoopbackUrl(config.baseUrl);
  }
  if (config.provider === 'openai-compatible') {
    if (!config.baseUrl) return false;
    return !isLoopbackUrl(config.baseUrl);
  }
  return true;
}

export function isLoopbackUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
  } catch {
    return false;
  }
}

export function resolveModelName(config: AiConfig): string {
  if (config.model && config.model.trim() !== '') {
    return config.model.trim();
  }
  switch (config.provider) {
    case 'local-analyzer':
      return 'structural-v1';
    case 'copilot-cli':
      return 'auto';
    case 'claude-cli':
      return 'sonnet';
    case 'ollama':
      return 'llama3.1';
    case 'openai-compatible':
      return 'local-model';
    case 'openai':
      return 'gpt-4o-mini';
    case 'anthropic':
      return 'claude-3-5-sonnet-latest';
  }
}

/**
 * Annotates a unified diff patch with explicit LEFT/RIGHT line numbers (`[L12]` / `[R15]`)
 * so LLM recaps cite exact line numbers reliably.
 */
export function annotatePatchWithLineNumbers(patch: string): string {
  const out: string[] = [];
  let oldLine = 0;
  let newLine = 0;

  for (const line of patch.split('\n')) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(line);
    if (hunk) {
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      out.push(line);
      continue;
    }
    if (line.startsWith('+') && !line.startsWith('+++')) {
      out.push(`[R${newLine}] ${line}`);
      newLine += 1;
    } else if (line.startsWith('-') && !line.startsWith('---')) {
      out.push(`[L${oldLine}] ${line}`);
      oldLine += 1;
    } else if (line.startsWith('\\')) {
      out.push(line);
    } else {
      if (oldLine > 0 || newLine > 0) {
        out.push(`[L${oldLine}/R${newLine}] ${line}`);
        oldLine += 1;
        newLine += 1;
      } else {
        out.push(line);
      }
    }
  }

  return out.join('\n');
}

export function buildRecapContext(params: {
  scopeKind: 'pr' | 'stack';
  scopeKey: string;
  snapshots: PullRequestSnapshot[];
  stackAnalysis?: StackAnalysis;
  complexity?: PrComplexityScore | StackComplexityScore;
  linkedSpecsCount?: number;
  aiConfig: AiConfig;
}): {
  preview: RecapContextPreview;
  items: RecapContextItem[];
} {
  const { scopeKind, scopeKey, snapshots, stackAnalysis, complexity, linkedSpecsCount, aiConfig } =
    params;
  const maxChars = aiConfig.maxContextChars;
  const excludedFiles: Array<{ path: string; reason: string }> = [];
  const includedItems: RecapContextPreview['includedItems'] = [];
  const items: RecapContextItem[] = [];

  const inheritedByPr = new Map<number, Set<string>>();
  if (stackAnalysis) {
    for (const entry of stackAnalysis.entries) {
      inheritedByPr.set(entry.prNumber, new Set(entry.inheritedFiles));
    }
  }

  let totalChars = 0;

  for (const snapshot of snapshots) {
    const inheritedSet = inheritedByPr.get(snapshot.number);

    for (const file of snapshot.files) {
      const secretReason = matchSecretFile(file.path);
      if (secretReason) {
        excludedFiles.push({ path: file.path, reason: secretReason });
        continue;
      }

      if (isTranslationFile(file.path)) {
        excludedFiles.push({
          path: file.path,
          reason: 'Excluded translation / i18n file',
        });
        continue;
      }

      if (isBinaryAssetFile(file.path)) {
        excludedFiles.push({
          path: file.path,
          reason: 'Excluded binary asset (no textual diff)',
        });
        continue;
      }

      const attribution: 'introduced' | 'inherited' | undefined = inheritedSet
        ? inheritedSet.has(file.path)
          ? 'inherited'
          : 'introduced'
        : undefined;

      // In combined stacks, avoid duplicating full patch bodies for inherited files.
      // For functional changes, send the FULL line-numbered patch even for large files;
      // if total exceeds maxContextChars, the AI provider uses chunked map-reduce rather than dropping code.
      const excerpt =
        attribution === 'inherited'
          ? `[Inherited from earlier stack PR; ${file.status}, +${file.additions}/-${file.deletions}]`
          : file.patch
            ? annotatePatchWithLineNumbers(file.patch)
            : `[No textual patch available; status=${file.status}, +${file.additions}/-${file.deletions}]`;

      totalChars += excerpt.length;
      includedItems.push({
        prNumber: snapshot.number,
        path: file.path,
        chars: excerpt.length,
        attribution,
      });

      items.push({
        prNumber: snapshot.number,
        snapshotId: snapshot.snapshotId,
        owner: snapshot.owner,
        repo: snapshot.repo,
        path: file.path,
        previousPath: file.previousPath,
        status: file.status,
        additions: file.additions,
        deletions: file.deletions,
        attribution,
        excerpt,
        hunks: file.reviewableLines.hunks,
      });
    }
  }

  const isRemote = isRemoteAiConfig(aiConfig);
  const willUseMapReduce = totalChars > maxChars;
  const estimatedInputTokens = Math.max(500, Math.round((totalChars + 4000) / 3.8));

  const preview: RecapContextPreview = {
    scopeKind,
    scopeKey,
    provider: aiConfig.provider,
    model: resolveModelName(aiConfig),
    isRemoteProvider: isRemote,
    requiresRemoteApproval: isRemote,
    totalChars,
    maxContextChars: maxChars,
    truncated: false,
    excludedFiles,
    includedItems,
    complexity,
    estimatedInputTokens,
    linkedSpecsCount,
    willUseMapReduce,
  };

  return { preview, items };
}
