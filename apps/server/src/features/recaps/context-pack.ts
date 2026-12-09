import type {
  LinkedSpecRecord,
  PrComplexityScore,
  PrConversations,
  PullRequestSnapshot,
  RecapDocument,
  StackComplexityScore,
} from '@pr-studio/contracts';
import {
  classifyLayer,
  isBinaryAssetFile,
  isTranslationFile,
  matchSecretFile,
} from '../review/complexity-scorer.js';

export interface CompiledContextPack {
  packText: string;
  charCount: number;
  includedFileCount: number;
  hasRecap: boolean;
  hasSpecs: boolean;
}

/**
 * Builds a clean, token-efficient durable PR Context Pack stored in SQLite after Recap
 * (or lazily when opening Chat) so follow-up Chat questions reuse curated architecture,
 * spec requirements, and file citations without re-sending entire PR diffs on every turn.
 */
export function buildPrContextPack(params: {
  snapshots: PullRequestSnapshot[];
  complexity?: PrComplexityScore | StackComplexityScore | null;
  recapDocument?: RecapDocument | null;
  specs?: LinkedSpecRecord[];
  conversations?: PrConversations | null;
}): CompiledContextPack {
  const { snapshots, complexity, recapDocument, specs = [], conversations } = params;
  const sections: string[] = [];

  // 1. PR / Stack Overview
  const prHeaders = snapshots.map((s) =>
    [
      `PR #${s.number}: ${s.title}`,
      `Repo: ${s.owner}/${s.repo} | Branches: ${s.headRef} -> ${s.baseRef} | State: ${s.state}${s.draft ? ' (draft)' : ''}`,
      `Author: @${s.author} | Diff: +${s.additions}/-${s.deletions} across ${s.changedFilesCount} files`,
      s.body.trim() ? `Description:\n${s.body.trim().slice(0, 1400)}` : '',
    ]
      .filter(Boolean)
      .join('\n'),
  );
  sections.push(`## Pull Request Context\n${prHeaders.join('\n\n---\n\n')}`);

  // 2. Complexity & Risk Signals
  if (complexity) {
    const kindNote = complexity.scopeKind === 'pr' ? ` | Type: ${complexity.prKind}` : ` | PRs: ${complexity.prCount}`;
    const riskLine =
      complexity.riskFlags.length > 0
        ? `Risk flags: ${complexity.riskFlags.join('; ')}`
        : 'Risk flags: none';
    sections.push(
      `## Complexity & Triage\nScore: ${complexity.score}/100 (${complexity.tier.toUpperCase()})${kindNote}\n${riskLine}`,
    );
  }

  // 3. Linked Tech Specs & User Stories
  if (specs.length > 0) {
    const specLines = specs.slice(0, 6).map((spec) => {
      const ac =
        spec.acceptanceCriteria.length > 0
          ? `\n  Acceptance Criteria:\n${spec.acceptanceCriteria.map((c) => `  - ${c}`).join('\n')}`
          : '';
      const excerpt = spec.content
        ? `\n  Excerpt: ${spec.content.slice(0, 900).replace(/\s+/g, ' ')}`
        : spec.summary
          ? `\n  Summary: ${spec.summary}`
          : '';
      return `- [${spec.kind}] ${spec.title}${spec.url ? ` (${spec.url})` : ''}${ac}${excerpt}`;
    });
    sections.push(`## Linked Tech Specs & User Stories\n${specLines.join('\n')}`);
  }

  // 4. Recap Architecture & Change Map (core reusable memory for Chat)
  if (recapDocument) {
    const lines: string[] = [
      `Intent: ${recapDocument.functionalIntent.summary}`,
      recapDocument.functionalIntent.behavioralChanges.length > 0
        ? `Behavioral Changes:\n${recapDocument.functionalIntent.behavioralChanges.map((b) => `- ${b}`).join('\n')}`
        : '',
      `Architecture: ${recapDocument.architecture.overview}`,
      recapDocument.architecture.layers.length > 0
        ? `Layers:\n${recapDocument.architecture.layers
            .map((l) => `- ${l.name}: ${l.summary} [${l.modules.join(', ')}]`)
            .join('\n')}`
        : '',
      recapDocument.changeMap.length > 0
        ? `Change Map:\n${recapDocument.changeMap
            .slice(0, 30)
            .map((c) => {
              const cites = c.citations
                .map((ci) => `${ci.path}:L${ci.startLine}-${ci.endLine} (${ci.side})`)
                .join(', ');
              return `- [${c.layer}] ${c.functionalChange}: ${c.explanation}${cites ? ` | Citations: ${cites}` : ''}`;
            })
            .join('\n')}`
        : '',
      recapDocument.humanJudgmentFocus && recapDocument.humanJudgmentFocus.length > 0
        ? `Human Judgment Priorities:\n${recapDocument.humanJudgmentFocus
            .map((h) => `- (${h.priority.toUpperCase()}) ${h.path}: ${h.reason}`)
            .join('\n')}`
        : '',
      recapDocument.specAlignment && recapDocument.specAlignment.length > 0
        ? `Spec Alignment:\n${recapDocument.specAlignment
            .map((a) => `- [${a.status}] ${a.requirement}: ${a.notes}`)
            .join('\n')}`
        : '',
      recapDocument.reviewGuidance.risks.length > 0
        ? `Risks:\n${recapDocument.reviewGuidance.risks.map((r) => `- ${r}`).join('\n')}`
        : '',
    ].filter(Boolean);
    sections.push(`## Curated PR Recap\n${lines.join('\n\n')}`);
  }

  // 5. Functional File Manifest (excluding translations/secrets/binaries)
  const manifestLines: string[] = [];
  let includedFileCount = 0;
  for (const snap of snapshots) {
    for (const file of snap.files) {
      if (isTranslationFile(file.path) || matchSecretFile(file.path) || isBinaryAssetFile(file.path)) {
        continue;
      }
      includedFileCount += 1;
      const hunkSummary = file.reviewableLines.hunks
        .slice(0, 4)
        .map((h) => `R${h.newStart}-${h.newStart + Math.max(h.newCount, 1) - 1}`)
        .join(', ');
      manifestLines.push(
        `- PR#${snap.number} ${file.path} [${classifyLayer(file.path)}] (${file.status}, +${file.additions}/-${file.deletions})${hunkSummary ? ` hunks: ${hunkSummary}` : ''}`,
      );
    }
  }
  sections.push(`## Functional Changed Files (${includedFileCount})\n${manifestLines.join('\n')}`);

  // 6. Active Review Threads (if any)
  if (conversations && conversations.reviewThreads.length > 0) {
    const unresolved = conversations.reviewThreads
      .filter((t) => !t.isResolved)
      .slice(0, 10)
      .map((t) => {
        const first = t.comments[0];
        return `- ${t.path}:${t.line ?? t.originalLine ?? '?'} (@${first?.author ?? 'reviewer'}): ${(first?.body ?? '').slice(0, 180).replace(/\s+/g, ' ')}`;
      });
    if (unresolved.length > 0) {
      sections.push(`## Open Review Threads\n${unresolved.join('\n')}`);
    }
  }

  const packText = sections.join('\n\n');
  return {
    packText,
    charCount: packText.length,
    includedFileCount,
    hasRecap: Boolean(recapDocument),
    hasSpecs: specs.length > 0,
  };
}
