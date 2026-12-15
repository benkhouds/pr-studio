import { spawn } from 'node:child_process';
import { mkdir, readdir, readFile, rm, statfs, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isBinaryAssetFile, matchSecretFile } from '../review/complexity-scorer.js';

const CODE_FILE = /\.(?:cs|csx|vb|fs|ts|tsx|mts|cts|js|jsx|mjs|cjs|vue|svelte|py|java|kt|kts|go|rs|swift|rb|php|scala|c|h|cc|cpp|hpp|m|sql|json|jsonc|xml|xsd|config|csproj|vbproj|fsproj|sln|props|targets|cshtml|razor|aspx|ascx|html|htm|css|scss|less|md|ya?ml|toml|ini|gradle|ps1|psm1|sh|bash|proto|graphql|gql|tf|bicep|dockerfile)$/i;
const DATA_FILE = /\.(?:json|jsonc|xml|xsd|sql)$/i;
const SKIPPED_DIR = /(?:^|\/)(?:node_modules|bower_components|dist|bin|obj|\.nuget|vendor|\.git|\.worktrees)\//i;
const MAX_CODE_FILE_BYTES = 10_000_000;
const MAX_DATA_FILE_BYTES = 1_000_000;
const FULL_REBUILD_CHANGES = 6_000;
const CHECKOUT_FORMAT_VERSION = 2;
const GIT_SAFE = [
  '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null',
  '-c', 'filter.lfs.smudge=', '-c', 'filter.lfs.process=', '-c', 'filter.lfs.required=false',
];

export class PrCheckoutUnavailableError extends Error {}

export const isCheckoutFile = (file: string, size?: number) => {
  const maxBytes = DATA_FILE.test(file) ? MAX_DATA_FILE_BYTES : MAX_CODE_FILE_BYTES;
  return (CODE_FILE.test(file) || /(?:^|\/)Dockerfile$/i.test(file)) && !SKIPPED_DIR.test(file) && !/\.min\.(?:js|css)$/i.test(file)
    && !matchSecretFile(file) && !isBinaryAssetFile(file) && (size === undefined || size <= maxBytes);
};

export function runGit(root: string, args: string[], opts: {
  env?: NodeJS.ProcessEnv; input?: string; signal?: AbortSignal; timeoutMs?: number;
} = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn('git', ['--no-pager', ...GIT_SAFE, '-C', root, ...args], {
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...opts.env }, signal: opts.signal, stdio: ['pipe', 'pipe', 'pipe'],
    });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    const timer = setTimeout(() => child.kill('SIGTERM'), opts.timeoutMs ?? 60_000);
    child.stdout.on('data', chunk => out.push(chunk));
    child.stderr.on('data', chunk => err.push(chunk));
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('close', code => {
      clearTimeout(timer);
      if (code === 0) resolve(Buffer.concat(out).toString('utf8'));
      else reject(new Error(`git ${args[0]} failed: ${Buffer.concat(err).toString('utf8').trim().slice(0, 300) || `exit ${code}`}`));
    });
    child.stdin.end(opts.input ?? '');
  });
}

const hasCommit = (root: string, sha: string, signal?: AbortSignal) =>
  runGit(root, ['cat-file', '-e', `${sha}^{commit}`], { signal }).then(() => true, () => false);

/**
 * Makes sure the PR head commit is available in `root`, fetching it into a hidden ref
 * (refs/pr-studio/pull/N) when missing. Never touches branches, the index or the working tree.
 */
export async function ensurePrHeadCommit(root: string, prNumber: number, headSha: string, opts: {
  signal?: AbortSignal; shallow?: boolean;
} = {}): Promise<boolean> {
  const ref = `refs/pr-studio/pull/${prNumber}`;
  if (!(await hasCommit(root, headSha, opts.signal))) {
    await runGit(root, [
      'fetch', '--no-tags', '--no-write-fetch-head', '--recurse-submodules=no',
      ...(opts.shallow ? ['--depth=1', '--filter=blob:none'] : []),
      'origin', `+refs/pull/${prNumber}/head:${ref}`,
    ], { signal: opts.signal, timeoutMs: 240_000 }).catch(() => undefined);
    if (!(await hasCommit(root, headSha, opts.signal))) return false;
  }
  // Keeps the reviewed commit reachable so `git gc` does not drop it.
  await runGit(root, ['update-ref', ref, headSha], { signal: opts.signal }).catch(() => undefined);
  return true;
}

interface Slot {
  id: number;
  dir: string;
  indexFile: string;
  metaFile: string;
  headSha: string | null;
  prNumber: number | null;
  busy: boolean;
  lastUsed: number;
}

interface RepoSlots {
  slots: Slot[];
  waiters: Array<() => void>;
  loaded?: Promise<void>;
}

