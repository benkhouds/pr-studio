import type {
  CreateDraftInput,
  DraftComment,
  PrConversations,
  PublishAttempt,
  PublishReviewInput,
  PublishReviewResult,
  ResolveAmbiguousAttemptInput,
  ReviewSummaryDraft,
  UpdateDraftInput,
} from '@pr-studio/contracts';
import { validateInlineAnchor } from '../../integrations/github/patch-parser.js';
import {
  type GitHubGateway,
  GitHubGatewayError,
  type PublishReviewCommentPayload,
} from '../../integrations/github/types.js';
import type { ReviewStore } from '../../persistence/review-store.js';

export class CommentServiceError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
    public readonly code: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'CommentServiceError';
  }
}

function remoteReviewBody(attempt: PublishAttempt): string {
  return attempt.overallBody.trim() ? attempt.overallBody : `<!-- pr-studio-review:${attempt.id} -->`;
}

export class CommentService {
  constructor(
    private readonly github: GitHubGateway,
    private readonly store: ReviewStore,
  ) {}

  async getConversations(
    owner: string,
    repo: string,
    prNumber: number,
  ): Promise<PrConversations> {
    return this.github.getPullRequestConversations(owner, repo, prNumber);
  }

  listDrafts(owner: string, repo: string, prNumber: number): DraftComment[] {
    return this.store.listDrafts(owner, repo, prNumber);
  }

  createDraft(
    owner: string,
    repo: string,
    prNumber: number,
    input: CreateDraftInput,
  ): DraftComment {
    if (input.kind === 'inline') {
      if (!input.path || !input.side || !input.endLine) {
        throw new CommentServiceError(
          'Inline draft comments require path, side, and line number.',
          400,
          'INVALID_ANCHOR',
        );
      }

      const startLine = input.startLine ?? input.endLine;
      const snapshot = this.store.getSnapshot(input.snapshotId);
      if (snapshot) {
        const file = snapshot.files.find((f) => f.path === input.path);
        if (!file) {
          throw new CommentServiceError(
            `File "${input.path}" is not in snapshot ${input.snapshotId}.`,
            400,
            'INVALID_ANCHOR',
          );
        }
        const check = validateInlineAnchor(file.reviewableLines, input.side, startLine, input.endLine);
        if (!check.valid) {
          throw new CommentServiceError(check.reason, 400, 'UNREVIEWABLE_LINE');
        }
      }

      return this.store.createDraft(owner, repo, prNumber, {
        ...input,
        startLine,
      });
    }

    return this.store.createDraft(owner, repo, prNumber, input);
  }

  updateDraft(draftId: string, input: UpdateDraftInput): DraftComment {
    const existing = this.store.getDraft(draftId);
    if (!existing) {
      throw new CommentServiceError('Draft comment not found.', 404, 'NOT_FOUND');
    }

    const updated = this.store.updateDraft(draftId, input);
    if (!updated) {
      throw new CommentServiceError('Draft comment not found.', 404, 'NOT_FOUND');
    }
    return updated;
  }

  deleteDraft(draftId: string): void {
    const deleted = this.store.deleteDraft(draftId);
    if (!deleted) {
      throw new CommentServiceError('Draft comment not found.', 404, 'NOT_FOUND');
    }
  }

  getReviewSummaryDraft(
    owner: string,
    repo: string,
    prNumber: number,
  ): ReviewSummaryDraft | null {
    return this.store.getReviewSummaryDraft(owner, repo, prNumber);
  }

  upsertReviewSummaryDraft(
    owner: string,
    repo: string,
    prNumber: number,
    snapshotId: string,
    headSha: string,
    body: string,
  ): ReviewSummaryDraft {
    return this.store.upsertReviewSummaryDraft(
      owner,
      repo,
      prNumber,
      snapshotId,
      headSha,
      body,
    );
  }

  listPublishAttempts(owner: string, repo: string, prNumber: number): PublishAttempt[] {
    return this.store.listPublishAttempts(owner, repo, prNumber);
  }

