import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  type AgentFindingSeverity,
  type AgentFindingStatus,
  type AgentReviewFinding,
  type AgentReviewRun,
  type AgentReviewRunStatus,
  type AiModelUsageBreakdown,
  type AiOperationKind,
  type AiProviderKind,
  type AiUsageRecord,
  type AiUsageSummary,
  type CacheOverview,
  type PurgeCacheInput,
  type ChatCodeAttachment,
  type ChatMessage,
  type ChatThread,
  type CodeCitation,
  type CreateChatThreadInput,
  type CreateDraftInput,
  type CreateReviewAgentInput,
  type CreateStackInput,
  type DiffSide,
  type DraftComment,
  type FileContentPayload,
  type GuidedFinding,
  type GuidedReviewDepth,
  type GuidedReviewDocument,
  type GuidedReviewSession,
  type GuidedStop,
  type LinkedSpecRecord,
  type ModelRoutingTier,
  type PrComplexityScore,
  type PrContextPackSummary,
  type PrStack,
  type PublishAttempt,
  type ReviewAgent,
  type ReviewAgentIcon,
  type ReviewEvent,
  type PublishAttemptStatus,
  type PullRequestSnapshot,
  type RecapDocument,
  type RecapRecord,
  type ReviewSummaryDraft,
  type StackComplexityScore,
  type UpdateChatThreadInput,
  type UpdateDraftInput,
  type UpdatePreferencesInput,
  type UpdateReviewAgentInput,
  type UpdateStackInput,
  type UpsertManualSpecInput,
  type UserPreferences,
  userPreferencesSchema,
} from '@pr-studio/contracts';

export interface ViewedFileState {
  path: string;
  snapshotId: string;
  blobSha: string | null;
  viewed: boolean;
  updatedAt: string;
}

export interface CreateRecapRecordInput {
  scopeKind: 'pr' | 'stack';
  scopeKey: string;
  snapshotIds: string[];
  provider: string;
  model: string;
  generatedDocument: RecapDocument;
  rejectedCitationsCount: number;
  usage?: AiUsageRecord | null;
  complexity?: PrComplexityScore | StackComplexityScore | null;
  optimizationHint?: string | null;
}

export interface GuidedReviewPersistedState {
  activeStopId?: string | null;
  activeWaypointId?: string | null;
  stopStates?: Record<
    string,
    {
      reviewStatus?: GuidedStop['reviewStatus'];
      reviewerNote?: string | null;
      probeHistory?: GuidedStop['probeHistory'];
    }
  >;
  findingStates?: Record<
    string,
    {
      status?: GuidedFinding['status'];
      reviewerNote?: string | null;
      linkedDraftId?: string | null;
    }
  >;
  decisionStates?: Record<
    string,
    {
      selectedAnswer?: string | null;
      status?: 'open' | 'decided' | 'deferred';
      decidedAt?: string | null;
    }
  >;
}

export interface CreateGuidedReviewRecordInput {
  scopeKind: 'pr' | 'stack';
  scopeKey: string;
  snapshotIds: string[];
  depth: GuidedReviewDepth;
  provider: string;
  model: string;
  document: GuidedReviewDocument;
  initialState?: GuidedReviewPersistedState;
  rejectedCitationsCount: number;
  budgetReached?: boolean;
  usage?: AiUsageRecord | null;
}

export interface RecordAiUsageInput {
  scopeKind: 'pr' | 'stack';
  scopeKey: string;
  operation: AiOperationKind;
  provider: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  reasoningTokens: number;
  premiumRequests: number;
  aiCredits: number;
  costUsd: number;
  durationMs: number;
  complexityScore?: number;
  recommendedTier?: ModelRoutingTier;
  usedTier?: ModelRoutingTier;
  modelBreakdown: AiModelUsageBreakdown[];
  status?: AiUsageRecord['status'];
  usageKnown?: boolean;
  stage?: string;
  relatedPrKeys?: string[];
  error?: string;
}

export interface StoredContextPack {
  scopeKind: 'pr' | 'stack';
  scopeKey: string;
  snapshotId: string;
  packText: string;
  charCount: number;
  includedFileCount: number;
  hasRecap: boolean;
  hasSpecs: boolean;
  updatedAt: string;
}

export interface UpsertAutoSpecInput {
  kind: LinkedSpecRecord['kind'];
  title: string;
  url: string | null;
  repoPath: string | null;
  externalId: string | null;
  discoveredFrom: string;
  contentStatus: LinkedSpecRecord['contentStatus'];
  summary: string | null;
  content: string | null;
  acceptanceCriteria: string[];
  fetchedAt: string | null;
}

export interface AppendChatMessageInput {
  id?: string;
  workspaceContext?: ChatMessage['workspaceContext'];
  threadId: string;
  role: 'user' | 'assistant';
  content: string;
  provider?: string | null;
  model?: string | null;
  citations?: CodeCitation[];
  attachedContextPaths?: string[];
  attachment?: ChatCodeAttachment | null;
  usage?: AiUsageRecord | null;
}

export interface ReviewStore {
  getCache<T>(namespace: string, key: string): T | null;
  setCache(namespace: string, key: string, value: unknown, prKeys: string[], ttlMs: number | null, epoch: number): void;
  deleteCache(namespace: string, key: string): void;
  associateCache(namespace: string, key: string, prKeys: string[]): void;
  getRevisionPrKeys(owner: string, repo: string, revision: string): string[];
  getCacheEpoch(): number;
  advanceCacheEpoch(): void;
  markAiUsageFailed(id: string, error: string): void;
  purgeCache(input: PurgeCacheInput): void;
  getCacheOverview(): CacheOverview;
  listAiUsage(start?: string, end?: string): AiUsageRecord[];
  getPreferences(): UserPreferences;
  updatePreferences(patch: UpdatePreferencesInput): UserPreferences;

  saveSnapshot(snapshot: PullRequestSnapshot): void;
  getSnapshot(snapshotId: string, includePatches?: boolean): PullRequestSnapshot | null;
  getLatestSnapshot(
    owner: string,
    repo: string,
    prNumber: number,
    includePatches?: boolean,
  ): PullRequestSnapshot | null;
  getLatestSnapshotMetrics(
    owner: string,
    repo: string,
    prNumber: number,
  ): { additions: number; deletions: number; changedFilesCount: number } | null;
  getSnapshotFilePatch(snapshotId: string, path: string): string | null;

  getCachedFileContent(snapshotId: string, filePath: string): FileContentPayload | null;
  putCachedFileContent(payload: FileContentPayload): void;

  getViewedFiles(owner: string, repo: string, prNumber: number): Map<string, ViewedFileState>;
  setFileViewed(
    owner: string,
    repo: string,
    prNumber: number,
    path: string,
    snapshotId: string,
    blobSha: string | null,
    viewed: boolean,
  ): void;
  setFilesViewed(
    owner: string,
    repo: string,
    prNumber: number,
    inputs: Array<{
      path: string;
      snapshotId: string;
      blobSha: string | null;
      viewed: boolean;
    }>,
  ): void;

  listDrafts(owner: string, repo: string, prNumber: number): DraftComment[];
  getDraft(draftId: string): DraftComment | null;
  createDraft(owner: string, repo: string, prNumber: number, input: CreateDraftInput): DraftComment;
  updateDraft(draftId: string, input: UpdateDraftInput): DraftComment | null;
  deleteDraft(draftId: string): boolean;
  deleteDrafts(draftIds: string[]): void;

  getReviewSummaryDraft(owner: string, repo: string, prNumber: number): ReviewSummaryDraft | null;
  upsertReviewSummaryDraft(
    owner: string,
    repo: string,
    prNumber: number,
    snapshotId: string,
    headSha: string,
    body: string,
  ): ReviewSummaryDraft;
  clearReviewSummaryDraft(owner: string, repo: string, prNumber: number): void;

  listPublishAttempts(owner: string, repo: string, prNumber: number): PublishAttempt[];
  getPublishAttempt(attemptId: string): PublishAttempt | null;
  hasPendingPublishAttempt(owner: string, repo: string, prNumber: number): boolean;
  createPublishAttempt(input: {
    owner: string;
    repo: string;
    prNumber: number;
    snapshotId: string;
    headSha: string;
    draftIds: string[];
    overallBody: string;
    event?: ReviewEvent;
  }): PublishAttempt;
  updatePublishAttempt(
    attemptId: string,
    patch: {
      status: PublishAttemptStatus;
      remoteReviewId?: string | null;
      remoteReviewUrl?: string | null;
      errorMessage?: string | null;
    },
  ): PublishAttempt | null;

  listStacks(): PrStack[];
  getStack(stackId: string): PrStack | null;
  createStack(input: CreateStackInput): PrStack;
  updateStack(stackId: string, input: UpdateStackInput): PrStack | null;
  deleteStack(stackId: string): boolean;

  listRecaps(scopeKind: 'pr' | 'stack', scopeKey: string): RecapRecord[];
  getRecap(recapId: string): RecapRecord | null;
  createRecap(input: CreateRecapRecordInput): RecapRecord;
  saveRecapEdits(recapId: string, editedDocument: RecapDocument): RecapRecord | null;

  listGuidedReviews(scopeKind: 'pr' | 'stack', scopeKey: string): GuidedReviewSession[];
  getGuidedReview(reviewId: string): GuidedReviewSession | null;
  createGuidedReview(input: CreateGuidedReviewRecordInput): GuidedReviewSession;
  updateGuidedReviewState(
    reviewId: string,
    updater: (state: GuidedReviewPersistedState) => GuidedReviewPersistedState,
  ): GuidedReviewSession | null;

  recordAiUsage(input: RecordAiUsageInput): AiUsageRecord;
  getAiUsageSummary(scopeKind: 'pr' | 'stack', scopeKey: string): AiUsageSummary;

  getContextPack(scopeKind: 'pr' | 'stack', scopeKey: string): StoredContextPack | null;
  getContextPackSummary(scopeKind: 'pr' | 'stack', scopeKey: string): PrContextPackSummary | null;
  upsertContextPack(pack: Omit<StoredContextPack, 'updatedAt'>): StoredContextPack;

  listChatThreads(scopeKind: 'pr' | 'stack', scopeKey: string): ChatThread[];
  getChatThread(threadId: string): ChatThread | null;
  createChatThread(
    scopeKind: 'pr' | 'stack',
    scopeKey: string,
    input: CreateChatThreadInput & { defaultProvider: AiProviderKind; defaultModel?: string | null },
  ): ChatThread;
  updateChatThread(threadId: string, patch: UpdateChatThreadInput): ChatThread | null;
  deleteChatThread(threadId: string): boolean;
  listChatMessages(threadId: string): ChatMessage[];
  appendChatMessage(input: AppendChatMessageInput): ChatMessage;

  listLinkedSpecs(scopeKind: 'pr' | 'stack', scopeKey: string): LinkedSpecRecord[];
  replaceAutoLinkedSpecs(
    scopeKind: 'pr' | 'stack',
    scopeKey: string,
    specs: UpsertAutoSpecInput[],
  ): LinkedSpecRecord[];
  upsertManualSpec(
    scopeKind: 'pr' | 'stack',
    scopeKey: string,
    input: UpsertManualSpecInput,
    existingId?: string,
  ): LinkedSpecRecord;
  deleteLinkedSpec(specId: string): boolean;

