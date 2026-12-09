import type {
  AiConfig,
  AiUsageRecord,
  GenerateGuidedReviewInput,
  GuidedReviewDepth,
  GuidedReviewDocument,
  GuidedReviewGenerationStatus,
  GuidedReviewPreview,
  GuidedReviewSession,
  PullRequestSnapshot,
  UpdateGuidedStopStateInput,
} from '@pr-studio/contracts';
import {
  aggregateOperationUsage,
  runAiOperation,
  trackAiCompletion,
} from '../../integrations/ai/execution.js';
import { isRemoteAiConfig } from '../../integrations/ai/context-builder.js';
import { getAiModelsCatalog } from '../../integrations/ai/model-catalog.js';
import {
  completeWithAi,
  type AiCompletionRequest,
  type AiCompletionResult,
} from '../../integrations/ai/transport.js';
import { prCacheKey } from '../../persistence/cache.js';
import type { ReviewStore } from '../../persistence/review-store.js';
import type { PullRequestService } from '../pull-requests/service.js';
import { estimateDepthPlans, resolveGuidedStagePlan } from './model-router.js';
import {
  type FunctionalFileTriageItem,
  runMechanicalPreTriage,
} from './pre-triage.js';
import {
  buildGuidedMapBatchPrompt,
  buildGuidedStage1Prompts,
  buildLocalGuidedReviewDocument,
  buildStage2DeepAuditPrompt,
  extractJsonPayload,
  mergeStage2DeepAuditResult,
  parseAndValidateGuidedDocument,
} from './prompts.js';

export type GuidedReviewCompletionFn = (
  request: AiCompletionRequest,
) => Promise<AiCompletionResult>;

export class GuidedReviewServiceError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
    public readonly code: string,
  ) {
    super(message);
    this.name = 'GuidedReviewServiceError';
  }
}

export class GuidedReviewService {
  private readonly generationJobs = new Map<string, GuidedReviewGenerationStatus>();
  private readonly generationControllers = new Map<string, AbortController>();

  constructor(
    private readonly store: ReviewStore,
    private readonly prService: PullRequestService,
    private readonly customCompletionFn?: GuidedReviewCompletionFn,
  ) {}

  private callAi(req: AiCompletionRequest): Promise<AiCompletionResult> {
    if (this.customCompletionFn) {
      return trackAiCompletion(req, () => this.customCompletionFn!(req));
    }
    return completeWithAi(req);
  }

  getGenerationStatus(
    scopeKind: 'pr' | 'stack',
    scopeKey: string,
  ): GuidedReviewGenerationStatus {
    const job = this.generationJobs.get(`${scopeKind}:${scopeKey}`);
    if (!job) {
      return {
        status: 'idle',
        scopeKind,
        scopeKey,
      };
    }
    const elapsedMs =
      job.status === 'in_progress' && job.startedAt
        ? Math.max(0, Date.now() - Date.parse(job.startedAt))
        : job.elapsedMs;
    return {
      ...job,
      elapsedMs,
    };
  }

  cancelGeneration(scopeKind: 'pr' | 'stack', scopeKey: string): boolean {
    const controller = this.generationControllers.get(`${scopeKind}:${scopeKey}`);
    if (!controller) return false;
    controller.abort();
    return true;
  }

  private startGeneration(
    scopeKind: 'pr' | 'stack',
    scopeKey: string,
    depth: GuidedReviewDepth,
    provider: string,
    model: string,
  ): AbortController {
    const key = `${scopeKind}:${scopeKey}`;
    if (this.generationControllers.has(key)) {
      throw new GuidedReviewServiceError(
        'Guided review generation is already in progress for this PR.',
        409,
        'GENERATION_IN_PROGRESS',
      );
    }
    const controller = new AbortController();
    this.generationControllers.set(key, controller);
    const now = new Date().toISOString();
    this.generationJobs.set(key, {
      status: 'in_progress',
      scopeKind,
      scopeKey,
      depth,
      provider,
      model,
      stageLabel: '1. Mechanical pre-triage ✓ → 2. Grouping stops & building walkthrough…',
      startedAt: now,
      updatedAt: now,
      elapsedMs: 0,
    });
    return controller;
  }