export interface PrCheckoutLease {
  path: string;
  headSha: string;
  release: () => void;
}

export interface PrCheckoutPoolOptions {
  maxSlotsPerRepo?: number;
  headroomBytes?: number;
  freeBytes?: (dir: string) => Promise<number>;
}

/**
 * Code-only, read-only checkouts of PR heads owned by PR Studio. Files are written with a
 * private index (read-tree + checkout-index), so the user's repository config, index,
 * worktree list and working tree are never modified.
 */
export class PrCheckoutPool {
  private readonly repos = new Map<string, RepoSlots>();
  private readonly maxSlots: number;
  private readonly headroomBytes: number;
  private readonly freeBytes: (dir: string) => Promise<number>;

  constructor(private readonly baseDir: string, opts: PrCheckoutPoolOptions = {}) {
    this.maxSlots = opts.maxSlotsPerRepo ?? 2;
    this.headroomBytes = opts.headroomBytes ?? 400 * 1024 * 1024;
    this.freeBytes = opts.freeBytes ?? (async dir => {
      const stats = await statfs(dir);
      return Number(stats.bavail) * Number(stats.bsize);
    });
  }

  /** Returns the head SHA currently prepared in any slot of this repository. */
  async preparedHeads(repoKey: string): Promise<string[]> {
    const repo = await this.repo(repoKey);
    return repo.slots.flatMap(slot => slot.headSha ? [slot.headSha] : []);
  }

  async lease(input: {
    repoKey: string; gitRoot: string; prNumber: number; headSha: string; signal?: AbortSignal;
    /** Called with blob ids about to be written, so partial clones can download them in one batch. */
    prefetch?: (oids: string[]) => Promise<void>;
  }): Promise<PrCheckoutLease> {
    const repo = await this.repo(input.repoKey);
    for (;;) {
      input.signal?.throwIfAborted();
      const slot = this.pick(repo, input.repoKey, input.prNumber, input.headSha);
      if (slot) {
        slot.busy = true;
        slot.lastUsed = Date.now();
        slot.prNumber = input.prNumber;
        let released = false;
        const release = () => {
          if (released) return;
          released = true;
          slot.busy = false;
          repo.waiters.shift()?.();
        };
        try {
          if (slot.headSha !== input.headSha) await this.populate(slot, input.gitRoot, input.headSha, input.signal, input.prefetch);
        } catch (error) {
          release();
          throw error instanceof PrCheckoutUnavailableError ? error : new PrCheckoutUnavailableError(
            error instanceof Error ? error.message : 'Could not prepare the PR checkout.');
        }
        return { path: slot.dir, headSha: input.headSha, release };
      }
      await new Promise<void>((resolve, reject) => {
        const onAbort = () => reject(input.signal?.reason ?? new Error('Aborted'));
        input.signal?.addEventListener('abort', onAbort, { once: true });
        repo.waiters.push(() => {
          input.signal?.removeEventListener('abort', onAbort);
          resolve();
        });
      });
    }
  }

  private pick(repo: RepoSlots, repoKey: string, prNumber: number, headSha: string): Slot | undefined {
    const idle = repo.slots.filter(slot => !slot.busy);
    const ready = idle.find(slot => slot.headSha === headSha) ?? idle.find(slot => slot.prNumber === prNumber);
    if (ready) return ready;
    if (repo.slots.length < this.maxSlots) {
      const id = repo.slots.reduce((max, slot) => Math.max(max, slot.id), -1) + 1;
      const root = this.repoDir(repoKey);
      const slot: Slot = {
        id, dir: path.join(root, `slot-${id}`), indexFile: path.join(root, `slot-${id}.index`),
        metaFile: path.join(root, `slot-${id}.json`), headSha: null, prNumber: null, busy: false, lastUsed: 0,
      };
      repo.slots.push(slot);
      return slot;
    }
    return idle.sort((a, b) => a.lastUsed - b.lastUsed)[0];
  }

  private repoDir(repoKey: string) {
    return path.join(this.baseDir, repoKey.toLowerCase().replace(/[^a-z0-9._-]+/g, '__'));
  }