  ensureDefaultReviewAgents(): void;
  listReviewAgents(): ReviewAgent[];
  getReviewAgent(id: string): ReviewAgent | null;
  createReviewAgent(input: CreateReviewAgentInput): ReviewAgent;
  updateReviewAgent(id: string, patch: UpdateReviewAgentInput): ReviewAgent | null;
  deleteReviewAgent(id: string): boolean;

  createAgentReviewRun(input: {
    owner: string;
    repo: string;
    prNumber: number;
    snapshotId: string;
    headSha: string;
    agent: ReviewAgent;
    codeAccessMode: 'pr-checkout' | 'diff-only';
    provider: AiProviderKind;
    model: string;
  }): AgentReviewRun;
  updateAgentReviewRun(
    runId: string,
    patch: {
      status?: AgentReviewRunStatus;
      codeView?: AgentReviewRun['codeView'];
      provider?: AiProviderKind;
      model?: string;
      summary?: string | null;
      error?: string | null;
      aiCredits?: number;
      costUsd?: number;
      durationMs?: number;
      completedAt?: string | null;
    },
  ): AgentReviewRun | null;
  replaceAgentReviewFindings(
    runId: string,
    findings: Array<Omit<AgentReviewFinding, 'id' | 'runId' | 'draftActive'>>,
  ): AgentReviewFinding[];
  getAgentReviewRun(runId: string): AgentReviewRun | null;
  listAgentReviewRuns(owner: string, repo: string, prNumber: number): AgentReviewRun[];
  deleteAgentReviewRun(runId: string): boolean;
  getAgentReviewFinding(
    findingId: string,
  ): { finding: AgentReviewFinding; run: AgentReviewRun } | null;
  updateAgentReviewFinding(
    findingId: string,
    patch: {
      commentBody?: string;
      draftId?: string | null;
      status?: AgentFindingStatus;
    },
  ): AgentReviewFinding | null;
}

export class SqliteReviewStore implements ReviewStore {
  constructor(
    private readonly db: Database.Database,
    private readonly maxFileCacheEntries = 250,
  ) {}

  getCache<T>(namespace: string, key: string): T | null {
    const row = this.db.prepare(
      'SELECT payload_json FROM cache_entries WHERE namespace = ? AND cache_key = ? AND (expires_at IS NULL OR expires_at > ?)',
    ).get(namespace, key, Date.now()) as { payload_json: string } | undefined;
    return row ? JSON.parse(row.payload_json) as T : null;
  }

  setCache(namespace: string, key: string, value: unknown, prKeys: string[], ttlMs: number | null, epoch: number): void {
    if (this.getCacheEpoch() !== epoch) return;
    this.db.prepare('DELETE FROM cache_entries WHERE expires_at <= ?').run(Date.now());
    this.db.prepare(`INSERT OR REPLACE INTO cache_entries
      (namespace, cache_key, payload_json, pr_keys_json, expires_at) VALUES (?, ?, ?, ?, ?)`)
      .run(namespace, key, JSON.stringify(value), JSON.stringify(prKeys.map((key) => key.toLowerCase())), ttlMs === null ? null : Date.now() + ttlMs);
    this.db.prepare(`DELETE FROM cache_entries WHERE expires_at IS NOT NULL AND rowid IN
      (SELECT rowid FROM cache_entries WHERE expires_at IS NOT NULL ORDER BY rowid DESC LIMIT -1 OFFSET 2000)`).run();
  }

  deleteCache(namespace: string, key: string): void {
    this.db.prepare('DELETE FROM cache_entries WHERE namespace = ? AND cache_key = ?').run(namespace, key);
  }

  associateCache(namespace: string, key: string, prKeys: string[]): void {
    if (prKeys.length === 0) return;
    this.db.prepare(`UPDATE cache_entries SET pr_keys_json = (
      SELECT json_group_array(value) FROM (
        SELECT DISTINCT value FROM json_each(cache_entries.pr_keys_json)
        UNION SELECT value FROM json_each(?)))
      WHERE namespace = ? AND cache_key = ?`)
      .run(JSON.stringify(prKeys.map((key) => key.toLowerCase())), namespace, key);
  }

  getRevisionPrKeys(owner: string, repo: string, revision: string): string[] {
    const rows = this.db.prepare(`SELECT DISTINCT lower(owner || '/' || repo || '#' || pr_number) AS key
      FROM pr_snapshots WHERE owner = ? COLLATE NOCASE AND repo = ? COLLATE NOCASE
        AND (head_sha = ? OR merge_base_sha = ? OR base_sha = ?)`)
      .all(owner, repo, revision, revision, revision) as Array<{ key: string }>;
    return rows.map((row) => row.key);
  }

  getCacheEpoch(): number {
    return (this.db.prepare('SELECT epoch FROM cache_state WHERE id = 1').get() as { epoch: number }).epoch;
  }

  advanceCacheEpoch(): void {
    this.db.prepare('UPDATE cache_state SET epoch = epoch + 1 WHERE id = 1').run();
  }

  markAiUsageFailed(id: string, error: string): void {
    this.db.prepare("UPDATE ai_usage_ledger SET details_json = json_set(details_json, '$.status', 'failed', '$.error', ?) WHERE id = ?")
      .run(error, id);
  }

  purgeCache(input: PurgeCacheInput): void {
    this.db.transaction(() => {
      this.advanceCacheEpoch();
      const all = 'all' in input;
      const prKey = all ? '' : `${input.owner}/${input.repo}#${input.number}`.toLowerCase();
      const stackKeys = this.listStacks().filter((stack) => all ||
        (stack.owner.toLowerCase() === input.owner.toLowerCase() &&
          stack.repo.toLowerCase() === input.repo.toLowerCase() && stack.orderedPrNumbers.includes(input.number)))
        .map((stack) => stack.id);
      this.db.prepare(`DELETE FROM cache_entries WHERE ? OR EXISTS
        (SELECT 1 FROM json_each(pr_keys_json) WHERE value = ?)`).run(Number(all), prKey);
      if (!all) {
        this.db.prepare("DELETE FROM cache_entries WHERE namespace = 'pr-list' AND substr(cache_key, 1, instr(cache_key, ':') - 1) = ?")
          .run(`${input.owner}/${input.repo}`.toLowerCase());
      }
      this.db.prepare(`DELETE FROM file_content_cache WHERE ? OR snapshot_id IN
        (SELECT snapshot_id FROM pr_snapshots WHERE lower(owner || '/' || repo || '#' || pr_number) = ?)`).run(Number(all), prKey);
      this.db.prepare(`INSERT OR REPLACE INTO snapshot_cache_invalidations (scope_key, invalidated_at)
        SELECT DISTINCT lower(owner || '/' || repo || '#' || pr_number), ?
        FROM pr_snapshots WHERE ? OR lower(owner || '/' || repo || '#' || pr_number) = ?`)
        .run(new Date().toISOString(), Number(all), prKey);
      this.db.prepare(`DELETE FROM pr_context_packs WHERE ? OR lower(scope_key) = ?
        OR instr(',' || lower(snapshot_id), ',' || ? || '@') > 0
        OR scope_key IN (SELECT value FROM json_each(?))`).run(Number(all), prKey, prKey, JSON.stringify(stackKeys));
    })();
  }

