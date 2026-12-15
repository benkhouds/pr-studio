import { execFile } from 'node:child_process';
import {
  ALLOWED_GITHUB_HOST,
  type FileChangeStatus,
  type GhDiagnostics,
  type PrConversations,
  type PullRequestState,
  type PullRequestSummary,
  type ReviewThread,
} from '@pr-studio/contracts';
import { isBinaryBuffer, isLfsPointer } from './patch-parser.js';
import {
  type CommitComparison,
  type GitHubGateway,
  GitHubGatewayError,
  type PublishReviewGatewayPayload,
  type RawFileContent,
  type RawPrFile,
  type RawPrSnapshot,
  type RemoteReviewSummary,
} from './types.js';

interface ExecResult {
  stdout: string;
  stderr: string;
}

export interface GhCliGatewayOptions {
  maxFileContentBytes?: number;
  commandTimeoutMs?: number;
  publishTimeoutMs?: number;
}

export class GhCliGateway implements GitHubGateway {
  private readonly maxFileContentBytes: number;
  private readonly commandTimeoutMs: number;
  private readonly publishTimeoutMs: number;

  constructor(options?: GhCliGatewayOptions) {
    this.maxFileContentBytes = options?.maxFileContentBytes ?? 0;
    this.commandTimeoutMs = options?.commandTimeoutMs ?? 25_000;
    this.publishTimeoutMs = options?.publishTimeoutMs ?? 30_000;
  }

  private runGh(
    args: string[],
    options?: { stdin?: string; timeoutMs?: number },
  ): Promise<ExecResult> {
    return new Promise((resolve, reject) => {
      const child = execFile(
        'gh',
        args,
        {
          timeout: options?.timeoutMs ?? this.commandTimeoutMs,
          maxBuffer: 128 * 1024 * 1024,
          env: {
            ...process.env,
            GH_PROMPT_DISABLED: '1',
            NO_COLOR: '1',
          },
        },
        (error, stdout, stderr) => {
          if (!error) {
            resolve({ stdout, stderr });
            return;
          }

          const errCode = (error as NodeJS.ErrnoException).code;
          if (errCode === 'ENOENT') {
            reject(
              new GitHubGatewayError(
                'GitHub CLI (gh) is not installed or not found on PATH.',
                'NOT_INSTALLED',
              ),
            );
            return;
          }

          const killed = (error as { killed?: boolean }).killed === true;
          if (killed || errCode === 'ETIMEDOUT') {
            reject(
              new GitHubGatewayError(
                'GitHub CLI request timed out before receiving a response.',
                'TIMEOUT',
                undefined,
                true,
              ),
            );
            return;
          }

          const combined = `${stderr}\n${stdout}`.trim();
          reject(classifyGhError(combined));
        },
      );

      if (options?.stdin !== undefined && child.stdin) {
        child.stdin.write(options.stdin, 'utf8');
        child.stdin.end();
      }
    });
  }

  private async apiJson<T>(
    endpoint: string,
    options?: {
      method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
      body?: unknown;
      paginateSlurp?: boolean;
      timeoutMs?: number;
    },
  ): Promise<T> {
    const args = ['api', '--hostname', ALLOWED_GITHUB_HOST];
    if (options?.method && options.method !== 'GET') {
      args.push('--method', options.method);
    }
    args.push('-H', 'Accept: application/vnd.github+json');
    args.push('-H', 'X-GitHub-Api-Version: 2022-11-28');
    if (options?.paginateSlurp) {
      args.push('--paginate', '--slurp');
    }
    if (options?.body !== undefined) {
      args.push('--input', '-');
    }
    args.push(endpoint);

    const { stdout } = await this.runGh(args, {
      stdin: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
      timeoutMs: options?.timeoutMs,
    });

    if (stdout.trim() === '') {
      return {} as T;
    }
    return JSON.parse(stdout) as T;
  }

