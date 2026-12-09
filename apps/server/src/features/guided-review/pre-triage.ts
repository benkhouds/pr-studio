import type {
  CodeCitation,
  GuidedFileNotice,
  GuidedStop,
  GuidedWaypoint,
  PullRequestFileSummary,
  PullRequestSnapshot,
} from '@pr-studio/contracts';
import { annotatePatchWithLineNumbers } from '../../integrations/ai/context-builder.js';
import {
  classifyLayer,
  isBinaryAssetFile,
  isTranslationFile,
  matchSecretFile,
} from '../review/complexity-scorer.js';

const MECHANICAL_PATH_PATTERNS: Array<{ re: RegExp; reason: string }> = [
  {
    re: /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|Cargo\.lock|Gemfile\.lock|poetry\.lock|composer\.lock|packages\.lock\.json|Podfile\.lock|flake\.lock)$/i,
    reason: 'Dependency lockfile',
  },
  {
    re: /\.lock$/i,
    reason: 'Lockfile',
  },
  {
    re: /(^|\/)__snapshots__\/|\.snap$/i,
    reason: 'Generated test snapshot',
  },
  {
    re: /\.(g\.cs|designer\.cs|generated\.[a-z0-9]+|pb\.go|pb\.ts|pb\.js|_pb2\.py|min\.js|min\.css|js\.map|css\.map)$/i,
    reason: 'Generated build artifact',
  },
];

const HIGH_RISK_PATH_RULES: Array<{ re: RegExp; label: string }> = [
  {
    re: /(^|\/)(migrations?|alembic|flyway|prisma\/migrations)|\.(sql)$/i,
    label: 'Database schema / migration',
  },
  {
    re: /(^|\/)(auth|oauth|jwt|rbac|acl|security|crypto|permissions?|session|middleware)/i,
    label: 'Auth / security boundary',
  },
  {
    re: /(^|\/)(billing|payment|checkout|invoice|ledger|stripe|subscription)/i,
    label: 'Billing / financial flow',
  },
  {
    re: /(^|\/)(contracts?|schemas?|proto|openapi|graphql|public-api)/i,
    label: 'Shared API / contract schema',
  },
  {
    re: /(^|\/)(queue|worker|job|cron|lock|mutex|transaction|cache|sync)/i,
    label: 'Concurrency / async state',
  },
  {
    re: /(^|\/)(dockerfile|terraform|helm|k8s|\.github\/workflows)/i,
    label: 'Deployment / CI pipeline',
  },
];

export interface FunctionalFileTriageItem {
  file: PullRequestFileSummary;
  layer: string;
  riskTag: string | null;
  pairedTestPath: string | null;
  annotatedPatch: string;
}

export interface MechanicalPreTriageResult {
  functionalFiles: FunctionalFileTriageItem[];
  mechanicalFiles: Array<{ file: PullRequestFileSummary; reason: string }>;
  excludedFiles: GuidedFileNotice[];
  highRiskZones: string[];
  mechanicalStop: GuidedStop | null;
  totalFunctionalPatchChars: number;
  estimatedInputTokens: number;
  willUseMapReduce: boolean;
}

export function matchHighRiskPath(filePath: string): string | null {
  for (const rule of HIGH_RISK_PATH_RULES) {
    if (rule.re.test(filePath)) return rule.label;
  }
  return null;
}

