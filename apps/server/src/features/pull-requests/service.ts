import { execFile } from 'node:child_process';
import fs from 'node:fs';
import {
  ALLOWED_GITHUB_HOST,
  type FileContentPayload,
  type PullRequestFileSummary,
  type PullRequestSnapshot,
  type PullRequestSummary,
  type ToggleViewedInput,
} from '@pr-studio/contracts';
import {
  detectLanguageHint,
  detectLineEnding,
  isBinaryBuffer,
  isLfsPointer,
  parsePatchReviewableLines,
} from '../../integrations/github/patch-parser.js';
import type {
  GitHubGateway,
  RawFileContent,
  RawPrSnapshot,
} from '../../integrations/github/types.js';
import type { ReviewStore } from '../../persistence/review-store.js';
import type { ManagedClones } from '../chat/managed-clones.js';
import { estimatePrSummaryMetrics } from '../review/complexity-scorer.js';

function readLocalGitBlob(
  gitRoot: string,
  ref: string,
  filePath: string,
): Promise<RawFileContent | null> {
  if (!gitRoot || !fs.existsSync(gitRoot)) return Promise.resolve(null);
  return new Promise((resolve) => {
    execFile(
      'git',
      ['--no-pager', '-c', 'core.fsmonitor=false', '-C', gitRoot, 'cat-file', 'blob', `${ref}:${filePath}`],
      { encoding: 'buffer', maxBuffer: 128 * 1024 * 1024, timeout: 15_000 },
      (error, stdout) => {
        if (error || !Buffer.isBuffer(stdout)) {
          resolve(null);
          return;
        }
        if (isBinaryBuffer(stdout)) {
          resolve({
            kind: 'binary',
            content: null,
            size: stdout.length,
            note: 'Binary content detected.',
          });
          return;
        }
        const text = stdout.toString('utf8');
        if (isLfsPointer(text)) {
          resolve({
            kind: 'lfs',
            content: null,
            size: stdout.length,
            note: 'File is a Git LFS pointer.',
          });
          return;
        }
        resolve({
          kind: 'text',
          content: text,
          size: stdout.length,
        });
      },
    );
  });
}

export interface SearchPullRequestsParams {
  preset?: 'repo' | 'review_requested' | 'team_review' | 'authored' | 'custom';
  repo?: string;
  owner?: string;
  author?: string;
  authors?: string[];
  team?: string;
  state?: 'open' | 'closed' | 'merged' | 'all';
  text?: string;
  limit?: number;
}

export class PullRequestService {
  private readonly pendingSnapshots = new Map<string, Promise<RawPrSnapshot>>();
  constructor(
    private readonly github: GitHubGateway,
    private readonly store: ReviewStore,
    private readonly managedClones?: ManagedClones,
  ) {}

  private enrichSummary(item: PullRequestSummary): PullRequestSummary {
    const cached = this.store.getLatestSnapshotMetrics(item.owner, item.repo, item.number);
    const additions = item.additions ?? cached?.additions;
    const deletions = item.deletions ?? cached?.deletions;
    const changedFiles = item.changedFiles ?? cached?.changedFilesCount;
    if (
      additions === undefined &&
      deletions === undefined &&
      changedFiles === undefined
    ) {
      return item;
    }
    const metrics = estimatePrSummaryMetrics({
      additions,
      deletions,
      changedFiles,
      draft: item.draft,
    });
    return {
      ...item,
      additions,
      deletions,
      changedFiles,
      complexityScore: item.complexityScore ?? metrics.complexityScore,
      complexityTier: item.complexityTier ?? metrics.complexityTier,
      estimatedReviewMinutes: item.estimatedReviewMinutes ?? metrics.estimatedReviewMinutes,
    };
  }

  async listPullRequests(
    owner: string,
    repo: string,
    state: 'open' | 'closed' | 'all' = 'open',
  ): Promise<PullRequestSummary[]> {
    const list = await this.github.listPullRequests(owner, repo, state);
    this.recordRecentRepo(owner, repo);
    return list.map((item) => this.enrichSummary(item));
  }

