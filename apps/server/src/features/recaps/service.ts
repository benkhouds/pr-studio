import crypto from 'node:crypto';
import type {
  AiConfig,
  AiProviderKind,
  AiUsageRecord,
  AiUsageSummary,
  CodeExplanation,
  ExplainSelectionInput,
  FileContentPayload,
  GeneratePrRecapInput,
  GenerateStackRecapInput,
  LinkedSpecRecord,
  ModelRoutingTier,
  PrComplexityScore,
  PrContextPackSummary,
  PullRequestSnapshot,
  RecapContextPreview,
  RecapDocument,
  RecapGenerationStatus,
  RecapRecord,
  StackComplexityScore,
  UpsertManualSpecInput,
} from '@pr-studio/contracts';
import { validateAndSanitizeRecapCitations } from '../../integrations/ai/citation-validator.js';
import type { AiTelemetry } from '../../integrations/ai/cli-runner.js';
import { buildRecapContext, isRemoteAiConfig, resolveModelName } from '../../integrations/ai/context-builder.js';
import { generateCodeExplanationWithTelemetry } from '../../integrations/ai/explain-selection.js';
import {
  createRecapProvider,
  RecapProviderError,
} from '../../integrations/ai/providers.js';
import type { RecapProviderFactory } from '../../integrations/ai/types.js';
import type { GitHubGateway } from '../../integrations/github/types.js';
import type { ReviewStore } from '../../persistence/review-store.js';
import { PersistentCache, prCacheKey } from '../../persistence/cache.js';
import type { PullRequestService } from '../pull-requests/service.js';
import { discoverAndStoreLinkedSpecs } from '../pull-requests/spec-linker.js';
import {
  resolveAutoRoutedExecution,
  scorePrComplexity,
  scoreStackComplexity,
} from '../review/complexity-scorer.js';
import type { StackService } from '../stacks/service.js';
import { buildPrContextPack } from './context-pack.js';
import { aggregateOperationUsage, runAiOperation } from '../../integrations/ai/execution.js';

export class RecapServiceError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
    public readonly code: string,
  ) {
    super(message);
    this.name = 'RecapServiceError';
  }
}

export class RecapService {
  private readonly cache: PersistentCache;
  private readonly generationJobs = new Map<string, RecapGenerationStatus>();
  private readonly generationControllers = new Map<string, AbortController>();

  constructor(
    private readonly store: ReviewStore,
    private readonly prService: PullRequestService,
    private readonly stackService: StackService,
    private readonly providerFactory: RecapProviderFactory = createRecapProvider,
    private readonly githubGateway?: GitHubGateway,
  ) {
    this.cache = new PersistentCache(store);
  }

  getGenerationStatus(
    scopeKind: 'pr' | 'stack',
    scopeKey: string,
  ): RecapGenerationStatus | null {
    return this.generationJobs.get(`${scopeKind}:${scopeKey}`) ?? null;
  }

  cancelGeneration(scopeKind: 'pr' | 'stack', scopeKey: string): boolean {
    const controller = this.generationControllers.get(`${scopeKind}:${scopeKey}`);
    if (!controller) return false;
    controller.abort();
    return true;
  }

  private startGeneration(scopeKind: 'pr' | 'stack', scopeKey: string): AbortController {
    const key = `${scopeKind}:${scopeKey}`;
    if (this.generationControllers.has(key)) {
      throw new RecapServiceError('Recap generation is already in progress.', 409, 'GENERATION_IN_PROGRESS');
    }
    const controller = new AbortController();
    this.generationControllers.set(key, controller);
    const now = new Date().toISOString();
    this.generationJobs.set(key, {
      scopeKind,
      scopeKey,
      status: 'in_progress',
      startedAt: now,
      updatedAt: now,
      error: null,
    });
    return controller;
  }

  private finishGeneration(
    scopeKind: 'pr' | 'stack',
    scopeKey: string,
    status: 'succeeded' | 'failed',
    error?: string,
  ): void {
    const key = `${scopeKind}:${scopeKey}`;
    const current = this.generationJobs.get(key);
    if (!current) return;
    const now = new Date().toISOString();
    this.generationJobs.set(key, {
      ...current,
      status,
      updatedAt: now,
      error: error ?? null,
    });
    this.generationControllers.delete(key);
  }

