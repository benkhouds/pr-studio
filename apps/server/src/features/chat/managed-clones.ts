import crypto from 'node:crypto';
import { access, mkdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { runGit } from './pr-checkouts.js';

/**
 * PR Studio-owned clones for repositories without a linked local checkout: shallow,
 * blobless and without a working tree. File contents are fetched in one batch per PR head.
 */
export class ManagedClones {
  private readonly pending = new Map<string, Promise<string>>();

  constructor(private readonly baseDir: string, private readonly remoteUrl = (owner: string, repo: string) =>
    `https://github.com/${owner}/${repo}.git`) {}

  dir(owner: string, repo: string) {
    return path.join(this.baseDir, `${owner}__${repo}`.toLowerCase().replace(/[^a-z0-9._-]+/g, '_'));
  }

  async exists(owner: string, repo: string) {
    return access(path.join(this.dir(owner, repo), '.git')).then(() => true, () => false);
  }

  ensure(owner: string, repo: string, signal?: AbortSignal): Promise<string> {
    const dir = this.dir(owner, repo);
    let pending = this.pending.get(dir);
    if (!pending) {
      pending = (async () => {
        if (await this.exists(owner, repo)) return dir;
        await mkdir(this.baseDir, { recursive: true });
        const staging = `${dir}.clone-${crypto.randomUUID()}`;
        try {
          await runGit(this.baseDir, [
            'clone', '--quiet', '--no-checkout', '--filter=blob:none', '--depth=1', '--no-tags', '--single-branch',
            this.remoteUrl(owner, repo), staging,
          ], { signal, timeoutMs: 600_000 });
          await rename(staging, dir);
        } catch (error) {
          await rm(staging, { recursive: true, force: true });
          throw error;
        }
        return dir;
      })().finally(() => this.pending.delete(dir));
      this.pending.set(dir, pending);
    }
    return pending;
  }

  async remove(owner: string, repo: string) {
    await rm(this.dir(owner, repo), { recursive: true, force: true });
  }
}

/** Downloads missing blobs of a partial clone in one request instead of one per file. */
export async function prefetchMissingBlobs(gitRoot: string, oids: string[], signal?: AbortSignal) {
  if (!oids.length) return;
  const check = await runGit(gitRoot, ['cat-file', '--batch-check=%(objectname) %(objecttype)'], {
    input: `${oids.join('\n')}\n`, signal, env: { GIT_NO_LAZY_FETCH: '1' }, timeoutMs: 120_000,
  });
  const missing = check.split('\n').flatMap(line => / missing$/.test(line) ? [line.split(' ')[0]!] : []);
  if (!missing.length) return;
  await runGit(gitRoot, [
    '-c', 'fetch.negotiationAlgorithm=noop', 'fetch', '--quiet', '--no-tags', '--no-write-fetch-head',
    '--recurse-submodules=no', '--filter=blob:none', '--stdin', 'origin',
  ], { input: `${missing.join('\n')}\n`, signal, timeoutMs: 600_000 });
}
