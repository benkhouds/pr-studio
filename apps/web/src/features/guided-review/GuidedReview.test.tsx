import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type {
  FileContentPayload,
  GuidedReviewPreview,
  GuidedReviewSession,
  PullRequestFileSummary,
} from '@pr-studio/contracts';
import { ToastProvider } from '../../shared/ui/ToastContext';
import { DiffViewer } from '../review/DiffViewer';
import { GuidedBriefingView } from './GuidedBriefingView';
import { GuidedRouteRail } from './GuidedRouteRail';
import { GuidedStopHeader } from './GuidedStopHeader';
import { GuidedInspectorPanel } from './GuidedInspectorPanel';
import { StoryView } from './StoryView';

afterEach(() => {
  cleanup();
});

const mockPreview: GuidedReviewPreview = {
  scopeKind: 'pr',
  scopeKey: 'acme/app#42',
  snapshotIds: ['snap-1'],
  provider: 'local-analyzer',
  requiresRemoteApproval: false,
  functionalFileCount: 2,
  missingPatchFiles: [],
  omittedFileCount: 0,
  mechanicalFiles: [{ path: 'package-lock.json', reason: 'Dependency lockfile' }],
  excludedFiles: [],
  highRiskZones: ['src/auth/guard.ts (Auth / security boundary)'],
  hasReusableRecap: true,
  linkedSpecsCount: 1,
  estimatedInputTokens: 1200,
  estimatesByDepth: {
    quick: {
      provider: 'local-analyzer',
      model: 'structural-v1',
      effort: 'low',
      estimatedCredits: 0,
      willUseMapReduce: false,
    },
    standard: {
      provider: 'local-analyzer',
      model: 'structural-v1',
      effort: 'medium',
      estimatedCredits: 0,
      willUseMapReduce: false,
    },
    deep: {
      provider: 'local-analyzer',
      model: 'structural-v1',
      effort: 'high',
      estimatedCredits: 0,
      willUseMapReduce: false,
    },
  },
};

const mockSession: GuidedReviewSession = {
  id: 'gr-1',
  scopeKind: 'pr',
  scopeKey: 'acme/app#42',
  revisionNumber: 1,
  snapshotIds: ['snap-1'],
  depth: 'standard',
  provider: 'local-analyzer',
  model: 'structural-v1',
  executiveSummary: 'Adds bearer auth guard and lockfile bump.',
  activeStopId: 'stop-1',
  activeWaypointId: 'wp-1',
  isStale: false,
  staleStopIds: [],
  rejectedCitationsCount: 0,
  budgetCapCredits: null,
  budgetReached: false,
  excludedFiles: [],
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  stops: [
    {
      id: 'stop-1',
      order: 0,
      kind: 'functional',
      title: 'Auth token validation',
      layer: 'server',
      prNumber: 42,
      attentionTier: 'needs_attention',
      impact: 'high',
      evidenceStrength: 'strong',
      intentSource: 'stated',
      whyItChanged: 'Enforces Bearer prefix on Authorization headers.',
      beforeBehavior: 'Accepted any token.',
      afterBehavior: 'Rejects tokens without Bearer prefix.',
      safety: {
        score: 3,
        summary: 'Edge cases with case-insensitive schemes.',
        reasons: ['Auth boundary'],
        gaps: ['Check case sensitivity for bearer'],
      },
      quality: {
        score: 4,
        summary: 'Concise guard.',
        reasons: ['Clear flow'],
        gaps: [],
      },
      coveredFiles: ['src/auth/guard.ts'],
      coveredFileShas: { 'src/auth/guard.ts': 'blob-1' },
      waypoints: [
        {
          id: 'wp-1',
          order: 0,
          label: 'Bearer prefix check',
          role: 'logic',
          note: 'Validates Bearer prefix on incoming header.',
          citation: {
            id: 'c-1',
            owner: 'acme',
            repo: 'app',
            prNumber: 42,
            snapshotId: 'snap-1',
            path: 'src/auth/guard.ts',
            side: 'RIGHT',
            startLine: 2,
            endLine: 3,
            verified: true,
          },
        },
      ],
      findings: [],
      reviewStatus: 'pending',
    },
    {
      id: 'stop-2',
      order: 1,
      kind: 'mechanical',
      title: 'Mechanical lockfile update',
      layer: 'config',
      prNumber: 42,
      attentionTier: 'ai_cleared',
      impact: 'low',
      evidenceStrength: 'strong',
      intentSource: 'inferred',
      whyItChanged: 'Lockfile sync.',
      beforeBehavior: 'Old lockfile.',
      afterBehavior: 'Updated lockfile.',
      safety: { score: 5, summary: 'Mechanical only.', reasons: [], gaps: [] },
      quality: { score: 5, summary: 'Mechanical only.', reasons: [], gaps: [] },
      coveredFiles: ['package-lock.json'],
      coveredFileShas: { 'package-lock.json': 'blob-2' },
      waypoints: [],
      findings: [],
      reviewStatus: 'pending',
    },
  ],
};

