import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  generateGuidedReviewInputSchema,
  repoSegmentSchema,
  updateGuidedStopStateInputSchema,
} from '@pr-studio/contracts';
import type { GuidedReviewService } from './service.js';

const prParamsSchema = z.object({
  owner: repoSegmentSchema,
  repo: repoSegmentSchema,
  number: z.coerce.number().int().positive(),
});

export function registerGuidedReviewRoutes(
  app: FastifyInstance,
  guidedReviewService: GuidedReviewService,
): void {
  app.get(
    '/api/repos/:owner/:repo/pulls/:number/guided-review/preview',
    async (request) => {
      const { owner, repo, number } = prParamsSchema.parse(request.params);
      const query = z.object({ snapshotId: z.string().optional() }).parse(request.query);
      return guidedReviewService.previewPrGuidedReview(owner, repo, number, query.snapshotId);
    },
  );

  app.get(
    '/api/repos/:owner/:repo/pulls/:number/guided-review/generation-status',
    async (request) => {
      const { owner, repo, number } = prParamsSchema.parse(request.params);
      return guidedReviewService.getGenerationStatus('pr', `${owner}/${repo}#${number}`);
    },
  );

  app.get(
    '/api/repos/:owner/:repo/pulls/:number/guided-review',
    async (request) => {
      const { owner, repo, number } = prParamsSchema.parse(request.params);
      const query = z.object({ snapshotId: z.string().optional() }).parse(request.query);
      return guidedReviewService.getLatestPrGuidedReview(owner, repo, number, query.snapshotId);
    },
  );

  app.post(
    '/api/repos/:owner/:repo/pulls/:number/guided-review/generate',
    async (request, reply) => {
      const { owner, repo, number } = prParamsSchema.parse(request.params);
      const input = generateGuidedReviewInputSchema.parse(request.body ?? {});
      const session = await guidedReviewService.generatePrGuidedReview(
        owner,
        repo,
        number,
        input,
      );
      return reply.code(201).send(session);
    },
  );

  app.post(
    '/api/repos/:owner/:repo/pulls/:number/guided-review/cancel',
    async (request, reply) => {
      const { owner, repo, number } = prParamsSchema.parse(request.params);
      const cancelled = guidedReviewService.cancelGeneration('pr', `${owner}/${repo}#${number}`);
      if (!cancelled) {
        return reply
          .code(404)
          .send({ error: 'No guided review generation is in progress.', code: 'NOT_FOUND' });
      }
      return reply.code(202).send({ status: 'cancelling' });
    },
  );

  app.patch('/api/guided-reviews/:reviewId/state', async (request) => {
    const { reviewId } = z.object({ reviewId: z.string().min(1) }).parse(request.params);
    const patch = updateGuidedStopStateInputSchema.parse(request.body ?? {});
    return guidedReviewService.updateReviewState(reviewId, patch);
  });
}