  getCacheOverview(): CacheOverview {
    this.db.prepare('DELETE FROM cache_entries WHERE expires_at <= ?').run(Date.now());
    const count = (table: string) => (this.db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;
    return {
      entries: count('cache_entries'),
      fileContents: count('file_content_cache'),
      contextPacks: count('pr_context_packs'),
      categories: (this.db.prepare('SELECT namespace AS name, count(*) AS entries FROM cache_entries GROUP BY namespace').all()) as CacheOverview['categories'],
    };
  }

  listAiUsage(start?: string, end?: string): AiUsageRecord[] {
    const conditions: string[] = [];
    const parameters: string[] = [];
    if (start) { conditions.push('created_at >= ?'); parameters.push(start); }
    if (end) { conditions.push('created_at < ?'); parameters.push(end); }
    const rows = this.db.prepare(`SELECT * FROM ai_usage_ledger
      ${conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''} ORDER BY created_at DESC`)
      .all(...parameters) as AiUsageRow[];
    return this.hydrateUsageRows(rows);
  }

  private hydrateUsageRows(rows: AiUsageRow[]): AiUsageRecord[] {
    const legacyRecaps = new Map<string, RecapRecord[]>();
    return rows.map((row) => {
      const record = mapAiUsageRow(row);
      if (record.scopeKind === 'stack' && !record.relatedPrKeys) {
        const recaps = legacyRecaps.get(record.scopeKey) ?? this.listRecaps('stack', record.scopeKey);
        legacyRecaps.set(record.scopeKey, recaps);
        const saved = recaps.find((recap) => recap.usage?.id === record.id);
        const stack = this.getStack(record.scopeKey);
        record.relatedPrKeys = saved
          ? saved.snapshotIds.map((id) => id.split('@')[0]!)
          : stack?.orderedPrNumbers.map((n) => `${stack.owner}/${stack.repo}#${n}`) ?? [];
      }
      return record;
    });
  }

  getPreferences(): UserPreferences {
    const row = this.db
      .prepare('SELECT value_json FROM preferences WHERE key = ?')
      .get('user_preferences') as { value_json: string } | undefined;

    if (!row) {
      return userPreferencesSchema.parse({});
    }
    try {
      const parsed = userPreferencesSchema.parse(JSON.parse(row.value_json));
      return parsed.aiConfig.provider === 'local-analyzer'
        ? {
            ...parsed,
            aiConfig: { ...parsed.aiConfig, provider: 'copilot-cli' },
          }
        : parsed;
    } catch {
      return userPreferencesSchema.parse({});
    }
  }

  updatePreferences(patch: UpdatePreferencesInput): UserPreferences {
    const current = this.getPreferences();
    const mergedParsed = userPreferencesSchema.parse({
      ...current,
      ...patch,
      aiConfig: {
        ...current.aiConfig,
        ...(patch.aiConfig ?? {}),
      },
    });
    const merged =
      mergedParsed.aiConfig.provider === 'local-analyzer'
        ? {
            ...mergedParsed,
            aiConfig: { ...mergedParsed.aiConfig, provider: 'copilot-cli' as const },
          }
        : mergedParsed;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO preferences (key, value_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
      )
      .run('user_preferences', JSON.stringify(merged), now);
    return merged;
  }

  saveSnapshot(snapshot: PullRequestSnapshot): void {
    const compactSnapshot: PullRequestSnapshot = {
      ...snapshot,
      files: snapshot.files.map(({ patch: _patch, ...file }) => ({ ...file, patch: null })),
    };
    const save = this.db.transaction(() => {
      const savePatch = this.db.prepare(
        `INSERT INTO pr_snapshot_file_patches (snapshot_id, path, patch)
         VALUES (?, ?, ?)
         ON CONFLICT(snapshot_id, path) DO UPDATE SET patch = excluded.patch`,
      );
      this.db.prepare('DELETE FROM pr_snapshot_file_patches WHERE snapshot_id = ?')
        .run(snapshot.snapshotId);
      for (const file of snapshot.files) {
        savePatch.run(snapshot.snapshotId, file.path, file.patch);
      }
      this.db.prepare(
        `INSERT INTO pr_snapshots
         (snapshot_id, owner, repo, pr_number, base_sha, merge_base_sha, head_sha, payload_json, fetched_at,
          additions, deletions, changed_files_count)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(snapshot_id) DO UPDATE SET
           payload_json = excluded.payload_json,
           fetched_at = excluded.fetched_at,
           additions = excluded.additions,
           deletions = excluded.deletions,
           changed_files_count = excluded.changed_files_count`,
      ).run(
        snapshot.snapshotId,
        snapshot.owner,
        snapshot.repo,
        snapshot.number,
        snapshot.baseSha,
        snapshot.mergeBaseSha,
        snapshot.headSha,
        JSON.stringify(compactSnapshot),
        snapshot.fetchedAt,
        snapshot.additions,
        snapshot.deletions,
        snapshot.changedFilesCount,
      );
    });
    save();
    this.db.prepare('DELETE FROM snapshot_cache_invalidations WHERE scope_key = ?')
      .run(`${snapshot.owner}/${snapshot.repo}#${snapshot.number}`.toLowerCase());
  }

  getSnapshot(snapshotId: string, includePatches = true): PullRequestSnapshot | null {
    const row = this.db
      .prepare('SELECT payload_json FROM pr_snapshots WHERE snapshot_id = ?')
      .get(snapshotId) as { payload_json: string } | undefined;
    if (!row) {
      return null;
    }
    return this.hydrateSnapshot(JSON.parse(row.payload_json) as PullRequestSnapshot, includePatches);
  }

  getLatestSnapshot(
    owner: string,
    repo: string,
    prNumber: number,
    includePatches = true,
  ): PullRequestSnapshot | null {
    const row = this.db
      .prepare(
        `SELECT payload_json FROM pr_snapshots
         WHERE owner = ? COLLATE NOCASE AND repo = ? COLLATE NOCASE AND pr_number = ?
           AND fetched_at > COALESCE((SELECT invalidated_at FROM snapshot_cache_invalidations
             WHERE scope_key = owner || '/' || repo || '#' || pr_number), '')
         ORDER BY fetched_at DESC LIMIT 1`,
      )
      .get(owner, repo, prNumber) as { payload_json: string } | undefined;
    if (!row) {
      return null;
    }
    return this.hydrateSnapshot(JSON.parse(row.payload_json) as PullRequestSnapshot, includePatches);
  }

  getLatestSnapshotMetrics(
    owner: string,
    repo: string,
    prNumber: number,
  ): { additions: number; deletions: number; changedFilesCount: number } | null {
    const row = this.db.prepare(
      `SELECT additions, deletions, changed_files_count FROM pr_snapshots
       WHERE owner = ? COLLATE NOCASE AND repo = ? COLLATE NOCASE AND pr_number = ?
         AND fetched_at > COALESCE((SELECT invalidated_at FROM snapshot_cache_invalidations
           WHERE scope_key = owner || '/' || repo || '#' || pr_number), '')
       ORDER BY fetched_at DESC LIMIT 1`,
    ).get(owner, repo, prNumber) as {
      additions: number | null;
      deletions: number | null;
      changed_files_count: number | null;
    } | undefined;
    if (
      !row ||
      row.additions === null ||
      row.deletions === null ||
      row.changed_files_count === null
    ) return null;
    return {
      additions: row.additions,
      deletions: row.deletions,
      changedFilesCount: row.changed_files_count,
    };
  }

  getSnapshotFilePatch(snapshotId: string, filePath: string): string | null {
    const row = this.db.prepare(
      'SELECT patch FROM pr_snapshot_file_patches WHERE snapshot_id = ? AND path = ?',
    ).get(snapshotId, filePath) as { patch: string | null } | undefined;
    return row?.patch ?? null;
  }

  private hydrateSnapshot(snapshot: PullRequestSnapshot, includePatches = true): PullRequestSnapshot {
    if (!includePatches) {
      return {
        ...snapshot,
        files: snapshot.files.map((file) => ({ ...file, patch: null })),
      };
    }
    const patches = this.db.prepare(
      'SELECT path, patch FROM pr_snapshot_file_patches WHERE snapshot_id = ?',
    ).all(snapshot.snapshotId) as Array<{ path: string; patch: string | null }>;
    const patchByPath = new Map(patches.map(({ path, patch }) => [path, patch]));
    let foundLegacyPatch = false;
    const files = snapshot.files.map((file) => {
      const stored = patchByPath.get(file.path);
      if (stored !== undefined) return { ...file, patch: stored };
      if (file.patch !== null) {
        foundLegacyPatch = true;
        this.db.prepare(
          `INSERT OR IGNORE INTO pr_snapshot_file_patches (snapshot_id, path, patch)
           VALUES (?, ?, ?)`,
        ).run(snapshot.snapshotId, file.path, file.patch);
        return file;
      }
      return file;
    });
    if (foundLegacyPatch) {
      const compact = { ...snapshot, files: files.map(({ patch: _patch, ...file }) => ({ ...file, patch: null })) };
      this.db.prepare('UPDATE pr_snapshots SET payload_json = ? WHERE snapshot_id = ?')
        .run(JSON.stringify(compact), snapshot.snapshotId);
    }
    return { ...snapshot, files };
  }

  getCachedFileContent(snapshotId: string, filePath: string): FileContentPayload | null {
    const cacheKey = `${snapshotId}::${filePath}`;
    const row = this.db
      .prepare('SELECT payload_json FROM file_content_cache WHERE cache_key = ?')
      .get(cacheKey) as { payload_json: string } | undefined;
    if (!row) {
      return null;
    }
    this.db
      .prepare('UPDATE file_content_cache SET last_accessed_at = ? WHERE cache_key = ?')
      .run(new Date().toISOString(), cacheKey);
    return JSON.parse(row.payload_json) as FileContentPayload;
  }

  putCachedFileContent(payload: FileContentPayload): void {
    const cacheKey = `${payload.snapshotId}::${payload.path}`;
    const serialized = JSON.stringify(payload);
    // Avoid bloating SQLite with single multi-tens-of-MB generated files; still returned directly to client.
    if (serialized.length > 20_000_000) {
      return;
    }
    const now = new Date().toISOString();

    const tx = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO file_content_cache
           (cache_key, snapshot_id, path, payload_json, size_bytes, last_accessed_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(cache_key) DO UPDATE SET
             payload_json = excluded.payload_json,
             size_bytes = excluded.size_bytes,
             last_accessed_at = excluded.last_accessed_at`,
        )
        .run(
          cacheKey,
          payload.snapshotId,
          payload.path,
          serialized,
          Buffer.byteLength(serialized, 'utf8'),
          now,
        );

      const countRow = this.db
        .prepare('SELECT COUNT(*) as count FROM file_content_cache')
        .get() as { count: number };
      if (countRow.count > this.maxFileCacheEntries) {
        const excess = countRow.count - this.maxFileCacheEntries;
        this.db
          .prepare(
            `DELETE FROM file_content_cache
             WHERE cache_key IN (
               SELECT cache_key FROM file_content_cache
               ORDER BY last_accessed_at ASC
               LIMIT ?
             )`,
          )
          .run(excess);
      }
    });
    tx();
  }

  getViewedFiles(owner: string, repo: string, prNumber: number): Map<string, ViewedFileState> {
    const rows = this.db
      .prepare(
        `SELECT path, snapshot_id, blob_sha, viewed, updated_at
         FROM viewed_files
         WHERE owner = ? AND repo = ? AND pr_number = ?`,
      )
      .all(owner, repo, prNumber) as Array<{
      path: string;
      snapshot_id: string;
      blob_sha: string | null;
      viewed: number;
      updated_at: string;
    }>;

    const map = new Map<string, ViewedFileState>();
    for (const row of rows) {
      map.set(row.path, {
        path: row.path,
        snapshotId: row.snapshot_id,
        blobSha: row.blob_sha,
        viewed: row.viewed === 1,
        updatedAt: row.updated_at,
      });
    }
    return map;
  }

  setFileViewed(
    owner: string,
    repo: string,
    prNumber: number,
    path: string,
    snapshotId: string,
    blobSha: string | null,
    viewed: boolean,
  ): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO viewed_files
         (owner, repo, pr_number, path, snapshot_id, blob_sha, viewed, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(owner, repo, pr_number, path) DO UPDATE SET
           snapshot_id = excluded.snapshot_id,
           blob_sha = excluded.blob_sha,
           viewed = excluded.viewed,
           updated_at = excluded.updated_at`,
      )
      .run(owner, repo, prNumber, path, snapshotId, blobSha, viewed ? 1 : 0, now);
  }

  setFilesViewed(
    owner: string,
    repo: string,
    prNumber: number,
    inputs: Array<{
      path: string;
      snapshotId: string;
      blobSha: string | null;
      viewed: boolean;
    }>,
  ): void {
    const now = new Date().toISOString();
    const upsert = this.db.prepare(
      `INSERT INTO viewed_files
       (owner, repo, pr_number, path, snapshot_id, blob_sha, viewed, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(owner, repo, pr_number, path) DO UPDATE SET
         snapshot_id = excluded.snapshot_id,
         blob_sha = excluded.blob_sha,
         viewed = excluded.viewed,
         updated_at = excluded.updated_at`,
    );
    this.db.transaction(() => {
      for (const input of inputs) {
        upsert.run(
          owner,
          repo,
          prNumber,
          input.path,
          input.snapshotId,
          input.blobSha,
          input.viewed ? 1 : 0,
          now,
        );
      }
    })();
  }

  listDrafts(owner: string, repo: string, prNumber: number): DraftComment[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM draft_comments
         WHERE owner = ? AND repo = ? AND pr_number = ?
         ORDER BY created_at ASC`,
      )
      .all(owner, repo, prNumber) as DraftRow[];
    return rows.map(mapDraftRow);
  }

  getDraft(draftId: string): DraftComment | null {
    const row = this.db
      .prepare('SELECT * FROM draft_comments WHERE id = ?')
      .get(draftId) as DraftRow | undefined;
    return row ? mapDraftRow(row) : null;
  }

  createDraft(
    owner: string,
    repo: string,
    prNumber: number,
    input: CreateDraftInput,
  ): DraftComment {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO draft_comments
         (id, owner, repo, pr_number, snapshot_id, head_sha, kind, path, side, start_line, end_line, anchor_context, body, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        owner,
        repo,
        prNumber,
        input.snapshotId,
        input.headSha,
        input.kind,
        input.path,
        input.side,
        input.startLine,
        input.endLine,
        input.anchorContext,
        input.body,
        now,
        now,
      );
    return this.getDraft(id)!;
  }

  updateDraft(draftId: string, input: UpdateDraftInput): DraftComment | null {
    const existing = this.getDraft(draftId);
    if (!existing) {
      return null;
    }
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE draft_comments SET
           body = ?,
           snapshot_id = ?,
           head_sha = ?,
           side = ?,
           start_line = ?,
           end_line = ?,
           updated_at = ?
         WHERE id = ?`,
      )
      .run(
        input.body,
        input.snapshotId ?? existing.snapshotId,
        input.headSha ?? existing.headSha,
        input.side !== undefined ? input.side : existing.side,
        input.startLine !== undefined ? input.startLine : existing.startLine,
        input.endLine !== undefined ? input.endLine : existing.endLine,
        now,
        draftId,
      );
    return this.getDraft(draftId);
  }

  deleteDraft(draftId: string): boolean {
    const result = this.db.prepare('DELETE FROM draft_comments WHERE id = ?').run(draftId);
    return result.changes > 0;
  }