describe('Guided Review UI components', () => {
  it('keeps the briefing usable when an older API omits coverage fields', () => {
    const legacyPreview = { ...mockPreview };
    Reflect.deleteProperty(legacyPreview, 'missingPatchFiles');
    Reflect.deleteProperty(legacyPreview, 'omittedFileCount');
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <GuidedBriefingView
          prNumber={42}
          preview={legacyPreview}
          isLoadingPreview={false}
          generationStatus={null}
          onGenerate={vi.fn()}
          onCancelGeneration={vi.fn()}
          onSwitchToClassic={vi.fn()}
          onOpenSettings={vi.fn()}
        />
      </QueryClientProvider>,
    );
    expect(screen.getByText(/Coverage information is unavailable/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Start Guided Review/i })).toBeEnabled();
  });

  it('renders GuidedBriefingView pre-triage summary and launches selected depth', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const onGenerate = vi.fn().mockResolvedValue(mockSession);
    render(
      <QueryClientProvider client={queryClient}>
        <GuidedBriefingView
          prNumber={42}
          preview={{
            ...mockPreview,
            missingPatchFiles: ['src/auth/guard.ts'],
            omittedFileCount: 2,
          }}
          isLoadingPreview={false}
          generationStatus={null}
          onGenerate={onGenerate}
          onCancelGeneration={vi.fn()}
          onSwitchToClassic={vi.fn()}
          onOpenSettings={vi.fn()}
        />
      </QueryClientProvider>,
    );

    expect(screen.getByText(/0-Token Mechanical Pre-Triage Summary/i)).toBeInTheDocument();
    expect(screen.getByText(/Reusing existing PR Recap/i)).toBeInTheDocument();
    expect(screen.getByText(/Incomplete GitHub diff coverage/i)).toBeInTheDocument();
    expect(screen.getByText('src/auth/guard.ts')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Deep Audit/i }));
    fireEvent.click(screen.getByRole('button', { name: /Start Guided Review/i }));

    expect(onGenerate).toHaveBeenCalledWith(
      expect.objectContaining({
        depth: 'deep',
      }),
    );
  });

  it('renders GuidedRouteRail tiers and triggers batch-clear for AI-cleared/mechanical stops', () => {
    const onSelectStop = vi.fn();
    const onBatchClear = vi.fn().mockResolvedValue(undefined);
    render(
      <GuidedRouteRail
        session={mockSession}
        activeStopId="stop-1"
        onSelectStop={onSelectStop}
        onBatchClearAiCleared={onBatchClear}
        onOpenBriefing={vi.fn()}
      />,
    );

    expect(screen.getByText(/0\/2 stops reviewed/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Clear 1 AI-cleared/i }));
    expect(onBatchClear).toHaveBeenCalledWith(['stop-2']);

    fireEvent.click(screen.getByText(/Auth token validation/i));
    expect(onSelectStop).toHaveBeenCalledWith(mockSession.stops[0]);
  });

  it('renders GuidedStopHeader and GuidedInspectorPanel with waypoints and status toggles', () => {
    const onSelectWaypoint = vi.fn();
    const onUpdateStatus = vi.fn().mockResolvedValue(undefined);

    render(
      <>
        <GuidedStopHeader
          stop={mockSession.stops[0]!}
          stopIndex={0}
          totalStops={2}
          activeWaypointId="wp-1"
          onPrevStop={vi.fn()}
          onNextStop={vi.fn()}
          onSelectWaypoint={onSelectWaypoint}
          onToggleReviewed={vi.fn()}
          onSwitchToClassic={vi.fn()}
        />
        <GuidedInspectorPanel
          session={mockSession}
          stop={mockSession.stops[0]!}
          activeWaypointId="wp-1"
          onSelectWaypoint={onSelectWaypoint}
          onSelectFile={vi.fn()}
          onUpdateStopStatus={onUpdateStatus}
          onSaveReviewerNote={vi.fn().mockResolvedValue(undefined)}
          onOpenRecap={vi.fn()}
          onOpenChat={vi.fn()}
        />
      </>,
    );

    expect(screen.getByText('Stop 1/2')).toBeInTheDocument();
    expect(screen.getByText(/Check case sensitivity for bearer/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Confirmed/i }));
    expect(onUpdateStatus).toHaveBeenCalledWith('stop-1', 'confirmed');
  });

  it('highlights waypointed diff rows via waypointSpotlight in DiffViewer', () => {
    const fileSummary: PullRequestFileSummary = {
      path: 'src/auth/guard.ts',
      previousPath: null,
      status: 'modified',
      additions: 2,
      deletions: 1,
      changes: 3,
      blobSha: 'blob-1',
      patch: '@@ -1,3 +1,4 @@\n export function checkAuth(t: string) {\n-  return Boolean(t);\n+  if (!t) return false;\n+  return t.startsWith("Bearer ");\n }\n',
      hasPatch: true,
      isTruncatedPatch: false,
      reviewableLines: { left: [1, 2, 3], right: [1, 2, 3, 4], hunks: [] },
      viewed: false,
      viewedRevisionMatch: true,
    };
    const fileContent: FileContentPayload = {
      snapshotId: 'snap-1',
      path: 'src/auth/guard.ts',
      previousPath: null,
      status: 'modified',
      baseKind: 'text',
      headKind: 'text',
      baseContent: 'export function checkAuth(t: string) {\n  return Boolean(t);\n}\n',
      headContent: 'export function checkAuth(t: string) {\n  if (!t) return false;\n  return t.startsWith("Bearer ");\n}\n',
      baseSize: 64,
      headSize: 96,
      lineEnding: 'LF',
      languageHint: 'typescript',
      patch: fileSummary.patch,
      reviewableLines: fileSummary.reviewableLines,
      permalinkUrl: 'https://github.com/acme/app/blob/head/src/auth/guard.ts',
    };

    const { container } = render(
      <ToastProvider>
        <DiffViewer
          fileSummary={fileSummary}
          fileContent={fileContent}
          isLoading={false}
          error={null}
          diffViewMode="split"
          onChangeDiffViewMode={vi.fn()}
          fileScopeMode="changes"
          onChangeFileScopeMode={vi.fn()}
          onToggleViewed={vi.fn()}
          threads={[]}
          drafts={[]}
          onCreateInlineDraft={vi.fn()}
          onCreateGeneralDraft={vi.fn()}
          onUpdateDraft={vi.fn()}
          onDeleteDraft={vi.fn()}
          activeCitation={null}
          waypointSpotlight={{
            path: 'src/auth/guard.ts',
            side: 'RIGHT',
            startLine: 2,
            endLine: 3,
            label: 'Bearer prefix check',
            callout: 'Validates Bearer prefix.',
          }}
        />
      </ToastProvider>,
    );

    const spotlightRows = container.querySelectorAll('.diff-row-waypoint');
    expect(spotlightRows.length).toBeGreaterThanOrEqual(2);
  });

  it('shows Story in narrative order and saves the current step before advancing', async () => {
    const onViewInDetail = vi.fn();
    const onAskStepQuestion = vi.fn();
    const onSelectStop = vi.fn();
    const onUpdateStopStatus = vi.fn()
      .mockRejectedValueOnce(new Error('Could not save the step'))
      .mockResolvedValue(undefined);
    const snapshot = {
      snapshotId: 'snap-1',
      owner: 'acme',
      repo: 'app',
      number: 42,
      title: 'Auth guard PR',
      body: '',
      state: 'OPEN' as const,
      draft: false,
      author: 'alice',
      baseRef: 'main',
      baseSha: 'base',
      mergeBaseSha: 'mb',
      headRef: 'feat/auth',
      headSha: 'head123456',
      url: 'https://github.com/acme/app/pull/42',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
      fetchedAt: '2026-01-01T00:00:00Z',
      additions: 10,
      deletions: 2,
      changedFilesCount: 2,
      files: [
        {
          path: 'src/auth/guard.ts',
          previousPath: null,
          status: 'modified' as const,
          additions: 8,
          deletions: 1,
          changes: 9,
          blobSha: 'blob-1',
          patch: '@@ -1,1 +1,2 @@\n+x',
          hasPatch: true,
          isTruncatedPatch: false,
          reviewableLines: { left: [1], right: [1, 2], hunks: [] },
          viewed: false,
          viewedRevisionMatch: true,
        },
        {
          path: 'package-lock.json',
          previousPath: null,
          status: 'modified' as const,
          additions: 2,
          deletions: 1,
          changes: 3,
          blobSha: 'blob-2',
          patch: '@@ -1,1 +1,1 @@\n+y',
          hasPatch: true,
          isTruncatedPatch: false,
          reviewableLines: { left: [1], right: [1], hunks: [] },
          viewed: false,
          viewedRevisionMatch: true,
        },
      ],
    };

    render(
      <StoryView
        prNumber={42}
        snapshot={snapshot}
        preview={mockPreview}
        isLoadingPreview={false}
        latestReview={mockSession}
        showBriefing={false}
        onShowBriefing={vi.fn()}
        orderedStops={mockSession.stops}
        activeStop={mockSession.stops[0]!}
        activeStopIndex={0}
        activeWaypoint={mockSession.stops[0]!.waypoints[0]!}
        selectedPath="src/auth/guard.ts"
        diffViewer={<div data-testid="story-diff-slot">Diff Slot</div>}
        onSelectStop={onSelectStop}
        onSelectWaypoint={vi.fn()}
        onSelectFile={vi.fn()}
        onViewInDetail={onViewInDetail}
        onSwitchToReview={vi.fn()}
        onGenerate={vi.fn().mockResolvedValue(mockSession)}
        onCancelGeneration={vi.fn().mockResolvedValue(undefined)}
        onUpdateStopStatus={onUpdateStopStatus}
        onBatchClearRoutine={vi.fn().mockResolvedValue(undefined)}
        onSaveFindingAsDraft={vi.fn().mockResolvedValue(undefined)}
        onAskStepQuestion={onAskStepQuestion}
        onOpenSettings={vi.fn()}
        onOpenAgents={vi.fn()}
      />,
    );

    expect(screen.getByText(/Review steps \(2\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Step files \(1\)/i)).toBeInTheDocument();
    expect(screen.getByTestId('story-diff-slot')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /View file in Review/i }));
    expect(onViewInDetail).toHaveBeenCalledWith('src/auth/guard.ts', 'RIGHT', 2);

    fireEvent.click(screen.getByText('Ask a question or run a reviewer'));
    fireEvent.click(screen.getByRole('button', { name: /Edge cases\?/i }));
    expect(onAskStepQuestion).toHaveBeenCalledWith(
      mockSession.stops[0],
      expect.stringContaining('Auth token validation'),
    );
    const advance = screen.getByRole('button', { name: /Mark reviewed and next/i });
    fireEvent.click(advance);
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save the step');
    expect(onSelectStop).not.toHaveBeenCalled();
    fireEvent.click(advance);
    await waitFor(() => expect(onSelectStop).toHaveBeenCalledWith(mockSession.stops[1]));
    expect(onUpdateStopStatus).toHaveBeenLastCalledWith(mockSession.stops[0]!.id, 'confirmed');
  });
});
