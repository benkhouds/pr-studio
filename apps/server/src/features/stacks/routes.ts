import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { createStackInputSchema, repoSegmentSchema, updateStackInputSchema } from '@pr-studio/contracts';
import type { StackService } from './service.js';

export function registerStackRoutes(app: FastifyInstance, stackService: StackService): void {
  const prParams = z.object({
    owner: repoSegmentSchema,
    repo: repoSegmentSchema,
    number: z.coerce.number().int().positive(),
  });
  app.get('/api/repos/:owner/:repo/pulls/:number/stack', async (request) => {
    const { owner, repo, number } = prParams.parse(request.params);
    const query = z.object({ refresh: z.string().optional() }).parse(request.query);
    return stackService.discoverStack(owner, repo, number, query.refresh === 'true');
  });
  app.post('/api/repos/:owner/:repo/pulls/:number/stack/recap-scope', async (request, reply) => {
    const { owner, repo, number } = prParams.parse(request.params);
    return reply.code(201).send(await stackService.prepareDiscoveredStack(owner, repo, number));
  });

  app.get('/api/stacks', async () => {
    return stackService.listStacks();
  });

  app.post('/api/stacks', async (request, reply) => {
    const input = createStackInputSchema.parse(request.body);
    const created = stackService.createStack(input);
    return reply.code(201).send(created);
  });

  app.patch('/api/stacks/:stackId', async (request, reply) => {
    const { stackId } = z.object({ stackId: z.string().min(1) }).parse(request.params);
    const input = updateStackInputSchema.parse(request.body);
    const updated = stackService.updateStack(stackId, input);
    if (!updated) {
      return reply.code(404).send({ error: 'Stack not found.', code: 'NOT_FOUND' });
    }
    return updated;
  });

  app.delete('/api/stacks/:stackId', async (request, reply) => {
    const { stackId } = z.object({ stackId: z.string().min(1) }).parse(request.params);
    const deleted = stackService.deleteStack(stackId);
    if (!deleted) {
      return reply.code(404).send({ error: 'Stack not found.', code: 'NOT_FOUND' });
    }
    return reply.code(204).send();
  });

  app.get('/api/stacks/:stackId/analysis', async (request, reply) => {
    const { stackId } = z.object({ stackId: z.string().min(1) }).parse(request.params);
    const query = z
      .object({ refresh: z.enum(['true', '1', 'false', '0']).optional() })
      .parse(request.query);
    if (!stackService.getStack(stackId)) {
      return reply.code(404).send({ error: 'Stack not found.', code: 'NOT_FOUND' });
    }
    const { analysis } = await stackService.analyzeStack(stackId, {
      forceRefresh: query.refresh === 'true' || query.refresh === '1',
    });
    return analysis;
  });
}