  async getDiagnostics(): Promise<GhDiagnostics> {
    let version: string | undefined;
    try {
      const versionOut = await this.runGh(['--version'], { timeoutMs: 5000 });
      version = versionOut.stdout.split('\n')[0]?.trim();
    } catch (error) {
      if (error instanceof GitHubGatewayError && error.code === 'NOT_INSTALLED') {
        return {
          installed: false,
          authenticated: false,
          host: ALLOWED_GITHUB_HOST,
          scopes: [],
          error: error.message,
          remediation: [
            'Install the GitHub CLI from https://cli.github.com/ (e.g. `brew install gh`).',
            'Run `gh auth login --hostname github.com` and verify access.',
            'Restart or refresh diagnostics in PR Studio.',
          ],
        };
      }
    }

    try {
      const { stdout } = await this.runGh(['auth', 'status', '--json', 'hosts'], {
        timeoutMs: 8000,
      });
      const parsed = JSON.parse(stdout) as {
        hosts?: Record<
          string,
          Array<{
            state?: string;
            active?: boolean;
            login?: string;
            scopes?: string;
          }>
        >;
      };
      const entries = parsed.hosts?.[ALLOWED_GITHUB_HOST] ?? [];
      const active = entries.find((e) => e.active && e.state === 'success') ?? entries[0];
      if (active && active.state === 'success') {
        const scopes = (active.scopes ?? '')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        return {
          installed: true,
          version,
          authenticated: true,
          host: ALLOWED_GITHUB_HOST,
          login: active.login,
          scopes,
          remediation: [],
        };
      }
    } catch {
      // Fallback for older gh versions without `--json hosts`
      try {
        const user = await this.apiJson<{ login?: string }>('/user', { timeoutMs: 8000 });
        if (user.login) {
          return {
            installed: true,
            version,
            authenticated: true,
            host: ALLOWED_GITHUB_HOST,
            login: user.login,
            scopes: [],
            remediation: [],
          };
        }
      } catch (fallbackError) {
        return {
          installed: true,
          version,
          authenticated: false,
          host: ALLOWED_GITHUB_HOST,
          scopes: [],
          error:
            fallbackError instanceof Error
              ? fallbackError.message
              : 'GitHub CLI is not authenticated for github.com.',
          remediation: [
            'Run `gh auth login --hostname github.com` in your terminal.',
            'Ensure your account has `repo` scope for private repositories.',
            'Click "Re-check GitHub CLI" after logging in.',
          ],
        };
      }
    }

    return {
      installed: true,
      version,
      authenticated: false,
      host: ALLOWED_GITHUB_HOST,
      scopes: [],
      error: `No active authenticated session for ${ALLOWED_GITHUB_HOST}.`,
      remediation: [
        'Run `gh auth login --hostname github.com` in your terminal.',
        'If multiple accounts exist, select the right one with `gh auth switch`.',
      ],
    };
  }

  async listPullRequests(
    owner: string,
    repo: string,
    state: 'open' | 'closed' | 'all' = 'open',
  ): Promise<PullRequestSummary[]> {
    const statesArg =
      state === 'open' ? '[OPEN]' : state === 'closed' ? '[CLOSED, MERGED]' : '[OPEN, CLOSED, MERGED]';
    const query = `
      query($owner: String!, $repo: String!) {
        repository(owner: $owner, name: $repo) {
          pullRequests(first: 40, states: ${statesArg}, orderBy: { field: UPDATED_AT, direction: DESC }) {
            nodes {
              number
              title
              state
              isDraft
              url
              createdAt
              updatedAt
              baseRefName
              headRefName
              additions
              deletions
              changedFiles
              author { login avatarUrl }
              labels(first: 6) { nodes { name } }
              reviewRequests(first: 6) {
                nodes {
                  requestedReviewer {
                    ... on User { login }
                    ... on Team { combinedSlug name }
                  }
                }
              }
            }
          }
        }
      }
    `;
    try {
      const response = await this.apiJson<{
        data?: {
          repository?: {
            pullRequests?: {
              nodes?: Array<GhGraphqlPrNode | null>;
            };
          } | null;
        };
      }>('/graphql', {
        method: 'POST',
        body: { query, variables: { owner, repo } },
      });
      const nodes = response.data?.repository?.pullRequests?.nodes;
      if (nodes) {
        return nodes
          .filter((n): n is GhGraphqlPrNode => Boolean(n && typeof n.number === 'number'))
          .map((n) => mapGraphqlPrNode(n, owner, repo));
      }
    } catch {
      // Fall back to REST if GraphQL is unavailable or rate-limited
    }

    const endpoint = `/repos/${encodeSegment(owner)}/${encodeSegment(repo)}/pulls?state=${state}&sort=updated&direction=desc&per_page=50`;
    const rows = await this.apiJson<GhRestPr[]>(endpoint);
    return rows.map((row) => ({
      owner,
      repo,
      number: row.number,
      title: row.title,
      state: mapPrState(row.state, row.merged_at),
      draft: Boolean(row.draft),
      author: row.user?.login ?? 'unknown',
      authorAvatarUrl: row.user?.avatar_url ?? null,
      baseRef: row.base.ref,
      headRef: row.head.ref,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      url: row.html_url,
    }));
  }

