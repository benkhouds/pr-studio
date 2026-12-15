import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ManagedClones, prefetchMissingBlobs } from './managed-clones.js';
import { ensurePrHeadCommit, PrCheckoutPool, PrCheckoutUnavailableError } from './pr-checkouts.js';

let tmp: string;
const git = (root: string, ...args: string[]) => execFileSync('git', [
  '-C', root, '-c', 'core.hooksPath=/dev/null', '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args,
], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const write = (root: string, file: string, content: string | Buffer) => {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), content);
};
const files = (dir: string): string[] => fs.readdirSync(dir, { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile()).map(entry => path.relative(dir, path.join(entry.parentPath, entry.name))).sort();

beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-checkouts-')); });
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe('PR checkouts', () => {
  it('checks out code files of a fetched PR head and switches incrementally without touching the user repository', async () => {
    const origin = path.join(tmp, 'origin');
    fs.mkdirSync(origin);
    git(origin, 'init', '-q');
    write(origin, 'src/Old.cs', 'class Old {}');
    write(origin, 'src/Stay.cs', 'class Stay {}');
    write(origin, 'packages/shared/src/index.ts', 'export const shared = true;');
    write(origin, 'src/LargeController.ts', `export const x = "${'a'.repeat(1_200_000)}";`);
    write(origin, 'assets/logo.png', Buffer.alloc(10));
    write(origin, 'data/huge.json', 'x'.repeat(1_100_000));
    write(origin, '.env', 'SECRET=1');
    git(origin, 'add', '-A'); git(origin, 'commit', '-qm', 'base');
    const local = path.join(tmp, 'local');
    execFileSync('git', ['clone', '-q', origin, local]);
    git(origin, 'checkout', '-qb', 'feature');
    git(origin, 'rm', '-q', 'src/Old.cs');
    write(origin, 'src/New.cs', 'class New {}');
    git(origin, 'add', '-A'); git(origin, 'commit', '-qm', 'pr v1');
    const v1 = git(origin, 'rev-parse', 'HEAD');
    git(origin, 'update-ref', 'refs/pull/7/head', v1);
    write(local, 'src/Stay.cs', 'uncommitted user edit');
    const configBefore = fs.readFileSync(path.join(local, '.git/config'), 'utf8');
    const statusBefore = git(local, 'status', '--porcelain');

    expect(await ensurePrHeadCommit(local, 7, v1)).toBe(true);
    expect(git(local, 'rev-parse', 'refs/pr-studio/pull/7')).toBe(v1);
    const pool = new PrCheckoutPool(path.join(tmp, 'pool'));
    const first = await pool.lease({ repoKey: 'acme/app', gitRoot: local, prNumber: 7, headSha: v1 });
    expect(files(first.path)).toEqual(['packages/shared/src/index.ts', 'src/LargeController.ts', 'src/New.cs', 'src/Stay.cs']);
    expect(fs.readFileSync(path.join(first.path, 'src/Stay.cs'), 'utf8')).toBe('class Stay {}');
    first.release();
    const metaPath = `${first.path}.json`;
    const oldMeta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    delete oldMeta.version;
    fs.writeFileSync(metaPath, JSON.stringify(oldMeta));
    fs.rmSync(path.join(first.path, 'packages/shared/src/index.ts'));
    const refreshedPool = new PrCheckoutPool(path.join(tmp, 'pool'));
    const refreshed = await refreshedPool.lease({ repoKey: 'acme/app', gitRoot: local, prNumber: 7, headSha: v1 });
    expect(fs.existsSync(path.join(refreshed.path, 'packages/shared/src/index.ts'))).toBe(true);
    refreshed.release();

    write(origin, 'src/New.cs', 'class New { int Miles; }');
    write(origin, 'src/Added.ts', 'export const a = 1;');
    git(origin, 'add', '-A'); git(origin, 'commit', '-qm', 'pr v2');
    const v2 = git(origin, 'rev-parse', 'HEAD');
    git(origin, 'update-ref', 'refs/pull/7/head', v2);
    expect(await ensurePrHeadCommit(local, 7, v2)).toBe(true);
    const second = await pool.lease({ repoKey: 'acme/app', gitRoot: local, prNumber: 7, headSha: v2 });
    expect(second.path).toBe(first.path);
    expect(files(second.path)).toEqual(['packages/shared/src/index.ts', 'src/Added.ts', 'src/LargeController.ts', 'src/New.cs', 'src/Stay.cs']);
    expect(fs.readFileSync(path.join(second.path, 'src/New.cs'), 'utf8')).toBe('class New { int Miles; }');
    second.release();

    expect(fs.readFileSync(path.join(local, '.git/config'), 'utf8')).toBe(configBefore);
    expect(git(local, 'status', '--porcelain')).toBe(statusBefore);
    expect(git(local, 'worktree', 'list').split('\n')).toHaveLength(1);
    expect(await new PrCheckoutPool(path.join(tmp, 'pool')).preparedHeads('acme/app')).toEqual([v2]);
  });

  it('serves two PRs at once and queues a third until a checkout is released', async () => {
    const repo = path.join(tmp, 'repo');
    fs.mkdirSync(repo);
    git(repo, 'init', '-q');
    const heads = ['A', 'B', 'C'].map(name => {
      write(repo, 'src/Value.cs', `class ${name} {}`);
      git(repo, 'add', '-A'); git(repo, 'commit', '-qm', name);
      return git(repo, 'rev-parse', 'HEAD');
    });
    const pool = new PrCheckoutPool(path.join(tmp, 'pool'));
    const a = await pool.lease({ repoKey: 'acme/app', gitRoot: repo, prNumber: 1, headSha: heads[0]! });
    const b = await pool.lease({ repoKey: 'acme/app', gitRoot: repo, prNumber: 2, headSha: heads[1]! });
    expect(a.path).not.toBe(b.path);
    let leasedC = false;
    const c = pool.lease({ repoKey: 'acme/app', gitRoot: repo, prNumber: 3, headSha: heads[2]! }).then(lease => { leasedC = true; return lease; });
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(leasedC).toBe(false);
    a.release();
    const lease = await c;
    expect(lease.path).toBe(a.path);
    expect(fs.readFileSync(path.join(lease.path, 'src/Value.cs'), 'utf8')).toBe('class C {}');
    expect(fs.readFileSync(path.join(b.path, 'src/Value.cs'), 'utf8')).toBe('class B {}');
  });

  it('refuses to fill the disk', async () => {
    const repo = path.join(tmp, 'repo');
    fs.mkdirSync(repo);
    git(repo, 'init', '-q');
    write(repo, 'src/A.cs', 'class A {}');
    git(repo, 'add', '-A'); git(repo, 'commit', '-qm', 'a');
    const pool = new PrCheckoutPool(path.join(tmp, 'pool'), { freeBytes: async () => 10 });
    await expect(pool.lease({ repoKey: 'acme/app', gitRoot: repo, prNumber: 1, headSha: git(repo, 'rev-parse', 'HEAD') }))
      .rejects.toBeInstanceOf(PrCheckoutUnavailableError);
  });

  it('uses a shallow blobless managed clone and downloads the PR files in one batch', async () => {
    const origin = path.join(tmp, 'origin');
    fs.mkdirSync(origin);
    git(origin, 'init', '-q');
    git(origin, 'config', 'uploadpack.allowFilter', 'true');
    git(origin, 'config', 'uploadpack.allowAnySHA1InWant', 'true');
    write(origin, 'src/Main.cs', 'class Main {}');
    git(origin, 'add', '-A'); git(origin, 'commit', '-qm', 'main');
    git(origin, 'checkout', '-qb', 'feature');
    write(origin, 'src/Feature.cs', 'class Feature {}');
    git(origin, 'add', '-A'); git(origin, 'commit', '-qm', 'pr');
    const head = git(origin, 'rev-parse', 'HEAD');
    git(origin, 'update-ref', 'refs/pull/3/head', head);
    git(origin, 'checkout', '-q', '-');

    const clones = new ManagedClones(path.join(tmp, 'repos'), () => `file://${origin}`);
    const root = await clones.ensure('Acme', 'App');
    expect(await clones.exists('acme', 'app')).toBe(true);
    expect(fs.readdirSync(root)).toEqual(['.git']);
    expect(await ensurePrHeadCommit(root, 3, head, { shallow: true })).toBe(true);
    let batches = 0;
    const lease = await new PrCheckoutPool(path.join(tmp, 'pool')).lease({
      repoKey: 'acme/app', gitRoot: root, prNumber: 3, headSha: head,
      prefetch: async oids => { batches += 1; await prefetchMissingBlobs(root, oids); },
    });
    expect(batches).toBe(1);
    expect(files(lease.path)).toEqual(['src/Feature.cs', 'src/Main.cs']);
    expect(fs.readFileSync(path.join(lease.path, 'src/Feature.cs'), 'utf8')).toBe('class Feature {}');
    await clones.remove('acme', 'app');
    expect(await clones.exists('acme', 'app')).toBe(false);
  });
});
