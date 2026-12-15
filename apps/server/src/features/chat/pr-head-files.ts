import { execFile, spawn } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { PullRequestSnapshot } from '@pr-studio/contracts';
import type { GitHubGateway } from '../../integrations/github/types.js';
import { isBinaryAssetFile, matchSecretFile } from '../review/complexity-scorer.js';

const MAX_FILES = 80;
const MAX_ARCHIVE_FILES = 2_500;
const MAX_FILE_BYTES = 10_000_000;

function gitShow(root: string, spec: string, signal?: AbortSignal): Promise<string | null> {
  return new Promise(resolve => {
    execFile('git', ['-C', root, 'show', spec], { maxBuffer: MAX_FILE_BYTES, signal, encoding: 'utf8' },
      (error, stdout) => resolve(error ? null : stdout));
  });
}

function git(root: string, args: string[], signal?: AbortSignal): Promise<string | null> {
  return new Promise(resolve => {
    execFile('git', ['-C', root, ...args], { maxBuffer: 8_000_000, signal, encoding: 'utf8' },
      (error, stdout) => resolve(error ? null : stdout));
  });
}

function extractArchive(root: string, revision: string, paths: string[], dir: string, signal?: AbortSignal): Promise<boolean> {
  return new Promise(resolve => {
    const archive = spawn('git', ['--literal-pathspecs', '-C', root, 'archive', '--format=tar', revision, '--', ...paths], { signal, stdio: ['ignore', 'pipe', 'ignore'] });
    const tar = spawn('tar', ['-x', '-C', dir], { signal, stdio: ['pipe', 'ignore', 'ignore'] });
    archive.stdout.pipe(tar.stdin);
    let pending = 2;
    let ok = true;
    const done = (code: number | null) => {
      ok &&= code === 0;
      if (--pending === 0) resolve(ok);
    };
    archive.on('error', () => done(1)).on('close', done);
    tar.on('error', () => done(1)).on('close', done);
  });
}

/**
 * When the PR-head commit exists locally, exports every file that differs between the checkout's
 * merge base and the PR head (this PR plus stacked base PRs), PR files first.
 */
async function archiveChangedFiles(root: string, snapshot: PullRequestSnapshot, dir: string, signal?: AbortSignal): Promise<string[] | null> {
  if ((await git(root, ['cat-file', '-e', `${snapshot.headSha}^{commit}`], signal)) === null) return null;
  const mergeBase = (await git(root, ['merge-base', 'HEAD', snapshot.headSha], signal))?.trim();
  const drift = mergeBase
    ? (await git(root, ['diff', '--name-only', '--diff-filter=d', mergeBase, snapshot.headSha], signal))?.split('\n') ?? []
    : [];
  const prFiles = snapshot.files.filter(file => file.status !== 'removed').map(file => file.path);
  const paths = [...new Set([...prFiles, ...drift.map(line => line.trim())])]
    .filter(file => file && !matchSecretFile(file) && !isBinaryAssetFile(file))
    .slice(0, MAX_ARCHIVE_FILES);
  if (!paths.length || !(await extractArchive(root, snapshot.headSha, paths, dir, signal))) return null;
  return paths;
}

/**
 * Writes the PR-head version of each changed file into a temporary folder so a model searching
 * an older local checkout can still read the code under review. Returns null when nothing was written.
 */
export async function materializePrHeadFiles(opts: {
  root: string;
  snapshot: PullRequestSnapshot;
  github?: GitHubGateway;
  signal?: AbortSignal;
}): Promise<{ dir: string; paths: string[]; cleanup: () => Promise<void> } | null> {
  const { snapshot } = opts;
  const files = snapshot.files
    .filter(file => file.status !== 'removed' && !matchSecretFile(file.path) && !isBinaryAssetFile(file.path))
    .slice(0, MAX_FILES);
  if (!files.length) return null;
  const dir = await realpath(await mkdtemp(path.join(os.tmpdir(), 'pr-studio-pr-head-')));
  const cleanup = () => rm(dir, { recursive: true, force: true });
  const written: string[] = [];
  try {
    const archived = await archiveChangedFiles(opts.root, snapshot, dir, opts.signal);
    if (archived) return { dir, paths: archived, cleanup };
    for (const file of files) {
      opts.signal?.throwIfAborted();
      const target = path.resolve(dir, file.path);
      if (!target.startsWith(`${dir}${path.sep}`)) continue;
      let content = await gitShow(opts.root, `${snapshot.headSha}:${file.path}`, opts.signal);
      if (content === null && opts.github) {
        try {
          const raw = await opts.github.getFileContent(snapshot.owner, snapshot.repo, file.path, snapshot.headSha, null);
          content = raw.kind === 'text' ? raw.content : null;
        } catch {
          content = null;
        }
      }
      if (content === null || content.length > MAX_FILE_BYTES) continue;
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, content);
      written.push(file.path);
    }
  } catch (error) {
    await cleanup();
    throw error;
  }
  if (!written.length) {
    await cleanup();
    return null;
  }
  return { dir, paths: written, cleanup };
}