  async publishReview(
    owner: string,
    repo: string,
    prNumber: number,
    input: PublishReviewInput,
  ): Promise<PublishReviewResult> {
    if (this.store.hasPendingPublishAttempt(owner, repo, prNumber)) {
      throw new CommentServiceError(
        'A review publication is already in progress for this pull request.',
        409,
        'PUBLISH_IN_PROGRESS',
      );
    }

    const existingAttempts = this.store.listPublishAttempts(owner, repo, prNumber);
    const unresolvedAmbiguous = existingAttempts.find((a) => a.status === 'ambiguous');
    if (unresolvedAmbiguous) {
      throw new CommentServiceError(
        'A previous publish attempt has an ambiguous outcome. Reconcile or resolve it before publishing again to avoid duplicate reviews.',
        409,
        'AMBIGUOUS_ATTEMPT_PENDING',
        { attemptId: unresolvedAmbiguous.id },
      );
    }

    const allDrafts = this.store.listDrafts(owner, repo, prNumber);
    const selectedDrafts =
      input.draftIds.length > 0
        ? allDrafts.filter((d) => input.draftIds.includes(d.id))
        : [];

    const overallBodyTrimmed = input.overallBody.trim();
    if (input.event !== 'APPROVE' && selectedDrafts.length === 0 && overallBodyTrimmed === '') {
      throw new CommentServiceError(
        'Add at least one draft comment or an overall review message before publishing.',
        400,
        'EMPTY_REVIEW',
      );
    }

    // 1. Check live PR head SHA to guard against publishing stale line anchors
    const liveHeadSha = await this.github.getPullRequestHeadSha(owner, repo, prNumber);
    if (liveHeadSha !== input.headSha) {
      const failedAttempt = this.store.createPublishAttempt({
        owner,
        repo,
        prNumber,
        snapshotId: input.snapshotId,
        headSha: input.headSha,
        draftIds: selectedDrafts.map((d) => d.id),
        overallBody: input.overallBody,
        event: input.event,
      });
      const updated = this.store.updatePublishAttempt(failedAttempt.id, {
        status: 'failed',
        errorMessage: `PR head moved from ${input.headSha.slice(0, 8)} to ${liveHeadSha.slice(0, 8)}. Refresh the PR and verify draft anchors before publishing.`,
      })!;

      return {
        attempt: updated,
        staleHead: {
          expectedHeadSha: input.headSha,
          currentHeadSha: liveHeadSha,
        },
      };
    }

    // 2. Validate every inline draft anchor against the snapshot before sending
    const snapshot = this.store.getSnapshot(input.snapshotId);
    const invalidDrafts: Array<{ draftId: string; reason: string }> = [];
    const inlinePayloads: PublishReviewCommentPayload[] = [];
    const generalDraftBodies: string[] = [];

    for (const draft of selectedDrafts) {
      if (draft.headSha !== liveHeadSha) {
        invalidDrafts.push({
          draftId: draft.id,
          reason: `Draft was created on revision ${draft.headSha.slice(0, 8)}, not current head ${liveHeadSha.slice(0, 8)}. Re-verify its anchor.`,
        });
        continue;
      }

      if (draft.kind === 'general') {
        generalDraftBodies.push(draft.body.trim());
        continue;
      }

      if (!draft.path || !draft.side || !draft.endLine) {
        invalidDrafts.push({ draftId: draft.id, reason: 'Incomplete inline draft anchor.' });
        continue;
      }

      const startLine = draft.startLine ?? draft.endLine;
      if (snapshot) {
        const file = snapshot.files.find((f) => f.path === draft.path);
        if (!file) {
          invalidDrafts.push({
            draftId: draft.id,
            reason: `File "${draft.path}" is not present in snapshot ${input.snapshotId}.`,
          });
          continue;
        }
        const check = validateInlineAnchor(file.reviewableLines, draft.side, startLine, draft.endLine);
        if (!check.valid) {
          invalidDrafts.push({ draftId: draft.id, reason: check.reason });
          continue;
        }
      }

      inlinePayloads.push({
        path: draft.path,
        side: draft.side,
        line: draft.endLine,
        startLine: startLine < draft.endLine ? startLine : undefined,
        startSide: startLine < draft.endLine ? draft.side : undefined,
        body: draft.body,
      });
    }

    if (invalidDrafts.length > 0) {
      const attempt = this.store.createPublishAttempt({
        owner,
        repo,
        prNumber,
        snapshotId: input.snapshotId,
        headSha: input.headSha,
        draftIds: selectedDrafts.map((d) => d.id),
        overallBody: input.overallBody,
        event: input.event,
      });
      const updated = this.store.updatePublishAttempt(attempt.id, {
        status: 'failed',
        errorMessage: `${invalidDrafts.length} draft comment(s) have invalid or stale anchors.`,
      })!;
      return { attempt: updated, invalidDrafts };
    }

    const composedOverallBody = [overallBodyTrimmed, ...generalDraftBodies]
      .filter((part) => part.length > 0)
      .join('\n\n---\n\n');

    if (input.event === 'REQUEST_CHANGES' && composedOverallBody === '') {
      throw new CommentServiceError('Explain the requested changes in the overall review comment.', 400, 'EMPTY_REVIEW');
    }

    // 3. Persist publish attempt BEFORE invoking gh api
    const attempt = this.store.createPublishAttempt({
      owner,
      repo,
      prNumber,
      snapshotId: input.snapshotId,
      headSha: liveHeadSha,
      draftIds: selectedDrafts.map((d) => d.id),
      overallBody: composedOverallBody,
      event: input.event,
    });

    try {
      const created = await this.github.publishReview(owner, repo, prNumber, {
        commitId: liveHeadSha,
        body: remoteReviewBody(attempt),
        comments: inlinePayloads,
        event: input.event,
      });

      const published = this.store.updatePublishAttempt(attempt.id, {
        status: 'published',
        remoteReviewId: created.reviewId,
        remoteReviewUrl: created.reviewUrl,
      })!;

      this.store.deleteDrafts(selectedDrafts.map((d) => d.id));
      this.store.clearReviewSummaryDraft(owner, repo, prNumber);

      return { attempt: published };
    } catch (error) {
      const uncertain =
        error instanceof GitHubGatewayError ? error.uncertainOutcome : false;

      if (uncertain) {
        // Reconcile against remote recent reviews before declaring failure or allowing retry
        const matched = await this.tryReconcileAttempt(attempt);
        if (matched) {
          this.store.deleteDrafts(selectedDrafts.map((d) => d.id));
          this.store.clearReviewSummaryDraft(owner, repo, prNumber);
          return { attempt: matched, reconciled: true };
        }

        const ambiguous = this.store.updatePublishAttempt(attempt.id, {
          status: 'ambiguous',
          errorMessage:
            error instanceof Error
              ? `${error.message} Could not confirm whether GitHub accepted the review. Check GitHub or reconcile before retrying.`
              : 'Uncertain publish outcome; check GitHub before retrying.',
        })!;
        return { attempt: ambiguous };
      }

      const failed = this.store.updatePublishAttempt(attempt.id, {
        status: 'failed',
        errorMessage: error instanceof Error ? error.message : 'Review publication failed.',
      })!;
      return { attempt: failed };
    }
  }

