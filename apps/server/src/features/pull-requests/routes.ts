import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  parseGitHubPrUrl,
  prAuthorListSchema,
  prInboxStateSchema,
  repoSegmentSchema,
  toggleViewedInputSchema,
} from '@pr-studio/contracts';
import type { PullRequestService } from './service.js';

const repoParamsSchema = z.object({
  owner: repoSegmentSchema,
  repo: repoSegmentSchema,
});

const prParamsSchema = repoParamsSchema.extend({
  number: z.coerce.number().int().positive(),
});

export function registerPullRequestRoutes(
  app: FastifyInstance,
  prService: PullRequestService,
): void {
  app.post('/api/pull-requests/parse-url', async (request, reply) => {
    const body = z.object({ input: z.string().min(1) }).parse(request.body);
    const parsed = parseGitHubPrUrl(body.input);
    if ('error' in parsed) {
      return reply.code(400).send({ error: parsed.error, code: 'INVALID_PR_URL' });
    }
    return parsed;
  });

  app.get('/api/pull-requests/search', async (request) => {
    const query = z
      .object({
        preset: z
          .enum(['repo', 'review_requested', 'team_review', 'authored', 'custom'])
          .optional(),
        repo: z.string().max(160).optional(),
        owner: z.string().max(80).optional(),
        author: z.string().max(80).optional(),
        authors: z.string().transform((value) => value.split(',')).pipe(prAuthorListSchema).optional(),
        team: z.string().max(120).optional(),
        state: prInboxStateSchema.default('open'),
        text: z.string().max(200).optional(),
        limit: z.coerce.number().int().min(1).max(50).optional(),
      })
      .parse(request.query);
    return prService.searchPullRequests(query);
  });

  app.get('/api/repos/:owner/:repo/pulls', async (request) => {
    const { owner, repo } = repoParamsSchema.parse(request.params);
    const query = z
      .object({ state: z.enum(['open', 'closed', 'all']).default('open') })
      .parse(request.query);
    return prService.listPullRequests(owner, repo, query.state);
  });

  app.get('/api/repos/:owner/:repo/pulls/:number/snapshot', async (request) => {
    const { owner, repo, number } = prParamsSchema.parse(request.params);
    const query = z
      .object({
        refresh: z
          .union([z.literal('true'), z.literal('1'), z.literal('false'), z.literal('0')])
          .optional(),
        snapshotId: z.string().optional(),
      })
      .parse(request.query);

    let snapshot;
    if (query.snapshotId && query.refresh !== 'true' && query.refresh !== '1') {
      const exact = prService.getSnapshotById(query.snapshotId, false);
      if (exact) {
        snapshot = exact;
      }
    }

    snapshot ??= await prService.loadPullRequestSnapshot(owner, repo, number, {
        forceRefresh: query.refresh === 'true' || query.refresh === '1',
        includePatches: false,
      });
      return snapshot;
  });

  app.get('/api/repos/:owner/:repo/pulls/:number/file-content', async (request) => {
    const { owner, repo, number } = prParamsSchema.parse(request.params);
    const query = z
      .object({
        snapshotId: z.string().min(1),
        path: z.string().min(1),
      })
      .parse(request.query);

    return prService.getFileContent(owner, repo, number, query.snapshotId, query.path);
  });

  app.put('/api/repos/:owner/:repo/pulls/:number/viewed', async (request) => {
    const { owner, repo, number } = prParamsSchema.parse(request.params);
    const body = toggleViewedInputSchema.parse(request.body);
    return prService.toggleFileViewed(owner, repo, number, body);
  });

  app.put('/api/repos/:owner/:repo/pulls/:number/viewed/batch', async (request) => {
    const { owner, repo, number } = prParamsSchema.parse(request.params);
    const body = z.array(toggleViewedInputSchema).min(1).max(3000).parse(request.body);
    return prService.toggleFilesViewed(owner, repo, number, body);
  });
}