  private updateGenerationStage(
    scopeKind: 'pr' | 'stack',
    scopeKey: string,
    stageLabel: string,
  ): void {
    const key = `${scopeKind}:${scopeKey}`;
    const current = this.generationJobs.get(key);
    if (!current || current.status !== 'in_progress') return;
    const now = new Date().toISOString();
    this.generationJobs.set(key, {
      ...current,
      stageLabel,
      updatedAt: now,
      elapsedMs: current.startedAt ? Math.max(0, Date.now() - Date.parse(current.startedAt)) : 0,
    });
  }

  private finishGeneration(
    scopeKind: 'pr' | 'stack',
    scopeKey: string,
    status: 'succeeded' | 'failed',
    opts?: { reviewId?: string; error?: string },
  ): void {
    const key = `${scopeKind}:${scopeKey}`;
    const current = this.generationJobs.get(key);
    const now = new Date().toISOString();
    if (current) {
      this.generationJobs.set(key, {
        ...current,
        status,
        stageLabel: status === 'succeeded' ? 'Ready' : 'Failed',
        updatedAt: now,
        elapsedMs: current.startedAt ? Math.max(0, Date.now() - Date.parse(current.startedAt)) : 0,
        reviewId: opts?.reviewId,
        error: opts?.error,
      });
    }
    this.generationControllers.delete(key);
  }

  private async resolveSnapshot(
    owner: string,
    repo: string,
    prNumber: number,
    snapshotId?: string,
  ): Promise<PullRequestSnapshot> {
    if (snapshotId) {
      const existing = this.store.getSnapshot(snapshotId);
      if (existing) return existing;
    }
    const latest = this.store.getLatestSnapshot(owner, repo, prNumber);
    if (latest) return latest;
    return this.prService.loadPullRequestSnapshot(owner, repo, prNumber);
  }

  async previewPrGuidedReview(
    owner: string,
    repo: string,
    prNumber: number,
    snapshotId?: string,
  ): Promise<GuidedReviewPreview> {
    const snapshot = await this.resolveSnapshot(owner, repo, prNumber, snapshotId);
    const aiConfig = this.store.getPreferences().aiConfig;
    const scopeKey = prCacheKey(owner, repo, prNumber);
    const preTriage = runMechanicalPreTriage(snapshot, aiConfig.maxContextChars);
    const catalog = await getAiModelsCatalog();

    const existingRecaps = this.store.listRecaps('pr', scopeKey);
    const hasReusableRecap = existingRecaps.some((r) =>
      r.snapshotIds.includes(snapshot.snapshotId),
    );
    const linkedSpecs = this.store.listLinkedSpecs('pr', scopeKey);

    const estimatesByDepth = estimateDepthPlans(aiConfig, catalog, {
      functionalFileCount: preTriage.functionalFiles.length,
      willUseMapReduce: preTriage.willUseMapReduce,
      totalFunctionalPatchChars: preTriage.totalFunctionalPatchChars,
      highRiskCount: preTriage.highRiskZones.length,
    });

    return {
      scopeKind: 'pr',
      scopeKey,
      snapshotIds: [snapshot.snapshotId],
      provider: aiConfig.provider,
      requiresRemoteApproval: isRemoteAiConfig(aiConfig),
      functionalFileCount: preTriage.functionalFiles.length,
      missingPatchFiles: snapshot.files
        .filter((file) => file.isTruncatedPatch)
        .map((file) => file.path),
      omittedFileCount: Math.max(0, snapshot.changedFilesCount - snapshot.files.length),
      mechanicalFiles: preTriage.mechanicalFiles.map((m) => ({
        path: m.file.path,
        reason: m.reason,
      })),
      excludedFiles: preTriage.excludedFiles,
      highRiskZones: preTriage.highRiskZones,
      hasReusableRecap,
      linkedSpecsCount: linkedSpecs.length,
      estimatedInputTokens: preTriage.estimatedInputTokens,
      estimatesByDepth,
    };
  }

  async getLatestPrGuidedReview(
    owner: string,
    repo: string,
    prNumber: number,
    snapshotId?: string,
  ): Promise<GuidedReviewSession | null> {
    const scopeKey = prCacheKey(owner, repo, prNumber);
    const reviews = this.store.listGuidedReviews('pr', scopeKey);
    const latest = reviews[0] ?? null;
    if (!latest) return null;

    const currentSnapshot = snapshotId
      ? this.store.getSnapshot(snapshotId)
      : this.store.getLatestSnapshot(owner, repo, prNumber);

    return this.decorateStaleness(latest, currentSnapshot);
  }

