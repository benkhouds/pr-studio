import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  explainSelectionInputSchema,
  generatePrRecapInputSchema,
  generateStackRecapInputSchema,
  repoSegmentSchema,
  saveRecapEditsInputSchema,
  upsertManualSpecInputSchema,
} from '@pr-studio/contracts';
import type { RecapService } from './service.js';

const prParamsSchema = z.object({
  owner: repoSegmentSchema,
  repo: repoSegmentSchema,
  number: z.coerce.number().int().positive(),
});

function createClientDisconnectController(replyRaw: NodeJS.WritableStream & { writableEnded?: boolean }): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  const controller = new AbortController();
  const onClose = () => {
    if (!replyRaw.writableEnded) {
      controller.abort();
    }
  };
  replyRaw.on('close', onClose);
  return {
    signal: controller.signal,
    cleanup: () => replyRaw.off('close', onClose),
  };
}

export function registerRecapRoutes(app: FastifyInstance, recapService: RecapService): void {
  app.get('/api/repos/:owner/:repo/pulls/:number/recaps/generation-status', async (request) => {
    const { owner, repo, number } = prParamsSchema.parse(request.params);
    return recapService.getGenerationStatus('pr', `${owner}/${repo}#${number}`);
  });
  app.post('/api/repos/:owner/:repo/pulls/:number/recaps/cancel', async (request, reply) => {
    const { owner, repo, number } = prParamsSchema.parse(request.params);
    if (!recapService.cancelGeneration('pr', `${owner}/${repo}#${number}`)) {
      return reply.code(404).send({ error: 'No recap generation is in progress.', code: 'NOT_FOUND' });
    }
    return reply.code(202).send({ status: 'cancelling' });
  });

  app.get('/api/repos/:owner/:repo/pulls/:number/recap/preview', async (request) => {
    const { owner, repo, number } = prParamsSchema.parse(request.params);
    const query = z.object({ snapshotId: z.string().optional() }).parse(request.query);
    return recapService.previewPrContext(owner, repo, number, query.snapshotId);
  });

  app.get('/api/repos/:owner/:repo/pulls/:number/complexity', async (request) => {
    const { owner, repo, number } = prParamsSchema.parse(request.params);
    const query = z.object({ snapshotId: z.string().optional() }).parse(request.query);
    return recapService.getPrComplexity(owner, repo, number, query.snapshotId);
  });

  app.get('/api/repos/:owner/:repo/pulls/:number/usage', async (request) => {
    const { owner, repo, number } = prParamsSchema.parse(request.params);
    const scopeKey = `${owner}/${repo}#${number}`;
    return recapService.getUsageSummary('pr', scopeKey);
  });

  app.get('/api/repos/:owner/:repo/pulls/:number/specs', async (request) => {
    const { owner, repo, number } = prParamsSchema.parse(request.params);
    const query = z
      .object({ snapshotId: z.string().optional(), refresh: z.string().optional() })
      .parse(request.query);
    return recapService.getLinkedSpecs(
      owner,
      repo,
      number,
      query.snapshotId,
      query.refresh === 'true' || query.refresh === '1',
    );
  });

  app.post('/api/repos/:owner/:repo/pulls/:number/specs', async (request, reply) => {
    const { owner, repo, number } = prParamsSchema.parse(request.params);
    const input = upsertManualSpecInputSchema.parse(request.body);
    const saved = recapService.upsertManualSpec(owner, repo, number, input);
    return reply.code(201).send(saved);
  });

  app.delete('/api/specs/:specId', async (request, reply) => {
    const { specId } = z.object({ specId: z.string().min(1) }).parse(request.params);
    recapService.deleteLinkedSpec(specId);
    return reply.code(204).send();
  });

  app.get('/api/repos/:owner/:repo/pulls/:number/context-pack', async (request) => {
    const { owner, repo, number } = prParamsSchema.parse(request.params);
    const scopeKey = `${owner}/${repo}#${number}`;
    return recapService.getContextPackSummary('pr', scopeKey);
  });

  app.get('/api/repos/:owner/:repo/pulls/:number/recaps', async (request) => {
    const { owner, repo, number } = prParamsSchema.parse(request.params);
    const query = z.object({ snapshotId: z.string().optional() }).parse(request.query);
    return recapService.listPrRecaps(owner, repo, number, query.snapshotId);
  });

  app.post('/api/repos/:owner/:repo/pulls/:number/recaps/generate', async (request, reply) => {
    const { owner, repo, number } = prParamsSchema.parse(request.params);
    const input = generatePrRecapInputSchema.parse(request.body);
    const record = await recapService.generatePrRecap(owner, repo, number, input);
    return reply.code(201).send(record);
  });

  app.post('/api/repos/:owner/:repo/pulls/:number/explain-selection', async (request, reply) => {
    const { owner, repo, number } = prParamsSchema.parse(request.params);
    const input = explainSelectionInputSchema.parse(request.body);
    const { signal, cleanup } = createClientDisconnectController(reply.raw);
    try {
      const explanation = await recapService.explainSelection(owner, repo, number, input, signal);
      return reply.code(200).send(explanation);
    } finally {
      cleanup();
    }
  });

  app.get('/api/stacks/:stackId/recap/preview', async (request) => {
    const { stackId } = z.object({ stackId: z.string().min(1) }).parse(request.params);
    return recapService.previewStackContext(stackId);
  });

  app.get('/api/stacks/:stackId/complexity', async (request) => {
    const { stackId } = z.object({ stackId: z.string().min(1) }).parse(request.params);
    return recapService.getStackComplexity(stackId);
  });

  app.get('/api/stacks/:stackId/usage', async (request) => {
    const { stackId } = z.object({ stackId: z.string().min(1) }).parse(request.params);
    return recapService.getUsageSummary('stack', stackId);
  });

  app.get('/api/stacks/:stackId/recaps', async (request) => {
    const { stackId } = z.object({ stackId: z.string().min(1) }).parse(request.params);
    return recapService.listStackRecaps(stackId);
  });

  app.get('/api/stacks/:stackId/recaps/generation-status', async (request) => {
    const { stackId } = z.object({ stackId: z.string().min(1) }).parse(request.params);
    return recapService.getGenerationStatus('stack', stackId);
  });
  app.post('/api/stacks/:stackId/recaps/cancel', async (request, reply) => {
    const { stackId } = z.object({ stackId: z.string().min(1) }).parse(request.params);
    if (!recapService.cancelGeneration('stack', stackId)) {
      return reply.code(404).send({ error: 'No recap generation is in progress.', code: 'NOT_FOUND' });
    }
    return reply.code(202).send({ status: 'cancelling' });
  });

  app.post('/api/stacks/:stackId/recaps/generate', async (request, reply) => {
    const { stackId } = z.object({ stackId: z.string().min(1) }).parse(request.params);
    const input = generateStackRecapInputSchema.parse(request.body);
    const record = await recapService.generateStackRecap(stackId, input);
    return reply.code(201).send(record);
  });

  app.put('/api/recaps/:recapId/edits', async (request) => {
    const { recapId } = z.object({ recapId: z.string().min(1) }).parse(request.params);
    const input = saveRecapEditsInputSchema.parse(request.body);
    return recapService.saveRecapEdits(recapId, input.editedDocument);
  });
}
