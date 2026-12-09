import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import { purgeCacheInputSchema } from '@pr-studio/contracts';
import type { ReviewStore } from '../../persistence/review-store.js';
import { buildUsageOverview } from './report.js';

export function registerUsageRoutes(app: FastifyInstance, store: ReviewStore): void {
  app.get('/api/usage', async (request) => {
    const { month } = z.object({
      month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).default(new Date().toISOString().slice(0, 7)),
    }).parse(request.query);
    const start = `${month}-01T00:00:00.000Z`;
    const end = new Date(start);
    end.setUTCMonth(end.getUTCMonth() + 1);
    return buildUsageOverview(month, store.listAiUsage(start, end.toISOString()));
  });
  app.get('/api/cache', async () => store.getCacheOverview());
  app.post('/api/cache/purge', async (request) => {
    const input = purgeCacheInputSchema.parse(request.body);
    store.purgeCache(input);
    return { status: 'purged', preserved: ['drafts', 'recaps', 'chats', 'manual specs', 'usage history'] };
  });
}