  deleteDrafts(draftIds: string[]): void {
    if (draftIds.length === 0) {
      return;
    }
    const placeholders = draftIds.map(() => '?').join(',');
    this.db.prepare(`DELETE FROM draft_comments WHERE id IN (${placeholders})`).run(...draftIds);
  }

  getReviewSummaryDraft(
    owner: string,
    repo: string,
    prNumber: number,
  ): ReviewSummaryDraft | null {
    const row = this.db
      .prepare(
        `SELECT owner, repo, pr_number, snapshot_id, head_sha, body, updated_at
         FROM review_summary_drafts
         WHERE owner = ? AND repo = ? AND pr_number = ?`,
      )
      .get(owner, repo, prNumber) as
      | {
          owner: string;
          repo: string;
          pr_number: number;
          snapshot_id: string;
          head_sha: string;
          body: string;
          updated_at: string;
        }
      | undefined;

    if (!row) {
      return null;
    }
    return {
      owner: row.owner,
      repo: row.repo,
      prNumber: row.pr_number,
      snapshotId: row.snapshot_id,
      headSha: row.head_sha,
      body: row.body,
      updatedAt: row.updated_at,
    };
  }

  upsertReviewSummaryDraft(
    owner: string,
    repo: string,
    prNumber: number,
    snapshotId: string,
    headSha: string,
    body: string,
  ): ReviewSummaryDraft {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO review_summary_drafts
         (owner, repo, pr_number, snapshot_id, head_sha, body, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(owner, repo, pr_number) DO UPDATE SET
           snapshot_id = excluded.snapshot_id,
           head_sha = excluded.head_sha,
           body = excluded.body,
           updated_at = excluded.updated_at`,
      )
      .run(owner, repo, prNumber, snapshotId, headSha, body, now);
    return this.getReviewSummaryDraft(owner, repo, prNumber)!;
  }

  clearReviewSummaryDraft(owner: string, repo: string, prNumber: number): void {
    this.db
      .prepare(
        'DELETE FROM review_summary_drafts WHERE owner = ? AND repo = ? AND pr_number = ?',
      )
      .run(owner, repo, prNumber);
  }

  listPublishAttempts(owner: string, repo: string, prNumber: number): PublishAttempt[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM publish_attempts
         WHERE owner = ? AND repo = ? AND pr_number = ?
         ORDER BY created_at DESC LIMIT 25`,
      )
      .all(owner, repo, prNumber) as PublishAttemptRow[];
    return rows.map(mapPublishAttemptRow);
  }

  getPublishAttempt(attemptId: string): PublishAttempt | null {
    const row = this.db
      .prepare('SELECT * FROM publish_attempts WHERE id = ?')
      .get(attemptId) as PublishAttemptRow | undefined;
    return row ? mapPublishAttemptRow(row) : null;
  }