  async previewPrContext(
    owner: string,
    repo: string,
    prNumber: number,
    snapshotId?: string,
  ): Promise<RecapContextPreview> {
    const snapshot = await this.resolvePrSnapshot(owner, repo, prNumber, snapshotId);
    const scopeKey = `${owner}/${repo}#${prNumber}`;
    const aiConfig = this.store.getPreferences().aiConfig;
    const complexity = scorePrComplexity(snapshot, aiConfig);
    const specs = this.store.listLinkedSpecs('pr', scopeKey);
    const { preview } = buildRecapContext({
      scopeKind: 'pr',
      scopeKey,
      snapshots: [snapshot],
      complexity,
      linkedSpecsCount: specs.length,
      aiConfig,
    });
    return preview;
  }

  async previewStackContext(stackId: string): Promise<RecapContextPreview> {
    const { analysis, snapshots } = await this.stackService.analyzeStack(stackId);
    const aiConfig = this.store.getPreferences().aiConfig;
    const complexity = scoreStackComplexity(analysis, snapshots, aiConfig);
    const linkedSpecsCount = snapshots.reduce(
      (sum, s) => sum + this.store.listLinkedSpecs('pr', `${s.owner}/${s.repo}#${s.number}`).length,
      0,
    );
    const { preview } = buildRecapContext({
      scopeKind: 'stack',
      scopeKey: stackId,
      snapshots,
      stackAnalysis: analysis,
      complexity,
      linkedSpecsCount,
      aiConfig,
    });
    return preview;
  }

  async getPrComplexity(
    owner: string,
    repo: string,
    prNumber: number,
    snapshotId?: string,
  ): Promise<PrComplexityScore> {
    const snapshot = await this.resolvePrSnapshot(owner, repo, prNumber, snapshotId);
    const aiConfig = this.store.getPreferences().aiConfig;
    return scorePrComplexity(snapshot, aiConfig);
  }

  async getStackComplexity(stackId: string): Promise<StackComplexityScore> {
    const { analysis, snapshots } = await this.stackService.analyzeStack(stackId);
    const aiConfig = this.store.getPreferences().aiConfig;
    return scoreStackComplexity(analysis, snapshots, aiConfig);
  }

  async getLinkedSpecs(
    owner: string,
    repo: string,
    prNumber: number,
    snapshotId?: string,
    forceRefresh = false,
  ): Promise<LinkedSpecRecord[]> {
    const scopeKey = `${owner}/${repo}#${prNumber}`;
    const snapshot = await this.resolvePrSnapshot(owner, repo, prNumber, snapshotId);
    const cacheKey = `${prCacheKey(owner, repo, prNumber)}@${crypto.createHash('sha256')
      .update(JSON.stringify([snapshot.snapshotId, snapshot.body, snapshot.updatedAt])).digest('hex')}`;
    const github = this.githubGateway;
    if (!github) return this.store.listLinkedSpecs('pr', scopeKey);
    if (forceRefresh) this.store.deleteCache('conversations', prCacheKey(owner, repo, prNumber));
    await this.cache.load('spec-discovery', cacheKey, [prCacheKey(owner, repo, prNumber)], null, async () => {
      const conversations = await github.getPullRequestConversations(owner, repo, prNumber);
      await discoverAndStoreLinkedSpecs({ snapshot, conversations, store: this.store, github });
      return true;
    }, forceRefresh);
    return this.store.listLinkedSpecs('pr', scopeKey);
  }

  upsertManualSpec(
    owner: string,
    repo: string,
    prNumber: number,
    input: UpsertManualSpecInput,
  ): LinkedSpecRecord {
    const scopeKey = `${owner}/${repo}#${prNumber}`;
    return this.store.upsertManualSpec('pr', scopeKey, input);
  }

  deleteLinkedSpec(specId: string): void {
    const ok = this.store.deleteLinkedSpec(specId);
    if (!ok) {
      throw new RecapServiceError('Linked spec not found.', 404, 'NOT_FOUND');
    }
  }