  async searchPullRequests(searchQuery: string, limit = 30): Promise<PullRequestSummary[]> {
    const first = Math.max(1, Math.min(50, Math.round(limit)));
    const query = `
      query($q: String!, $first: Int!) {
        search(query: $q, type: ISSUE, first: $first) {
          nodes {
            ... on PullRequest {
              number
              title
              state
              isDraft
              url
              createdAt
              updatedAt
              baseRefName
              headRefName
              additions
              deletions
              changedFiles
              author { login avatarUrl }
              repository { name owner { login } }
              labels(first: 6) { nodes { name } }
              reviewRequests(first: 6) {
                nodes {
                  requestedReviewer {
                    ... on User { login }
                    ... on Team { combinedSlug name }
                  }
                }
              }
            }
          }
        }
      }
    `;
    const response = await this.apiJson<{
      data?: {
        search?: {
          nodes?: Array<GhGraphqlPrNode | null>;
        };
      };
    }>('/graphql', {
      method: 'POST',
      body: { query, variables: { q: searchQuery, first } },
    });
    const nodes = response.data?.search?.nodes ?? [];
    return nodes
      .filter(
        (n): n is GhGraphqlPrNode =>
          Boolean(n && typeof n.number === 'number' && n.repository?.owner?.login && n.repository?.name),
      )
      .map((n) => mapGraphqlPrNode(n, n.repository!.owner.login, n.repository!.name));
  }

  async getStackNeighbors(
    owner: string,
    repo: string,
    snapshot: { number: number; body: string; baseRef: string; headRef: string },
  ): Promise<{ parents: number[]; children: number[] }> {
    const root = `/repos/${encodeSegment(owner)}/${encodeSegment(repo)}`;
    const repository = await this.apiJson<{ default_branch: string }>(root);
    const [events, parentsByBranch, childrenByBranch] = await Promise.all([
      this.apiJson<GhTimelineEvent[][]>(`${root}/issues/${snapshot.number}/timeline?per_page=100`, { paginateSlurp: true }),
      snapshot.baseRef === repository.default_branch ? Promise.resolve([]) : this.apiJson<GhRestPr[][]>(
        `${root}/pulls?state=all&head=${encodeURIComponent(`${owner}:${snapshot.baseRef}`)}&per_page=100`,
        { paginateSlurp: true },
      ),
      snapshot.headRef === repository.default_branch ? Promise.resolve([]) : this.apiJson<GhRestPr[][]>(
        `${root}/pulls?state=all&base=${encodeURIComponent(snapshot.headRef)}&per_page=100`,
        { paginateSlurp: true },
      ),
    ]);
    const parents = new Set(extractStackReferences(snapshot.body, owner, repo));
    const children = new Set<number>();
    for (const pr of parentsByBranch.flat()) {
      if (pr.head.ref === snapshot.baseRef && pr.head.repo?.full_name?.toLowerCase() === `${owner}/${repo}`.toLowerCase()) {
        parents.add(pr.number);
      }
    }
    for (const pr of childrenByBranch.flat()) {
      if (pr.base.ref === snapshot.headRef && pr.base.repo?.full_name?.toLowerCase() === `${owner}/${repo}`.toLowerCase()) {
        children.add(pr.number);
      }
    }
    for (const event of events.flat()) {
      const issue = event.source?.issue;
      if (
        event.event !== 'cross-referenced' ||
        !issue?.pull_request ||
        issue.repository_url?.toLowerCase() !== `https://api.github.com/repos/${owner}/${repo}`.toLowerCase()
      ) continue;
      if (extractStackReferences(issue.body ?? '', owner, repo).includes(snapshot.number)) {
        children.add(issue.number);
      }
    }
    parents.delete(snapshot.number);
    children.delete(snapshot.number);
    return { parents: [...parents], children: [...children] };
  }

  async getPullRequestHeadSha(owner: string, repo: string, prNumber: number): Promise<string> {
    const pr = await this.apiJson<GhRestPr>(
      `/repos/${encodeSegment(owner)}/${encodeSegment(repo)}/pulls/${prNumber}`,
    );
    return pr.head.sha;
  }