  hasPendingPublishAttempt(owner: string, repo: string, prNumber: number): boolean {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) as count FROM publish_attempts
         WHERE owner = ? AND repo = ? AND pr_number = ? AND status = 'pending'`,
      )
      .get(owner, repo, prNumber) as { count: number };
    return row.count > 0;
  }

  createPublishAttempt(input: {
    owner: string;
    repo: string;
    prNumber: number;
    snapshotId: string;
    headSha: string;
    draftIds: string[];
    overallBody: string;
    event?: ReviewEvent;
  }): PublishAttempt {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO publish_attempts
         (id, owner, repo, pr_number, snapshot_id, head_sha, status, remote_review_id, remote_review_url, error_message, draft_ids_json, overall_body, event, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'pending', NULL, NULL, NULL, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.owner,
        input.repo,
        input.prNumber,
        input.snapshotId,
        input.headSha,
        JSON.stringify(input.draftIds),
        input.overallBody,
        input.event ?? 'COMMENT',
        now,
        now,
      );
    return this.getPublishAttempt(id)!;
  }

  updatePublishAttempt(
    attemptId: string,
    patch: {
      status: PublishAttemptStatus;
      remoteReviewId?: string | null;
      remoteReviewUrl?: string | null;
      errorMessage?: string | null;
    },
  ): PublishAttempt | null {
    const existing = this.getPublishAttempt(attemptId);
    if (!existing) {
      return null;
    }
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE publish_attempts SET
           status = ?,
           remote_review_id = ?,
           remote_review_url = ?,
           error_message = ?,
           updated_at = ?
         WHERE id = ?`,
      )
      .run(
        patch.status,
        patch.remoteReviewId !== undefined ? patch.remoteReviewId : existing.remoteReviewId,
        patch.remoteReviewUrl !== undefined ? patch.remoteReviewUrl : existing.remoteReviewUrl,
        patch.errorMessage !== undefined ? patch.errorMessage : existing.errorMessage,
        now,
        attemptId,
      );
    return this.getPublishAttempt(attemptId);
  }

  listStacks(): PrStack[] {
    const rows = this.db
      .prepare('SELECT * FROM pr_stacks ORDER BY updated_at DESC')
      .all() as StackRow[];
    return rows.map(mapStackRow);
  }

  getStack(stackId: string): PrStack | null {
    const row = this.db
      .prepare('SELECT * FROM pr_stacks WHERE id = ?')
      .get(stackId) as StackRow | undefined;
    return row ? mapStackRow(row) : null;
  }

  createStack(input: CreateStackInput): PrStack {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const uniquePrs = Array.from(new Set(input.orderedPrNumbers));
    this.db
      .prepare(
        `INSERT INTO pr_stacks
         (id, name, owner, repo, ordered_pr_numbers_json, notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, input.name, input.owner, input.repo, JSON.stringify(uniquePrs), input.notes, now, now);
    return this.getStack(id)!;
  }

  updateStack(stackId: string, input: UpdateStackInput): PrStack | null {
    const existing = this.getStack(stackId);
    if (!existing) {
      return null;
    }
    const now = new Date().toISOString();
    const orderedPrNumbers = input.orderedPrNumbers
      ? Array.from(new Set(input.orderedPrNumbers))
      : existing.orderedPrNumbers;

    this.db
      .prepare(
        `UPDATE pr_stacks SET
           name = ?,
           ordered_pr_numbers_json = ?,
           notes = ?,
           updated_at = ?
         WHERE id = ?`,
      )
      .run(
        input.name ?? existing.name,
        JSON.stringify(orderedPrNumbers),
        input.notes ?? existing.notes,
        now,
        stackId,
      );
    return this.getStack(stackId);
  }

  deleteStack(stackId: string): boolean {
    const result = this.db.prepare('DELETE FROM pr_stacks WHERE id = ?').run(stackId);
    return result.changes > 0;
  }

  listRecaps(scopeKind: 'pr' | 'stack', scopeKey: string): RecapRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM recaps
         WHERE scope_kind = ? AND scope_key = ?
         ORDER BY revision_number DESC`,
      )
      .all(scopeKind, scopeKey) as RecapRow[];
    return rows.map(mapRecapRow);
  }

  getRecap(recapId: string): RecapRecord | null {
    const row = this.db
      .prepare('SELECT * FROM recaps WHERE id = ?')
      .get(recapId) as RecapRow | undefined;
    return row ? mapRecapRow(row) : null;
  }

  createRecap(input: CreateRecapRecordInput): RecapRecord {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const maxRow = this.db
      .prepare(
        `SELECT COALESCE(MAX(revision_number), 0) as max_rev
         FROM recaps WHERE scope_kind = ? AND scope_key = ?`,
      )
      .get(input.scopeKind, input.scopeKey) as { max_rev: number };
    const revisionNumber = maxRow.max_rev + 1;

    this.db
      .prepare(
        `INSERT INTO recaps
         (id, scope_kind, scope_key, revision_number, snapshot_ids_json, provider, model, generated_json, edited_json, rejected_citations_count, usage_json, complexity_json, optimization_hint, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.scopeKind,
        input.scopeKey,
        revisionNumber,
        JSON.stringify(input.snapshotIds),
        input.provider,
        input.model,
        JSON.stringify(input.generatedDocument),
        input.rejectedCitationsCount,
        input.usage ? JSON.stringify(input.usage) : null,
        input.complexity ? JSON.stringify(input.complexity) : null,
        input.optimizationHint ?? null,
        now,
        now,
      );

    return this.getRecap(id)!;
  }

  saveRecapEdits(recapId: string, editedDocument: RecapDocument): RecapRecord | null {
    const existing = this.getRecap(recapId);
    if (!existing) {
      return null;
    }
    const now = new Date().toISOString();
    this.db
      .prepare('UPDATE recaps SET edited_json = ?, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(editedDocument), now, recapId);
    return this.getRecap(recapId);
  }

  listGuidedReviews(scopeKind: 'pr' | 'stack', scopeKey: string): GuidedReviewSession[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM guided_reviews
         WHERE scope_kind = ? AND scope_key = ?
         ORDER BY revision_number DESC`,
      )
      .all(scopeKind, scopeKey) as GuidedReviewRow[];
    return rows.map(mapGuidedReviewRow);
  }

  getGuidedReview(reviewId: string): GuidedReviewSession | null {
    const row = this.db
      .prepare('SELECT * FROM guided_reviews WHERE id = ?')
      .get(reviewId) as GuidedReviewRow | undefined;
    return row ? mapGuidedReviewRow(row) : null;
  }

  createGuidedReview(input: CreateGuidedReviewRecordInput): GuidedReviewSession {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const maxRow = this.db
      .prepare(
        `SELECT COALESCE(MAX(revision_number), 0) as max_rev
         FROM guided_reviews WHERE scope_kind = ? AND scope_key = ?`,
      )
      .get(input.scopeKind, input.scopeKey) as { max_rev: number };
    const revisionNumber = maxRow.max_rev + 1;
    const initialState: GuidedReviewPersistedState = input.initialState ?? {
      activeStopId: input.document.stops[0]?.id ?? null,
      activeWaypointId: input.document.stops[0]?.waypoints[0]?.id ?? null,
      stopStates: {},
      findingStates: {},
      decisionStates: {},
    };

    this.db
      .prepare(
        `INSERT INTO guided_reviews
         (id, scope_kind, scope_key, revision_number, snapshot_ids_json, depth, provider, model, document_json, state_json, rejected_citations_count, budget_reached, usage_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.scopeKind,
        input.scopeKey,
        revisionNumber,
        JSON.stringify(input.snapshotIds),
        input.depth,
        input.provider,
        input.model,
        JSON.stringify(input.document),
        JSON.stringify(initialState),
        input.rejectedCitationsCount,
        input.budgetReached ? 1 : 0,
        input.usage ? JSON.stringify(input.usage) : null,
        now,
        now,
      );

    return this.getGuidedReview(id)!;
  }

  updateGuidedReviewState(
    reviewId: string,
    updater: (state: GuidedReviewPersistedState) => GuidedReviewPersistedState,
  ): GuidedReviewSession | null {
    const row = this.db
      .prepare('SELECT state_json FROM guided_reviews WHERE id = ?')
      .get(reviewId) as { state_json: string } | undefined;
    if (!row) {
      return null;
    }
    const currentState = parseGuidedState(row.state_json);
    const nextState = updater(currentState);
    const now = new Date().toISOString();
    this.db
      .prepare('UPDATE guided_reviews SET state_json = ?, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(nextState), now, reviewId);
    return this.getGuidedReview(reviewId);
  }

  recordAiUsage(input: RecordAiUsageInput): AiUsageRecord {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO ai_usage_ledger
         (id, scope_kind, scope_key, operation, provider, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, reasoning_tokens, premium_requests, ai_credits, cost_usd, duration_ms, complexity_score, recommended_tier, used_tier, model_breakdown_json, created_at, details_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.scopeKind,
        input.scopeKey,
        input.operation,
        input.provider,
        input.model,
        Math.max(0, Math.round(input.inputTokens)),
        Math.max(0, Math.round(input.outputTokens)),
        Math.max(0, Math.round(input.cacheReadTokens)),
        Math.max(0, Math.round(input.cacheWriteTokens)),
        Math.max(0, Math.round(input.reasoningTokens)),
        Math.max(0, input.premiumRequests),
        Math.max(0, input.aiCredits),
        Math.max(0, input.costUsd),
        Math.max(0, Math.round(input.durationMs)),
        input.complexityScore ?? null,
        input.recommendedTier ?? null,
        input.usedTier ?? null,
        JSON.stringify(input.modelBreakdown),
        now,
        JSON.stringify({ status: input.status, usageKnown: input.usageKnown, stage: input.stage, relatedPrKeys: input.relatedPrKeys, error: input.error }),
      );

    return {
      id,
      scopeKind: input.scopeKind,
      scopeKey: input.scopeKey,
      operation: input.operation,
      provider: input.provider,
      model: input.model,
      inputTokens: Math.max(0, Math.round(input.inputTokens)),
      outputTokens: Math.max(0, Math.round(input.outputTokens)),
      cacheReadTokens: Math.max(0, Math.round(input.cacheReadTokens)),
      cacheWriteTokens: Math.max(0, Math.round(input.cacheWriteTokens)),
      reasoningTokens: Math.max(0, Math.round(input.reasoningTokens)),
      premiumRequests: Math.max(0, input.premiumRequests),
      aiCredits: Math.max(0, input.aiCredits),
      costUsd: Math.max(0, input.costUsd),
      durationMs: Math.max(0, Math.round(input.durationMs)),
      complexityScore: input.complexityScore,
      recommendedTier: input.recommendedTier,
      usedTier: input.usedTier,
      modelBreakdown: input.modelBreakdown,
      createdAt: now,
      status: input.status,
      usageKnown: input.usageKnown,
      stage: input.stage,
      relatedPrKeys: input.relatedPrKeys,
      error: input.error,
    };
  }

  getAiUsageSummary(scopeKind: 'pr' | 'stack', scopeKey: string): AiUsageSummary {
    const rows = this.db.prepare(`SELECT * FROM ai_usage_ledger
      WHERE (scope_kind = ? AND scope_key = ? COLLATE NOCASE)
        OR (? = 'pr' AND scope_kind = 'stack' AND (
          json_type(details_json, '$.relatedPrKeys') IS NULL OR EXISTS (
            SELECT 1 FROM json_each(details_json, '$.relatedPrKeys') WHERE value = ? COLLATE NOCASE)))
      ORDER BY created_at DESC`).all(scopeKind, scopeKey, scopeKind, scopeKey) as AiUsageRow[];
    const records = this.hydrateUsageRows(rows).filter((record) =>
      (record.scopeKind === scopeKind && record.scopeKey.toLowerCase() === scopeKey.toLowerCase()) ||
      (scopeKind === 'pr' && record.scopeKind === 'stack' &&
        record.relatedPrKeys?.some((key) => key.toLowerCase() === scopeKey.toLowerCase())));
    const byModelMap = new Map<string, AiModelUsageBreakdown>();

    let totalInputTokens = 0;
    let totalOutputTokens = 0;
    let totalCacheReadTokens = 0;
    let totalCacheWriteTokens = 0;
    let totalReasoningTokens = 0;
    let totalPremiumRequests = 0;
    let totalAiCredits = 0;
    let totalCostUsd = 0;

    for (const rec of records) {
      totalInputTokens += rec.inputTokens;
      totalOutputTokens += rec.outputTokens;
      totalCacheReadTokens += rec.cacheReadTokens;
      totalCacheWriteTokens += rec.cacheWriteTokens;
      totalReasoningTokens += rec.reasoningTokens;
      totalPremiumRequests += rec.premiumRequests;
      totalAiCredits += rec.aiCredits;
      totalCostUsd += rec.costUsd;

      const entries =
        rec.modelBreakdown.length > 0
          ? rec.modelBreakdown
          : [
              {
                model: `${rec.provider}/${rec.model}`,
                inputTokens: rec.inputTokens,
                outputTokens: rec.outputTokens,
                cacheReadTokens: rec.cacheReadTokens,
                cacheWriteTokens: rec.cacheWriteTokens,
                reasoningTokens: rec.reasoningTokens,
                premiumRequests: rec.premiumRequests,
                aiCredits: rec.aiCredits,
                costUsd: rec.costUsd,
              },
            ];

      for (const entry of entries) {
        const existing = byModelMap.get(entry.model) ?? {
          model: entry.model,
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          reasoningTokens: 0,
          premiumRequests: 0,
          aiCredits: 0,
          costUsd: 0,
        };
        existing.inputTokens += entry.inputTokens;
        existing.outputTokens += entry.outputTokens;
        existing.cacheReadTokens += entry.cacheReadTokens;
        existing.cacheWriteTokens += entry.cacheWriteTokens;
        existing.reasoningTokens += entry.reasoningTokens;
        existing.premiumRequests += entry.premiumRequests;
        existing.aiCredits += entry.aiCredits;
        existing.costUsd += entry.costUsd;
        byModelMap.set(entry.model, existing);
      }
    }

    return {
      scopeKind,
      scopeKey,
      callCount: records.filter((record) => record.status !== 'cache-hit').length,
      totalInputTokens,
      totalOutputTokens,
      totalCacheReadTokens,
      totalCacheWriteTokens,
      totalReasoningTokens,
      totalPremiumRequests,
      totalAiCredits,
      totalCostUsd,
      byModel: Array.from(byModelMap.values()),
      records,
    };
  }

  getContextPack(scopeKind: 'pr' | 'stack', scopeKey: string): StoredContextPack | null {
    const row = this.db
      .prepare('SELECT * FROM pr_context_packs WHERE scope_kind = ? AND scope_key = ?')
      .get(scopeKind, scopeKey) as ContextPackRow | undefined;
    if (!row) return null;
    return {
      scopeKind: row.scope_kind,
      scopeKey: row.scope_key,
      snapshotId: row.snapshot_id,
      packText: row.pack_json,
      charCount: row.char_count,
      includedFileCount: row.included_file_count,
      hasRecap: row.has_recap === 1,
      hasSpecs: row.has_specs === 1,
      updatedAt: row.updated_at,
    };
  }

  getContextPackSummary(scopeKind: 'pr' | 'stack', scopeKey: string): PrContextPackSummary | null {
    const pack = this.getContextPack(scopeKind, scopeKey);
    if (!pack) return null;
    return {
      scopeKind: pack.scopeKind,
      scopeKey: pack.scopeKey,
      snapshotId: pack.snapshotId,
      updatedAt: pack.updatedAt,
      charCount: pack.charCount,
      includedFileCount: pack.includedFileCount,
      hasRecap: pack.hasRecap,
      hasSpecs: pack.hasSpecs,
      summaryPreview: pack.packText.slice(0, 320),
    };
  }

  upsertContextPack(pack: Omit<StoredContextPack, 'updatedAt'>): StoredContextPack {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO pr_context_packs
         (scope_kind, scope_key, snapshot_id, pack_json, char_count, included_file_count, has_recap, has_specs, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(scope_kind, scope_key) DO UPDATE SET
           snapshot_id = excluded.snapshot_id,
           pack_json = excluded.pack_json,
           char_count = excluded.char_count,
           included_file_count = excluded.included_file_count,
           has_recap = excluded.has_recap,
           has_specs = excluded.has_specs,
           updated_at = excluded.updated_at`,
      )
      .run(
        pack.scopeKind,
        pack.scopeKey,
        pack.snapshotId,
        pack.packText,
        pack.charCount,
        pack.includedFileCount,
        pack.hasRecap ? 1 : 0,
        pack.hasSpecs ? 1 : 0,
        now,
      );
    return { ...pack, updatedAt: now };
  }

  listChatThreads(scopeKind: 'pr' | 'stack', scopeKey: string): ChatThread[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM chat_threads
         WHERE scope_kind = ? AND scope_key = ? COLLATE NOCASE
         ORDER BY updated_at DESC, rowid DESC`,
      )
      .all(scopeKind, scopeKey) as ChatThreadRow[];
    return rows.map((row) => this.hydrateChatThread(row));
  }

  getChatThread(threadId: string): ChatThread | null {
    const row = this.db
      .prepare('SELECT * FROM chat_threads WHERE id = ?')
      .get(threadId) as ChatThreadRow | undefined;
    return row ? this.hydrateChatThread(row) : null;
  }

  createChatThread(
    scopeKind: 'pr' | 'stack',
    scopeKey: string,
    input: CreateChatThreadInput & { defaultProvider: AiProviderKind; defaultModel?: string | null },
  ): ChatThread {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const title = input.title?.trim() || 'PR Review Chat';
    const activeProvider = input.provider ?? input.defaultProvider;
    const activeModel = input.model ?? input.defaultModel ?? null;

    this.db
      .prepare(
        `INSERT INTO chat_threads
         (id, scope_kind, scope_key, title, active_provider, active_model, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, scopeKind, scopeKey, title, activeProvider, activeModel, now, now);

    return this.getChatThread(id)!;
  }

  updateChatThread(threadId: string, patch: UpdateChatThreadInput): ChatThread | null {
    const existing = this.getChatThread(threadId);
    if (!existing) return null;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE chat_threads SET
           title = ?,
           active_provider = ?,
           active_model = ?,
           updated_at = ?
         WHERE id = ?`,
      )
      .run(
        patch.title ?? existing.title,
        patch.activeProvider ?? existing.activeProvider,
        patch.activeModel !== undefined ? patch.activeModel : existing.activeModel,
        now,
        threadId,
      );
    return this.getChatThread(threadId);
  }

  deleteChatThread(threadId: string): boolean {
    const result = this.db.prepare('DELETE FROM chat_threads WHERE id = ?').run(threadId);
    return result.changes > 0;
  }

  listChatMessages(threadId: string): ChatMessage[] {
    const rows = this.db
      .prepare('SELECT * FROM chat_messages WHERE thread_id = ? ORDER BY created_at ASC')
      .all(threadId) as ChatMessageRow[];
    return rows.map(mapChatMessageRow);
  }

  appendChatMessage(input: AppendChatMessageInput): ChatMessage {
    const id = input.id ?? crypto.randomUUID();
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO chat_messages
         (id, thread_id, role, content, provider, model, citations_json, attached_context_paths_json, attachment_json, usage_json, created_at, workspace_context_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.threadId,
        input.role,
        input.content,
        input.provider ?? null,
        input.model ?? null,
        JSON.stringify(input.citations ?? []),
        JSON.stringify(input.attachedContextPaths ?? []),
        input.attachment ? JSON.stringify(input.attachment) : null,
        input.usage ? JSON.stringify(input.usage) : null,
        now,
        input.workspaceContext ? JSON.stringify(input.workspaceContext) : null,
      );

    this.db
      .prepare('UPDATE chat_threads SET updated_at = ? WHERE id = ?')
      .run(now, input.threadId);

    const row = this.db
      .prepare('SELECT * FROM chat_messages WHERE id = ?')
      .get(id) as ChatMessageRow;
    return mapChatMessageRow(row);
  }

  listLinkedSpecs(scopeKind: 'pr' | 'stack', scopeKey: string): LinkedSpecRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM pr_linked_specs
         WHERE scope_kind = ? AND scope_key = ?
         ORDER BY CASE WHEN source = 'manual' THEN 0 ELSE 1 END, updated_at DESC`,
      )
      .all(scopeKind, scopeKey) as LinkedSpecRow[];
    return rows.map(mapLinkedSpecRow);
  }

  replaceAutoLinkedSpecs(
    scopeKind: 'pr' | 'stack',
    scopeKey: string,
    specs: UpsertAutoSpecInput[],
  ): LinkedSpecRecord[] {
    const now = new Date().toISOString();
    const tx = this.db.transaction(() => {
      this.db
        .prepare(
          `DELETE FROM pr_linked_specs
           WHERE scope_kind = ? AND scope_key = ? AND source = 'auto'`,
        )
        .run(scopeKind, scopeKey);

      const insert = this.db.prepare(
        `INSERT INTO pr_linked_specs
         (id, scope_kind, scope_key, source, kind, title, url, repo_path, external_id, discovered_from, content_status, summary, content, acceptance_criteria_json, fetched_at, created_at, updated_at)
         VALUES (?, ?, ?, 'auto', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );

      for (const spec of specs) {
        insert.run(
          crypto.randomUUID(),
          scopeKind,
          scopeKey,
          spec.kind,
          spec.title,
          spec.url,
          spec.repoPath,
          spec.externalId,
          spec.discoveredFrom,
          spec.contentStatus,
          spec.summary,
          spec.content,
          JSON.stringify(spec.acceptanceCriteria),
          spec.fetchedAt,
          now,
          now,
        );
      }
    });
    tx();
    return this.listLinkedSpecs(scopeKind, scopeKey);
  }

  upsertManualSpec(
    scopeKind: 'pr' | 'stack',
    scopeKey: string,
    input: UpsertManualSpecInput,
    existingId?: string,
  ): LinkedSpecRecord {
    const now = new Date().toISOString();
    const id = existingId ?? crypto.randomUUID();
    const cleanUrl = input.url?.trim() ? input.url.trim() : null;
    const cleanContent = input.content?.trim() ? input.content.trim() : null;
    const criteria = input.acceptanceCriteria ?? [];
    const contentStatus = cleanContent ? 'excerpt' : 'link-only';
    const summary = cleanContent ? cleanContent.slice(0, 260).replace(/\s+/g, ' ') : null;

    if (existingId) {
      this.db
        .prepare(
          `UPDATE pr_linked_specs SET
             kind = ?,
             title = ?,
             url = ?,
             content_status = ?,
             summary = ?,
             content = ?,
             acceptance_criteria_json = ?,
             updated_at = ?
           WHERE id = ?`,
        )
        .run(
          input.kind ?? 'tech-spec',
          input.title.trim(),
          cleanUrl,
          contentStatus,
          summary,
          cleanContent,
          JSON.stringify(criteria),
          now,
          existingId,
        );
    } else {
      this.db
        .prepare(
          `INSERT INTO pr_linked_specs
           (id, scope_kind, scope_key, source, kind, title, url, repo_path, external_id, discovered_from, content_status, summary, content, acceptance_criteria_json, fetched_at, created_at, updated_at)
           VALUES (?, ?, ?, 'manual', ?, ?, ?, NULL, NULL, 'Added manually by reviewer', ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          scopeKind,
          scopeKey,
          input.kind ?? 'tech-spec',
          input.title.trim(),
          cleanUrl,
          contentStatus,
          summary,
          cleanContent,
          JSON.stringify(criteria),
          now,
          now,
          now,
        );
    }

    const row = this.db
      .prepare('SELECT * FROM pr_linked_specs WHERE id = ?')
      .get(id) as LinkedSpecRow;
    return mapLinkedSpecRow(row);
  }

  deleteLinkedSpec(specId: string): boolean {
    const result = this.db.prepare('DELETE FROM pr_linked_specs WHERE id = ?').run(specId);
    return result.changes > 0;
  }

  private hydrateChatThread(row: ChatThreadRow): ChatThread {
    const messages = this.db
      .prepare('SELECT usage_json FROM chat_messages WHERE thread_id = ?')
      .all(row.id) as Array<{ usage_json: string | null }>;
    let totalAiCredits = 0;
    let totalCostUsd = 0;
    for (const msg of messages) {
      if (!msg.usage_json) continue;
      try {
        const u = JSON.parse(msg.usage_json) as AiUsageRecord;
        totalAiCredits += u.aiCredits ?? 0;
        totalCostUsd += u.costUsd ?? 0;
      } catch {
        // ignore malformed json
      }
    }
    const packRow = this.db
      .prepare('SELECT updated_at FROM pr_context_packs WHERE scope_kind = ? AND scope_key = ?')
      .get(row.scope_kind, row.scope_key) as { updated_at: string } | undefined;

    return {
      id: row.id,
      scopeKind: row.scope_kind,
      scopeKey: row.scope_key,
      title: row.title,
      activeProvider: row.active_provider as AiProviderKind,
      activeModel: row.active_model,
      contextPackUpdatedAt: packRow?.updated_at ?? null,
      messageCount: messages.length,
      totalAiCredits,
      totalCostUsd,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  ensureDefaultReviewAgents(): void {
    const countRow = this.db
      .prepare('SELECT COUNT(*) as count FROM review_agents')
      .get() as { count: number };
    if (countRow.count > 0) return;

    const now = new Date().toISOString();
    const insert = this.db.prepare(
      `INSERT OR IGNORE INTO review_agents
       (id, name, role, description, system_instructions, recommended_triggers_json, recommended_model, default_enabled, icon, is_built_in, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    );
    const tx = this.db.transaction(() => {
      for (const agent of DEFAULT_REVIEW_AGENTS) {
        insert.run(
          agent.id,
          agent.name,
          agent.role,
          agent.description,
          agent.systemInstructions,
          JSON.stringify(agent.recommendedTriggers),
          agent.recommendedModel,
          agent.defaultEnabled ? 1 : 0,
          agent.icon,
          now,
          now,
        );
      }
    });
    tx();
  }

  listReviewAgents(): ReviewAgent[] {
    this.ensureDefaultReviewAgents();
    const rows = this.db
      .prepare(
        `SELECT * FROM review_agents
         ORDER BY is_built_in ASC, created_at DESC, name ASC`,
      )
      .all() as ReviewAgentRow[];
    return rows.map(mapReviewAgentRow);
  }

  getReviewAgent(id: string): ReviewAgent | null {
    this.ensureDefaultReviewAgents();
    const row = this.db
      .prepare('SELECT * FROM review_agents WHERE id = ?')
      .get(id) as ReviewAgentRow | undefined;
    return row ? mapReviewAgentRow(row) : null;
  }

  createReviewAgent(input: CreateReviewAgentInput): ReviewAgent {
    this.ensureDefaultReviewAgents();
    const id = `agent-${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO review_agents
         (id, name, role, description, system_instructions, recommended_triggers_json, recommended_model, default_enabled, icon, is_built_in, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      )
      .run(
        id,
        input.name.trim(),
        input.role.trim() || 'Specialist',
        input.description.trim(),
        input.systemInstructions.trim(),
        JSON.stringify(input.recommendedTriggers ?? []),
        input.recommendedModel ?? null,
        input.defaultEnabled ? 1 : 0,
        input.icon ?? 'custom',
        now,
        now,
      );
    return this.getReviewAgent(id)!;
  }

  updateReviewAgent(id: string, patch: UpdateReviewAgentInput): ReviewAgent | null {
    const existing = this.getReviewAgent(id);
    if (!existing) return null;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE review_agents SET
           name = ?,
           role = ?,
           description = ?,
           system_instructions = ?,
           recommended_triggers_json = ?,
           recommended_model = ?,
           default_enabled = ?,
           icon = ?,
           updated_at = ?
         WHERE id = ?`,
      )
      .run(
        patch.name !== undefined ? patch.name.trim() : existing.name,
        patch.role !== undefined ? patch.role.trim() : existing.role,
        patch.description !== undefined ? patch.description.trim() : existing.description,
        patch.systemInstructions !== undefined
          ? patch.systemInstructions.trim()
          : existing.systemInstructions,
        JSON.stringify(patch.recommendedTriggers ?? existing.recommendedTriggers),
        patch.recommendedModel !== undefined ? patch.recommendedModel : existing.recommendedModel,
        (patch.defaultEnabled ?? existing.defaultEnabled) ? 1 : 0,
        patch.icon ?? existing.icon,
        now,
        id,
      );
    return this.getReviewAgent(id);
  }

  deleteReviewAgent(id: string): boolean {
    const result = this.db.prepare('DELETE FROM review_agents WHERE id = ?').run(id);
    return result.changes > 0;
  }

  createAgentReviewRun(input: {
    owner: string;
    repo: string;
    prNumber: number;
    snapshotId: string;
    headSha: string;
    agent: ReviewAgent;
    codeAccessMode: 'pr-checkout' | 'diff-only';
    provider: AiProviderKind;
    model: string;
  }): AgentReviewRun {
    const id = `run-${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO agent_review_runs
         (id, owner, repo, pr_number, snapshot_id, head_sha, agent_id, agent_name, agent_role, agent_icon, status, code_access_mode, code_view, provider, model, summary, error, ai_credits, cost_usd, duration_ms, created_at, updated_at, completed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'running', ?, NULL, ?, ?, NULL, NULL, 0, 0, 0, ?, ?, NULL)`,
      )
      .run(
        id,
        input.owner,
        input.repo,
        input.prNumber,
        input.snapshotId,
        input.headSha,
        input.agent.id,
        input.agent.name,
        input.agent.role,
        input.agent.icon,
        input.codeAccessMode,
        input.provider,
        input.model,
        now,
        now,
      );
    return this.getAgentReviewRun(id)!;
  }

  updateAgentReviewRun(
    runId: string,
    patch: {
      status?: AgentReviewRunStatus;
      codeView?: AgentReviewRun['codeView'];
      provider?: AiProviderKind;
      model?: string;
      summary?: string | null;
      error?: string | null;
      aiCredits?: number;
      costUsd?: number;
      durationMs?: number;
      completedAt?: string | null;
    },
  ): AgentReviewRun | null {
    const existing = this.db
      .prepare('SELECT * FROM agent_review_runs WHERE id = ?')
      .get(runId) as AgentReviewRunRow | undefined;
    if (!existing) return null;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE agent_review_runs SET
           status = ?,
           code_view = ?,
           provider = ?,
           model = ?,
           summary = ?,
           error = ?,
           ai_credits = ?,
           cost_usd = ?,
           duration_ms = ?,
           updated_at = ?,
           completed_at = ?
         WHERE id = ?`,
      )
      .run(
        patch.status ?? existing.status,
        patch.codeView !== undefined ? patch.codeView : existing.code_view,
        patch.provider ?? existing.provider,
        patch.model ?? existing.model,
        patch.summary !== undefined ? patch.summary : existing.summary,
        patch.error !== undefined ? patch.error : existing.error,
        patch.aiCredits ?? existing.ai_credits,
        patch.costUsd ?? existing.cost_usd,
        patch.durationMs ?? existing.duration_ms,
        now,
        patch.completedAt !== undefined ? patch.completedAt : existing.completed_at,
        runId,
      );
    return this.getAgentReviewRun(runId);
  }

  replaceAgentReviewFindings(
    runId: string,
    findings: Array<Omit<AgentReviewFinding, 'id' | 'runId' | 'draftActive'>>,
  ): AgentReviewFinding[] {
    const insert = this.db.prepare(
      `INSERT INTO agent_review_findings
       (id, run_id, sort_order, severity, title, explanation, comment_body, path, side, start_line, end_line, outside_pr, anchor_note, draft_id, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const tx = this.db.transaction(() => {
      this.db.prepare('DELETE FROM agent_review_findings WHERE run_id = ?').run(runId);
      findings.forEach((finding, index) => {
        insert.run(
          `finding-${crypto.randomUUID()}`,
          runId,
          index,
          finding.severity,
          finding.title,
          finding.explanation,
          finding.commentBody,
          finding.path,
          finding.side,
          finding.startLine,
          finding.endLine,
          finding.outsidePr ? 1 : 0,
          finding.anchorNote,
          finding.draftId,
          finding.status,
        );
      });
    });
    tx();
    return this.getAgentReviewRun(runId)?.findings ?? [];
  }

  getAgentReviewRun(runId: string): AgentReviewRun | null {
    const row = this.db
      .prepare('SELECT * FROM agent_review_runs WHERE id = ?')
      .get(runId) as AgentReviewRunRow | undefined;
    if (!row) return null;
    const activeDraftIds = new Set(
      this.listDrafts(row.owner, row.repo, row.pr_number).map((d) => d.id),
    );
    return this.hydrateAgentReviewRun(row, activeDraftIds);
  }

  listAgentReviewRuns(owner: string, repo: string, prNumber: number): AgentReviewRun[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM agent_review_runs
         WHERE owner = ? AND repo = ? AND pr_number = ?
         ORDER BY created_at DESC`,
      )
      .all(owner, repo, prNumber) as AgentReviewRunRow[];
    const activeDraftIds = new Set(this.listDrafts(owner, repo, prNumber).map((d) => d.id));
    return rows.map((row) => this.hydrateAgentReviewRun(row, activeDraftIds));
  }

  deleteAgentReviewRun(runId: string): boolean {
    const result = this.db.prepare('DELETE FROM agent_review_runs WHERE id = ?').run(runId);
    return result.changes > 0;
  }

  getAgentReviewFinding(
    findingId: string,
  ): { finding: AgentReviewFinding; run: AgentReviewRun } | null {
    const row = this.db
      .prepare('SELECT * FROM agent_review_findings WHERE id = ?')
      .get(findingId) as AgentReviewFindingRow | undefined;
    if (!row) return null;
    const run = this.getAgentReviewRun(row.run_id);
    if (!run) return null;
    const finding = run.findings.find((f) => f.id === findingId);
    return finding ? { finding, run } : null;
  }

  updateAgentReviewFinding(
    findingId: string,
    patch: {
      commentBody?: string;
      draftId?: string | null;
      status?: AgentFindingStatus;
    },
  ): AgentReviewFinding | null {
    const existing = this.db
      .prepare('SELECT * FROM agent_review_findings WHERE id = ?')
      .get(findingId) as AgentReviewFindingRow | undefined;
    if (!existing) return null;
    this.db
      .prepare(
        `UPDATE agent_review_findings SET
           comment_body = ?,
           draft_id = ?,
           status = ?
         WHERE id = ?`,
      )
      .run(
        patch.commentBody ?? existing.comment_body,
        patch.draftId !== undefined ? patch.draftId : existing.draft_id,
        patch.status ?? existing.status,
        findingId,
      );
    return this.getAgentReviewFinding(findingId)?.finding ?? null;
  }

  private hydrateAgentReviewRun(
    row: AgentReviewRunRow,
    activeDraftIds: Set<string>,
  ): AgentReviewRun {
    const findingRows = this.db
      .prepare('SELECT * FROM agent_review_findings WHERE run_id = ? ORDER BY sort_order ASC')
      .all(row.id) as AgentReviewFindingRow[];
    return {
      id: row.id,
      owner: row.owner,
      repo: row.repo,
      prNumber: row.pr_number,
      snapshotId: row.snapshot_id,
      headSha: row.head_sha,
      agentId: row.agent_id,
      agentName: row.agent_name,
      agentRole: row.agent_role,
      agentIcon: (row.agent_icon as ReviewAgentIcon) || 'custom',
      status: row.status as AgentReviewRunStatus,
      codeAccessMode: row.code_access_mode === 'diff-only' ? 'diff-only' : 'pr-checkout',
      codeView: (row.code_view as AgentReviewRun['codeView']) ?? null,
      provider: row.provider as AiProviderKind,
      model: row.model,
      summary: row.summary,
      findings: findingRows.map((f) => ({
        id: f.id,
        runId: f.run_id,
        severity: f.severity as AgentFindingSeverity,
        title: f.title,
        explanation: f.explanation,
        commentBody: f.comment_body,
        path: f.path,
        side: f.side as DiffSide | null,
        startLine: f.start_line,
        endLine: f.end_line,
        outsidePr: f.outside_pr === 1,
        anchorNote: f.anchor_note,
        draftId: f.draft_id,
        draftActive: Boolean(f.draft_id && activeDraftIds.has(f.draft_id)),
        status: (f.status as AgentFindingStatus) || 'active',
      })),
      error: row.error,
      aiCredits: row.ai_credits,
      costUsd: row.cost_usd,
      durationMs: row.duration_ms,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      completedAt: row.completed_at,
    };
  }
}

interface DraftRow {
  id: string;
  owner: string;
  repo: string;
  pr_number: number;
  snapshot_id: string;
  head_sha: string;
  kind: 'inline' | 'general';
  path: string | null;
  side: 'LEFT' | 'RIGHT' | null;
  start_line: number | null;
  end_line: number | null;
  anchor_context: string | null;
  body: string;
  created_at: string;
  updated_at: string;
}

function mapDraftRow(row: DraftRow): DraftComment {
  return {
    id: row.id,
    owner: row.owner,
    repo: row.repo,
    prNumber: row.pr_number,
    snapshotId: row.snapshot_id,
    headSha: row.head_sha,
    kind: row.kind,
    path: row.path,
    side: row.side,
    startLine: row.start_line,
    endLine: row.end_line,
    anchorContext: row.anchor_context,
    body: row.body,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

interface PublishAttemptRow {
  id: string;
  owner: string;
  repo: string;
  pr_number: number;
  snapshot_id: string;
  head_sha: string;
  status: PublishAttemptStatus;
  remote_review_id: string | null;
  remote_review_url: string | null;
  error_message: string | null;
  draft_ids_json: string;
  overall_body: string;
  event: ReviewEvent;
  created_at: string;
  updated_at: string;
}

function mapPublishAttemptRow(row: PublishAttemptRow): PublishAttempt {
  return {
    id: row.id,
    owner: row.owner,
    repo: row.repo,
    prNumber: row.pr_number,
    snapshotId: row.snapshot_id,
    headSha: row.head_sha,
    status: row.status,
    remoteReviewId: row.remote_review_id,
    remoteReviewUrl: row.remote_review_url,
    errorMessage: row.error_message,
    draftIds: JSON.parse(row.draft_ids_json) as string[],
    overallBody: row.overall_body,
    event: row.event,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

interface StackRow {
  id: string;
  name: string;
  owner: string;
  repo: string;
  ordered_pr_numbers_json: string;
  notes: string;
  created_at: string;
  updated_at: string;
}

function mapStackRow(row: StackRow): PrStack {
  return {
    id: row.id,
    name: row.name,
    owner: row.owner,
    repo: row.repo,
    orderedPrNumbers: JSON.parse(row.ordered_pr_numbers_json) as number[],
    notes: row.notes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

interface RecapRow {
  id: string;
  scope_kind: 'pr' | 'stack';
  scope_key: string;
  revision_number: number;
  snapshot_ids_json: string;
  provider: string;
  model: string;
  generated_json: string;
  edited_json: string | null;
  rejected_citations_count: number;
  usage_json: string | null;
  complexity_json: string | null;
  optimization_hint: string | null;
  created_at: string;
  updated_at: string;
}

function mapRecapRow(row: RecapRow): RecapRecord {
  const editedDocument = row.edited_json ? (JSON.parse(row.edited_json) as RecapDocument) : null;
  const usage = row.usage_json ? (JSON.parse(row.usage_json) as AiUsageRecord) : null;
  const complexity = row.complexity_json
    ? (JSON.parse(row.complexity_json) as PrComplexityScore | StackComplexityScore)
    : null;
  return {
    id: row.id,
    scopeKind: row.scope_kind,
    scopeKey: row.scope_key,
    revisionNumber: row.revision_number,
    snapshotIds: JSON.parse(row.snapshot_ids_json) as string[],
    provider: row.provider,
    model: row.model,
    generatedDocument: JSON.parse(row.generated_json) as RecapDocument,
    editedDocument,
    hasUserEdits: editedDocument !== null,
    isStale: false,
    rejectedCitationsCount: row.rejected_citations_count,
    usage,
    complexity,
    optimizationHint: row.optimization_hint ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

interface GuidedReviewRow {
  id: string;
  scope_kind: 'pr' | 'stack';
  scope_key: string;
  revision_number: number;
  snapshot_ids_json: string;
  depth: GuidedReviewDepth;
  provider: string;
  model: string;
  document_json: string;
  state_json: string;
  rejected_citations_count: number;
  budget_reached: number;
  usage_json: string | null;
  created_at: string;
  updated_at: string;
}

function parseGuidedState(raw: string | null | undefined): GuidedReviewPersistedState {
  if (!raw) {
    return {
      activeStopId: null,
      activeWaypointId: null,
      stopStates: {},
      findingStates: {},
      decisionStates: {},
    };
  }
  try {
    const parsed = JSON.parse(raw) as GuidedReviewPersistedState;
    return {
      activeStopId: parsed.activeStopId ?? null,
      activeWaypointId: parsed.activeWaypointId ?? null,
      stopStates: parsed.stopStates ?? {},
      findingStates: parsed.findingStates ?? {},
      decisionStates: parsed.decisionStates ?? {},
    };
  } catch {
    return {
      activeStopId: null,
      activeWaypointId: null,
      stopStates: {},
      findingStates: {},
      decisionStates: {},
    };
  }
}

function mapGuidedReviewRow(row: GuidedReviewRow): GuidedReviewSession {
  const doc = JSON.parse(row.document_json) as GuidedReviewDocument;
  const state = parseGuidedState(row.state_json);
  const usage = row.usage_json ? (JSON.parse(row.usage_json) as AiUsageRecord) : null;

  const stops: GuidedStop[] = (doc.stops ?? []).map((stop) => {
    const stopOverride = state.stopStates?.[stop.id];
    const findings: GuidedFinding[] = (stop.findings ?? []).map((finding) => {
      const findingOverride = state.findingStates?.[finding.id];
      if (!findingOverride) return finding;
      return {
        ...finding,
        status: findingOverride.status ?? finding.status,
        reviewerNote:
          findingOverride.reviewerNote !== undefined
            ? findingOverride.reviewerNote
            : finding.reviewerNote,
        linkedDraftId:
          findingOverride.linkedDraftId !== undefined
            ? findingOverride.linkedDraftId
            : finding.linkedDraftId,
      };
    });

    const decisionPrompt = stop.decisionPrompt
      ? (() => {
          const decOverride = state.decisionStates?.[stop.decisionPrompt.id];
          if (!decOverride) return stop.decisionPrompt;
          return {
            ...stop.decisionPrompt,
            selectedAnswer:
              decOverride.selectedAnswer !== undefined
                ? decOverride.selectedAnswer
                : stop.decisionPrompt.selectedAnswer,
            status: decOverride.status ?? stop.decisionPrompt.status,
            decidedAt:
              decOverride.decidedAt !== undefined
                ? decOverride.decidedAt
                : stop.decisionPrompt.decidedAt,
          };
        })()
      : null;

    return {
      ...stop,
      findings,
      decisionPrompt,
      reviewStatus: stopOverride?.reviewStatus ?? stop.reviewStatus ?? 'pending',
      reviewerNote:
        stopOverride?.reviewerNote !== undefined ? stopOverride.reviewerNote : stop.reviewerNote,
      probeHistory:
        stopOverride?.probeHistory !== undefined ? stopOverride.probeHistory : stop.probeHistory,
    };
  });

  const activeStopId =
    state.activeStopId && stops.some((s) => s.id === state.activeStopId)
      ? state.activeStopId
      : stops[0]?.id ?? null;
  const activeStop = stops.find((s) => s.id === activeStopId) ?? null;
  const activeWaypointId =
    state.activeWaypointId && activeStop?.waypoints.some((w) => w.id === state.activeWaypointId)
      ? state.activeWaypointId
      : activeStop?.waypoints[0]?.id ?? null;

  return {
    id: row.id,
    scopeKind: row.scope_kind,
    scopeKey: row.scope_key,
    revisionNumber: row.revision_number,
    snapshotIds: JSON.parse(row.snapshot_ids_json) as string[],
    depth: row.depth,
    provider: row.provider,
    model: row.model,
    executiveSummary: doc.executiveSummary ?? '',
    stops,
    excludedFiles: doc.excludedFiles ?? [],
    activeStopId,
    activeWaypointId,
    isStale: false,
    staleStopIds: [],
    rejectedCitationsCount: row.rejected_citations_count,
    budgetCapCredits: doc.budgetCapCredits ?? null,
    budgetReached: row.budget_reached === 1,
    usage,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

interface AiUsageRow {
  details_json: string;
  id: string;
  scope_kind: 'pr' | 'stack';
  scope_key: string;
  operation: AiOperationKind;
  provider: string;
  model: string;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  reasoning_tokens: number;
  premium_requests: number;
  ai_credits: number;
  cost_usd: number;
  duration_ms: number;
  complexity_score: number | null;
  recommended_tier: ModelRoutingTier | null;
  used_tier: ModelRoutingTier | null;
  model_breakdown_json: string;
  created_at: string;
}

function mapAiUsageRow(row: AiUsageRow): AiUsageRecord {
  return {
    ...JSON.parse(row.details_json) as Pick<AiUsageRecord, 'status' | 'usageKnown' | 'stage' | 'relatedPrKeys' | 'error'>,
    id: row.id,
    scopeKind: row.scope_kind,
    scopeKey: row.scope_key,
    operation: row.operation,
    provider: row.provider,
    model: row.model,
    inputTokens: row.input_tokens,
    outputTokens: row.output_tokens,
    cacheReadTokens: row.cache_read_tokens,
    cacheWriteTokens: row.cache_write_tokens,
    reasoningTokens: row.reasoning_tokens,
    premiumRequests: row.premium_requests,
    aiCredits: row.ai_credits,
    costUsd: row.cost_usd,
    durationMs: row.duration_ms,
    complexityScore: row.complexity_score ?? undefined,
    recommendedTier: row.recommended_tier ?? undefined,
    usedTier: row.used_tier ?? undefined,
    modelBreakdown: JSON.parse(row.model_breakdown_json || '[]') as AiModelUsageBreakdown[],
    createdAt: row.created_at,
  };
}

interface ContextPackRow {
  scope_kind: 'pr' | 'stack';
  scope_key: string;
  snapshot_id: string;
  pack_json: string;
  char_count: number;
  included_file_count: number;
  has_recap: number;
  has_specs: number;
  updated_at: string;
}

interface ChatThreadRow {
  id: string;
  scope_kind: 'pr' | 'stack';
  scope_key: string;
  title: string;
  active_provider: string;
  active_model: string | null;
  created_at: string;
  updated_at: string;
}

interface ChatMessageRow {
  workspace_context_json: string | null;
  id: string;
  thread_id: string;
  role: 'user' | 'assistant';
  content: string;
  provider: string | null;
  model: string | null;
  citations_json: string;
  attached_context_paths_json: string;
  attachment_json: string | null;
  usage_json: string | null;
  created_at: string;
}

function mapChatMessageRow(row: ChatMessageRow): ChatMessage {
  return {
    id: row.id,
    threadId: row.thread_id,
    role: row.role,
    content: row.content,
    provider: row.provider,
    model: row.model,
    citations: JSON.parse(row.citations_json || '[]') as CodeCitation[],
    attachedContextPaths: JSON.parse(row.attached_context_paths_json || '[]') as string[],
    workspaceContext: row.workspace_context_json
      ? JSON.parse(row.workspace_context_json) as ChatMessage['workspaceContext']
      : null,
    attachment: row.attachment_json
      ? (JSON.parse(row.attachment_json) as ChatCodeAttachment)
      : null,
    usage: row.usage_json ? (JSON.parse(row.usage_json) as AiUsageRecord) : null,
    createdAt: row.created_at,
  };
}

interface LinkedSpecRow {
  id: string;
  scope_kind: 'pr' | 'stack';
  scope_key: string;
  source: 'auto' | 'manual';
  kind: LinkedSpecRecord['kind'];
  title: string;
  url: string | null;
  repo_path: string | null;
  external_id: string | null;
  discovered_from: string;
  content_status: LinkedSpecRecord['contentStatus'];
  summary: string | null;
  content: string | null;
  acceptance_criteria_json: string;
  fetched_at: string | null;
  created_at: string;
  updated_at: string;
}

function mapLinkedSpecRow(row: LinkedSpecRow): LinkedSpecRecord {
  return {
    id: row.id,
    scopeKind: row.scope_kind,
    scopeKey: row.scope_key,
    source: row.source,
    kind: row.kind,
    title: row.title,
    url: row.url,
    repoPath: row.repo_path,
    externalId: row.external_id,
    discoveredFrom: row.discovered_from,
    contentStatus: row.content_status,
    summary: row.summary,
    content: row.content,
    acceptanceCriteria: JSON.parse(row.acceptance_criteria_json || '[]') as string[],
    fetchedAt: row.fetched_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

interface ReviewAgentRow {
  id: string;
  name: string;
  role: string;
  description: string;
  system_instructions: string;
  recommended_triggers_json: string;
  recommended_model: string | null;
  default_enabled: number;
  icon: string;
  is_built_in: number;
  created_at: string;
  updated_at: string;
}

function mapReviewAgentRow(row: ReviewAgentRow): ReviewAgent {
  return {
    id: row.id,
    name: row.name,
    role: row.role,
    description: row.description,
    systemInstructions: row.system_instructions,
    recommendedTriggers: JSON.parse(row.recommended_triggers_json || '[]') as string[],
    recommendedModel: row.recommended_model,
    defaultEnabled: row.default_enabled === 1,
    icon: (row.icon as ReviewAgentIcon) || 'custom',
    isBuiltIn: row.is_built_in === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

interface AgentReviewRunRow {
  id: string;
  owner: string;
  repo: string;
  pr_number: number;
  snapshot_id: string;
  head_sha: string;
  agent_id: string;
  agent_name: string;
  agent_role: string;
  agent_icon: string;
  status: string;
  code_access_mode: string;
  code_view: string | null;
  provider: string;
  model: string;
  summary: string | null;
  error: string | null;
  ai_credits: number;
  cost_usd: number;
  duration_ms: number;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}

interface AgentReviewFindingRow {
  id: string;
  run_id: string;
  sort_order: number;
  severity: string;
  title: string;
  explanation: string;
  comment_body: string;
  path: string | null;
  side: string | null;
  start_line: number | null;
  end_line: number | null;
  outside_pr: number;
  anchor_note: string | null;
  draft_id: string | null;
  status: string;
}

const DEFAULT_REVIEW_AGENTS: Array<{
  id: string;
  name: string;
  role: string;
  description: string;
  systemInstructions: string;
  recommendedTriggers: string[];
  recommendedModel: string | null;
  defaultEnabled: boolean;
  icon: ReviewAgentIcon;
}> = [
  {
    id: 'security-auditor',
    name: 'Security & Auth Auditor',
    role: 'Security',
    description:
      'Checks auth boundaries, tenant isolation, injection vectors, secret handling, and permission bypasses.',
    recommendedTriggers: ['Auth / security paths', 'API controllers', 'SQL / migrations'],
    recommendedModel: null,
    defaultEnabled: true,
    icon: 'security',
    systemInstructions:
      'Focus strictly on concrete exploitable vulnerabilities, missing authorization or tenant-scope checks, injection vectors, unsafe input handling, and leaked secrets. Ignore stylistic nits or theoretical issues without realistic impact.',
  },
  {
    id: 'perf-nplus1',
    name: 'Performance & Query Reviewer',
    role: 'Performance',
    description:
      'Detects N+1 DB queries, missing indexes, heavy allocations inside loops, uncached hot paths, and async deadlocks.',
    recommendedTriggers: ['Data layer', 'Background workers', 'High LOC diffs'],
    recommendedModel: null,
    defaultEnabled: true,
    icon: 'perf',
    systemInstructions:
      'Identify concrete latency, concurrency, N+1 query, transaction-lock, memory-scaling, or hot-path performance risks with exact line citations. Ignore micro-optimizations on cold paths.',
  },
  {
    id: 'contract-compat',
    name: 'API & Breaking-Change Guard',
    role: 'Contracts',
    description:
      'Reviews public DTOs, serialization changes, migrations, and backward compatibility with existing callers/clients.',
    recommendedTriggers: ['Shared contracts / DTOs', 'Schema changes', 'REST / GraphQL APIs'],
    recommendedModel: null,
    defaultEnabled: true,
    icon: 'api',
    systemInstructions:
      'Verify wire-format compatibility, nullable/default transitions, database migration safety, and downstream caller impact across versions. Flag breaking changes that lack safe fallbacks or migrations.',
  },
  {
    id: 'test-edge-cases',
    name: 'Test & Edge-Case Auditor',
    role: 'Quality',
    description:
      'Identifies untested failure modes, boundary conditions, null/empty edge cases, and regression gaps.',
    recommendedTriggers: ['PRs with low test ratio', 'Complex branching logic'],
    recommendedModel: null,
    defaultEnabled: false,
    icon: 'tests',
    systemInstructions:
      'Flag only high-value missing test cases or unhandled edge cases for real failure paths (null/empty inputs, error rollback, concurrency, boundary values). Ignore trivial coverage padding.',
  },
];