  private async repo(repoKey: string): Promise<RepoSlots> {
    const key = repoKey.toLowerCase();
    let repo = this.repos.get(key);
    if (!repo) {
      repo = { slots: [], waiters: [] };
      this.repos.set(key, repo);
      const state = repo;
      repo.loaded = (async () => {
        const root = this.repoDir(key);
        const names = await readdir(root).catch(() => [] as string[]);
        for (const name of names) {
          const id = Number(/^slot-(\d+)\.json$/.exec(name)?.[1]);
          if (!Number.isInteger(id) || id >= this.maxSlots) continue;
          const meta = JSON.parse(await readFile(path.join(root, name), 'utf8').catch(() => '{}')) as { headSha?: string; prNumber?: number; version?: number };
          if (!meta.headSha || state.slots.some(slot => slot.id === id)) continue;
          state.slots.push({
            id, dir: path.join(root, `slot-${id}`), indexFile: path.join(root, `slot-${id}.index`),
            metaFile: path.join(root, name), headSha: meta.version === CHECKOUT_FORMAT_VERSION ? meta.headSha : null,
            prNumber: meta.prNumber ?? null, busy: false, lastUsed: 0,
          });
        }
      })();
    }
    await repo.loaded;
    return repo;
  }

  private async populate(
    slot: Slot, gitRoot: string, headSha: string, signal?: AbortSignal, prefetch?: (oids: string[]) => Promise<void>,
  ) {
    const env = { GIT_INDEX_FILE: slot.indexFile };
    const previous = slot.headSha;
    slot.headSha = null;
    await rm(slot.metaFile, { force: true });
    try {
      let changed: Array<{ status: string; oid: string; file: string }> | null = null;
      if (previous) {
        const raw = await runGit(gitRoot, ['diff-tree', '-r', '-z', '--no-renames', '--no-commit-id', previous, headSha], {
          signal, timeoutMs: 120_000,
        }).catch(() => null);
        if (raw !== null) {
          const parts = raw.split('\0').filter(Boolean);
          changed = [];
          for (let i = 0; i + 1 < parts.length; i += 2) {
            const [, , , oid, status] = parts[i]!.split(' ');
            changed.push({ status: status ?? 'M', oid: oid ?? '', file: parts[i + 1]! });
          }
          if (changed.length > FULL_REBUILD_CHANGES) changed = null;
        }
      }
      await mkdir(path.dirname(slot.dir), { recursive: true });
      if (changed) {
        if ((await this.freeBytes(path.dirname(slot.dir))) < this.headroomBytes) {
          throw new PrCheckoutUnavailableError('Not enough free disk space to update the PR checkout.');
        }
        await runGit(gitRoot, ['read-tree', headSha], { env, signal, timeoutMs: 120_000 });
        const write: string[] = [];
        const oids: string[] = [];
        for (const { status, oid, file } of changed) {
          const target = path.resolve(slot.dir, file);
          if (!target.startsWith(`${slot.dir}${path.sep}`)) continue;
          await rm(target, { force: true });
          if (status !== 'D' && isCheckoutFile(file)) {
            write.push(file);
            oids.push(oid);
          }
        }
        if (write.length) {
          await prefetch?.(oids);
          await runGit(gitRoot, ['checkout-index', '-f', '-z', '--stdin', `--prefix=${slot.dir}/`], {
            env, input: `${write.join('\0')}\0`, signal, timeoutMs: 300_000,
          });
        }
      } else {
        const listing = await runGit(gitRoot, ['ls-tree', '-r', '-l', '-z', headSha], { signal, timeoutMs: 120_000 });
        const files: string[] = [];
        const oids: string[] = [];
        let bytes = 0;
        for (const entry of listing.split('\0')) {
          const match = /^\d+ blob ([0-9a-f]+)\s+(\d+)\t(.+)$/s.exec(entry);
          if (!match || !isCheckoutFile(match[3]!, Number(match[2]))) continue;
          oids.push(match[1]!);
          files.push(match[3]!);
          bytes += Number(match[2]);
        }
        if (!files.length) throw new PrCheckoutUnavailableError('The PR head has no code files to check out.');
        await rm(slot.dir, { recursive: true, force: true });
        if ((await this.freeBytes(path.dirname(slot.dir))) < bytes + this.headroomBytes) {
          throw new PrCheckoutUnavailableError(`Not enough free disk space for a PR checkout (needs about ${Math.ceil(bytes / 1048576)} MB plus headroom).`);
        }
        await mkdir(slot.dir, { recursive: true });
        await prefetch?.(oids);
        await runGit(gitRoot, ['read-tree', headSha], { env, signal, timeoutMs: 120_000 });
        await runGit(gitRoot, ['checkout-index', '-f', '-z', '--stdin', `--prefix=${slot.dir}/`], {
          env, input: `${files.join('\0')}\0`, signal, timeoutMs: 600_000,
        });
      }
      await writeFile(slot.metaFile, JSON.stringify({ version: CHECKOUT_FORMAT_VERSION, headSha, prNumber: slot.prNumber, gitRoot, updatedAt: new Date().toISOString() }));
      slot.headSha = headSha;
    } catch (error) {
      await rm(slot.dir, { recursive: true, force: true });
      await rm(slot.indexFile, { force: true });
      throw error;
    }
  }
}