  async getPullRequestSnapshot(
    owner: string,
    repo: string,
    prNumber: number,
  ): Promise<RawPrSnapshot> {
    const encodedOwner = encodeSegment(owner);
    const encodedRepo = encodeSegment(repo);

    const [pr, filePages] = await Promise.all([
      this.apiJson<GhRestPr>(`/repos/${encodedOwner}/${encodedRepo}/pulls/${prNumber}`),
      this.apiJson<GhRestPrFile[][]>(
        `/repos/${encodedOwner}/${encodedRepo}/pulls/${prNumber}/files?per_page=100`,
        { paginateSlurp: true },
      ),
    ]);

    let mergeBaseSha = pr.base.sha;
    try {
      const comparison = await this.compareCommits(owner, repo, pr.base.sha, pr.head.sha);
      if (comparison.mergeBaseSha) {
        mergeBaseSha = comparison.mergeBaseSha;
      }
    } catch {
      // Fallback safely to pr.base.sha when compare endpoint cannot resolve merge-base
    }

    const flatFiles = filePages.flat();
    const files: RawPrFile[] = flatFiles.map((f) => ({
      path: f.filename,
      previousPath: f.previous_filename ?? null,
      status: normalizeFileStatus(f.status),
      additions: f.additions ?? 0,
      deletions: f.deletions ?? 0,
      changes: f.changes ?? 0,
      blobSha: f.sha ?? null,
      patch: f.patch ?? null,
    }));

    return {
      owner,
      repo,
      number: pr.number,
      title: pr.title,
      body: pr.body ?? '',
      state: mapPrState(pr.state, pr.merged_at),
      draft: Boolean(pr.draft),
      author: pr.user?.login ?? 'unknown',
      baseRef: pr.base.ref,
      baseSha: pr.base.sha,
      mergeBaseSha,
      headRef: pr.head.ref,
      headSha: pr.head.sha,
      url: pr.html_url,
      createdAt: pr.created_at,
      updatedAt: pr.updated_at,
      additions: pr.additions ?? files.reduce((acc, f) => acc + f.additions, 0),
      deletions: pr.deletions ?? files.reduce((acc, f) => acc + f.deletions, 0),
      changedFilesCount: pr.changed_files ?? files.length,
      files,
    };
  }

  async getFileContent(
    owner: string,
    repo: string,
    filePath: string,
    ref: string,
    blobSha?: string | null,
  ): Promise<RawFileContent> {
    const encodedOwner = encodeSegment(owner);
    const encodedRepo = encodeSegment(repo);
    const encodedPath = encodeRepoPath(filePath);
    const endpoint = `/repos/${encodedOwner}/${encodedRepo}/contents/${encodedPath}?ref=${encodeURIComponent(ref)}`;

    try {
      const item = await this.apiJson<GhContentsResponse>(endpoint);
      if (Array.isArray(item)) {
        return {
          kind: 'inaccessible',
          content: null,
          size: null,
          note: 'Path resolved to a directory rather than a file.',
        };
      }

      if (item.type === 'submodule') {
        return {
          kind: 'submodule',
          content: null,
          size: item.size ?? null,
          note: `Submodule pointer (${item.sha ?? 'unknown SHA'})`,
        };
      }
      if (this.maxFileContentBytes > 0 && item.size !== undefined && item.size > this.maxFileContentBytes) {
        return {
          kind: 'oversized',
          content: null,
          size: item.size,
          note: `File is ${formatBytes(item.size)}, exceeding the ${formatBytes(this.maxFileContentBytes)} local rendering safety limit.`,
        };
      }
      if (item.encoding === 'base64' && typeof item.content === 'string') {
        return decodeBase64Content(item.content, item.size ?? null);
      }

      // Files over 1MB omit inline content on /contents; fetch via git blob API.
      const resolvedBlobSha = item.sha ?? blobSha ?? (await this.resolveBlobShaFromParentDir(owner, repo, filePath, ref));
      if (resolvedBlobSha) {
        return await this.getBlobContent(owner, repo, resolvedBlobSha);
      }

      return {
        kind: 'inaccessible',
        content: null,
        size: item.size ?? null,
        note: 'GitHub did not return file content for this entry.',
      };
    } catch (error) {
      if (error instanceof GitHubGatewayError && error.code === 'NOT_FOUND') {
        return { kind: 'missing', content: null, size: null };
      }
      // GitHub's /contents endpoint returns 403 ("too_large") for files > 1MB; fall back to git blob API.
      const isTooLarge =
        error instanceof GitHubGatewayError &&
        /too_large|too large|exceeds.*1\s*mb/i.test(error.message);
      if (error instanceof GitHubGatewayError && error.code === 'FORBIDDEN' && !isTooLarge) {
        return {
          kind: 'inaccessible',
          content: null,
          size: null,
          note: 'Insufficient permissions to read file content at this revision.',
        };
      }
      const fallbackSha =
        blobSha ?? (await this.resolveBlobShaFromParentDir(owner, repo, filePath, ref).catch(() => null));
      if (fallbackSha) {
        try {
          return await this.getBlobContent(owner, repo, fallbackSha);
        } catch (blobError) {
          if (isTooLarge || (blobError instanceof GitHubGatewayError && /too_large|too large/i.test(blobError.message))) {
            return {
              kind: 'oversized',
              content: null,
              size: null,
              note: 'GitHub API refused to return the full blob for this file; showing patch diff if available.',
            };
          }
        }
      }
      if (isTooLarge) {
        return {
          kind: 'oversized',
          content: null,
          size: null,
          note: 'File exceeds GitHub /contents API limit and blob fallback was unavailable.',
        };
      }
      throw error;
    }
  }