  async generatePrGuidedReview(
    owner: string,
    repo: string,
    prNumber: number,
    input: GenerateGuidedReviewInput,
  ): Promise<GuidedReviewSession> {
    const snapshot = await this.resolveSnapshot(owner, repo, prNumber, input.snapshotId);
    const scopeKey = prCacheKey(owner, repo, prNumber);
    const baseAiConfig = this.store.getPreferences().aiConfig;
    const effectiveAiConfig: AiConfig = {
      ...baseAiConfig,
      provider: input.providerOverride ?? baseAiConfig.provider,
    };

    if (isRemoteAiConfig(effectiveAiConfig) && !input.approveRemoteTransmission) {
      throw new GuidedReviewServiceError(
        'Explicit remote transmission approval is required before sending code context to a remote AI provider.',
        400,
        'REMOTE_APPROVAL_REQUIRED',
      );
    }

    const catalog = await getAiModelsCatalog();
    const stagePlan = resolveGuidedStagePlan(effectiveAiConfig, input.depth, catalog, {
      providerOverride: input.providerOverride,
      modelOverride: input.modelOverride,
      effortOverride: input.effortOverride,
    });

    const controller = this.startGeneration(
      'pr',
      scopeKey,
      input.depth,
      stagePlan.provider,
      stagePlan.stage1Model,
    );

    try {
      const preTriage = runMechanicalPreTriage(snapshot, effectiveAiConfig.maxContextChars);
      const existingRecaps = this.store.listRecaps('pr', scopeKey);
      const reusableRecap =
        existingRecaps.find((r) => r.snapshotIds.includes(snapshot.snapshotId)) ?? null;
      const linkedSpecs = this.store.listLinkedSpecs('pr', scopeKey);

      let document: GuidedReviewDocument;
      let rejectedCitationsCount = 0;
      let budgetReached = false;
      let usageRecord: AiUsageRecord | null = null;
      let usedModel = stagePlan.stage1Model;

      if (preTriage.functionalFiles.length === 0) {
        document = {
          executiveSummary:
            preTriage.mechanicalFiles.length > 0
              ? `All ${preTriage.mechanicalFiles.length} changed file(s) were deterministically classified as mechanical/generated — 0 AI credits spent.`
              : 'No functional files require AI walkthrough in this snapshot.',
          stops: preTriage.mechanicalStop ? [{ ...preTriage.mechanicalStop, order: 0 }] : [],
          excludedFiles: preTriage.excludedFiles,
          budgetCapCredits: input.budgetCapCredits ?? null,
        };
      } else if (stagePlan.provider === 'local-analyzer') {
        document = buildLocalGuidedReviewDocument(snapshot, preTriage);
      } else {
        const { result, records } = await runAiOperation(
          this.store,
          {
            scopeKind: 'pr',
            scopeKey,
            operation: 'guided-review',
            relatedPrKeys: [scopeKey],
          },
          async () => {
            let mapSummaries:
              | Array<{ batchIndex: number; layers: string[]; summaryJson: string }>
              | undefined;

            if (preTriage.willUseMapReduce) {
              const targetChars = Math.max(
                40_000,
                Math.floor(effectiveAiConfig.maxContextChars * 0.72),
              );
              const batches = partitionTriageBatches(preTriage.functionalFiles, targetChars);
              mapSummaries = [];
              for (let idx = 0; idx < batches.length; idx++) {
                controller.signal.throwIfAborted();
                const batch = batches[idx]!;
                this.updateGenerationStage(
                  'pr',
                  scopeKey,
                  `1. Pre-triage ✓ → 2. Mapping batch ${idx + 1}/${batches.length}…`,
                );
                const { systemPrompt, userPrompt } = buildGuidedMapBatchPrompt(
                  snapshot,
                  batch,
                  idx + 1,
                  batches.length,
                );
                const mapRes = await this.callAi({
                  aiConfig: effectiveAiConfig,
                  providerOverride: stagePlan.provider,
                  modelOverride: stagePlan.mapModel,
                  effort: stagePlan.mapEffort,
                  systemPrompt,
                  userPrompt,
                  expectJson: true,
                  stage: `guided-map:${idx + 1}/${batches.length}`,
                  signal: controller.signal,
                });
                mapSummaries.push({
                  batchIndex: idx + 1,
                  layers: Array.from(new Set(batch.map((b) => b.layer))),
                  summaryJson: extractJsonPayload(mapRes.text),
                });
              }
            }

            controller.signal.throwIfAborted();
            this.updateGenerationStage(
              'pr',
              scopeKey,
              '1. Pre-triage ✓ → 2. Grouping stops, scoring safety & quality…',
            );

            const stage1Prompts = buildGuidedStage1Prompts({
              snapshot,
              preTriage,
              depth: input.depth,
              focusNotes: input.focusNotes,
              reusableRecap,
              linkedSpecs,
              mapBatchSummaries: mapSummaries,
            });

            const stage1Res = await this.callAi({
              aiConfig: effectiveAiConfig,
              providerOverride: stagePlan.provider,
              modelOverride: stagePlan.stage1Model,
              effort: stagePlan.stage1Effort,
              systemPrompt: stage1Prompts.systemPrompt,
              userPrompt: stage1Prompts.userPrompt,
              expectJson: true,
              stage: 'guided-stage1',
              signal: controller.signal,
            });

            usedModel = stage1Res.model || stagePlan.stage1Model;
            let parsedResult = parseAndValidateGuidedDocument(
              stage1Res.text,
              snapshot,
              preTriage,
              input.budgetCapCredits ?? null,
            );

            // Optional Stage 2 selective deep safety audit on top critical/needs_attention stops
            if (stagePlan.runStage2DeepAudit) {
              const criticalStops = parsedResult.document.stops
                .filter((s) => s.kind !== 'mechanical' && s.attentionTier === 'needs_attention')
                .slice(0, 3);

              const spentSoFar = stage1Res.telemetry.aiCredits ?? 0;
              if (
                input.budgetCapCredits &&
                spentSoFar >= input.budgetCapCredits
              ) {
                budgetReached = true;
              } else if (criticalStops.length > 0) {
                controller.signal.throwIfAborted();
                this.updateGenerationStage(
                  'pr',
                  scopeKey,
                  `1. Pre-triage ✓ → 2. Stage 1 ✓ → 3. Deep safety audit on ${criticalStops.length} high-risk stop(s)…`,
                );
                const stage2Prompts = buildStage2DeepAuditPrompt(
                  snapshot,
                  criticalStops,
                  preTriage,
                );
                const stage2Res = await this.callAi({
                  aiConfig: effectiveAiConfig,
                  providerOverride: stagePlan.provider,
                  modelOverride: stagePlan.stage2Model,
                  effort: stagePlan.stage2Effort,
                  systemPrompt: stage2Prompts.systemPrompt,
                  userPrompt: stage2Prompts.userPrompt,
                  expectJson: true,
                  stage: 'guided-stage2-audit',
                  signal: controller.signal,
                });
                const merged = mergeStage2DeepAuditResult(
                  parsedResult.document,
                  stage2Res.text,
                  snapshot,
                );
                parsedResult = {
                  document: merged.document,
                  rejectedCitationsCount:
                    parsedResult.rejectedCitationsCount + merged.rejectedCitationsCount,
                };
              }
            }

            return parsedResult;
          },
        );

        document = result.document;
        rejectedCitationsCount = result.rejectedCitationsCount;
        usageRecord = aggregateOperationUsage(records) ?? null;
        if (
          input.budgetCapCredits &&
          usageRecord &&
          usageRecord.aiCredits >= input.budgetCapCredits
        ) {
          budgetReached = true;
        }
      }

      const saved = this.store.createGuidedReview({
        scopeKind: 'pr',
        scopeKey,
        snapshotIds: [snapshot.snapshotId],
        depth: input.depth,
        provider: stagePlan.provider,
        model: usedModel,
        document,
        rejectedCitationsCount,
        budgetReached,
        usage: usageRecord,
      });

      this.finishGeneration('pr', scopeKey, 'succeeded', { reviewId: saved.id });
      return this.decorateStaleness(saved, snapshot);
    } catch (error) {
      const isAbort =
        controller.signal.aborted ||
        (error instanceof Error && error.name === 'AbortError');
      const message = isAbort
        ? 'Guided review generation was cancelled.'
        : error instanceof Error
          ? error.message
          : 'Failed to generate guided review.';
      this.finishGeneration('pr', scopeKey, 'failed', { error: message });
      if (isAbort) {
        throw new GuidedReviewServiceError(message, 499, 'GENERATION_CANCELLED');
      }
      if (error instanceof GuidedReviewServiceError) {
        throw error;
      }
      throw new GuidedReviewServiceError(message, 502, 'GUIDED_REVIEW_GENERATION_FAILED');
    }
  }

