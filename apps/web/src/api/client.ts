import type {
  AgentReviewFinding,
  AgentReviewRun,
  AiModelsCatalog,
  AiUsageSummary,
  AiUsageOverview,
  CacheOverview,
  PurgeCacheInput,
  ChatMessage,
  ChatThread,
  CodeExplanation,
  CreateChatThreadInput,
  CreateDraftInput,
  CreateReviewAgentInput,
  CreateStackInput,
  DraftAgentWithAiInput,
  DraftAgentWithAiResult,
  DraftComment,
  LaunchAgentReviewsInput,
  ProposeChatReviewCommentsInput,
  ProposeChatReviewCommentsResult,
  ReviewAgent,
  UpdateAgentFindingInput,
  UpdateReviewAgentInput,
  DiscoveredStack,
  ExplainSelectionInput,
  FileContentPayload,
  GenerateGuidedReviewInput,
  GeneratePrRecapInput,
  GenerateStackRecapInput,
  GhDiagnostics,
  GuidedReviewGenerationStatus,
  GuidedReviewPreview,
  GuidedReviewSession,
  LinkedSpecRecord,
  PrComplexityScore,
  PrContextPackSummary,
  PrConversations,
  PrStack,
  PublishAttempt,
  PublishReviewInput,
  PublishReviewResult,
  PullRequestKey,
  PullRequestSnapshot,
  PullRequestSummary,
  RecapContextPreview,
  RecapDocument,
  RecapGenerationStatus,
  RecapRecord,
  ResolveAmbiguousAttemptInput,
  ReviewSummaryDraft,
  SendChatMessageInput,
  SendChatMessageResult,
  SessionInfo,
  SavedPrQuery,
  StackAnalysis,
  StackComplexityScore,
  ToggleViewedInput,
  UpdateChatThreadInput,
  UpdateDraftInput,
  UpdateGuidedStopStateInput,
  UpdatePreferencesInput,
  UpdateStackInput,
  UpsertManualSpecInput,
  UserPreferences,
} from '@pr-studio/contracts';

let cachedSession: SessionInfo | null = null;
let sessionPromise: Promise<SessionInfo> | null = null;

export class ApiRequestError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

export async function getSessionInfo(): Promise<SessionInfo> {
  if (cachedSession) return cachedSession;
  if (!sessionPromise) {
    sessionPromise = fetch('/api/session', { credentials: 'same-origin' })
      .then(async (res) => {
        if (!res.ok) {
          throw new ApiRequestError('Failed to establish local session.', res.status);
        }
        const info = (await res.json()) as SessionInfo;
        cachedSession = info;
        return info;
      })
      .finally(() => {
        sessionPromise = null;
      });
  }
  return sessionPromise;
}

type RequestOptions = {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal;
};

export interface RepositoryWorkspaceState {
  path: string | null;
  revision: string | null;
  managedClone?: { enabled: boolean; cloned: boolean };
}

async function request<T>(url: string, options?: RequestOptions): Promise<T> {
  try {
    return await sendRequest<T>(url, options);
  } catch (error) {
    // The server issues a new session token on every restart; a tab opened before
    // the restart would otherwise have every mutation rejected until a reload.
    if (error instanceof ApiRequestError && error.code === 'INVALID_SESSION_TOKEN') {
      cachedSession = null;
      return sendRequest<T>(url, options);
    }
    throw error;
  }
}