  async getUsageSummary(
    scopeKind: 'pr' | 'stack',
    scopeKey: string,
  ): Promise<AiUsageSummary> {
    return this.store.getAiUsageSummary(scopeKind, scopeKey);
  }

  getContextPackSummary(
    scopeKind: 'pr' | 'stack',
    scopeKey: string,
  ): PrContextPackSummary | null {
    return this.store.getContextPackSummary(scopeKind, scopeKey);
  }

  async ensureContextPack(params: {
    scopeKind: 'pr' | 'stack';
    scopeKey: string;
    snapshots: PullRequestSnapshot[];
    complexity?: PrComplexityScore | StackComplexityScore;
    recap?: RecapRecord | null;
    specs?: LinkedSpecRecord[];
    forceRebuild?: boolean;
  }): Promise<{ summary: PrContextPackSummary; packText: string }> {
    const { scopeKind, scopeKey, snapshots, forceRebuild } = params;
    const compositeSnapshotId = snapshots.map((s) => s.snapshotId).join(',');
    const existing = this.store.getContextPack(scopeKind, scopeKey);

    const latestRecap =
      params.recap !== undefined
        ? params.recap
        : this.store.listRecaps(scopeKind, scopeKey)[0] ?? null;

    const specs =
      params.specs ??
      (scopeKind === 'pr'
        ? this.store.listLinkedSpecs('pr', scopeKey)
        : snapshots.flatMap((s) =>
            this.store.listLinkedSpecs('pr', `${s.owner}/${s.repo}#${s.number}`),
          ));

    const dependencies = crypto.createHash('sha256').update(JSON.stringify({
      snapshots: snapshots.map(({ fetchedAt: _fetchedAt, ...snapshot }) => snapshot),
      recap: latestRecap,
      specs,
      config: this.store.getPreferences().aiConfig,
    })).digest('hex');
    const fingerprintKey = `${scopeKind}:${scopeKey}`;
    if (!forceRebuild && existing && existing.snapshotId === compositeSnapshotId &&
      this.store.getCache<string>('context-pack-inputs', fingerprintKey) === dependencies) {
      const summary = this.store.getContextPackSummary(scopeKind, scopeKey);
      if (summary) return { packText: existing.packText, summary };
    }
    const epoch = this.store.getCacheEpoch();
    let conversations = null;
    if (scopeKind === 'pr' && snapshots[0] && this.githubGateway) {
      try {
        conversations = await this.githubGateway.getPullRequestConversations(
          snapshots[0].owner,
          snapshots[0].repo,
          snapshots[0].number,
        );
      } catch {
        conversations = null;
      }
    }

    const aiConfig = this.store.getPreferences().aiConfig;
    const compiled = buildPrContextPack({
      snapshots,
      complexity:
        params.complexity ??
        (snapshots.length === 1 && snapshots[0]
          ? scorePrComplexity(snapshots[0], aiConfig)
          : undefined),
      recapDocument: latestRecap ? latestRecap.editedDocument ?? latestRecap.generatedDocument : null,
      specs,
      conversations,
    });

    if (this.store.getCacheEpoch() !== epoch) {
      return {
        packText: compiled.packText,
        summary: { scopeKind, scopeKey, snapshotId: compositeSnapshotId, updatedAt: new Date().toISOString(),
          charCount: compiled.charCount, includedFileCount: compiled.includedFileCount, hasRecap: compiled.hasRecap,
          hasSpecs: compiled.hasSpecs, summaryPreview: compiled.packText.slice(0, 320) },
      };
    }
    const saved = this.store.upsertContextPack({
      scopeKind,
      scopeKey,
      snapshotId: compositeSnapshotId,
      packText: compiled.packText,
      charCount: compiled.charCount,
      includedFileCount: compiled.includedFileCount,
      hasRecap: compiled.hasRecap,
      hasSpecs: compiled.hasSpecs,
    });
    this.store.setCache('context-pack-inputs', fingerprintKey, dependencies,
      snapshots.map((s) => prCacheKey(s.owner, s.repo, s.number)), 60_000, epoch);

    const summary = this.store.getContextPackSummary(scopeKind, scopeKey) ?? {
      scopeKind: saved.scopeKind,
      scopeKey: saved.scopeKey,
      snapshotId: saved.snapshotId,
      updatedAt: saved.updatedAt,
      charCount: saved.charCount,
      includedFileCount: saved.includedFileCount,
      hasRecap: saved.hasRecap,
      hasSpecs: saved.hasSpecs,
      summaryPreview: saved.packText.slice(0, 260),
    };

    return { packText: saved.packText, summary };
  }