  async resolveAmbiguousAttempt(
    attemptId: string,
    input: ResolveAmbiguousAttemptInput,
  ): Promise<PublishReviewResult> {
    const attempt = this.store.getPublishAttempt(attemptId);
    if (!attempt) {
      throw new CommentServiceError('Publish attempt not found.', 404, 'NOT_FOUND');
    }
    if (attempt.status !== 'ambiguous') {
      return { attempt };
    }

    if (input.resolution === 'reconcile') {
      const matched = await this.tryReconcileAttempt(attempt);
      if (matched) {
        this.store.deleteDrafts(attempt.draftIds);
        this.store.clearReviewSummaryDraft(attempt.owner, attempt.repo, attempt.prNumber);
        return { attempt: matched, reconciled: true };
      }
      return { attempt, reconciled: false };
    }

    if (input.resolution === 'mark_published') {
      const updated = this.store.updatePublishAttempt(attempt.id, {
        status: 'published',
        errorMessage: null,
      })!;
      this.store.deleteDrafts(attempt.draftIds);
      this.store.clearReviewSummaryDraft(attempt.owner, attempt.repo, attempt.prNumber);
      return { attempt: updated };
    }

    const updated = this.store.updatePublishAttempt(attempt.id, {
      status: 'failed',
      errorMessage: 'Manually marked as failed by reviewer; drafts preserved for retry.',
    })!;
    return { attempt: updated };
  }

  private async tryReconcileAttempt(attempt: PublishAttempt): Promise<PublishAttempt | null> {
    try {
      const [diag, recentReviews] = await Promise.all([
        this.github.getDiagnostics(),
        this.github.listRecentReviews(attempt.owner, attempt.repo, attempt.prNumber),
      ]);
      const startedMs = Date.parse(attempt.createdAt) - 10_000;
      const login = diag.login?.toLowerCase();

      const match = recentReviews.find((review) => {
        const expectedState = attempt.event === 'APPROVE' ? 'APPROVED'
          : attempt.event === 'REQUEST_CHANGES' ? 'CHANGES_REQUESTED' : 'COMMENTED';
        if (review.state !== expectedState) return false;
        if (review.commitId && review.commitId !== attempt.headSha) {
          return false;
        }
        if (login && review.author.toLowerCase() !== login) {
          return false;
        }
        const submittedMs = Date.parse(review.submittedAt);
        if (!Number.isNaN(submittedMs) && submittedMs < startedMs) {
          return false;
        }
        return review.body.trim() === remoteReviewBody(attempt).trim();
      });

      if (!match) {
        return null;
      }

      return this.store.updatePublishAttempt(attempt.id, {
        status: 'published',
        remoteReviewId: match.id,
        remoteReviewUrl: match.url,
        errorMessage: null,
      });
    } catch {
      return null;
    }
  }
}