  private async resolveBlobShaFromParentDir(
    owner: string,
    repo: string,
    filePath: string,
    ref: string,
  ): Promise<string | null> {
    const normalized = filePath.replace(/^\/+/, '');
    const slashIdx = normalized.lastIndexOf('/');
    const parentDir = slashIdx >= 0 ? normalized.slice(0, slashIdx) : '';
    const baseName = slashIdx >= 0 ? normalized.slice(slashIdx + 1) : normalized;
    const encodedParent = parentDir ? `/${encodeRepoPath(parentDir)}` : '';
    const endpoint = `/repos/${encodeSegment(owner)}/${encodeSegment(repo)}/contents${encodedParent}?ref=${encodeURIComponent(ref)}`;
    try {
      const listing = await this.apiJson<GhContentsResponse | GhContentsResponse[]>(endpoint);
      if (!Array.isArray(listing)) return null;
      const entry = listing.find((item) => item.name === baseName || item.path === normalized);
      return entry?.sha ?? null;
    } catch {
      return null;
    }
  }

  async getRepositoryTree(owner: string, repo: string, ref: string): Promise<{ paths: string[]; truncated: boolean }> {
    const root = `/repos/${encodeSegment(owner)}/${encodeSegment(repo)}`;
    const result = await this.apiJson<{
      tree: { path: string; type: string }[];
      truncated: boolean;
    }>(`${root}/git/trees/${encodeSegment(ref)}?recursive=1`);
    return { paths: result.tree.filter((entry) => entry.type === 'blob').map((entry) => entry.path), truncated: result.truncated };
  }

  private async getBlobContent(
    owner: string,
    repo: string,
    blobSha: string,
  ): Promise<RawFileContent> {
    const blob = await this.apiJson<{ size?: number; encoding?: string; content?: string }>(
      `/repos/${encodeSegment(owner)}/${encodeSegment(repo)}/git/blobs/${encodeSegment(blobSha)}`,
    );
    if (this.maxFileContentBytes > 0 && blob.size !== undefined && blob.size > this.maxFileContentBytes) {
      return {
        kind: 'oversized',
        content: null,
        size: blob.size,
        note: `File is ${formatBytes(blob.size)}, exceeding the ${formatBytes(this.maxFileContentBytes)} local rendering safety limit.`,
      };
    }
    if (blob.encoding === 'base64' && typeof blob.content === 'string') {
      return decodeBase64Content(blob.content, blob.size ?? null);
    }
    return {
      kind: 'inaccessible',
      content: null,
      size: blob.size ?? null,
      note: 'Unsupported git blob encoding.',
    };
  }

  async getPullRequestConversations(
    owner: string,
    repo: string,
    prNumber: number,
  ): Promise<PrConversations> {
    const query = `
      query($owner: String!, $repo: String!, $number: Int!) {
        repository(owner: $owner, name: $repo) {
          pullRequest(number: $number) {
            reviewThreads(first: 100) {
              nodes {
                id
                path
                line
                startLine
                originalLine
                diffSide
                startDiffSide
                isResolved
                isOutdated
                comments(first: 50) {
                  nodes {
                    id
                    databaseId
                    body
                    createdAt
                    updatedAt
                    url
                    author { login }
                  }
                }
              }
            }
            comments(first: 100) {
              nodes {
                id
                body
                createdAt
                url
                author { login }
              }
            }
            reviews(first: 100) {
              nodes {
                id
                body
                state
                submittedAt
                url
                author { login }
              }
            }
          }
        }
      }
    `;

    const response = await this.apiJson<GhGraphqlConversationsResponse>('/graphql', {
      method: 'POST',
      body: {
        query,
        variables: { owner, repo, number: prNumber },
      },
    });

    const pr = response.data?.repository?.pullRequest;
    if (!pr) {
      return {
        reviewThreads: [],
        generalComments: [],
        fetchedAt: new Date().toISOString(),
      };
    }

    const reviewThreads: ReviewThread[] = (pr.reviewThreads?.nodes ?? [])
      .filter((t): t is NonNullable<typeof t> => t !== null)
      .map((thread) => ({
        id: thread.id,
        path: thread.path,
        line: thread.line ?? null,
        startLine: thread.startLine ?? null,
        originalLine: thread.originalLine ?? null,
        side: thread.diffSide === 'LEFT' ? 'LEFT' : 'RIGHT',
        startSide:
          thread.startDiffSide === 'LEFT'
            ? 'LEFT'
            : thread.startDiffSide === 'RIGHT'
              ? 'RIGHT'
              : null,
        isResolved: Boolean(thread.isResolved),
        isOutdated: Boolean(thread.isOutdated),
        comments: (thread.comments?.nodes ?? [])
          .filter((c): c is NonNullable<typeof c> => c !== null)
          .map((c) => ({
            id: c.id,
            databaseId: c.databaseId ?? null,
            author: c.author?.login ?? 'ghost',
            body: c.body,
            createdAt: c.createdAt,
            updatedAt: c.updatedAt,
            url: c.url,
          })),
      }));

    const issueComments = (pr.comments?.nodes ?? [])
      .filter((c): c is NonNullable<typeof c> => c !== null)
      .map((c) => ({
        id: c.id,
        author: c.author?.login ?? 'ghost',
        body: c.body,
        createdAt: c.createdAt,
        url: c.url,
        kind: 'issue_comment' as const,
      }));

    const reviewBodies = (pr.reviews?.nodes ?? [])
      .filter((r): r is NonNullable<typeof r> => r !== null && r.body.trim() !== '')
      .map((r) => ({
        id: r.id,
        author: r.author?.login ?? 'ghost',
        body: r.body,
        createdAt: r.submittedAt ?? '',
        url: r.url,
        kind: 'review' as const,
        state: r.state,
      }));

    const generalComments = [...issueComments, ...reviewBodies].sort((a, b) =>
      a.createdAt.localeCompare(b.createdAt),
    );

    return {
      reviewThreads,
      generalComments,
      fetchedAt: new Date().toISOString(),
    };
  }

