import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { repoSegmentSchema } from '@pr-studio/contracts';
import type { ReviewStore } from '../../persistence/review-store.js';
import { RecapServiceError } from '../recaps/service.js';
import type { ManagedClones } from './managed-clones.js';
import { inspectWorkspace } from './workspace-scout.js';

export function registerWorkspaceRoutes(app: FastifyInstance, store: ReviewStore, managedClones?: ManagedClones) {
  const params = z.object({ owner: repoSegmentSchema, repo: repoSegmentSchema });
  const managedState = async (owner: string, repo: string) => ({
    enabled: store.getPreferences().managedCloneRepos.includes(`${owner}/${repo}`.toLowerCase()),
    cloned: managedClones ? await managedClones.exists(owner, repo) : false,
  });
  app.get('/api/repos/:owner/:repo/workspace', async request => {
    const { owner, repo } = params.parse(request.params);
    const input = store.getPreferences().repositoryWorkspaces[`${owner}/${repo}`.toLowerCase()];
    const linked = input ? await inspectWorkspace(input, owner, repo) : { path: null, revision: null };
    return { ...linked, managedClone: await managedState(owner, repo) };
  });
  app.put('/api/repos/:owner/:repo/workspace', async request => {
    const { owner, repo } = params.parse(request.params);
    const { path } = z.object({ path: z.string().max(1000).nullable() }).parse(request.body);
    const linked = path === null ? { path: null, revision: null } : await inspectWorkspace(path, owner, repo);
    const mappings = { ...store.getPreferences().repositoryWorkspaces };
    const key = `${owner}/${repo}`.toLowerCase();
    if (linked.path) mappings[key] = linked.path;
    else delete mappings[key];
    store.updatePreferences({ repositoryWorkspaces: mappings });
    return { ...linked, managedClone: await managedState(owner, repo) };
  });
  app.put('/api/repos/:owner/:repo/managed-clone', async request => {
    const { owner, repo } = params.parse(request.params);
    const { enabled } = z.object({ enabled: z.boolean() }).parse(request.body);
    if (!managedClones) throw new RecapServiceError('Managed clones are not available.', 400, 'CONFIG');
    const key = `${owner}/${repo}`.toLowerCase();
    const repos = store.getPreferences().managedCloneRepos.filter(slug => slug !== key);
    if (enabled) {
      try {
        await managedClones.ensure(owner, repo);
      } catch (error) {
        throw new RecapServiceError(
          `Could not clone ${owner}/${repo}: ${error instanceof Error ? error.message : 'git clone failed'}. Check git credentials for github.com.`,
          502, 'CLONE_FAILED');
      }
      repos.push(key);
    } else {
      await managedClones.remove(owner, repo);
    }
    store.updatePreferences({ managedCloneRepos: repos });
    return managedState(owner, repo);
  });
}
