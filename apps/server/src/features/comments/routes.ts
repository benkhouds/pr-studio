import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  createDraftInputSchema,
  publishReviewInputSchema,
  repoSegmentSchema,
  resolveAmbiguousAttemptInputSchema,
  updateDraftInputSchema,
  upsertReviewSummarySchema,
} from '@pr-studio/contracts';
import type { CommentService } from './service.js';

const prParamsSchema = z.object({
  owner: repoSegmentSchema,
  repo: repoSegmentSchema,
  number: z.coerce.number().int().positive(),
});

export function registerCommentRoutes(
  app: FastifyInstance,
  commentService: CommentService,
): void {
  app.get('/api/repos/:owner/:repo/pulls/:number/conversations', async (request) => {
    const { owner, repo, number } = prParamsSchema.parse(request.params);
    return commentService.getConversations(owner, repo, number);
  });

  app.get('/api/repos/:owner/:repo/pulls/:number/drafts', async (request) => {
    const { owner, repo, number } = prParamsSchema.parse(request.params);
    return {
      drafts: commentService.listDrafts(owner, repo, number),
      summaryDraft: commentService.getReviewSummaryDraft(owner, repo, number),
      publishAttempts: commentService.listPublishAttempts(owner, repo, number),
    };
  });

  app.post('/api/repos/:owner/:repo/pulls/:number/drafts', async (request, reply) => {
    const { owner, repo, number } = prParamsSchema.parse(request.params);
    const input = createDraftInputSchema.parse(request.body);
    const created = commentService.createDraft(owner, repo, number, input);
    return reply.code(201).send(created);
  });

  app.patch('/api/drafts/:draftId', async (request) => {
    const { draftId } = z.object({ draftId: z.string().min(1) }).parse(request.params);
    const input = updateDraftInputSchema.parse(request.body);
    return commentService.updateDraft(draftId, input);
  });

  app.delete('/api/drafts/:draftId', async (request, reply) => {
    const { draftId } = z.object({ draftId: z.string().min(1) }).parse(request.params);
    commentService.deleteDraft(draftId);
    return reply.code(204).send();
  });

  app.put('/api/repos/:owner/:repo/pulls/:number/review-summary-draft', async (request) => {
    const { owner, repo, number } = prParamsSchema.parse(request.params);
    const input = upsertReviewSummarySchema.parse(request.body);
    return commentService.upsertReviewSummaryDraft(
      owner,
      repo,
      number,
      input.snapshotId,
      input.headSha,
      input.body,
    );
  });

  app.post('/api/repos/:owner/:repo/pulls/:number/publish-review', async (request) => {
    const { owner, repo, number } = prParamsSchema.parse(request.params);
    const input = publishReviewInputSchema.parse(request.body);
    return commentService.publishReview(owner, repo, number, input);
  });

  app.post('/api/publish-attempts/:attemptId/resolve', async (request) => {
    const { attemptId } = z.object({ attemptId: z.string().min(1) }).parse(request.params);
    const input = resolveAmbiguousAttemptInputSchema.parse(request.body);
    return commentService.resolveAmbiguousAttempt(attemptId, input);
  });
}