  async searchPullRequests(params: SearchPullRequestsParams): Promise<{
    query: string;
    items: PullRequestSummary[];
  }> {
    const state = params.state ?? 'open';
    const preset = params.preset ?? 'custom';
    const cleanRepo = params.repo?.trim();
    const cleanOwner = params.owner?.trim().replace(/^@/, '');
    const authors = preset === 'authored' ? [] : [
      ...new Set((params.authors ?? (params.author ? [params.author] : []))
        .map((author) => author.trim().replace(/^@/, '').toLowerCase()).filter(Boolean)),
    ];
    const cleanTeam = params.team?.trim().replace(/^@/, '');
    const cleanText = params.text?.trim();

    if (
      preset === 'repo' &&
      cleanRepo &&
      cleanRepo.includes('/') &&
      authors.length === 0 &&
      !cleanTeam &&
      !cleanText &&
      state !== 'merged'
    ) {
      const [o, r] = cleanRepo.split('/', 2);
      if (o && r) {
        const items = await this.listPullRequests(o, r, state);
        return { query: `is:pr repo:${o}/${r}${state === 'all' ? '' : ` is:${state}`}`, items };
      }
    }

    const tokens: string[] = ['is:pr', 'sort:updated-desc'];
    if (state === 'open') tokens.push('is:open');
    else if (state === 'closed') tokens.push('is:closed');
    else if (state === 'merged') tokens.push('is:merged');

    if (cleanRepo && cleanRepo.includes('/')) {
      tokens.push(`repo:${cleanRepo}`);
    } else if (cleanOwner) {
      tokens.push(`user:${cleanOwner}`);
    }

    if (preset === 'review_requested') {
      tokens.push('review-requested:@me');
    } else if (preset === 'team_review') {
      if (cleanTeam) {
        tokens.push(`team-review-requested:${cleanTeam}`);
      } else {
        tokens.push('review-requested:@me');
      }
    } else if (preset === 'authored') {
      tokens.push('author:@me');
    }

    if (cleanTeam && preset !== 'team_review') {
      tokens.push(`team-review-requested:${cleanTeam}`);
    }
    if (cleanText) {
      tokens.push(cleanText);
    }

    const queries = authors.length
      ? authors.map((author) => [...tokens, `author:${author}`].join(' '))
      : [tokens.join(' ')];
    const query = queries.join('\n');
    if (!this.github.searchPullRequests) {
      throw new Error('The configured GitHub gateway does not support filtered PR search.');
    }

    const limit = params.limit ?? 30;
    const search = this.github.searchPullRequests.bind(this.github);
    const results = await Promise.all(queries.map((entry) => search(entry, limit)));
    const unique = new Map<string, PullRequestSummary>();
    for (const item of results.flat()) {
      unique.set(`${item.owner}/${item.repo}#${item.number}`.toLowerCase(), item);
    }
    const raw = [...unique.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, limit);
    if (cleanRepo && cleanRepo.includes('/')) {
      const [o, r] = cleanRepo.split('/', 2);
      if (o && r) this.recordRecentRepo(o, r);
    }
    return {
      query,
      items: raw.map((item) => this.enrichSummary(item)),
    };
  }

  async loadPullRequestSnapshot(
    owner: string,
    repo: string,
    prNumber: number,
    options?: { forceRefresh?: boolean; includePatches?: boolean },
  ): Promise<PullRequestSnapshot> {
    if (options?.forceRefresh) {
      this.store.deleteCache('conversations', `${owner}/${repo}#${prNumber}`.toLowerCase());
    }
    if (!options?.forceRefresh) {
      const cached = this.store.getLatestSnapshot(
        owner,
        repo,
        prNumber,
        options?.includePatches !== false,
      );
      if (cached) {
        this.recordRecentPr(cached);
        return this.hydrateViewedState(cached);
      }
    }

    const epoch = this.store.getCacheEpoch();
    const key = `${owner}/${repo}#${prNumber}:${epoch}`.toLowerCase();
    let pending = this.pendingSnapshots.get(key);
    if (!pending) {
      pending = this.github.getPullRequestSnapshot(owner, repo, prNumber);
      this.pendingSnapshots.set(key, pending);
    }
    let raw: RawPrSnapshot;
    try {
      raw = await pending;
    } finally {
      if (this.pendingSnapshots.get(key) === pending) this.pendingSnapshots.delete(key);
    }
    const snapshot = this.buildSnapshot(raw);
    if (this.store.getCacheEpoch() === epoch) this.store.saveSnapshot(snapshot);
    this.recordRecentRepo(owner, repo);
    this.recordRecentPr(snapshot);
    const responseSnapshot =
      options?.includePatches === false
        ? { ...snapshot, files: snapshot.files.map((file) => ({ ...file, patch: null })) }
        : snapshot;
    return this.hydrateViewedState(responseSnapshot);
  }