  async publishReview(
    owner: string,
    repo: string,
    prNumber: number,
    payload: PublishReviewGatewayPayload,
  ): Promise<{ reviewId: string; reviewUrl: string }> {
    const endpoint = `/repos/${encodeSegment(owner)}/${encodeSegment(repo)}/pulls/${prNumber}/reviews`;

    const comments = payload.comments.map((c) => {
      if (c.startLine !== undefined && c.startLine < c.line) {
        return {
          path: c.path,
          start_line: c.startLine,
          start_side: c.startSide ?? c.side,
          line: c.line,
          side: c.side,
          body: c.body,
        };
      }
      return {
        path: c.path,
        line: c.line,
        side: c.side,
        body: c.body,
      };
    });

    const requestBody: Record<string, unknown> = {
      commit_id: payload.commitId,
      event: payload.event ?? 'COMMENT',
      body: payload.body,
    };
    if (comments.length > 0) {
      requestBody.comments = comments;
    }

    const created = await this.apiJson<{ id: number; html_url?: string }>(endpoint, {
      method: 'POST',
      body: requestBody,
      timeoutMs: this.publishTimeoutMs,
    });

    return {
      reviewId: String(created.id),
      reviewUrl:
        created.html_url ??
        `https://${ALLOWED_GITHUB_HOST}/${owner}/${repo}/pull/${prNumber}#pullrequestreview-${created.id}`,
    };
  }

  async listRecentReviews(
    owner: string,
    repo: string,
    prNumber: number,
  ): Promise<RemoteReviewSummary[]> {
    const rows = await this.apiJson<
      Array<{
        id: number;
        user?: { login?: string };
        commit_id?: string | null;
        body?: string | null;
        state?: string;
        submitted_at?: string;
        html_url?: string;
      }>
    >(`/repos/${encodeSegment(owner)}/${encodeSegment(repo)}/pulls/${prNumber}/reviews?per_page=30`);

    return rows.map((row) => ({
      id: String(row.id),
      author: row.user?.login ?? 'unknown',
      commitId: row.commit_id ?? null,
      body: row.body ?? '',
      state: row.state ?? 'COMMENTED',
      submittedAt: row.submitted_at ?? '',
      url:
        row.html_url ??
        `https://${ALLOWED_GITHUB_HOST}/${owner}/${repo}/pull/${prNumber}#pullrequestreview-${row.id}`,
    }));
  }

  async compareCommits(
    owner: string,
    repo: string,
    base: string,
    head: string,
  ): Promise<CommitComparison> {
    const endpoint = `/repos/${encodeSegment(owner)}/${encodeSegment(repo)}/compare/${encodeURIComponent(base)}...${encodeURIComponent(head)}`;
    const data = await this.apiJson<{
      status?: string;
      ahead_by?: number;
      behind_by?: number;
      merge_base_commit?: { sha?: string };
      files?: Array<{
        filename: string;
        previous_filename?: string;
        status: string;
        sha?: string;
      }>;
    }>(endpoint);

    return {
      mergeBaseSha: data.merge_base_commit?.sha ?? base,
      status: data.status ?? 'unknown',
      aheadBy: data.ahead_by ?? 0,
      behindBy: data.behind_by ?? 0,
      files: (data.files ?? []).map((f) => ({
        filename: f.filename,
        previousFilename: f.previous_filename,
        status: f.status,
        sha: f.sha,
      })),
    };
  }