export function isMechanicalFile(file: PullRequestFileSummary): string | null {
  for (const rule of MECHANICAL_PATH_PATTERNS) {
    if (rule.re.test(file.path)) {
      return rule.reason;
    }
  }

  if (file.status === 'renamed' && file.additions === 0 && file.deletions === 0) {
    return 'Pure file rename without content changes';
  }

  // Never classify high-risk paths as mechanical via patch heuristics
  if (matchHighRiskPath(file.path)) {
    return null;
  }

  if (file.hasPatch && file.patch && !file.isTruncatedPatch) {
    const added: string[] = [];
    const removed: string[] = [];
    for (const line of file.patch.split('\n')) {
      if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('@@')) {
        continue;
      }
      if (line.startsWith('+')) {
        added.push(line.slice(1));
      } else if (line.startsWith('-')) {
        removed.push(line.slice(1));
      }
    }

    const totalChanged = added.length + removed.length;
    if (totalChanged > 0) {
      const normalizedAdded = added.map((l) => l.replace(/\s+/g, '')).filter(Boolean).join('');
      const normalizedRemoved = removed.map((l) => l.replace(/\s+/g, '')).filter(Boolean).join('');
      if (normalizedAdded === normalizedRemoved) {
        return 'Whitespace / formatting-only diff';
      }

      if (totalChanged <= 40) {
        const importPattern =
          /^\s*(import\s|from\s+['".]|using\s+[A-Za-z0-9_.]+;|export\s+\{[^}]*\}\s+from\s+|#include\s)/;
        const nonEmpty = [...added, ...removed].filter((l) => l.trim().length > 0);
        if (nonEmpty.length > 0 && nonEmpty.every((l) => importPattern.test(l))) {
          return 'Import-only reordering or update';
        }
      }
    }
  }

  return null;
}

export function findPairedTestPath(filePath: string, allPaths: string[]): string | null {
  if (classifyLayer(filePath) === 'Tests & QA') return null;
  const lastSlash = filePath.lastIndexOf('/');
  const fileName = lastSlash >= 0 ? filePath.slice(lastSlash + 1) : filePath;
  const dotIdx = fileName.lastIndexOf('.');
  const stem = dotIdx > 0 ? fileName.slice(0, dotIdx) : fileName;
  if (!stem || stem === 'index') return null;

  const lowerStem = stem.toLowerCase();
  for (const candidate of allPaths) {
    if (candidate === filePath) continue;
    if (classifyLayer(candidate) !== 'Tests & QA') continue;
    const candName = candidate.slice(candidate.lastIndexOf('/') + 1).toLowerCase();
    if (
      candName.startsWith(`${lowerStem}.test.`) ||
      candName.startsWith(`${lowerStem}.spec.`) ||
      candName.startsWith(`${lowerStem}test.`) ||
      candName.startsWith(`${lowerStem}tests.`) ||
      candName === `test_${lowerStem}.py` ||
      candName === `${lowerStem}_test.go`
    ) {
      return candidate;
    }
  }
  return null;
}

export function runMechanicalPreTriage(
  snapshot: PullRequestSnapshot,
  maxContextChars: number,
): MechanicalPreTriageResult {
  const excludedFiles: GuidedFileNotice[] = [];
  const mechanicalFiles: Array<{ file: PullRequestFileSummary; reason: string }> = [];
  const functionalCandidates: PullRequestFileSummary[] = [];
  const highRiskZonesSet = new Set<string>();

  for (const file of snapshot.files) {
    const secretReason = matchSecretFile(file.path);
    if (secretReason) {
      excludedFiles.push({ path: file.path, reason: secretReason });
      continue;
    }
    if (isTranslationFile(file.path)) {
      excludedFiles.push({
        path: file.path,
        reason: 'Excluded localization/translation resource file',
      });
      continue;
    }
    if (isBinaryAssetFile(file.path)) {
      excludedFiles.push({
        path: file.path,
        reason: 'Excluded binary/media asset file',
      });
      continue;
    }

    const mechReason = isMechanicalFile(file);
    if (mechReason) {
      mechanicalFiles.push({ file, reason: mechReason });
      continue;
    }

    functionalCandidates.push(file);
  }

  const allFunctionalPaths = functionalCandidates.map((f) => f.path);
  const functionalFiles: FunctionalFileTriageItem[] = [];
  let totalFunctionalPatchChars = 0;

  for (const file of functionalCandidates) {
    const layer = classifyLayer(file.path);
    const riskTag = matchHighRiskPath(file.path);
    if (riskTag) {
      highRiskZonesSet.add(riskTag);
    }
    const pairedTestPath = findPairedTestPath(file.path, allFunctionalPaths);
    const annotatedPatch = file.patch ? annotatePatchWithLineNumbers(file.patch) : '';
    totalFunctionalPatchChars += annotatedPatch.length + file.path.length + 120;

    functionalFiles.push({
      file,
      layer,
      riskTag,
      pairedTestPath,
      annotatedPatch,
    });
  }

  const mechanicalStop = buildDeterministicMechanicalStop(snapshot, mechanicalFiles);
  const estimatedInputTokens = Math.max(
    600,
    Math.ceil((totalFunctionalPatchChars + snapshot.body.length + 6000) / 4),
  );
  const willUseMapReduce = totalFunctionalPatchChars > maxContextChars;

  return {
    functionalFiles,
    mechanicalFiles,
    excludedFiles,
    highRiskZones: Array.from(highRiskZonesSet),
    mechanicalStop,
    totalFunctionalPatchChars,
    estimatedInputTokens,
    willUseMapReduce,
  };
}

function buildDeterministicMechanicalStop(
  snapshot: PullRequestSnapshot,
  mechanicalFiles: Array<{ file: PullRequestFileSummary; reason: string }>,
): GuidedStop | null {
  if (mechanicalFiles.length === 0) return null;

  const coveredFiles = mechanicalFiles.map((m) => m.file.path);
  const coveredFileShas: Record<string, string | null> = {};
  for (const m of mechanicalFiles) {
    coveredFileShas[m.file.path] = m.file.blobSha ?? null;
  }

  const reasonSummary = Array.from(new Set(mechanicalFiles.map((m) => m.reason)));
  const waypoints: GuidedWaypoint[] = [];

  for (let idx = 0; idx < Math.min(mechanicalFiles.length, 8); idx++) {
    const entry = mechanicalFiles[idx]!;
    const file = entry.file;
    const isRemoved = file.status === 'removed';
    const side: 'LEFT' | 'RIGHT' = isRemoved ? 'LEFT' : 'RIGHT';
    const sideLines = isRemoved ? file.reviewableLines.left : file.reviewableLines.right;
    const firstLine = sideLines[0] ?? 1;
    const endLine = sideLines[Math.min(sideLines.length - 1, 5)] ?? firstLine;

    const citation: CodeCitation = {
      id: `wp-mech-cit-${idx + 1}`,
      owner: snapshot.owner,
      repo: snapshot.repo,
      prNumber: snapshot.number,
      snapshotId: snapshot.snapshotId,
      path: file.path,
      side,
      startLine: firstLine,
      endLine: Math.max(firstLine, endLine),
      label: `${file.path}:${firstLine}`,
      verified: true,
    };

    waypoints.push({
      id: `wp-mech-${idx + 1}`,
      order: idx,
      label: file.path.slice(file.path.lastIndexOf('/') + 1),
      role: 'config',
      citation,
      note: `${entry.reason} (+${file.additions}/-${file.deletions}).`,
    });
  }

  return {
    id: 'stop-mechanical',
    order: 999,
    kind: 'mechanical',
    title: `Mechanical & Generated Files (${mechanicalFiles.length})`,
    layer: 'Mechanical / Generated',
    prNumber: snapshot.number,
    attentionTier: 'ai_cleared',
    impact: 'low',
    evidenceStrength: 'strong',
    intentSource: 'inferred',
    whyItChanged: `Deterministic mechanical updates grouped automatically without spending AI tokens: ${reasonSummary.join(', ')}.`,
    beforeBehavior: 'Previous lockfiles, generated artifacts, or formatting.',
    afterBehavior: 'Updated mechanical artifacts aligned with functional changes; no business logic modified directly.',
    structuralImpact: null,
    whyAttentionNeeded: null,
    safety: {
      score: 5,
      summary: 'Grouped deterministically by mechanical pre-triage (lockfiles, snapshots, generated files, pure renames, or formatting/import-only diffs).',
      reasons: mechanicalFiles.slice(0, 6).map((m) => `${m.file.path}: ${m.reason}`),
      gaps: [],
    },
    quality: {
      score: 5,
      summary: 'Mechanical output — safe to batch-approve once functional stops are reviewed.',
      reasons: reasonSummary,
      gaps: [],
    },
    waypoints,
    coveredFiles,
    coveredFileShas,
    findings: [],
    decisionPrompt: null,
    reviewStatus: 'pending',
    reviewerNote: null,
  };
}