  listPrRecaps(
    owner: string,
    repo: string,
    prNumber: number,
    currentSnapshotId?: string,
  ): RecapRecord[] {
    const scopeKey = `${owner}/${repo}#${prNumber}`;
    const latestSnap =
      (currentSnapshotId ? this.store.getSnapshot(currentSnapshotId) : null) ??
      this.store.getLatestSnapshot(owner, repo, prNumber);

    return this.store.listRecaps('pr', scopeKey).map((recap) =>
      decorateStaleness(recap, latestSnap ? [latestSnap.snapshotId] : []),
    );
  }

  async listStackRecaps(stackId: string): Promise<RecapRecord[]> {
    const stack = this.store.getStack(stackId);
    const currentIds = stack
      ? stack.orderedPrNumbers
          .map((n) => this.store.getLatestSnapshot(stack.owner, stack.repo, n)?.snapshotId)
          .filter((id): id is string => Boolean(id))
      : [];

    return this.store
      .listRecaps('stack', stackId)
      .map((recap) => decorateStaleness(recap, currentIds));
  }

  async generatePrRecap(
    owner: string,
    repo: string,
    prNumber: number,
    input: GeneratePrRecapInput,
    signal?: AbortSignal,
  ): Promise<RecapRecord> {
    const scopeKey = `${owner}/${repo}#${prNumber}`;
    const controller = this.startGeneration('pr', scopeKey);
    const generationSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    try {
    const snapshot = await this.resolvePrSnapshot(owner, repo, prNumber, input.snapshotId);
    const baseConfig = this.store.getPreferences().aiConfig;
    const configuredProvider: AiProviderKind = input.providerOverride ?? baseConfig.provider;
    const providerKind: AiProviderKind =
      configuredProvider === 'local-analyzer' ? 'copilot-cli' : configuredProvider;
    const effectiveConfig: AiConfig = {
      ...baseConfig,
      provider: providerKind,
      model: input.modelOverride ?? baseConfig.model,
    };

    const complexity = scorePrComplexity(snapshot, effectiveConfig);
    let linkedSpecs: LinkedSpecRecord[] = [];
    try {
      linkedSpecs = await this.getLinkedSpecs(owner, repo, prNumber, snapshot.snapshotId, false);
    } catch {
      linkedSpecs = this.store.listLinkedSpecs('pr', scopeKey);
    }

    const routed = resolveAutoRoutedExecution({
      provider: providerKind,
      aiConfig: effectiveConfig,
      modelOverride: input.modelOverride,
      effortOverride: input.effortOverride,
      complexity,
    });

    const { preview, items } = buildRecapContext({
      scopeKind: 'pr',
      scopeKey,
      snapshots: [snapshot],
      complexity,
      linkedSpecsCount: linkedSpecs.length,
      aiConfig: { ...effectiveConfig, model: routed.model },
    });

    this.enforceRemotePolicy(
      preview.isRemoteProvider,
      effectiveConfig.remoteEnabled,
      input.approveRemoteTransmission,
    );

    const provider = this.providerFactory({ ...effectiveConfig, model: routed.model });
    const { result: generated, records } = await runAiOperation(this.store, {
      scopeKind: 'pr', scopeKey, operation: 'recap', relatedPrKeys: [scopeKey],
    }, () => provider.generate({
        scopeKind: 'pr',
        scopeKey,
        snapshots: [snapshot],
        complexity,
        linkedSpecs,
        architecturalNotes: input.architecturalNotes,
        effort: routed.effort,
        modelOverride: routed.model,
        contextItems: items,
        preview,
        signal: generationSignal,
      }));

    const validated = validateAndSanitizeRecapCitations(generated.document, [snapshot]);
      const usageRecord = records.length > 0 ? aggregateOperationUsage(records) : generated.telemetry
        ? this.persistTelemetry({
            scopeKind: 'pr',
            scopeKey,
            operation: 'recap',
            provider: generated.provider as AiProviderKind,
            model: generated.model,
            telemetry: generated.telemetry,
            complexityScore: complexity.score,
            recommendedTier: routed.recommendedTier,
            usedTier: routed.usedTier,
          })
        : undefined;

    const created = this.store.createRecap({
        scopeKind: 'pr',
        scopeKey,
        snapshotIds: [snapshot.snapshotId],
        provider: generated.provider,
        model: generated.model,
        generatedDocument: validated.document,
        rejectedCitationsCount: validated.rejectedCount,
        usage: usageRecord ?? null,
        complexity,
        optimizationHint: routed.optimizationHint,
      });

    await this.ensureContextPack({
        scopeKind: 'pr',
        scopeKey,
        snapshots: [snapshot],
        complexity,
        recap: created,
        specs: linkedSpecs,
        forceRebuild: true,
      });

    this.finishGeneration('pr', scopeKey, 'succeeded');
    return decorateStaleness(created, [snapshot.snapshotId]);
    } catch (error) {
      const mapped = mapProviderError(error);
      this.finishGeneration('pr', scopeKey, 'failed', mapped.message);
      throw mapped;
    }
  }