  updateReviewState(
    reviewId: string,
    patch: UpdateGuidedStopStateInput,
  ): GuidedReviewSession {
    const existing = this.store.getGuidedReview(reviewId);
    if (!existing) {
      throw new GuidedReviewServiceError('Guided review not found.', 404, 'NOT_FOUND');
    }

    const updated = this.store.updateGuidedReviewState(reviewId, (state) => {
      const nextStopStates = { ...(state.stopStates ?? {}) };

      if (patch.stopId) {
        const prevStopState = nextStopStates[patch.stopId] ?? {};
        nextStopStates[patch.stopId] = {
          ...prevStopState,
          ...(patch.reviewStatus !== undefined ? { reviewStatus: patch.reviewStatus } : {}),
          ...(patch.reviewerNote !== undefined ? { reviewerNote: patch.reviewerNote } : {}),
        };
      }

      if (patch.batchClearStopIds && patch.batchClearStopIds.length > 0) {
        const targetStatus = patch.batchStatus ?? 'batch_cleared';
        for (const id of patch.batchClearStopIds) {
          const prevStopState = nextStopStates[id] ?? {};
          nextStopStates[id] = {
            ...prevStopState,
            reviewStatus: targetStatus,
          };
        }
      }

      return {
        ...state,
        ...(patch.activeStopId !== undefined ? { activeStopId: patch.activeStopId } : {}),
        ...(patch.activeWaypointId !== undefined
          ? { activeWaypointId: patch.activeWaypointId }
          : {}),
        stopStates: nextStopStates,
      };
    });

    if (!updated) {
      throw new GuidedReviewServiceError('Guided review not found.', 404, 'NOT_FOUND');
    }
    return updated;
  }

