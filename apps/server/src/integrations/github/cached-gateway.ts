import { PersistentCache, prCacheKey } from '../../persistence/cache.js';
import type { ReviewStore } from '../../persistence/review-store.js';
import type { GitHubGateway } from './types.js';

const DAY = 86_400_000;

export function cacheGitHubGateway(gateway: GitHubGateway, store: ReviewStore): GitHubGateway {
  const cache = new PersistentCache(store);
  const overrides: Partial<GitHubGateway> = {
    getPullRequestConversations: (owner, repo, number) => {
      const key = prCacheKey(owner, repo, number);
      return cache.load('conversations', key, [key], 60_000,
        () => gateway.getPullRequestConversations(owner, repo, number));
    },
    listPullRequests: (owner, repo, state) =>
      cache.load('pr-list', `${owner}/${repo}:${state ?? 'open'}`.toLowerCase(), [], 60_000,
        () => gateway.listPullRequests(owner, repo, state)),
    getFileContent: (owner, repo, path, ref, sha) => {
      if (!/^[a-f0-9]{7,40}$/i.test(ref)) return gateway.getFileContent(owner, repo, path, ref, sha);
      return cache.load('repository-file', JSON.stringify([owner.toLowerCase(), repo.toLowerCase(), path, ref]), store.getRevisionPrKeys(owner, repo, ref), 30 * DAY,
        () => gateway.getFileContent(owner, repo, path, ref, sha));
    },
    compareCommits: (owner, repo, base, head) => {
      if (![base, head].every((ref) => /^[a-f0-9]{7,40}$/i.test(ref))) return gateway.compareCommits(owner, repo, base, head);
      return cache.load('commit-comparison', JSON.stringify([owner.toLowerCase(), repo.toLowerCase(), base, head]),
        [...store.getRevisionPrKeys(owner, repo, base), ...store.getRevisionPrKeys(owner, repo, head)], 30 * DAY,
        () => gateway.compareCommits(owner, repo, base, head));
    },
    publishReview: async (owner, repo, number, payload) => {
      try {
        return await gateway.publishReview(owner, repo, number, payload);
      } finally {
        store.deleteCache('conversations', prCacheKey(owner, repo, number));
      }
    },
  };
  const getRepositoryTree = gateway.getRepositoryTree?.bind(gateway);
  if (getRepositoryTree) {
    overrides.getRepositoryTree = (owner, repo, ref) =>
      cache.load('repository-tree', JSON.stringify([owner.toLowerCase(), repo.toLowerCase(), ref]),
        store.getRevisionPrKeys(owner, repo, ref), 30 * DAY, () => getRepositoryTree(owner, repo, ref));
  }
  return new Proxy(gateway, {
    get(target, property: keyof GitHubGateway) {
      const value = overrides[property] ?? target[property];
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}
