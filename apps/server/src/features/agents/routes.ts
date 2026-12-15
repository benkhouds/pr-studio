import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  createReviewAgentInputSchema,
  draftAgentWithAiInputSchema,
  launchAgentReviewsInputSchema,
  repoSegmentSchema,
  updateAgentFindingInputSchema,
  updateReviewAgentInputSchema,
} from '@pr-studio/contracts';
import type { ReviewAgentService } from './service.js';

const prParamsSchema = z.object({
  owner: repoSegmentSchema,
  repo: repoSegmentSchema,
  number: z.coerce.number().int().positive(),
});

export function registerAgentRoutes(
  app: FastifyInstance,
  agentService: ReviewAgentService,
): void {
  app.get('/api/agents', async () => {
    return { agents: agentService.listAgents() };
  });

  app.post('/api/agents', async (request, reply) => {
    const input = createReviewAgentInputSchema.parse(request.body);
    const created = agentService.createAgent(input);
    return reply.code(201).send(created);
  });

  app.patch('/api/agents/:agentId', async (request) => {
    const { agentId } = z.object({ agentId: z.string().min(1) }).parse(request.params);
    const input = updateReviewAgentInputSchema.parse(request.body);
    return agentService.updateAgent(agentId, input);
  });

  app.delete('/api/agents/:agentId', async (request, reply) => {
    const { agentId } = z.object({ agentId: z.string().min(1) }).parse(request.params);
    agentService.deleteAgent(agentId);
    return reply.code(204).send();
  });

  app.post('/api/agents/draft-with-ai', async (request) => {
    const input = draftAgentWithAiInputSchema.parse(request.body);
    const controller = new AbortController();
    const onClose = () => {
      if (!request.raw.complete) controller.abort();
    };
    request.raw.on('close', onClose);
    try {
      return await agentService.draftAgentWithAi(input, controller.signal);
    } finally {
      request.raw.off('close', onClose);
    }
  });

  app.get('/api/repos/:owner/:repo/pulls/:number/agent-runs', async (request) => {
    const { owner, repo, number } = prParamsSchema.parse(request.params);
    return { runs: agentService.listRuns(owner, repo, number) };
  });

  app.post('/api/repos/:owner/:repo/pulls/:number/agent-runs', async (request, reply) => {
    const { owner, repo, number } = prParamsSchema.parse(request.params);
    const input = launchAgentReviewsInputSchema.parse(request.body);
    const runs = await agentService.launchAgentReviews(owner, repo, number, input);
    return reply.code(201).send({ runs });
  });

  app.post('/api/agent-runs/:runId/cancel', async (request) => {
    const { runId } = z.object({ runId: z.string().min(1) }).parse(request.params);
    return agentService.cancelRun(runId);
  });

  app.delete('/api/agent-runs/:runId', async (request, reply) => {
    const { runId } = z.object({ runId: z.string().min(1) }).parse(request.params);
    const query = z
      .object({ deleteDrafts: z.string().optional() })
      .parse(request.query ?? {});
    agentService.deleteRun(runId, query.deleteDrafts === 'true');
    return reply.code(204).send();
  });

  app.patch('/api/agent-findings/:findingId', async (request) => {
    const { findingId } = z.object({ findingId: z.string().min(1) }).parse(request.params);
    const input = updateAgentFindingInputSchema.parse(request.body);
    return agentService.updateFinding(findingId, input);
  });
}