  async getIssue(owner: string, repo: string, issueNumber: number) {
    const endpoint = `/repos/${encodeSegment(owner)}/${encodeSegment(repo)}/issues/${issueNumber}`;
    const data = await this.apiJson<{
      number: number;
      title?: string;
      body?: string | null;
      state?: string;
      html_url?: string;
      labels?: Array<{ name?: string } | string>;
    }>(endpoint);

    return {
      number: data.number ?? issueNumber,
      title: data.title ?? `Issue #${issueNumber}`,
      body: data.body ?? '',
      state: data.state ?? 'open',
      url:
        data.html_url ??
        `https://${ALLOWED_GITHUB_HOST}/${owner}/${repo}/issues/${issueNumber}`,
      labels: (data.labels ?? [])
        .map((l) => (typeof l === 'string' ? l : l.name ?? ''))
        .filter(Boolean),
    };
  }
}

function encodeSegment(segment: string): string {
  return encodeURIComponent(segment);
}

function encodeRepoPath(repoPath: string): string {
  return repoPath
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/');
}

function mapPrState(state: string, mergedAt?: string | null): PullRequestState {
  if (mergedAt) return 'MERGED';
  return state.toUpperCase() === 'OPEN' ? 'OPEN' : 'CLOSED';
}

function normalizeFileStatus(status: string): FileChangeStatus {
  switch (status) {
    case 'added':
    case 'removed':
    case 'modified':
    case 'renamed':
    case 'copied':
    case 'changed':
    case 'unchanged':
      return status;
    default:
      return 'modified';
  }
}

function decodeBase64Content(encoded: string, reportedSize: number | null): RawFileContent {
  const buffer = Buffer.from(encoded.replace(/\s+/g, ''), 'base64');
  if (isBinaryBuffer(buffer)) {
    return {
      kind: 'binary',
      content: null,
      size: reportedSize ?? buffer.length,
      note: `Binary file (${formatBytes(reportedSize ?? buffer.length)}).`,
    };
  }
  const text = buffer.toString('utf8');
  if (isLfsPointer(text)) {
    return {
      kind: 'lfs',
      content: null,
      size: reportedSize ?? buffer.length,
      note: 'Git LFS pointer file — binary content is stored outside standard Git blobs.',
    };
  }
  return {
    kind: 'text',
    content: text,
    size: reportedSize ?? buffer.length,
  };
}

function classifyGhError(rawMessage: string): GitHubGatewayError {
  const sanitized = rawMessage
    .replace(/gh[opusr]_[A-Za-z0-9_]+/g, '[REDACTED_TOKEN]')
    .replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]')
    .slice(0, 600);

  if (/not logged in|authentication failed|HTTP 401/i.test(sanitized)) {
    return new GitHubGatewayError(
      'GitHub CLI is not authenticated. Run `gh auth login --hostname github.com`.',
      'NOT_AUTHENTICATED',
      401,
    );
  }
  if (/rate limit|HTTP 429/i.test(sanitized)) {
    return new GitHubGatewayError(
      'GitHub API rate limit exceeded. Wait before retrying.',
      'RATE_LIMITED',
      429,
    );
  }
  if (/HTTP 403/i.test(sanitized)) {
    return new GitHubGatewayError(
      'GitHub refused access (403 Forbidden). Check repository permissions and token scopes.',
      'FORBIDDEN',
      403,
    );
  }
  if (/HTTP 404/i.test(sanitized)) {
    return new GitHubGatewayError(
      'Requested GitHub resource was not found (404).',
      'NOT_FOUND',
      404,
    );
  }
  if (/HTTP 422/i.test(sanitized)) {
    return new GitHubGatewayError(
      `GitHub rejected the request payload (422): ${sanitized}`,
      'VALIDATION',
      422,
    );
  }
  if (/HTTP 5\d\d|EOF|connection reset|ECONNRESET/i.test(sanitized)) {
    return new GitHubGatewayError(
      `Transient GitHub or network error: ${sanitized}`,
      'UNKNOWN',
      502,
      true,
    );
  }
  return new GitHubGatewayError(
    sanitized || 'GitHub CLI command failed.',
    'UNKNOWN',
  );
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

interface GhGraphqlPrNode {
  number: number;
  title: string;
  state: 'OPEN' | 'CLOSED' | 'MERGED' | string;
  isDraft?: boolean;
  url: string;
  createdAt: string;
  updatedAt: string;
  baseRefName?: string;
  headRefName?: string;
  additions?: number;
  deletions?: number;
  changedFiles?: number;
  author?: { login?: string; avatarUrl?: string | null } | null;
  repository?: { name: string; owner: { login: string } } | null;
  labels?: { nodes?: Array<{ name?: string } | null> } | null;
  reviewRequests?: {
    nodes?: Array<{
      requestedReviewer?: { login?: string; combinedSlug?: string; name?: string } | null;
    } | null>;
  } | null;
}