  getSnapshotById(snapshotId: string, includePatches = true): PullRequestSnapshot | null {
    const snap = this.store.getSnapshot(snapshotId, includePatches);
    return snap ? this.hydrateViewedState(snap) : null;
  }

  async getFileContent(
    owner: string,
    repo: string,
    prNumber: number,
    snapshotId: string,
    filePath: string,
  ): Promise<FileContentPayload> {
    const cached = this.store.getCachedFileContent(snapshotId, filePath);
    if (cached && cached.baseKind !== 'oversized' && cached.headKind !== 'oversized') {
      return cached;
    }
    const epoch = this.store.getCacheEpoch();

    let snapshot = this.store.getSnapshot(snapshotId);
    if (!snapshot) {
      snapshot = await this.loadPullRequestSnapshot(owner, repo, prNumber);
    }

    const fileEntry = snapshot.files.find((f) => f.path === filePath);
    if (!fileEntry) {
      throw new Error(`File "${filePath}" is not part of snapshot ${snapshotId}.`);
    }

    const basePath = fileEntry.previousPath ?? fileEntry.path;
    const localRoots = this.resolveLocalGitRoots(owner, repo);

    const readSide = async (
      pathAtRef: string,
      ref: string,
      blobSha: string | null,
    ): Promise<RawFileContent> => {
      for (const root of localRoots) {
        const local = await readLocalGitBlob(root, ref, pathAtRef);
        if (local) return local;
      }
      return this.github.getFileContent(owner, repo, pathAtRef, ref, blobSha);
    };

    const [baseRaw, headRaw] = await Promise.all([
      fileEntry.status === 'added'
        ? Promise.resolve<RawFileContent>({ kind: 'missing', content: null, size: null })
        : readSide(basePath, snapshot.mergeBaseSha, null),
      fileEntry.status === 'removed'
        ? Promise.resolve<RawFileContent>({ kind: 'missing', content: null, size: null })
        : readSide(fileEntry.path, snapshot.headSha, fileEntry.blobSha),
    ]);

    const lineEnding = detectLineEnding(headRaw.content ?? baseRaw.content);
    const payload: FileContentPayload = {
      snapshotId: snapshot.snapshotId,
      path: fileEntry.path,
      previousPath: fileEntry.previousPath,
      status: fileEntry.status,
      baseKind: baseRaw.kind,
      headKind: headRaw.kind,
      baseContent: baseRaw.content,
      headContent: headRaw.content,
      baseSize: baseRaw.size,
      headSize: headRaw.size,
      baseNote: baseRaw.note,
      headNote: headRaw.note,
      lineEnding,
      languageHint: detectLanguageHint(fileEntry.path),
      patch:
        this.store.getSnapshotFilePatch(snapshot.snapshotId, fileEntry.path) ??
        fileEntry.patch,
      reviewableLines: fileEntry.reviewableLines,
      permalinkUrl: `https://${ALLOWED_GITHUB_HOST}/${owner}/${repo}/blob/${snapshot.headSha}/${fileEntry.path
        .split('/')
        .map(encodeURIComponent)
        .join('/')}`,
    };

    if (this.store.getCacheEpoch() === epoch) this.store.putCachedFileContent(payload);
    return payload;
  }

  private resolveLocalGitRoots(owner: string, repo: string): string[] {
    const repoKey = `${owner}/${repo}`.toLowerCase();
    const prefs = this.store.getPreferences();
    const roots: string[] = [];
    const workspaceRoot = prefs.repositoryWorkspaces[repoKey];
    if (workspaceRoot) roots.push(workspaceRoot);
    if (this.managedClones && prefs.managedCloneRepos.includes(repoKey)) {
      const cloneDir = this.managedClones.dir(owner, repo);
      if (!roots.includes(cloneDir)) roots.push(cloneDir);
    }
    return roots;
  }

  toggleFileViewed(
    owner: string,
    repo: string,
    prNumber: number,
    input: ToggleViewedInput,
  ): { path: string; viewed: boolean } {
    this.store.setFileViewed(
      owner,
      repo,
      prNumber,
      input.path,
      input.snapshotId,
      input.blobSha,
      input.viewed,
    );
    return { path: input.path, viewed: input.viewed };
  }