  async generateStackRecap(
    stackId: string,
    input: GenerateStackRecapInput,
    signal?: AbortSignal,
  ): Promise<RecapRecord> {
    const controller = this.startGeneration('stack', stackId);
    const generationSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    try {
    const { analysis, snapshots } = await this.stackService.analyzeStack(stackId);
    const baseConfig = this.store.getPreferences().aiConfig;
    const configuredProvider: AiProviderKind = input.providerOverride ?? baseConfig.provider;
    const providerKind: AiProviderKind =
      configuredProvider === 'local-analyzer' ? 'copilot-cli' : configuredProvider;
    const effectiveConfig: AiConfig = {
      ...baseConfig,
      provider: providerKind,
      model: input.modelOverride ?? baseConfig.model,
    };

    const complexity = scoreStackComplexity(analysis, snapshots, effectiveConfig);
    const linkedSpecs = snapshots.flatMap((s) =>
      this.store.listLinkedSpecs('pr', `${s.owner}/${s.repo}#${s.number}`),
    );

    const routed = resolveAutoRoutedExecution({
      provider: providerKind,
      aiConfig: effectiveConfig,
      modelOverride: input.modelOverride,
      effortOverride: input.effortOverride,
      complexity,
    });

    const { preview, items } = buildRecapContext({
      scopeKind: 'stack',
      scopeKey: stackId,
      snapshots,
      stackAnalysis: analysis,
      complexity,
      linkedSpecsCount: linkedSpecs.length,
      aiConfig: { ...effectiveConfig, model: routed.model },
    });

    this.enforceRemotePolicy(
      preview.isRemoteProvider,
      effectiveConfig.remoteEnabled,
      input.approveRemoteTransmission,
    );

    const provider = this.providerFactory({ ...effectiveConfig, model: routed.model });
    const { result: generated, records } = await runAiOperation(this.store, {
      scopeKind: 'stack', scopeKey: stackId, operation: 'recap',
      relatedPrKeys: snapshots.map((s) => `${s.owner}/${s.repo}#${s.number}`),
    }, () => provider.generate({
        scopeKind: 'stack',
        scopeKey: stackId,
        snapshots,
        stackAnalysis: analysis,
        complexity,
        linkedSpecs,
        architecturalNotes: input.architecturalNotes ?? analysis.stack.notes,
        effort: routed.effort,
        modelOverride: routed.model,
        contextItems: items,
        preview,
        signal: generationSignal,
      }));

    const validated = validateAndSanitizeRecapCitations(generated.document, snapshots);
      const usageRecord = records.length > 0 ? aggregateOperationUsage(records) : generated.telemetry
        ? this.persistTelemetry({
            scopeKind: 'stack',
            scopeKey: stackId,
            operation: 'recap',
            provider: generated.provider as AiProviderKind,
            model: generated.model,
            telemetry: generated.telemetry,
            complexityScore: complexity.score,
            recommendedTier: routed.recommendedTier,
            usedTier: routed.usedTier,
            relatedPrKeys: snapshots.map((s) => `${s.owner}/${s.repo}#${s.number}`),
          })
        : undefined;

    const snapshotIds = snapshots.map((s) => s.snapshotId);
    const created = this.store.createRecap({
        scopeKind: 'stack',
        scopeKey: stackId,
        snapshotIds,
        provider: generated.provider,
        model: generated.model,
        generatedDocument: validated.document,
        rejectedCitationsCount: validated.rejectedCount,
        usage: usageRecord ?? null,
        complexity,
        optimizationHint: routed.optimizationHint,
      });

    await this.ensureContextPack({
        scopeKind: 'stack',
        scopeKey: stackId,
        snapshots,
        complexity,
        recap: created,
        specs: linkedSpecs,
        forceRebuild: true,
      });

    this.finishGeneration('stack', stackId, 'succeeded');
    return decorateStaleness(created, snapshotIds);
    } catch (error) {
      const mapped = mapProviderError(error);
      this.finishGeneration('stack', stackId, 'failed', mapped.message);
      throw mapped;
    }
  }