function mapGraphqlPrNode(
  node: GhGraphqlPrNode,
  owner: string,
  repo: string,
): PullRequestSummary {
  const normalizedState: PullRequestState =
    node.state === 'MERGED'
      ? 'MERGED'
      : node.state === 'CLOSED'
        ? 'CLOSED'
        : 'OPEN';
  const labels = (node.labels?.nodes ?? [])
    .map((l) => l?.name)
    .filter((name): name is string => Boolean(name));
  const requestedTeams: string[] = [];
  const requestedReviewers: string[] = [];
  for (const req of node.reviewRequests?.nodes ?? []) {
    const rev = req?.requestedReviewer;
    if (!rev) continue;
    if (rev.combinedSlug) requestedTeams.push(rev.combinedSlug);
    else if (rev.name) requestedTeams.push(rev.name);
    else if (rev.login) requestedReviewers.push(rev.login);
  }
  return {
    owner,
    repo,
    number: node.number,
    title: node.title,
    state: normalizedState,
    draft: Boolean(node.isDraft),
    author: node.author?.login ?? 'unknown',
    authorAvatarUrl: node.author?.avatarUrl ?? null,
    baseRef: node.baseRefName ?? 'main',
    headRef: node.headRefName ?? '',
    createdAt: node.createdAt,
    updatedAt: node.updatedAt,
    url: node.url,
    additions: typeof node.additions === 'number' ? node.additions : undefined,
    deletions: typeof node.deletions === 'number' ? node.deletions : undefined,
    changedFiles: typeof node.changedFiles === 'number' ? node.changedFiles : undefined,
    labels: labels.length > 0 ? labels : undefined,
    requestedTeams: requestedTeams.length > 0 ? requestedTeams : undefined,
    requestedReviewers: requestedReviewers.length > 0 ? requestedReviewers : undefined,
  };
}

interface GhRestPr {
  number: number;
  title: string;
  body: string | null;
  state: string;
  draft?: boolean;
  merged_at?: string | null;
  html_url: string;
  created_at: string;
  updated_at: string;
  additions?: number;
  deletions?: number;
  changed_files?: number;
  user?: { login?: string; avatar_url?: string };
  base: { ref: string; sha: string; repo?: { full_name: string } | null };
  head: { ref: string; sha: string; repo?: { full_name: string } | null };
}

interface GhTimelineEvent {
  event?: string;
  source?: { issue?: {
    number: number;
    body?: string | null;
    repository_url?: string;
    pull_request?: unknown;
  } };
}

export function extractStackReferences(body: string, owner: string, repo: string): number[] {
  const found = new Set<number>();
  const escapedOwner = owner.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const escapedRepo = repo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const urlPattern = new RegExp(`https://github\\.com/${escapedOwner}/${escapedRepo}/pull/(\\d+)`, 'gi');
  for (const line of body.split('\n')) {
    if (!/\b(?:stack(?:ed|ing)?\s+on|depends?\s+on|builds?\s+on|continuation\s+of|base\s+is|based\s+on)\b/i.test(line)) continue;
    for (const match of line.matchAll(/(?<![\w/])#(\d+)\b/g)) found.add(Number(match[1]));
    for (const match of line.matchAll(urlPattern)) found.add(Number(match[1]));
  }
  return [...found];
}

interface GhRestPrFile {
  filename: string;
  previous_filename?: string;
  status: string;
  additions?: number;
  deletions?: number;
  changes?: number;
  sha?: string;
  patch?: string;
}

interface GhContentsResponse {
  name?: string;
  path?: string;
  type?: string;
  size?: number;
  sha?: string;
  encoding?: string;
  content?: string;
}

interface GhGraphqlConversationsResponse {
  data?: {
    repository?: {
      pullRequest?: {
        reviewThreads?: {
          nodes?: Array<{
            id: string;
            path: string;
            line?: number | null;
            startLine?: number | null;
            originalLine?: number | null;
            diffSide?: string | null;
            startDiffSide?: string | null;
            isResolved?: boolean;
            isOutdated?: boolean;
            comments?: {
              nodes?: Array<{
                id: string;
                databaseId?: number | null;
                body: string;
                createdAt: string;
                updatedAt: string;
                url: string;
                author?: { login?: string } | null;
              } | null>;
            };
          } | null>;
        };
        comments?: {
          nodes?: Array<{
            id: string;
            body: string;
            createdAt: string;
            url: string;
            author?: { login?: string } | null;
          } | null>;
        };
        reviews?: {
          nodes?: Array<{
            id: string;
            body: string;
            state: string;
            submittedAt?: string | null;
            url: string;
            author?: { login?: string } | null;
          } | null>;
        };
      } | null;
    } | null;
  };
}
