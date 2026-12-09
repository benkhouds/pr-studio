import type {
  DiffSide,
  FileChangeStatus,
  FileContentKind,
  GhDiagnostics,
  PrConversations,
  PullRequestState,
  PullRequestSummary,
} from '@pr-studio/contracts';

export type GitHubErrorCode =
  | 'NOT_INSTALLED'
  | 'NOT_AUTHENTICATED'
  | 'RATE_LIMITED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'TIMEOUT'
  | 'VALIDATION'
  | 'UNKNOWN';

export class GitHubGatewayError extends Error {
  constructor(
    message: string,
    public readonly code: GitHubErrorCode,
    public readonly statusCode?: number,
    public readonly uncertainOutcome = false,
  ) {
    super(message);
    this.name = 'GitHubGatewayError';
  }
}

export interface RawPrFile {
  path: string;
  previousPath: string | null;
  status: FileChangeStatus;
  additions: number;
  deletions: number;
  changes: number;
  blobSha: string | null;
  patch: string | null;
}

export interface RawPrSnapshot {
  owner: string;
  repo: string;
  number: number;
  title: string;
  body: string;
  state: PullRequestState;
  draft: boolean;
  author: string;
  baseRef: string;
  baseSha: string;
  mergeBaseSha: string;
  headRef: string;
  headSha: string;
  url: string;
  createdAt: string;
  updatedAt: string;
  additions: number;
  deletions: number;
  changedFilesCount: number;
  files: RawPrFile[];
}

export interface RawFileContent {
  kind: FileContentKind;
  content: string | null;
  size: number | null;
  note?: string;
}

export interface PublishReviewCommentPayload {
  path: string;
  side: DiffSide;
  line: number;
  startLine?: number;
  startSide?: DiffSide;
  body: string;
}

export interface PublishReviewGatewayPayload {
  commitId: string;
  body: string;
  comments: PublishReviewCommentPayload[];
  event?: import('@pr-studio/contracts').ReviewEvent;
}

export interface RemoteReviewSummary {
  id: string;
  author: string;
  commitId: string | null;
  body: string;
  state: string;
  submittedAt: string;
  url: string;
}

export interface CommitComparison {
  mergeBaseSha: string;
  status: string;
  aheadBy: number;
  behindBy: number;
  files: Array<{
    filename: string;
    previousFilename?: string;
    status: string;
    sha?: string;
  }>;
}

export interface RawGitHubIssue {
  number: number;
  title: string;
  body: string;
  state: string;
  url: string;
  labels: string[];
}

export interface GitHubGateway {
  getDiagnostics(): Promise<GhDiagnostics>;
  listPullRequests(
    owner: string,
    repo: string,
    state?: 'open' | 'closed' | 'all',
  ): Promise<PullRequestSummary[]>;
  searchPullRequests?(query: string, limit?: number): Promise<PullRequestSummary[]>;
  getRepositoryTree?(owner: string, repo: string, ref: string): Promise<{ paths: string[]; truncated: boolean }>;
  getPullRequestSnapshot(owner: string, repo: string, prNumber: number): Promise<RawPrSnapshot>;
  getFileContent(
    owner: string,
    repo: string,
    filePath: string,
    ref: string,
    blobSha?: string | null,
  ): Promise<RawFileContent>;
  getPullRequestConversations(
    owner: string,
    repo: string,
    prNumber: number,
  ): Promise<PrConversations>;
  getPullRequestHeadSha(owner: string, repo: string, prNumber: number): Promise<string>;
  publishReview(
    owner: string,
    repo: string,
    prNumber: number,
    payload: PublishReviewGatewayPayload,
  ): Promise<{ reviewId: string; reviewUrl: string }>;
  listRecentReviews(
    owner: string,
    repo: string,
    prNumber: number,
  ): Promise<RemoteReviewSummary[]>;
  compareCommits(
    owner: string,
    repo: string,
    base: string,
    head: string,
  ): Promise<CommitComparison>;
  getIssue?(owner: string, repo: string, issueNumber: number): Promise<RawGitHubIssue>;
  getStackNeighbors?(
    owner: string,
    repo: string,
    snapshot: { number: number; body: string; baseRef: string; headRef: string },
  ): Promise<{ parents: number[]; children: number[] }>;
}