  async explainSelection(
    owner: string,
    repo: string,
    prNumber: number,
    input: ExplainSelectionInput,
    signal?: AbortSignal,
  ): Promise<CodeExplanation> {
    const snapshot = await this.resolvePrSnapshot(owner, repo, prNumber, input.snapshotId);
    const scopeKey = `${owner}/${repo}#${prNumber}`;
    const aiConfig = this.store.getPreferences().aiConfig;
    const isRemote = isRemoteAiConfig(aiConfig);
    this.enforceRemotePolicy(isRemote, aiConfig.remoteEnabled, input.approveRemoteTransmission);

    let currentFileContent: FileContentPayload | null = null;
    try {
      currentFileContent = await this.prService.getFileContent(
        owner,
        repo,
        prNumber,
        snapshot.snapshotId,
        input.path,
      );
    } catch {
      currentFileContent = null;
    }

    const cachedContentsByPath = new Map<string, FileContentPayload>();
    for (const file of snapshot.files) {
      if (file.path === input.path) continue;
      const cached = this.store.getCachedFileContent(snapshot.snapshotId, file.path);
      if (cached) {
        cachedContentsByPath.set(file.path, cached);
      }
    }

    try {
      const { result: { explanation, telemetry }, records } = await runAiOperation(this.store, {
        scopeKind: 'pr', scopeKey, operation: 'explain', relatedPrKeys: [scopeKey],
      }, () => generateCodeExplanationWithTelemetry({
        aiConfig,
        snapshot,
        input,
        currentFileContent,
        cachedContentsByPath,
        signal,
      }));

      if (telemetry) {
        const usageRecord = aggregateOperationUsage(records) ?? this.persistTelemetry({
          scopeKind: 'pr',
          scopeKey,
          operation: 'explain',
          provider: explanation.provider as AiProviderKind,
          model: explanation.model,
          telemetry,
        });
        return { ...explanation, usage: usageRecord };
      }

      return explanation;
    } catch (error) {
      throw mapProviderError(error);
    }
  }