  toggleFilesViewed(
    owner: string,
    repo: string,
    prNumber: number,
    inputs: ToggleViewedInput[],
  ): { paths: string[]; viewed: boolean } {
    if (inputs.length === 0) return { paths: [], viewed: false };
    const snapshotId = inputs[0]!.snapshotId;
    const viewed = inputs[0]!.viewed;
    if (inputs.some((input) => input.snapshotId !== snapshotId || input.viewed !== viewed)) {
      throw new Error('Bulk viewed updates must share one snapshot and viewed state.');
    }
    this.store.setFilesViewed(owner, repo, prNumber, inputs);
    return { paths: inputs.map((input) => input.path), viewed };
  }

  private buildSnapshot(raw: RawPrSnapshot): PullRequestSnapshot {
    const snapshotId = `${raw.owner}/${raw.repo}#${raw.number}@${raw.mergeBaseSha.slice(0, 12)}..${raw.headSha.slice(0, 12)}`;
    const files: PullRequestFileSummary[] = raw.files.map((file) => {
      const reviewableLines = parsePatchReviewableLines(file.patch);
      const hasPatch = typeof file.patch === 'string' && file.patch.length > 0;
      const isTruncatedPatch =
        !hasPatch && file.changes > 0 && file.status !== 'renamed';

      return {
        path: file.path,
        previousPath: file.previousPath,
        status: file.status,
        additions: file.additions,
        deletions: file.deletions,
        changes: file.changes,
        blobSha: file.blobSha,
        patch: file.patch,
        hasPatch,
        isTruncatedPatch,
        reviewableLines,
        viewed: false,
        viewedRevisionMatch: true,
      };
    });

    return {
      snapshotId,
      owner: raw.owner,
      repo: raw.repo,
      number: raw.number,
      title: raw.title,
      body: raw.body,
      state: raw.state,
      draft: raw.draft,
      author: raw.author,
      baseRef: raw.baseRef,
      baseSha: raw.baseSha,
      mergeBaseSha: raw.mergeBaseSha,
      headRef: raw.headRef,
      headSha: raw.headSha,
      url: raw.url,
      createdAt: raw.createdAt,
      updatedAt: raw.updatedAt,
      additions: raw.additions,
      deletions: raw.deletions,
      changedFilesCount: raw.changedFilesCount,
      files,
      fetchedAt: new Date().toISOString(),
    };
  }

  private hydrateViewedState(snapshot: PullRequestSnapshot): PullRequestSnapshot {
    const viewedMap = this.store.getViewedFiles(snapshot.owner, snapshot.repo, snapshot.number);
    return {
      ...snapshot,
      files: snapshot.files.map((file) => {
        const record = viewedMap.get(file.path);
        if (!record || !record.viewed) {
          return { ...file, viewed: false, viewedRevisionMatch: true };
        }
        // Automatically invalidate viewed state when the file's revision (blobSha or snapshot) changes
        const sameBlob =
          record.blobSha !== null && file.blobSha !== null
            ? record.blobSha === file.blobSha
            : record.snapshotId === snapshot.snapshotId;
        return {
          ...file,
          viewed: sameBlob,
          viewedRevisionMatch: sameBlob,
        };
      }),
    };
  }

  private recordRecentRepo(owner: string, repo: string): void {
    const slug = `${owner}/${repo}`;
    const prefs = this.store.getPreferences();
    const updated = [slug, ...prefs.recentRepos.filter((r) => r !== slug)].slice(0, 12);
    this.store.updatePreferences({ recentRepos: updated });
  }

  private recordRecentPr(snapshot: PullRequestSnapshot): void {
    const prefs = this.store.getPreferences();
    const entry = {
      owner: snapshot.owner,
      repo: snapshot.repo,
      number: snapshot.number,
      title: snapshot.title,
      state: snapshot.state,
      draft: snapshot.draft,
      author: snapshot.author,
      viewedAt: new Date().toISOString(),
    };
    const filtered = prefs.recentPrs.filter(
      (p) =>
        !(
          p.owner.toLowerCase() === snapshot.owner.toLowerCase() &&
          p.repo.toLowerCase() === snapshot.repo.toLowerCase() &&
          p.number === snapshot.number
        ),
    );
    this.store.updatePreferences({
      recentPrs: [entry, ...filtered].slice(0, 12),
    });
  }
}