  private decorateStaleness(
    session: GuidedReviewSession,
    currentSnapshot: PullRequestSnapshot | null,
  ): GuidedReviewSession {
    if (!currentSnapshot) return session;
    const isStale = !session.snapshotIds.includes(currentSnapshot.snapshotId);
    if (!isStale) {
      return {
        ...session,
        isStale: false,
        staleStopIds: [],
      };
    }

    const currentShaByPath = new Map(
      currentSnapshot.files.map((f) => [f.path, f.blobSha ?? null]),
    );
    const staleStopIds: string[] = [];

    const decoratedStops = session.stops.map((stop) => {
      const changedPaths: string[] = [];
      for (const filePath of stop.coveredFiles) {
        const recordedSha = stop.coveredFileShas[filePath];
        const liveSha = currentShaByPath.get(filePath);
        if (recordedSha !== undefined && liveSha !== recordedSha) {
          changedPaths.push(filePath);
        }
      }
      const stopStale = changedPaths.length > 0;
      if (stopStale) staleStopIds.push(stop.id);
      return {
        ...stop,
        isStaleSinceCommit: stopStale,
        staleReason: stopStale
          ? `Modified since review snapshot: ${changedPaths.slice(0, 3).join(', ')}`
          : null,
      };
    });

    return {
      ...session,
      isStale: true,
      staleStopIds,
      stops: decoratedStops,
    };
  }
}

function partitionTriageBatches(
  items: FunctionalFileTriageItem[],
  maxBatchChars: number,
): FunctionalFileTriageItem[][] {
  const sorted = [...items].sort((a, b) => a.layer.localeCompare(b.layer));
  const batches: FunctionalFileTriageItem[][] = [];
  let current: FunctionalFileTriageItem[] = [];
  let currentChars = 0;

  for (const item of sorted) {
    const size = item.annotatedPatch.length + item.file.path.length + 120;
    if (current.length > 0 && currentChars + size > maxBatchChars) {
      batches.push(current);
      current = [];
      currentChars = 0;
    }
    current.push(item);
    currentChars += size;
  }
  if (current.length > 0) {
    batches.push(current);
  }
  return batches;
}