  persistTelemetry(params: {
    scopeKind: 'pr' | 'stack';
    scopeKey: string;
    operation: 'recap' | 'explain' | 'chat';
    provider: AiProviderKind;
    model: string;
    telemetry: AiTelemetry;
    complexityScore?: number;
    recommendedTier?: ModelRoutingTier;
    usedTier?: ModelRoutingTier;
    relatedPrKeys?: string[];
  }): AiUsageRecord {
    const t = params.telemetry;
    return this.store.recordAiUsage({
      scopeKind: params.scopeKind,
      scopeKey: params.scopeKey,
      operation: params.operation,
      provider: params.provider,
      model: t.resolvedModel ?? params.model,
      inputTokens: t.inputTokens,
      outputTokens: t.outputTokens,
      cacheReadTokens: t.cacheReadTokens,
      cacheWriteTokens: t.cacheWriteTokens,
      reasoningTokens: t.reasoningTokens,
      aiCredits: t.aiCredits,
      premiumRequests: t.premiumRequests,
      costUsd: t.costUsd,
      durationMs: t.durationMs,
      complexityScore: params.complexityScore,
      recommendedTier: params.recommendedTier,
      usedTier: params.usedTier,
      modelBreakdown: t.modelBreakdown,
      relatedPrKeys: params.relatedPrKeys ?? (params.scopeKind === 'pr' ? [params.scopeKey] : undefined),
      usageKnown: t.usageKnown !== false,
      status: 'completed',
    });
  }

  saveRecapEdits(recapId: string, editedDocument: RecapDocument): RecapRecord {
    const existing = this.store.getRecap(recapId);
    if (!existing) {
      throw new RecapServiceError('Recap revision not found.', 404, 'NOT_FOUND');
    }

    const snapshots = existing.snapshotIds
      .map((id) => this.store.getSnapshot(id))
      .filter((s): s is PullRequestSnapshot => s !== null);

    const validated =
      snapshots.length > 0
        ? validateAndSanitizeRecapCitations(editedDocument, snapshots).document
        : editedDocument;

    const updated = this.store.saveRecapEdits(recapId, validated);
    if (!updated) {
      throw new RecapServiceError('Recap revision not found.', 404, 'NOT_FOUND');
    }
    return updated;
  }

  async resolvePrSnapshot(
    owner: string,
    repo: string,
    prNumber: number,
    snapshotId?: string,
  ): Promise<PullRequestSnapshot> {
    if (snapshotId) {
      const snap = this.prService.getSnapshotById(snapshotId);
      if (snap) return snap;
    }
    return this.prService.loadPullRequestSnapshot(owner, repo, prNumber);
  }

  private enforceRemotePolicy(
    isRemoteProvider: boolean,
    remoteEnabled: boolean,
    approved: boolean,
  ): void {
    if (!isRemoteProvider) return;
    if (!remoteEnabled) {
      throw new RecapServiceError(
        'Remote AI providers are disabled in preferences. Enable remote AI in Settings and approve context transmission before generating.',
        403,
        'REMOTE_AI_DISABLED',
      );
    }
    if (!approved) {
      throw new RecapServiceError(
        'Explicit user approval is required before sending selected PR code/context to a remote AI provider.',
        403,
        'REMOTE_APPROVAL_REQUIRED',
      );
    }
  }
}

function decorateStaleness(recap: RecapRecord, currentSnapshotIds: string[]): RecapRecord {
  if (currentSnapshotIds.length === 0) {
    return recap;
  }
  const currentSet = new Set(currentSnapshotIds);
  const mismatch =
    recap.snapshotIds.length !== currentSet.size ||
    recap.snapshotIds.some((id) => !currentSet.has(id));
  if (!mismatch) {
    return { ...recap, isStale: false, staleReason: undefined };
  }
  return {
    ...recap,
    isStale: true,
    staleReason: 'PR head revision has changed since this recap was generated. Citations remain bound to the original snapshot.',
  };
}

function mapProviderError(error: unknown): RecapServiceError {
  if (error instanceof RecapServiceError) return error;
  if (error instanceof RecapProviderError) {
    const status =
      error.code === 'CONFIG'
        ? 400
        : error.code === 'APPROVAL_REQUIRED'
          ? 403
          : error.code === 'ABORTED'
            ? 499
            : 502;
    return new RecapServiceError(error.message, status, error.code);
  }
  return new RecapServiceError(
    error instanceof Error ? error.message : 'Recap generation failed.',
    500,
    'RECAP_FAILED',
  );
}
export { resolveModelName };
