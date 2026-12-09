import type { ReviewStore } from './review-store.js';

export function prCacheKey(owner: string, repo: string, number: number): string {
  return `${owner}/${repo}#${number}`.toLowerCase();
}

export class PersistentCache {
  private readonly pending = new Map<string, Promise<unknown>>();

  constructor(private readonly store: ReviewStore) {}

  async load<T>(
    namespace: string,
    key: string,
    prKeys: string[] | ((result: T) => string[]),
    ttlMs: number | null,
    loader: () => Promise<T>,
    refresh = false,
  ): Promise<T> {
    if (refresh) this.store.advanceCacheEpoch();
    const epoch = this.store.getCacheEpoch();
    const pendingKey = `${epoch}:${namespace}:${key}:${refresh}`;
    if (!refresh) {
      const cached = this.store.getCache<T>(namespace, key);
      if (cached !== null) {
        this.store.associateCache(namespace, key, typeof prKeys === 'function' ? prKeys(cached) : prKeys);
        return cached;
      }
    }
    const existing = this.pending.get(pendingKey);
    if (existing) return existing as Promise<T>;
    const promise = loader().then((result) => {
      this.store.setCache(namespace, key, result, typeof prKeys === 'function' ? prKeys(result) : prKeys, ttlMs, epoch);
      return result;
    });
    this.pending.set(pendingKey, promise);
    try {
      return await promise;
    } finally {
      this.pending.delete(pendingKey);
    }
  }
}
