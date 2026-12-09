import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  createChatThreadInputSchema,
  proposeChatReviewCommentsInputSchema,
  repoSegmentSchema,
  sendChatMessageInputSchema,
  updateChatThreadInputSchema,
} from '@pr-studio/contracts';
import type { ChatService } from './service.js';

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

export function registerChatRoutes(app: FastifyInstance, chatService: ChatService): void {
  app.get('/api/repos/:owner/:repo/pulls/:number/chat/threads', async (request) => {
    const { owner, repo, number } = prParamsSchema.parse(request.params);
    return chatService.listThreads('pr', `${owner}/${repo}#${number}`);
  });

  app.post('/api/repos/:owner/:repo/pulls/:number/chat/threads', async (request, reply) => {
    const { owner, repo, number } = prParamsSchema.parse(request.params);
    const input = createChatThreadInputSchema.parse(request.body ?? {});
    const created = chatService.createThread('pr', `${owner}/${repo}#${number}`, input);
    return reply.code(201).send(created);
  });

  app.patch('/api/chat/threads/:threadId', async (request) => {
    const { threadId } = z.object({ threadId: z.string().min(1) }).parse(request.params);
    const input = updateChatThreadInputSchema.parse(request.body);
    return chatService.updateThread(threadId, input);
  });

  app.delete('/api/chat/threads/:threadId', async (request, reply) => {
    const { threadId } = z.object({ threadId: z.string().min(1) }).parse(request.params);
    chatService.deleteThread(threadId);
    return reply.code(204).send();
  });

  app.get('/api/chat/threads/:threadId/messages', async (request) => {
    const { threadId } = z.object({ threadId: z.string().min(1) }).parse(request.params);
    return chatService.listMessages(threadId);
  });

  app.get('/api/repos/:owner/:repo/pulls/:number/chat/workspace-file', async (request, reply) => {
    const { owner, repo, number } = prParamsSchema.parse(request.params);
    const query = z.object({
      revision: z.string().min(7).max(64),
      path: z.string().min(1).max(1000),
    }).parse(request.query);
    const content = await chatService.readWorkspaceFile(
      owner,
      repo,
      number,
      query.revision,
      query.path,
    );
    if (content === null) return reply.code(404).send({ error: 'Workspace file not found.', code: 'NOT_FOUND' });
    return {
      snapshotId: '',
      path: query.path,
      previousPath: null,
      status: 'unchanged',
      baseKind: 'text',
      headKind: 'text',
      baseContent: content,
      headContent: content,
      baseSize: Buffer.byteLength(content),
      headSize: Buffer.byteLength(content),
      lineEnding: content.includes('\r\n') ? 'CRLF' : 'LF',
      languageHint: '',
      patch: null,
      reviewableLines: { left: [], right: [], hunks: [] },
    };
  });

  app.post(
    '/api/repos/:owner/:repo/pulls/:number/chat/threads/:threadId/messages',
    async (request, reply) => {
      const { owner, repo, number, threadId } = prParamsSchema
        .extend({ threadId: z.string().min(1) })
        .parse(request.params);
      const input = sendChatMessageInputSchema.parse(request.body);
      const { signal, cleanup } = createClientDisconnectController(reply.raw);
      try {
        const result = await chatService.sendPrMessage(
          owner,
          repo,
          number,
          threadId,
          input,
          signal,
        );
        return reply.code(201).send(result);
      } finally {
        cleanup();
      }
    },
  );

  app.post(
    '/api/repos/:owner/:repo/pulls/:number/chat/threads/:threadId/review-comments',
    async (request, reply) => {
      const { owner, repo, number, threadId } = prParamsSchema
        .extend({ threadId: z.string().min(1) })
        .parse(request.params);
      const input = proposeChatReviewCommentsInputSchema.parse(request.body);
      const { signal, cleanup } = createClientDisconnectController(reply.raw);
      try {
        return await chatService.proposeReviewComments(owner, repo, number, threadId, input, signal);
      } finally {
        cleanup();
      }
    },
  );
}
