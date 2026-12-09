import type { FastifyInstance } from 'fastify';
import { updatePreferencesSchema } from '@pr-studio/contracts';
import type { ReviewStore } from '../../persistence/review-store.js';
import { inspectWorkspace } from '../chat/workspace-scout.js';
import { RecapServiceError } from '../recaps/service.js';

export function registerPreferencesRoutes(app: FastifyInstance, store: ReviewStore): void {
  app.get('/api/preferences', async () => {
    return store.getPreferences();
  });

  app.put('/api/preferences', async (request) => {
    const patch = updatePreferencesSchema.parse(request.body);
    if (patch.repositoryWorkspaces) {
      for (const [slug, path] of Object.entries(patch.repositoryWorkspaces)) {
        const [owner, repo] = slug.split('/');
        if (!owner || !repo || slug.split('/').length !== 2) {
          throw new RecapServiceError('Invalid workspace repository key.', 400, 'INVALID_WORKSPACE');
        }
        await inspectWorkspace(path, owner, repo);
      }
    }
    return store.updatePreferences(patch);
  });
}