async function sendRequest<T>(url: string, options?: RequestOptions): Promise<T> {
  const method = options?.method ?? 'GET';
  const headers: Record<string, string> = {};

  if (options?.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  if (method !== 'GET') {
    const session = await getSessionInfo();
    headers['X-PR-Studio-Token'] = session.token;
  }

  const response = await fetch(url, {
    method,
    headers,
    body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
    signal: options?.signal,
    credentials: 'same-origin',
  });

  if (response.status === 204) {
    return undefined as T;
  }

  const text = await response.text();
  const data = text ? (JSON.parse(text) as unknown) : null;

  if (!response.ok) {
    const errObj = (data ?? {}) as { error?: string; code?: string; details?: unknown };
    throw new ApiRequestError(
      errObj.error ?? `Request failed (${response.status})`,
      response.status,
      errObj.code,
      errObj.details,
    );
  }

  return data as T;
}

export const api = {
  getRepositoryWorkspace: (owner: string, repo: string) =>
    request<RepositoryWorkspaceState>(`/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/workspace`),
  linkRepositoryWorkspace: (owner: string, repo: string, path: string | null) =>
    request<RepositoryWorkspaceState>(`/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/workspace`, { method: 'PUT', body: { path } }),
  setManagedClone: (owner: string, repo: string, enabled: boolean) =>
    request<RepositoryWorkspaceState['managedClone']>(`/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/managed-clone`, { method: 'PUT', body: { enabled } }),
  getUsageOverview: (month: string) => request<AiUsageOverview>(`/api/usage?month=${encodeURIComponent(month)}`),
  getCacheOverview: () => request<CacheOverview>('/api/cache'),
  purgeCache: (input: PurgeCacheInput) => request<{ status: string }>('/api/cache/purge', { method: 'POST', body: input }),
  getSession: () => getSessionInfo(),

  getGhDiagnostics: () => request<GhDiagnostics>('/api/diagnostics/gh'),

  getAiModels: (refresh = false) =>
    request<AiModelsCatalog>(`/api/ai/models${refresh ? '?refresh=true' : ''}`),

  getPreferences: () => request<UserPreferences>('/api/preferences'),
  updatePreferences: (patch: UpdatePreferencesInput) =>
    request<UserPreferences>('/api/preferences', { method: 'PUT', body: patch }),

  parsePrUrl: (input: string) =>
    request<PullRequestKey>('/api/pull-requests/parse-url', {
      method: 'POST',
      body: { input },
    }),

  listPullRequests: (owner: string, repo: string, state: 'open' | 'closed' | 'all' = 'open') =>
    request<PullRequestSummary[]>(
      `/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls?state=${state}`,
    ),

  searchPullRequests: (params: {
    preset?: 'repo' | 'review_requested' | 'team_review' | 'authored' | 'custom';
    repo?: string;
    owner?: string;
    author?: string;
    authors?: string[];
    team?: string;
    state?: SavedPrQuery['state'];
    text?: string;
    limit?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params.preset) qs.set('preset', params.preset);
    if (params.repo) qs.set('repo', params.repo);
    if (params.owner) qs.set('owner', params.owner);
    if (params.author) qs.set('author', params.author);
    if (params.authors?.length) qs.set('authors', params.authors.join(','));
    if (params.team) qs.set('team', params.team);
    if (params.state) qs.set('state', params.state);
    if (params.text) qs.set('text', params.text);
    if (params.limit) qs.set('limit', String(params.limit));
    return request<{ query: string; items: PullRequestSummary[] }>(
      `/api/pull-requests/search?${qs.toString()}`,
    );
  },

  getPrSnapshot: (
    owner: string,
    repo: string,
    number: number,
    options?: { refresh?: boolean; snapshotId?: string },
  ) => {
    const params = new URLSearchParams();
    if (options?.refresh) params.set('refresh', 'true');
    if (options?.snapshotId) params.set('snapshotId', options.snapshotId);
    const qs = params.toString();
    return request<PullRequestSnapshot>(
      `/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${number}/snapshot${qs ? `?${qs}` : ''}`,
    );
  },

  getFileContent: (
    owner: string,
    repo: string,
    number: number,
    snapshotId: string,
    filePath: string,
  ) => {
    const params = new URLSearchParams({ snapshotId, path: filePath });
    return request<FileContentPayload>(
      `/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${number}/file-content?${params.toString()}`,
    );
  },

  getChatWorkspaceFile: (
    owner: string,
    repo: string,
    number: number,
    revision: string,
    filePath: string,
  ) => {
    const params = new URLSearchParams({ revision, path: filePath });
    return request<FileContentPayload>(
      `/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${number}/chat/workspace-file?${params.toString()}`,
    );
  },

  toggleFileViewed: (
    owner: string,
    repo: string,
    number: number,
    input: ToggleViewedInput,
  ) =>
    request<{ path: string; viewed: boolean }>(
      `/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${number}/viewed`,
      { method: 'PUT', body: input },
    ),
  toggleFilesViewed: (
    owner: string,
    repo: string,
    number: number,
    inputs: ToggleViewedInput[],
  ) =>
    request<{ paths: string[]; viewed: boolean }>(
      `/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${number}/viewed/batch`,
      { method: 'PUT', body: inputs },
    ),

  getConversations: (owner: string, repo: string, number: number) =>
    request<PrConversations>(
      `/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${number}/conversations`,
    ),

  getDraftBundle: (owner: string, repo: string, number: number) =>
    request<{
      drafts: DraftComment[];
      summaryDraft: ReviewSummaryDraft | null;
      publishAttempts: PublishAttempt[];
    }>(
      `/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${number}/drafts`,
    ),

  createDraft: (owner: string, repo: string, number: number, input: CreateDraftInput) =>
    request<DraftComment>(
      `/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${number}/drafts`,
      { method: 'POST', body: input },
    ),

  updateDraft: (draftId: string, input: UpdateDraftInput) =>
    request<DraftComment>(`/api/drafts/${encodeURIComponent(draftId)}`, {
      method: 'PATCH',
      body: input,
    }),

  deleteDraft: (draftId: string) =>
    request<void>(`/api/drafts/${encodeURIComponent(draftId)}`, { method: 'DELETE' }),

  saveReviewSummaryDraft: (
    owner: string,
    repo: string,
    number: number,
    input: { snapshotId: string; headSha: string; body: string },
  ) =>
    request<ReviewSummaryDraft>(
      `/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${number}/review-summary-draft`,
      { method: 'PUT', body: input },
    ),

  publishReview: (owner: string, repo: string, number: number, input: PublishReviewInput) =>
    request<PublishReviewResult>(
      `/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${number}/publish-review`,
      { method: 'POST', body: input },
    ),

  resolvePublishAttempt: (attemptId: string, input: ResolveAmbiguousAttemptInput) =>
    request<PublishReviewResult>(
      `/api/publish-attempts/${encodeURIComponent(attemptId)}/resolve`,
      { method: 'POST', body: input },
    ),

  previewPrRecap: (owner: string, repo: string, number: number, snapshotId?: string) => {
    const qs = snapshotId ? `?snapshotId=${encodeURIComponent(snapshotId)}` : '';
    return request<RecapContextPreview>(
      `/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${number}/recap/preview${qs}`,
    );
  },

  listPrRecaps: (owner: string, repo: string, number: number, snapshotId?: string) => {
    const qs = snapshotId ? `?snapshotId=${encodeURIComponent(snapshotId)}` : '';
    return request<RecapRecord[]>(
      `/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${number}/recaps${qs}`,
    );
  },

  generatePrRecap: (
    owner: string,
    repo: string,
    number: number,
    input: GeneratePrRecapInput,
    signal?: AbortSignal,
  ) =>
    request<RecapRecord>(
      `/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${number}/recaps/generate`,
      { method: 'POST', body: input, signal },
    ),
  getPrRecapGenerationStatus: (owner: string, repo: string, number: number) =>
    request<RecapGenerationStatus | null>(
      `/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${number}/recaps/generation-status`,
    ),
  cancelPrRecap: (owner: string, repo: string, number: number) =>
    request<{ status: string }>(
      `/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${number}/recaps/cancel`,
      { method: 'POST' },
    ),

  saveRecapEdits: (recapId: string, editedDocument: RecapDocument) =>
    request<RecapRecord>(`/api/recaps/${encodeURIComponent(recapId)}/edits`, {
      method: 'PUT',
      body: { editedDocument },
    }),

  explainSelection: (
    owner: string,
    repo: string,
    number: number,
    input: ExplainSelectionInput,
    signal?: AbortSignal,
  ) =>
    request<CodeExplanation>(
      `/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${number}/explain-selection`,
      { method: 'POST', body: input, signal },
    ),

  listStacks: () => request<PrStack[]>('/api/stacks'),
  discoverPrStack: (owner: string, repo: string, number: number, refresh = false) =>
    request<DiscoveredStack>(
      `/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${number}/stack${refresh ? '?refresh=true' : ''}`,
    ),
  preparePrStackRecap: (owner: string, repo: string, number: number) =>
    request<PrStack>(
      `/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${number}/stack/recap-scope`,
      { method: 'POST' },
    ),
  createStack: (input: CreateStackInput) =>
    request<PrStack>('/api/stacks', { method: 'POST', body: input }),
  updateStack: (stackId: string, input: UpdateStackInput) =>
    request<PrStack>(`/api/stacks/${encodeURIComponent(stackId)}`, {
      method: 'PATCH',
      body: input,
    }),
  deleteStack: (stackId: string) =>
    request<void>(`/api/stacks/${encodeURIComponent(stackId)}`, { method: 'DELETE' }),
  analyzeStack: (stackId: string, refresh = false) =>
    request<StackAnalysis>(
      `/api/stacks/${encodeURIComponent(stackId)}/analysis${refresh ? '?refresh=true' : ''}`,
    ),
  previewStackRecap: (stackId: string) =>
    request<RecapContextPreview>(`/api/stacks/${encodeURIComponent(stackId)}/recap/preview`),
  listStackRecaps: (stackId: string) =>
    request<RecapRecord[]>(`/api/stacks/${encodeURIComponent(stackId)}/recaps`),
  generateStackRecap: (
    stackId: string,
    input: GenerateStackRecapInput,
    signal?: AbortSignal,
  ) =>
    request<RecapRecord>(`/api/stacks/${encodeURIComponent(stackId)}/recaps/generate`, {
      method: 'POST',
      body: input,
      signal,
    }),
  getStackRecapGenerationStatus: (stackId: string) =>
    request<RecapGenerationStatus | null>(
      `/api/stacks/${encodeURIComponent(stackId)}/recaps/generation-status`,
    ),
  cancelStackRecap: (stackId: string) =>
    request<{ status: string }>(
      `/api/stacks/${encodeURIComponent(stackId)}/recaps/cancel`,
      { method: 'POST' },
    ),

  // --- v2: Complexity, Token/Cost Usage, Linked Tech Specs, Context Pack & AI Chat ---
  getPrComplexity: (owner: string, repo: string, number: number, snapshotId?: string) => {
    const qs = snapshotId ? `?snapshotId=${encodeURIComponent(snapshotId)}` : '';
    return request<PrComplexityScore>(
      `/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${number}/complexity${qs}`,
    );
  },

  getStackComplexity: (stackId: string) =>
    request<StackComplexityScore>(
      `/api/stacks/${encodeURIComponent(stackId)}/complexity`,
    ),

  getPrUsage: (owner: string, repo: string, number: number) =>
    request<AiUsageSummary>(
      `/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${number}/usage`,
    ),

  getStackUsage: (stackId: string) =>
    request<AiUsageSummary>(`/api/stacks/${encodeURIComponent(stackId)}/usage`),

  listLinkedSpecs: (
    owner: string,
    repo: string,
    number: number,
    options?: { refresh?: boolean; snapshotId?: string },
  ) => {
    const params = new URLSearchParams();
    if (options?.refresh) params.set('refresh', 'true');
    if (options?.snapshotId) params.set('snapshotId', options.snapshotId);
    const qs = params.toString();
    return request<LinkedSpecRecord[]>(
      `/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${number}/specs${qs ? `?${qs}` : ''}`,
    );
  },

  upsertManualSpec: (
    owner: string,
    repo: string,
    number: number,
    input: UpsertManualSpecInput,
  ) =>
    request<LinkedSpecRecord>(
      `/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${number}/specs`,
      { method: 'POST', body: input },
    ),

  deleteLinkedSpec: (specId: string) =>
    request<void>(`/api/specs/${encodeURIComponent(specId)}`, { method: 'DELETE' }),

  getContextPackSummary: (owner: string, repo: string, number: number) =>
    request<PrContextPackSummary | null>(
      `/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${number}/context-pack`,
    ),

  listChatThreads: (owner: string, repo: string, number: number) =>
    request<ChatThread[]>(
      `/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${number}/chat/threads`,
    ),

  createChatThread: (
    owner: string,
    repo: string,
    number: number,
    input?: CreateChatThreadInput,
  ) =>
    request<ChatThread>(
      `/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${number}/chat/threads`,
      { method: 'POST', body: input ?? {} },
    ),

  updateChatThread: (threadId: string, input: UpdateChatThreadInput) =>
    request<ChatThread>(`/api/chat/threads/${encodeURIComponent(threadId)}`, {
      method: 'PATCH',
      body: input,
    }),

  deleteChatThread: (threadId: string) =>
    request<void>(`/api/chat/threads/${encodeURIComponent(threadId)}`, {
      method: 'DELETE',
    }),

  listChatMessages: (threadId: string) =>
    request<ChatMessage[]>(
      `/api/chat/threads/${encodeURIComponent(threadId)}/messages`,
    ),

  sendChatMessage: (
    owner: string,
    repo: string,
    number: number,
    threadId: string,
    input: SendChatMessageInput,
    signal?: AbortSignal,
  ) =>
    request<SendChatMessageResult>(
      `/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${number}/chat/threads/${encodeURIComponent(threadId)}/messages`,
      { method: 'POST', body: input, signal },
    ),

  proposeChatReviewComments: (
    owner: string,
    repo: string,
    number: number,
    threadId: string,
    input: ProposeChatReviewCommentsInput,
    signal?: AbortSignal,
  ) =>
    request<ProposeChatReviewCommentsResult>(
      `/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${number}/chat/threads/${encodeURIComponent(threadId)}/review-comments`,
      { method: 'POST', body: input, signal },
    ),

  previewPrGuidedReview: (owner: string, repo: string, number: number, snapshotId?: string) => {
    const qs = snapshotId ? `?snapshotId=${encodeURIComponent(snapshotId)}` : '';
    return request<GuidedReviewPreview>(
      `/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${number}/guided-review/preview${qs}`,
    );
  },

  getLatestPrGuidedReview: (owner: string, repo: string, number: number, snapshotId?: string) => {
    const qs = snapshotId ? `?snapshotId=${encodeURIComponent(snapshotId)}` : '';
    return request<GuidedReviewSession | null>(
      `/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${number}/guided-review${qs}`,
    );
  },

  getPrGuidedReviewGenerationStatus: (owner: string, repo: string, number: number) =>
    request<GuidedReviewGenerationStatus>(
      `/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${number}/guided-review/generation-status`,
    ),

  generatePrGuidedReview: (
    owner: string,
    repo: string,
    number: number,
    input: GenerateGuidedReviewInput,
  ) =>
    request<GuidedReviewSession>(
      `/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${number}/guided-review/generate`,
      { method: 'POST', body: input },
    ),

  cancelPrGuidedReview: (owner: string, repo: string, number: number) =>
    request<{ status: string }>(
      `/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${number}/guided-review/cancel`,
      { method: 'POST' },
    ),

  updateGuidedReviewState: (reviewId: string, patch: UpdateGuidedStopStateInput) =>
    request<GuidedReviewSession>(
      `/api/guided-reviews/${encodeURIComponent(reviewId)}/state`,
      { method: 'PATCH', body: patch },
    ),

  // --- Review Agents & Multi-Agent PR Runs ---
  listReviewAgents: () =>
    request<{ agents: ReviewAgent[] }>('/api/agents').then((res) => res.agents),

  createReviewAgent: (input: CreateReviewAgentInput) =>
    request<ReviewAgent>('/api/agents', { method: 'POST', body: input }),

  updateReviewAgent: (agentId: string, input: UpdateReviewAgentInput) =>
    request<ReviewAgent>(`/api/agents/${encodeURIComponent(agentId)}`, {
      method: 'PATCH',
      body: input,
    }),

  deleteReviewAgent: (agentId: string) =>
    request<void>(`/api/agents/${encodeURIComponent(agentId)}`, { method: 'DELETE' }),

  draftAgentWithAi: (input: DraftAgentWithAiInput, signal?: AbortSignal) =>
    request<DraftAgentWithAiResult>('/api/agents/draft-with-ai', {
      method: 'POST',
      body: input,
      signal,
    }),

  listAgentReviewRuns: (owner: string, repo: string, number: number) =>
    request<{ runs: AgentReviewRun[] }>(
      `/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${number}/agent-runs`,
    ).then((res) => res.runs),

  launchAgentReviews: (
    owner: string,
    repo: string,
    number: number,
    input: LaunchAgentReviewsInput,
  ) =>
    request<{ runs: AgentReviewRun[] }>(
      `/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${number}/agent-runs`,
      { method: 'POST', body: input },
    ).then((res) => res.runs),

  cancelAgentReviewRun: (runId: string) =>
    request<AgentReviewRun>(`/api/agent-runs/${encodeURIComponent(runId)}/cancel`, {
      method: 'POST',
    }),

  deleteAgentReviewRun: (runId: string, deleteDrafts = false) =>
    request<void>(
      `/api/agent-runs/${encodeURIComponent(runId)}${deleteDrafts ? '?deleteDrafts=true' : ''}`,
      { method: 'DELETE' },
    ),

  updateAgentFinding: (findingId: string, input: UpdateAgentFindingInput) =>
    request<AgentReviewFinding>(`/api/agent-findings/${encodeURIComponent(findingId)}`, {
      method: 'PATCH',
      body: input,
    }),
};
