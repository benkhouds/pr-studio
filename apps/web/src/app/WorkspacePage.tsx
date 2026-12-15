import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bot,
  ChevronLeft,
  ChevronRight,
  Compass,
  ExternalLink,
  FileCode2,
  FileText,
  Layers,
  PanelLeft,
  PanelRight,
  RefreshCw,
  RotateCcw,
  Users,
} from 'lucide-react';
import type {
  ChatCodeAttachment,
  CodeCitation,
  CodeUsageReference,
  DiffSide,
  ChatThread,
  FileContentPayload,
  GuidedAttentionTier,
  GuidedFinding,
  GuidedStop,
  GuidedStopReviewStatus,
  GuidedWaypoint,
  PrStack,
  PrWorkspaceTab,
  PullRequestFileSummary,
  SessionInfo,
  UpdatePreferencesInput,
  UserPreferences,
} from '@pr-studio/contracts';
import { api } from '../api/client';
import { FileTreePanel } from '../features/review/FileTreePanel';
import {
  DiffViewer,
  type ActiveCitationHighlight,
  type WaypointSpotlight,
} from '../features/review/DiffViewer';
import { ThreadsAndDraftsPanel } from '../features/comments/ThreadsAndDraftsPanel';
import { PublishReviewModal } from '../features/comments/PublishReviewModal';
import { PrChatPanel } from '../features/chat/PrChatPanel';
import { PrAgentsPanel } from '../features/agents/PrAgentsPanel';
import { usePrChatSend } from '../features/chat/usePrChatSend';
import { PartialReviewCommentsError } from '../features/chat/ChatReviewComments';
import { PrOverviewView } from '../features/pull-requests/PrOverviewView';
import { StoryView } from '../features/guided-review/StoryView';
import type { StoryFileContent } from '../features/guided-review/StoryFileCard';
import { PrStackTab } from '../features/stacks/PrStackTab';
import { useToast } from '../shared/ui/ToastContext';
import { CachePurgeButton } from '../features/usage/CacheControls';

export interface OpenPrTabOptions {
  title?: string;
  state?: 'OPEN' | 'CLOSED' | 'MERGED';
  stackId?: string;
  file?: string;
  side?: DiffSide;
  line?: number;
  endLine?: number;
  tab?: PrWorkspaceTab;
}

interface WorkspacePageProps {
  preferences: UserPreferences;
  sessionInfo?: SessionInfo;
  onUpdatePreferences: (patch: UpdatePreferencesInput) => Promise<void>;
  stacks: PrStack[];
  onRefreshStacks: () => Promise<void>;
  onOpenPrTab: (
    owner: string,
    repo: string,
    prNumber: number,
    options?: OpenPrTabOptions,
  ) => void;
  onSyncTabMeta: (
    owner: string,
    repo: string,
    prNumber: number,
    meta: { title: string; state?: 'OPEN' | 'CLOSED' | 'MERGED' },
  ) => void;
  onOpenSettings: () => void;
  onOpenAgents: () => void;
}

function resolveInitialTab(
  param: string | null,
  defaultTab: PrWorkspaceTab | undefined,
): PrWorkspaceTab {
  if (
    param === 'overview' ||
    param === 'story' ||
    param === 'review' ||
    param === 'agents' ||
    param === 'chat' ||
    param === 'stack'
  ) {
    return param;
  }
  if (param === 'guided') return 'story';
  if (param === 'files') return 'review';
  if (param === 'recap') return 'overview';
  return defaultTab ?? 'story';
}

export function WorkspacePage(props: WorkspacePageProps) {
  const { owner = '', repo = '', number: numParam = '' } = useParams();
  return <WorkspacePageInner key={`${owner}/${repo}#${numParam}`} {...props} />;
}

function WorkspacePageInner({
  preferences,
  sessionInfo,
  onUpdatePreferences,
  stacks,
  onOpenPrTab,
  onSyncTabMeta,
  onOpenSettings,
  onOpenAgents,
}: WorkspacePageProps) {
  const { owner = '', repo = '', number: numParam = '' } = useParams();
  const prNumber = Number(numParam);
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { notify } = useToast();

  const stackIdFromUrl = searchParams.get('stack');
  const [activeTab, setActiveTab] = useState<PrWorkspaceTab>(() =>
    resolveInitialTab(searchParams.get('tab'), preferences.defaultPrTab),
  );
  const [selectedPath, setSelectedPath] = useState<string | null>(searchParams.get('file'));
  const [showGuidedBriefing, setShowGuidedBriefing] = useState(false);
  const [activeStopId, setActiveStopId] = useState<string | null>(null);
  const [activeWaypointId, setActiveWaypointId] = useState<string | null>(null);
  const [undoBatchClear, setUndoBatchClear] = useState<{
    reviewId: string;
    stopIds: string[];
    unviewedFilePaths: string[];
  } | null>(null);
  const [activeStackId, setActiveStackId] = useState<string | null>(stackIdFromUrl);
  const [showPublishModal, setShowPublishModal] = useState(false);
  const [activeCitation, setActiveCitation] = useState<ActiveCitationHighlight | null>(null);
  const [workspaceCitation, setWorkspaceCitation] = useState<CodeCitation | null>(null);
  const [focusLineReq, setFocusLineReq] = useState<{
    side: DiffSide;
    line: number;
    seq: number;
  } | null>(null);
  const [returnTarget, setReturnTarget] = useState<'stack' | 'pr-chat' | 'story' | 'agents' | null>(
    searchParams.get('fromStackRecap') === '1' ? 'stack' : null,
  );
  const [pendingChatAttachment, setPendingChatAttachment] = useState<ChatCodeAttachment | null>(
    null,
  );
  const [pendingChatQuestion, setPendingChatQuestion] = useState<{
    text: string;
    pinnedFiles?: string[];
    reviewLens?: 'functional' | 'technical';
  } | null>(null);
  const [refreshingStack, setRefreshingStack] = useState(false);

  // Sync tab when URL query changes explicitly (e.g., jumping via citation)
  const urlTabParam = searchParams.get('tab');
  useEffect(() => {
    if (urlTabParam) {
      setActiveTab(resolveInitialTab(urlTabParam, preferences.defaultPrTab));
    }
  }, [urlTabParam, preferences.defaultPrTab]);

  // Resizable panel state (used on Review tab)
  const [leftWidth, setLeftWidth] = useState(preferences.leftPanelWidth);
  const [rightWidth, setRightWidth] = useState(preferences.rightPanelWidth);
  const [draggingSide, setDraggingSide] = useState<'left' | 'right' | null>(null);
  const dragStartRef = useRef<{ x: number; initial: number }>({ x: 0, initial: 0 });

  useEffect(() => {
    setLeftWidth(preferences.leftPanelWidth);
    setRightWidth(preferences.rightPanelWidth);
  }, [preferences.leftPanelWidth, preferences.rightPanelWidth]);

  useEffect(() => {
    if (stackIdFromUrl) {
      setActiveStackId(stackIdFromUrl);
      return;
    }
    const detected = stacks.find(
      (stack) =>
        stack.owner === owner &&
        stack.repo === repo &&
        stack.orderedPrNumbers.includes(prNumber),
    );
    setActiveStackId(detected?.id ?? null);
  }, [stackIdFromUrl, stacks, owner, repo, prNumber]);

  const switchTab = useCallback(
    (next: PrWorkspaceTab, file?: { path: string; side?: DiffSide; line?: number }) => {
      setActiveTab(next);
      const nextParams = new URLSearchParams(searchParams);
      nextParams.set('tab', next);
      if (file) {
        nextParams.set('file', file.path);
        nextParams.delete('side');
        nextParams.delete('line');
        nextParams.delete('endLine');
        nextParams.delete('fromStackRecap');
        if (file.side) nextParams.set('side', file.side);
        if (file.line) nextParams.set('line', String(file.line));
      }
      setSearchParams(nextParams, { replace: true });
    },
    [searchParams, setSearchParams],
  );

  const selectReviewFile = useCallback((path: string) => {
    setSelectedPath(path);
    setWorkspaceCitation(null);
    setActiveCitation(null);
    setFocusLineReq(null);
    switchTab('review', { path });
  }, [switchTab]);

  // Core PR snapshot query
  const snapshotQuery = useQuery({
    queryKey: ['pr-snapshot', owner, repo, prNumber],
    enabled: Boolean(owner && repo && Number.isInteger(prNumber) && prNumber > 0),
    queryFn: () => api.getPrSnapshot(owner, repo, prNumber),
  });

  const snapshot = snapshotQuery.data;
  const loadedSnapshotId = snapshot?.snapshotId;

  // Keep multi-PR tab bar title/state & recent PRs synced
  useEffect(() => {
    if (!snapshot) return;
    onSyncTabMeta(owner, repo, prNumber, {
      title: snapshot.title,
      state: snapshot.state,
    });
  }, [snapshot, owner, repo, prNumber, onSyncTabMeta]);

  useEffect(() => {
    if (!loadedSnapshotId) return;
    void queryClient.invalidateQueries({ queryKey: ['preferences'] });
  }, [loadedSnapshotId, queryClient]);

  // Auto-select initial file from URL or first changed file
  useEffect(() => {
    if (!snapshot) return;
    if (workspaceCitation) return;
    const urlFile = searchParams.get('file');
    if (urlFile && snapshot.files.some((f) => f.path === urlFile)) {
      setSelectedPath(urlFile);
      const urlLine = Number(searchParams.get('line'));
      const urlEndLine = Number(searchParams.get('endLine') ?? urlLine);
      const urlSide = (searchParams.get('side') === 'LEFT' ? 'LEFT' : 'RIGHT') as DiffSide;
      if (Number.isInteger(urlLine) && urlLine > 0) {
        setFocusLineReq({ side: urlSide, line: urlLine, seq: Date.now() });
        if (searchParams.get('fromStackRecap') === '1') {
          setActiveCitation({
            citation: {
              id: 'url-citation',
              owner,
              repo,
              prNumber,
              snapshotId: snapshot.snapshotId,
              path: urlFile,
              side: urlSide,
              startLine: urlLine,
              endLine: Number.isInteger(urlEndLine) && urlEndLine >= urlLine ? urlEndLine : urlLine,
              verified: true,
            },
            returnLabel: 'Back to Stack',
          });
          setReturnTarget('stack');
        }
      }
      return;
    }

    setSelectedPath((current) => current && snapshot.files.some((f) => f.path === current)
      ? current : snapshot.files[0]?.path ?? null);
  }, [snapshot, owner, repo, prNumber, searchParams, workspaceCitation]);

  const selectedFileSummary = useMemo(
    () => workspaceCitation && workspaceCitation.path === selectedPath
      ? {
          path: workspaceCitation.path,
          previousPath: null,
          status: 'unchanged' as const,
          additions: 0,
          deletions: 0,
          changes: 0,
          blobSha: null,
          patch: null,
          hasPatch: false,
          isTruncatedPatch: false,
          reviewableLines: { left: [], right: [], hunks: [] },
          viewed: false,
          viewedRevisionMatch: true,
        }
      : snapshot?.files.find((f) => f.path === selectedPath) ?? null,
    [snapshot, selectedPath, workspaceCitation],
  );

  const fileContentQuery = useQuery({
    queryKey: workspaceCitation
      ? ['chat-workspace-file', owner, repo, prNumber, snapshot?.headSha, selectedPath]
      : ['file-content', owner, repo, prNumber, snapshot?.snapshotId, selectedPath],
    enabled: Boolean(snapshot && selectedPath && (activeTab === 'review' || activeTab === 'story')),
    queryFn: () => workspaceCitation
      ? api.getChatWorkspaceFile(owner, repo, prNumber, snapshot!.headSha, selectedPath!)
      : api.getFileContent(owner, repo, prNumber, snapshot!.snapshotId, selectedPath!),
    staleTime: 5 * 60_000,
  });

  // Story (Guided Review) queries
  const guidedReviewQuery = useQuery({
    queryKey: ['pr-guided-review', owner, repo, prNumber, snapshot?.snapshotId],
    enabled: Boolean(snapshot),
    queryFn: () => api.getLatestPrGuidedReview(owner, repo, prNumber, snapshot!.snapshotId),
  });

  const guidedSession = guidedReviewQuery.data ?? null;

  const guidedPreviewQuery = useQuery({
    queryKey: ['pr-guided-preview', owner, repo, prNumber, snapshot?.snapshotId],
    enabled: Boolean(snapshot && (activeTab === 'story' || showGuidedBriefing)),
    queryFn: () => api.previewPrGuidedReview(owner, repo, prNumber, snapshot!.snapshotId),
  });

  const guidedGenStatusQuery = useQuery({
    queryKey: ['pr-guided-gen-status', owner, repo, prNumber],
    enabled: Boolean(snapshot && activeTab === 'story'),
    refetchInterval: (query) =>
      query.state.data?.status === 'in_progress' ? 1000 : false,
    queryFn: () => api.getPrGuidedReviewGenerationStatus(owner, repo, prNumber),
  });

  useEffect(() => {
    if (guidedGenStatusQuery.data?.status === 'succeeded') {
      void queryClient.invalidateQueries({
        queryKey: ['pr-guided-review', owner, repo, prNumber],
      });
      void queryClient.invalidateQueries({
        queryKey: ['pr-usage', owner, repo, prNumber],
      });
    }
  }, [guidedGenStatusQuery.data?.status, owner, repo, prNumber, queryClient]);

  const orderedGuidedStops = useMemo(
    () => (guidedSession ? [...guidedSession.stops].sort((a, b) => a.order - b.order) : []),
    [guidedSession],
  );

  useEffect(() => {
    if (!guidedSession || orderedGuidedStops.length === 0) {
      setActiveStopId(null);
      setActiveWaypointId(null);
      return;
    }
    setActiveStopId((prev) => {
      if (prev && orderedGuidedStops.some((s) => s.id === prev)) return prev;
      if (
        guidedSession.activeStopId &&
        orderedGuidedStops.some((s) => s.id === guidedSession.activeStopId)
      ) {
        return guidedSession.activeStopId;
      }
      return orderedGuidedStops[0]!.id;
    });
  }, [guidedSession, orderedGuidedStops]);

  const activeGuidedStop = useMemo(
    () => orderedGuidedStops.find((s) => s.id === activeStopId) ?? orderedGuidedStops[0] ?? null,
    [orderedGuidedStops, activeStopId],
  );

  const activeGuidedStopIndex = useMemo(
    () =>
      activeGuidedStop
        ? orderedGuidedStops.findIndex((s) => s.id === activeGuidedStop.id)
        : -1,
    [orderedGuidedStops, activeGuidedStop],
  );

  useEffect(() => {
    if (!snapshot || !selectedPath || (activeTab !== 'review' && activeTab !== 'story')) return;
    const currentIndex = snapshot.files.findIndex((file) => file.path === selectedPath);
    const candidates = [
      ...(activeTab === 'story' ? activeGuidedStop?.coveredFiles ?? [] : []),
      snapshot.files[currentIndex + 1]?.path,
    ];
    const nextPaths = Array.from(new Set(candidates))
      .filter((filePath): filePath is string => Boolean(filePath && filePath !== selectedPath))
      .slice(0, 2);
    for (const filePath of nextPaths) {
      void queryClient.prefetchQuery({
        queryKey: ['file-content', owner, repo, prNumber, snapshot.snapshotId, filePath],
        queryFn: () =>
          api.getFileContent(owner, repo, prNumber, snapshot.snapshotId, filePath),
        staleTime: 5 * 60_000,
      });
    }
  }, [snapshot, selectedPath, activeTab, activeGuidedStop, owner, repo, prNumber, queryClient]);

  const activeGuidedWaypoint = useMemo(() => {
    if (!activeGuidedStop) return null;
    if (activeWaypointId) {
      const match = activeGuidedStop.waypoints.find((w) => w.id === activeWaypointId);
      if (match) return match;
    }
    return activeGuidedStop.waypoints[0] ?? null;
  }, [activeGuidedStop, activeWaypointId]);

  // Ensure selectedPath stays aligned with the active Story step's chosen files
  useEffect(() => {
    if (activeTab !== 'story' || !activeGuidedStop || !snapshot || showGuidedBriefing) return;
    if (selectedPath && activeGuidedStop.coveredFiles.includes(selectedPath)) return;
    const firstWp = activeGuidedStop.waypoints[0];
    const target =
      firstWp?.citation.path ??
      activeGuidedStop.coveredFiles.find((p) => snapshot.files.some((f) => f.path === p)) ??
      null;
    if (target) {
      setSelectedPath(target);
      if (firstWp) {
        setFocusLineReq({
          side: firstWp.citation.side,
          line: firstWp.citation.startLine,
          seq: Date.now(),
        });
      }
    }
  }, [activeTab, activeGuidedStop, snapshot, showGuidedBriefing, selectedPath]);

  const waypointSpotlight = useMemo<WaypointSpotlight | null>(() => {
    if (activeTab !== 'story' || showGuidedBriefing || !activeGuidedWaypoint) return null;
    return {
      path: activeGuidedWaypoint.citation.path,
      side: activeGuidedWaypoint.citation.side,
      startLine: activeGuidedWaypoint.citation.startLine,
      endLine: activeGuidedWaypoint.citation.endLine,
      label: activeGuidedWaypoint.label,
      callout: activeGuidedWaypoint.note,
    };
  }, [activeTab, showGuidedBriefing, activeGuidedWaypoint]);

  const fileTierByPath = useMemo(() => {
    if (!guidedSession) return undefined;
    const priority: Record<GuidedAttentionTier, number> = {
      needs_attention: 4,
      unassessed: 3,
      spot_check: 2,
      ai_cleared: 1,
    };
    const map = new Map<string, GuidedAttentionTier>();
    for (const stop of guidedSession.stops) {
      for (const filePath of stop.coveredFiles) {
        const existing = map.get(filePath);
        if (!existing || priority[stop.attentionTier] > priority[existing]) {
          map.set(filePath, stop.attentionTier);
        }
      }
    }
    return map;
  }, [guidedSession]);

  const needsAttentionUnvisitedCount = useMemo(
    () =>
      orderedGuidedStops.filter(
        (s) => s.attentionTier === 'needs_attention' && s.reviewStatus === 'pending',
      ).length,
    [orderedGuidedStops],
  );

  const patchGuidedState = useCallback(
    async (patch: Parameters<typeof api.updateGuidedReviewState>[1]) => {
      if (!guidedSession) return;
      const updated = await api.updateGuidedReviewState(guidedSession.id, patch);
      queryClient.setQueryData(
        ['pr-guided-review', owner, repo, prNumber, snapshot?.snapshotId],
        updated,
      );
      return updated;
    },
    [guidedSession, owner, repo, prNumber, snapshot?.snapshotId, queryClient],
  );

  const selectGuidedStop = useCallback(
    (stop: GuidedStop) => {
      const firstWp = stop.waypoints[0] ?? null;
      const targetPath =
        firstWp?.citation.path ??
        stop.coveredFiles.find((p) => snapshot?.files.some((f) => f.path === p)) ??
        selectedPath;
      setActiveStopId(stop.id);
      setActiveWaypointId(firstWp?.id ?? null);
      setShowGuidedBriefing(false);
      if (targetPath) {
        setSelectedPath(targetPath);
        if (firstWp) {
          setFocusLineReq({
            side: firstWp.citation.side,
            line: firstWp.citation.startLine,
            seq: Date.now(),
          });
        }
      }
      void patchGuidedState({ activeStopId: stop.id, activeWaypointId: firstWp?.id ?? null });
    },
    [snapshot, selectedPath, patchGuidedState],
  );

  const selectGuidedWaypoint = useCallback(
    (wp: GuidedWaypoint) => {
      setActiveWaypointId(wp.id);
      setSelectedPath(wp.citation.path);
      setFocusLineReq({
        side: wp.citation.side,
        line: wp.citation.startLine,
        seq: Date.now(),
      });
      void patchGuidedState({ activeStopId: activeGuidedStop?.id ?? null, activeWaypointId: wp.id });
    },
    [activeGuidedStop?.id, patchGuidedState],
  );

  const handleUpdateStopStatus = useCallback(
    async (stopId: string, reviewStatus: GuidedStopReviewStatus) => {
      await patchGuidedState({ stopId, reviewStatus });
    },
    [patchGuidedState],
  );

  const handleBatchClearRoutine = useCallback(async () => {
    if (!guidedSession || !snapshot) return;
    const routineStops = guidedSession.stops.filter(
      (s) =>
        (s.attentionTier === 'ai_cleared' || s.kind === 'mechanical') &&
        s.reviewStatus === 'pending',
    );
    const stopIds = routineStops.map((s) => s.id);
    if (stopIds.length === 0) return;

    const filePathsToMark = new Set<string>();
    for (const stop of routineStops) {
      for (const p of stop.coveredFiles) filePathsToMark.add(p);
    }
    const unviewedFiles = snapshot.files.filter(
      (f) => filePathsToMark.has(f.path) && !f.viewed,
    );

    await patchGuidedState({
      batchClearStopIds: stopIds,
      batchStatus: 'batch_cleared',
    });

    if (unviewedFiles.length > 0) {
      await api.toggleFilesViewed(
        owner,
        repo,
        prNumber,
        unviewedFiles.map((file) => ({
          path: file.path,
          snapshotId: snapshot.snapshotId,
          blobSha: file.blobSha,
          viewed: true,
        })),
      );
    }

    if (unviewedFiles.length > 0) {
      const markedSet = new Set(unviewedFiles.map((f) => f.path));
      queryClient.setQueryData(['pr-snapshot', owner, repo, prNumber], {
        ...snapshot,
        files: snapshot.files.map((f) =>
          markedSet.has(f.path) ? { ...f, viewed: true, viewedRevisionMatch: true } : f,
        ),
      });
    }

    setUndoBatchClear({
      reviewId: guidedSession.id,
      stopIds,
      unviewedFilePaths: unviewedFiles.map((f) => f.path),
    });
  }, [guidedSession, snapshot, patchGuidedState, owner, repo, prNumber, queryClient]);

  const handleUndoBatchClear = useCallback(async () => {
    if (!undoBatchClear || !snapshot) return;
    const { reviewId, stopIds, unviewedFilePaths } = undoBatchClear;
    setUndoBatchClear(null);

    const updated = await api.updateGuidedReviewState(reviewId, {
      batchClearStopIds: stopIds,
      batchStatus: 'pending',
    });
    queryClient.setQueryData(
      ['pr-guided-review', owner, repo, prNumber, snapshot.snapshotId],
      updated,
    );

    const filesToRevert = snapshot.files.filter((f) => unviewedFilePaths.includes(f.path));
    if (filesToRevert.length > 0) {
      await api.toggleFilesViewed(
        owner,
        repo,
        prNumber,
        filesToRevert.map((file) => ({
          path: file.path,
          snapshotId: snapshot.snapshotId,
          blobSha: file.blobSha,
          viewed: false,
        })),
      );
    }
    if (filesToRevert.length > 0) {
      const revertSet = new Set(unviewedFilePaths);
      queryClient.setQueryData(['pr-snapshot', owner, repo, prNumber], {
        ...snapshot,
        files: snapshot.files.map((f) =>
          revertSet.has(f.path) ? { ...f, viewed: false, viewedRevisionMatch: true } : f,
        ),
      });
    }
    notify('Reverted cleared steps and viewed states.', 'info');
  }, [undoBatchClear, snapshot, owner, repo, prNumber, queryClient, notify]);

  const handleSaveFindingAsDraft = useCallback(
    async (finding: GuidedFinding) => {
      if (!snapshot) return;
      const body =
        finding.suggestedCommentBody?.trim() ||
        `**[${finding.severity.toUpperCase()}] ${finding.title}**\n\n${finding.claim}${finding.suggestedResolution ? `\n\nSuggested resolution: ${finding.suggestedResolution}` : ''}`;
      if (finding.citation) {
        await api.createDraft(owner, repo, prNumber, {
          kind: 'inline',
          snapshotId: snapshot.snapshotId,
          headSha: snapshot.headSha,
          path: finding.citation.path,
          side: finding.citation.side,
          startLine: finding.citation.startLine,
          endLine: finding.citation.endLine,
          anchorContext: null,
          body,
        });
      } else {
        await api.createDraft(owner, repo, prNumber, {
          kind: 'general',
          snapshotId: snapshot.snapshotId,
          headSha: snapshot.headSha,
          path: null,
          side: null,
          startLine: null,
          endLine: null,
          anchorContext: null,
          body,
        });
      }
      await queryClient.invalidateQueries({ queryKey: ['pr-drafts', owner, repo, prNumber] });
      notify('Saved finding as a local draft comment.', 'success');
    },
    [snapshot, owner, repo, prNumber, queryClient, notify],
  );

  // Conversations, drafts, overview, chat, stack queries
  const conversationsQuery = useQuery({
    queryKey: ['pr-conversations', owner, repo, prNumber],
    enabled: Boolean(snapshot),
    queryFn: () => api.getConversations(owner, repo, prNumber),
  });

  const draftsQuery = useQuery({
    queryKey: ['pr-drafts', owner, repo, prNumber],
    enabled: Boolean(snapshot),
    queryFn: () => api.getDraftBundle(owner, repo, prNumber),
  });

  const complexityQuery = useQuery({
    queryKey: ['pr-complexity', owner, repo, prNumber, snapshot?.snapshotId],
    enabled: Boolean(snapshot),
    queryFn: () => api.getPrComplexity(owner, repo, prNumber, snapshot!.snapshotId),
  });

  const specsQuery = useQuery({
    queryKey: ['pr-specs', owner, repo, prNumber],
    enabled: Boolean(snapshot && activeTab === 'overview'),
    queryFn: () => api.listLinkedSpecs(owner, repo, prNumber, { snapshotId: snapshot!.snapshotId }),
  });

  const contextPackQuery = useQuery({
    queryKey: ['pr-context-pack', owner, repo, prNumber],
    enabled: Boolean(snapshot && activeTab === 'chat'),
    queryFn: () => api.getContextPackSummary(owner, repo, prNumber),
  });

  const chatThreadsQuery = useQuery({
    queryKey: ['pr-chat-threads', owner, repo, prNumber],
    enabled: Boolean(snapshot && activeTab === 'chat'),
    queryFn: () => api.listChatThreads(owner, repo, prNumber),
  });

  const resolvedChatThreadId = chatThreadsQuery.data?.[0]?.id ?? null;
  const chatSend = usePrChatSend({ owner, repo, number: prNumber, snapshotId: snapshot?.snapshotId, activeThreadId: resolvedChatThreadId });

  const chatMessagesQuery = useQuery({
    queryKey: ['pr-chat-messages', resolvedChatThreadId],
    enabled: Boolean(activeTab === 'chat' && resolvedChatThreadId),
    queryFn: () => api.listChatMessages(resolvedChatThreadId!),
  });

  const agentRunsBadgeQuery = useQuery({
    queryKey: ['pr-agent-runs', owner, repo, prNumber],
    enabled: Boolean(snapshot),
    queryFn: () => api.listAgentReviewRuns(owner, repo, prNumber),
    refetchInterval: (query) => {
      const data = query.state.data;
      return data?.some((r) => r.status === 'running') ? 2500 : false;
    },
  });

  const discoveredStackQuery = useQuery({
    queryKey: ['discovered-stack', owner, repo, prNumber],
    enabled: Boolean(snapshot && (activeTab === 'stack' || activeTab === 'overview')),
    queryFn: () => api.discoverPrStack(owner, repo, prNumber),
    staleTime: Infinity,
  });

  useEffect(() => {
    const stack = discoveredStackQuery.data;
    if (!stack) return;
    for (const pr of stack.prs) {
      if (pr.number !== prNumber) {
        queryClient.setQueryData(['discovered-stack', owner, repo, pr.number], stack);
      }
    }
  }, [discoveredStackQuery.data, owner, repo, prNumber, queryClient]);

  // Panel drag resizing
  useEffect(() => {
    if (!draggingSide) return;
    const onMove = (e: MouseEvent) => {
      const dx = e.clientX - dragStartRef.current.x;
      if (draggingSide === 'left') {
        setLeftWidth(Math.max(210, Math.min(500, dragStartRef.current.initial + dx)));
      } else {
        setRightWidth(Math.max(270, Math.min(540, dragStartRef.current.initial - dx)));
      }
    };
    const onUp = () => {
      if (draggingSide === 'left') {
        void onUpdatePreferences({ leftPanelWidth: Math.round(leftWidth) });
      } else {
        void onUpdatePreferences({ rightPanelWidth: Math.round(rightWidth) });
      }
      setDraggingSide(null);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [draggingSide, leftWidth, rightWidth, onUpdatePreferences]);

  const handleToggleViewed = useCallback(
    async (file: PullRequestFileSummary) => {
      if (!snapshot) return;
      const nextViewed = !file.viewed;
      await api.toggleFileViewed(owner, repo, prNumber, {
        path: file.path,
        snapshotId: snapshot.snapshotId,
        blobSha: file.blobSha,
        viewed: nextViewed,
      });
      queryClient.setQueryData(['pr-snapshot', owner, repo, prNumber], {
        ...snapshot,
        files: snapshot.files.map((f) =>
          f.path === file.path ? { ...f, viewed: nextViewed, viewedRevisionMatch: true } : f,
        ),
      });
    },
    [snapshot, owner, repo, prNumber, queryClient],
  );

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.metaKey || e.ctrlKey) {
        return;
      }
      if (!snapshot) return;

      if (e.altKey) {
        if (
          activeTab === 'story' &&
          !showGuidedBriefing &&
          activeGuidedStop &&
          activeGuidedStop.waypoints.length > 1
        ) {
          const wpIdx = activeGuidedStop.waypoints.findIndex(
            (w) => w.id === activeGuidedWaypoint?.id,
          );
          if (e.key === 'ArrowRight' && wpIdx < activeGuidedStop.waypoints.length - 1) {
            e.preventDefault();
            selectGuidedWaypoint(activeGuidedStop.waypoints[wpIdx + 1]!);
          } else if (e.key === 'ArrowLeft' && wpIdx > 0) {
            e.preventDefault();
            selectGuidedWaypoint(activeGuidedStop.waypoints[wpIdx - 1]!);
          }
        }
        return;
      }

      if (e.key === 'g' && (activeTab === 'review' || activeTab === 'story')) {
        e.preventDefault();
        switchTab(activeTab === 'story' ? 'review' : 'story');
        return;
      }

      if (activeTab === 'story' && !showGuidedBriefing && orderedGuidedStops.length > 0) {
        if (e.key === ']' && activeGuidedStopIndex < orderedGuidedStops.length - 1) {
          e.preventDefault();
          selectGuidedStop(orderedGuidedStops[activeGuidedStopIndex + 1]!);
        } else if (e.key === '[' && activeGuidedStopIndex > 0) {
          e.preventDefault();
          selectGuidedStop(orderedGuidedStops[activeGuidedStopIndex - 1]!);
        } else if (e.key === 'a' && activeGuidedStop) {
          e.preventDefault();
          void handleUpdateStopStatus(
            activeGuidedStop.id,
            activeGuidedStop.reviewStatus === 'confirmed' ? 'pending' : 'confirmed',
          );
        }
        return;
      }

      if (activeTab !== 'review') return;
      const idx = snapshot.files.findIndex((f) => f.path === selectedPath);
      if (e.key === 'j' && idx < snapshot.files.length - 1) {
        e.preventDefault();
        selectReviewFile(snapshot.files[idx + 1]!.path);
      } else if (e.key === 'k' && idx > 0) {
        e.preventDefault();
        selectReviewFile(snapshot.files[idx - 1]!.path);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    snapshot,
    activeTab,
    selectedPath,
    selectReviewFile,
    selectedFileSummary,
    handleToggleViewed,
    showGuidedBriefing,
    orderedGuidedStops,
    activeGuidedStop,
    activeGuidedStopIndex,
    activeGuidedWaypoint,
    selectGuidedStop,
    selectGuidedWaypoint,
    handleUpdateStopStatus,
    switchTab,
  ]);

  const handleRefreshSnapshot = async () => {
    try {
      const fresh = await api.getPrSnapshot(owner, repo, prNumber, { refresh: true });
      queryClient.setQueryData(['pr-snapshot', owner, repo, prNumber], fresh);
      await queryClient.invalidateQueries({ queryKey: ['pr-conversations', owner, repo, prNumber] });
      await queryClient.invalidateQueries({ queryKey: ['pr-drafts', owner, repo, prNumber] });
      notify(`Refreshed PR #${prNumber} @ ${fresh.headSha.slice(0, 8)}`, 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Failed to refresh PR.', 'error');
    }
  };

  const jumpToLocation = (path: string, side: DiffSide, line: number) => {
    setSelectedPath(path);
    switchTab('review', { path, side, line });
    setFocusLineReq({ side, line, seq: Date.now() });
  };

  const handleFollowCitation = (
    citation: CodeCitation,
    source: 'pr-chat' | 'stack' | 'agents' = 'pr-chat',
  ) => {
    if (citation.prNumber !== prNumber) {
      onOpenPrTab(owner, repo, citation.prNumber, {
        stackId: activeStackId ?? undefined,
        file: citation.path,
        side: citation.side,
        line: citation.startLine,
        endLine: citation.endLine,
        tab: 'review',
      });
      return;
    }

    const returnLabel =
      source === 'pr-chat'
        ? 'Back to Chat'
        : source === 'agents'
          ? 'Back to Agents'
          : 'Back to Stack';

    if (citation.outsidePr) {
      setWorkspaceCitation(citation);
      setActiveCitation({
        citation,
        returnLabel,
      });
      setReturnTarget(source);
      setSelectedPath(citation.path);
      switchTab('review');
      setFocusLineReq({ side: 'RIGHT', line: citation.startLine, seq: Date.now() });
      return;
    }

    setActiveCitation({
      citation,
      returnLabel,
    });
    setReturnTarget(source);
    setSelectedPath(citation.path);
    switchTab('review');
    setFocusLineReq({ side: citation.side, line: citation.startLine, seq: Date.now() });
  };

  const handleBackFromCitation = () => {
    setActiveCitation(null);
    if (returnTarget === 'pr-chat') {
      switchTab('chat');
      return;
    }
    if (returnTarget === 'agents') {
      switchTab('agents');
      return;
    }
    if (returnTarget === 'story') {
      switchTab('story');
      return;
    }
    switchTab('stack');
  };

  const saveSummaryDraft = useCallback(
    async (body: string) => {
      if (!snapshot) return;
      const saved = await api.saveReviewSummaryDraft(owner, repo, prNumber, {
        snapshotId: snapshot.snapshotId,
        headSha: snapshot.headSha,
        body,
      });
      queryClient.setQueryData(
        ['pr-drafts', owner, repo, prNumber],
        (
          prev:
            | {
                drafts: unknown[];
                summaryDraft: unknown;
                publishAttempts: unknown[];
              }
            | undefined,
        ) => (prev ? { ...prev, summaryDraft: saved } : prev),
      );
    },
    [snapshot, owner, repo, prNumber, queryClient],
  );

  if (snapshotQuery.isLoading) {
    return (
      <div className="main-pane" style={{ alignItems: 'center', justifyContent: 'center' }}>
        <div className="muted">
          Loading {owner}/{repo}#{prNumber} via GitHub CLI…
        </div>
      </div>
    );
  }

  if (snapshotQuery.error || !snapshot) {
    return (
      <div className="main-pane" style={{ padding: 32 }}>
        <div className="card" style={{ maxWidth: 640, margin: '0 auto' }}>
          <h3 className="card-title">Unable to load pull request</h3>
          <div className="banner banner-danger" style={{ marginBottom: 14 }}>
            <span>
              {snapshotQuery.error instanceof Error
                ? snapshotQuery.error.message
                : 'Pull request snapshot unavailable.'}
            </span>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-primary" onClick={() => void snapshotQuery.refetch()}>
              Retry
            </button>
            <button type="button" className="btn" onClick={() => navigate('/')}>
              Back to Home
            </button>
          </div>
        </div>
      </div>
    );
  }

  const drafts = draftsQuery.data?.drafts ?? [];
  const summaryDraft = draftsQuery.data?.summaryDraft ?? null;
  const publishAttempts = draftsQuery.data?.publishAttempts ?? [];
  const threads = conversationsQuery.data?.reviewThreads ?? [];
  const missingPatchFiles = snapshot.files.filter((file) => file.isTruncatedPatch);
  const omittedFileCount = Math.max(0, snapshot.changedFilesCount - snapshot.files.length);
  const isRemoteAiProvider =
    preferences.aiConfig.provider === 'openai' || preferences.aiConfig.provider === 'anthropic';

  const handleJumpToUsage = (usage: CodeUsageReference) => {
    if (snapshot.files.some((f) => f.path === usage.path)) {
      jumpToLocation(usage.path, usage.side, usage.line);
    } else {
      notify(`Referenced file ${usage.path} is outside this PR's changed files.`, 'info');
    }
  };

  const renderDiffViewer = (opts?: {
    includeBackToCitation?: boolean; file?: PullRequestFileSummary; content?: StoryFileContent; active?: boolean;
  }) => {
    const file = opts?.file ?? selectedFileSummary;
    const content: { data: FileContentPayload | undefined; isLoading: boolean; error: Error | null } = opts?.content ?? {
      data: fileContentQuery.data, isLoading: fileContentQuery.isLoading,
      error: fileContentQuery.error instanceof Error ? fileContentQuery.error : null,
    };
    return file ? (
      <DiffViewer
        fileSummary={file}
        fileContent={content.data}
        isLoading={content.isLoading}
        error={content.error}
        diffViewMode={preferences.diffViewMode}
        onChangeDiffViewMode={(mode) => void onUpdatePreferences({ diffViewMode: mode })}
        fileScopeMode={preferences.fileScopeMode}
        onChangeFileScopeMode={(mode) => void onUpdatePreferences({ fileScopeMode: mode })}
        onToggleViewed={() => void handleToggleViewed(file)}
        threads={threads.filter((thread) => thread.path === file.path)}
        drafts={drafts.filter((draft) => draft.kind === 'inline' && draft.path === file.path)}
        onCreateInlineDraft={async (input) => {
          await api.createDraft(owner, repo, prNumber, {
            kind: 'inline',
            snapshotId: snapshot.snapshotId,
            headSha: snapshot.headSha,
            path: input.path,
            side: input.side,
            startLine: input.startLine,
            endLine: input.endLine,
            anchorContext: input.anchorContext,
            body: input.body,
          });
          await queryClient.invalidateQueries({ queryKey: ['pr-drafts', owner, repo, prNumber] });
          notify('Saved inline draft locally.', 'success');
        }}
        onCreateGeneralDraft={async (body) => {
          await api.createDraft(owner, repo, prNumber, {
            kind: 'general',
            snapshotId: snapshot.snapshotId,
            headSha: snapshot.headSha,
            path: null,
            side: null,
            startLine: null,
            endLine: null,
            anchorContext: null,
            body,
          });
          await queryClient.invalidateQueries({ queryKey: ['pr-drafts', owner, repo, prNumber] });
          notify('Saved general draft locally.', 'success');
        }}
        onUpdateDraft={async (draftId, body) => {
          await api.updateDraft(draftId, { body });
          await queryClient.invalidateQueries({ queryKey: ['pr-drafts', owner, repo, prNumber] });
          notify('Updated draft.', 'success');
        }}
        onDeleteDraft={async (draftId) => {
          await api.deleteDraft(draftId);
          await queryClient.invalidateQueries({ queryKey: ['pr-drafts', owner, repo, prNumber] });
          notify('Deleted draft.', 'info');
        }}
        activeCitation={opts?.active === false ? null : activeCitation}
        onBackToRecap={opts?.includeBackToCitation && activeCitation ? handleBackFromCitation : undefined}
        waypointSpotlight={opts?.active === false ? null : waypointSpotlight}
        focusLineRequest={opts?.active === false ? null : focusLineReq}
        keyboardShortcutsEnabled={opts?.active !== false}
        isRemoteAiProvider={isRemoteAiProvider}
        codeFontSize={preferences.codeFontSize ?? 12.5}
        onChangeCodeFontSize={(size) => void onUpdatePreferences({ codeFontSize: size })}
        onAskInChat={(selection) => {
          setPendingChatAttachment(selection);
          switchTab('chat');
        }}
        onExplainSelection={async (input) => {
          const res = await api.explainSelection(owner, repo, prNumber, {
            snapshotId: snapshot.snapshotId,
            ...input,
            approveRemoteTransmission: Boolean(input.approveRemoteTransmission),
          });
          await queryClient.invalidateQueries({ queryKey: ['pr-usage', owner, repo, prNumber] });
          return res;
        }}
        onJumpToUsage={handleJumpToUsage}
      />
    ) : (
      <div style={{ padding: 36, textAlign: 'center' }} className="muted">
        Select a file to view its diff.
      </div>
    );
  };

  const stackPrCount = discoveredStackQuery.data?.prs.length ?? 0;
  const reviewFileIndex = snapshot.files.findIndex((file) => file.path === selectedPath);

  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0, overflow: 'hidden' }}>
      {/* Clean PR sub-header with 5 workspace tabs */}
      <header className="pr-subheader">
        <div className="pr-subheader-left">
          {activeTab === 'review' && (
            <>
            <button
              type="button"
              className="icon-btn"
              title="Toggle file tree panel"
              aria-label="Toggle file tree panel"
              aria-pressed={!preferences.leftPanelCollapsed}
              onClick={() =>
                void onUpdatePreferences({ leftPanelCollapsed: !preferences.leftPanelCollapsed })
              }
            >
              <PanelLeft size={14} />
            </button>
            <div role="group" aria-label="Review file navigation" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <button type="button" className="icon-btn" aria-label="Previous file" title="Previous file (k)"
                disabled={reviewFileIndex <= 0} onClick={() => selectReviewFile(snapshot.files[reviewFileIndex - 1]!.path)}>
                <ChevronLeft size={14} />
              </button>
              <span className="muted mono" style={{ fontSize: 11 }}>{reviewFileIndex + 1}/{snapshot.files.length}</span>
              <button type="button" className="icon-btn" aria-label="Next file" title="Next file (j)"
                disabled={reviewFileIndex >= snapshot.files.length - 1}
                onClick={() => selectReviewFile(snapshot.files[reviewFileIndex + 1]!.path)}>
                <ChevronRight size={14} />
              </button>
            </div>
            </>
          )}

          <button
            type="button"
            className={`view-tab ${activeTab === 'overview' ? 'active' : ''}`}
            onClick={() => switchTab('overview')}
          >
            <FileText size={13} /> Overview
          </button>

          <button
            type="button"
            className={`view-tab ${activeTab === 'story' ? 'active' : ''}`}
            onClick={() => switchTab('story')}
            title="PR Story — Guided Review (g)"
          >
            <Compass size={13} /> Story
            {needsAttentionUnvisitedCount > 0 && (
              <span className="pill pill-danger" style={{ fontSize: 10, padding: '0 5px', marginLeft: 2 }}>
                {needsAttentionUnvisitedCount}
              </span>
            )}
          </button>

          <button
            type="button"
            className={`view-tab ${activeTab === 'review' ? 'active' : ''}`}
            onClick={() => switchTab('review')}
            title="Classic Review & Diffs (g)"
          >
            <FileCode2 size={13} /> Review ({snapshot.files.length})
          </button>

          <button
            type="button"
            className={`view-tab ${activeTab === 'agents' ? 'active' : ''}`}
            onClick={() => switchTab('agents')}
            title="Launch specialist review agents in parallel"
          >
            <Users size={13} /> Agents
            {(() => {
              const runs = agentRunsBadgeQuery.data ?? [];
              const running = runs.filter((r) => r.status === 'running').length;
              if (running > 0) {
                return (
                  <span className="pill pill-accent" style={{ fontSize: 10, padding: '0 5px', marginLeft: 2 }}>
                    {running}…
                  </span>
                );
              }
              const latestByAgent = new Map<string, (typeof runs)[number]>();
              for (const r of runs) {
                if (!latestByAgent.has(r.agentId)) latestByAgent.set(r.agentId, r);
              }
              const activeCount = Array.from(latestByAgent.values()).reduce(
                (sum, r) => sum + r.findings.filter((f) => f.status === 'active').length,
                0,
              );
              return activeCount > 0 ? (
                <span className="pill pill-warning" style={{ fontSize: 10, padding: '0 5px', marginLeft: 2 }}>
                  {activeCount}
                </span>
              ) : null;
            })()}
          </button>

          <button
            type="button"
            className={`view-tab ${activeTab === 'chat' ? 'active' : ''}`}
            onClick={() => switchTab('chat')}
          >
            <Bot size={13} /> Chat
          </button>

          <button
            type="button"
            className={`view-tab ${activeTab === 'stack' ? 'active' : ''}`}
            onClick={() => switchTab('stack')}
          >
            <Layers size={13} /> Stack
            {stackPrCount > 1 && (
              <span className="pill pill-accent" style={{ fontSize: 10, padding: '0 5px', marginLeft: 2 }}>
                {stackPrCount}
              </span>
            )}
          </button>
        </div>

        <div className="pr-subheader-right">
          <span
            className="muted mono"
            style={{ fontSize: 11.5, display: 'inline-flex', gap: 6, alignItems: 'center' }}
            title={`${snapshot.owner}/${snapshot.repo}#${snapshot.number} · ${snapshot.headRef} → ${snapshot.baseRef}`}
          >
            <span className="add-stat">+{snapshot.additions}</span>
            <span className="del-stat">-{snapshot.deletions}</span>
          </span>

          <span
            className={`pill ${
              snapshot.state === 'MERGED'
                ? 'pill-merged'
                : snapshot.state === 'CLOSED'
                  ? 'pill-closed'
                  : 'pill-open'
            }`}
            style={{ fontSize: 10.5, padding: '1px 7px' }}
          >
            {snapshot.state}
          </span>

          {(
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => setShowPublishModal(true)}
            >
              Publish Review ({drafts.length})
            </button>
          )}

          <button
            type="button"
            className="icon-btn"
            onClick={() => void handleRefreshSnapshot()}
            title="Fetch latest PR snapshot from GitHub"
            aria-label="Refresh PR snapshot"
          >
            <RefreshCw size={13} />
          </button>

          <a
            href={snapshot.url}
            target="_blank"
            rel="noreferrer"
            className="icon-btn"
            title="Open on GitHub"
            aria-label="Open on GitHub"
          >
            <ExternalLink size={13} />
          </a>

          {activeTab === 'review' && (
            <button
              type="button"
              className="icon-btn"
              title="Toggle drafts & threads panel"
              aria-label="Toggle drafts & threads panel"
              aria-pressed={!preferences.rightPanelCollapsed}
              onClick={() =>
                void onUpdatePreferences({ rightPanelCollapsed: !preferences.rightPanelCollapsed })
              }
            >
              <PanelRight size={14} />
            </button>
          )}
        </div>
      </header>

      {(missingPatchFiles.length > 0 || omittedFileCount > 0) && (
        <div className="banner banner-warning" style={{ flexShrink: 0, borderRadius: 0 }}>
          <div style={{ minWidth: 0 }}>
            <strong>Incomplete GitHub diff coverage.</strong>{' '}
            {missingPatchFiles.length > 0 &&
              `${missingPatchFiles.length} listed file(s) have no diff patch; full content can be loaded individually.`}
            {omittedFileCount > 0 &&
              ` ${omittedFileCount} changed file(s) were not returned by GitHub, so their paths and contents are unavailable.`}
            {missingPatchFiles.length > 0 && (
              <details style={{ marginTop: 4 }}>
                <summary>Open a file missing its patch ({missingPatchFiles.length})</summary>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 6 }}>
                  {missingPatchFiles.map((file) => (
                    <button
                      key={file.path}
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        setSelectedPath(file.path);
                        setFocusLineReq(null);
                        switchTab('review');
                      }}
                    >
                      <span className="mono">{file.path}</span>
                    </button>
                  ))}
                </div>
              </details>
            )}
          </div>
        </div>
      )}

      {/* Main body: 3-pane only for Review, full-width focused views for Story / Overview / Chat / Stack */}
      <div className="workspace-body">
        {activeTab === 'review' && !preferences.leftPanelCollapsed && (
          <>
            <aside className="sidebar-panel sidebar-left" style={{ width: leftWidth }}>
              <FileTreePanel
                snapshot={snapshot}
                selectedPath={selectedPath}
                onSelectFile={selectReviewFile}
                onToggleViewed={(file) => void handleToggleViewed(file)}
                fileListMode={preferences.fileListMode}
                onChangeFileListMode={(mode) => void onUpdatePreferences({ fileListMode: mode })}
                drafts={drafts}
                threads={threads}
                fileTierByPath={fileTierByPath}
              />
            </aside>
            <div
              className={`resize-handle ${draggingSide === 'left' ? 'dragging' : ''}`}
              onMouseDown={(e) => {
                dragStartRef.current = { x: e.clientX, initial: leftWidth };
                setDraggingSide('left');
              }}
            />
          </>
        )}

        <main className="main-pane">
          {activeTab === 'story' && (
            <StoryView
              prNumber={snapshot.number}
              snapshot={snapshot}
              sessionInfo={sessionInfo}
              preview={guidedPreviewQuery.data}
              isLoadingPreview={guidedPreviewQuery.isLoading}
              latestReview={guidedSession}
              generationStatus={guidedGenStatusQuery.data}
              showBriefing={showGuidedBriefing}
              onShowBriefing={setShowGuidedBriefing}
              orderedStops={orderedGuidedStops}
              activeStop={activeGuidedStop}
              activeStopIndex={activeGuidedStopIndex}
              activeWaypoint={activeGuidedWaypoint}
              selectedPath={selectedPath}
              diffViewer={renderDiffViewer()}
              renderFileDiff={(file, content, active) => renderDiffViewer({ file, content, active })}
              undoBanner={
                undoBatchClear ? (
                  <div className="guided-undo-banner">
                    <span>
                      Cleared {undoBatchClear.stopIds.length} routine step
                      {undoBatchClear.stopIds.length === 1 ? '' : 's'}
                      {undoBatchClear.unviewedFilePaths.length > 0
                        ? ` and marked ${undoBatchClear.unviewedFilePaths.length} file${undoBatchClear.unviewedFilePaths.length === 1 ? '' : 's'} viewed`
                        : ''}
                      .
                    </span>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => void handleUndoBatchClear()}
                      >
                        <RotateCcw size={12} /> Undo
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => setUndoBatchClear(null)}
                      >
                        Dismiss
                      </button>
                    </div>
                  </div>
                ) : undefined
              }
              onSelectStop={selectGuidedStop}
              onSelectWaypoint={selectGuidedWaypoint}
              onSelectFile={(path) => {
                const waypoint = activeGuidedStop?.waypoints.find((entry) => entry.citation.path === path);
                if (waypoint) {
                  selectGuidedWaypoint(waypoint);
                } else {
                  setSelectedPath(path);
                  setActiveWaypointId(null);
                  setFocusLineReq(null);
                }
              }}
              onViewInDetail={(path, side, line) => {
                setSelectedPath(path);
                setReturnTarget('story');
                setFocusLineReq(side && line ? { side, line, seq: Date.now() } : null);
                switchTab('review', { path, side, line });
              }}
              onSwitchToReview={() => switchTab('review')}
              onGenerate={async (opts) => {
                const created = await api.generatePrGuidedReview(owner, repo, prNumber, {
                  snapshotId: snapshot.snapshotId,
                  depth: opts.depth,
                  focusNotes: opts.focusNotes,
                  approveRemoteTransmission: opts.approveRemoteTransmission,
                  providerOverride: opts.providerOverride,
                  modelOverride: opts.modelOverride,
                  effortOverride: opts.effortOverride,
                  budgetCapCredits: opts.budgetCapCredits,
                });
                queryClient.setQueryData(
                  ['pr-guided-review', owner, repo, prNumber, snapshot.snapshotId],
                  created,
                );
                await queryClient.invalidateQueries({
                  queryKey: ['pr-usage', owner, repo, prNumber],
                });
                setShowGuidedBriefing(false);
                const sorted = [...created.stops].sort((a, b) => a.order - b.order);
                const firstStop = sorted[0];
                if (firstStop) {
                  setActiveStopId(firstStop.id);
                  const firstWp = firstStop.waypoints[0] ?? null;
                  setActiveWaypointId(firstWp?.id ?? null);
                  const path =
                    firstWp?.citation.path ??
                    firstStop.coveredFiles.find((p) => snapshot.files.some((f) => f.path === p)) ??
                    null;
                  if (path) {
                    setSelectedPath(path);
                    if (firstWp) {
                      setFocusLineReq({
                        side: firstWp.citation.side,
                        line: firstWp.citation.startLine,
                        seq: Date.now(),
                      });
                    }
                  }
                }
                notify(`Generated PR Story (${created.stops.length} steps).`, 'success');
                return created;
              }}
              onCancelGeneration={async () => {
                await api.cancelPrGuidedReview(owner, repo, prNumber);
              }}
              onUpdateStopStatus={handleUpdateStopStatus}
              onBatchClearRoutine={handleBatchClearRoutine}
              onSaveFindingAsDraft={handleSaveFindingAsDraft}
              onAskStepQuestion={(stop, question) => {
                setPendingChatQuestion({
                  text: `[Step: ${stop.title}] ${question}`,
                  pinnedFiles: stop.coveredFiles.slice(0, 6),
                });
                switchTab('chat');
              }}
              onRunReviewer={(stop, reviewLens) => {
                const question = reviewLens === 'functional'
                  ? 'Review before/after behavior, potential regressions, and drastic changes that need confirmation.'
                  : 'Check changed definitions, callers and tests for correctness. Trace only relevant references.';
                setPendingChatQuestion({
                  text: `${question}\n\nStory step: ${stop.title}`,
                  pinnedFiles: stop.coveredFiles.slice(0, 6),
                  reviewLens,
                });
                switchTab('chat');
              }}
              onOpenSettings={onOpenSettings}
              onOpenAgents={onOpenAgents}
            />
          )}

          {activeTab === 'review' && renderDiffViewer({ includeBackToCitation: true })}

          {activeTab === 'overview' && (
            <PrOverviewView
              guidedReviewCard={
                <div className="card">
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 12,
                      flexWrap: 'wrap',
                    }}
                  >
                    <div>
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 6,
                          fontWeight: 650,
                          fontSize: 13.5,
                        }}
                      >
                        <Compass size={14} style={{ color: 'var(--accent)' }} /> PR Story (Guided Review)
                      </div>
                      <div className="muted" style={{ fontSize: 12, marginTop: 3 }}>
                        {guidedSession
                          ? `${orderedGuidedStops.filter((s) => s.attentionTier === 'needs_attention').length} attention step(s) · ${orderedGuidedStops.filter((s) => s.reviewStatus === 'confirmed' || s.reviewStatus === 'batch_cleared').length}/${orderedGuidedStops.length} reviewed`
                          : 'Break this PR into clear narrative steps so only the risky changes demand deep focus.'}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => switchTab('story')}
                      >
                        <Compass size={13} />{' '}
                        {guidedSession ? 'Open PR Story' : 'Start PR Story'}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => switchTab('review')}
                      >
                        <FileCode2 size={13} /> Classic Review
                      </button>
                      {stackPrCount > 1 && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => switchTab('stack')}
                        >
                          <Layers size={13} /> View Stack ({stackPrCount})
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              }
              stackPanel={
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <CachePurgeButton target={{ owner, repo, number: prNumber }} label="Purge this PR cache" />
                </div>
              }
              snapshot={snapshot}
              conversations={conversationsQuery.data}
              complexity={complexityQuery.data}
              linkedSpecs={specsQuery.data}
              detectedStacks={stacks.filter(
                (stack) =>
                  stack.owner === owner &&
                  stack.repo === repo &&
                  stack.orderedPrNumbers.includes(prNumber),
              )}
              onRefreshSpecs={async () => {
                const fresh = await api.listLinkedSpecs(owner, repo, prNumber, {
                  refresh: true,
                  snapshotId: snapshot.snapshotId,
                });
                queryClient.setQueryData(['pr-specs', owner, repo, prNumber], fresh);
                notify(`Discovered ${fresh.length} linked spec(s).`, 'success');
              }}
              onAddManualSpec={async (input) => {
                await api.upsertManualSpec(owner, repo, prNumber, input);
                await queryClient.invalidateQueries({
                  queryKey: ['pr-specs', owner, repo, prNumber],
                });
                notify('Saved manual spec.', 'success');
              }}
              onDeleteSpec={async (specId) => {
                await api.deleteLinkedSpec(specId);
                await queryClient.invalidateQueries({
                  queryKey: ['pr-specs', owner, repo, prNumber],
                });
                notify('Removed spec.', 'info');
              }}
            />
          )}

          {activeTab === 'agents' && (
            <PrAgentsPanel
              owner={owner}
              repo={repo}
              prNumber={snapshot.number}
              snapshot={snapshot}
              preferences={preferences}
              draftCount={drafts.length}
              onFollowCitation={(c) => handleFollowCitation(c, 'agents')}
              onOpenPublish={() => setShowPublishModal(true)}
              onOpenManageAgents={onOpenAgents}
            />
          )}

          {activeTab === 'chat' && (
            <PrChatPanel
              owner={owner}
              repo={repo}
              prNumber={snapshot.number}
              files={snapshot.files}
              threads={chatThreadsQuery.data ?? []}
              isLoadingThreads={chatThreadsQuery.isPending}
              threadError={chatThreadsQuery.error}
              messages={chatMessagesQuery.data ?? []}
              isLoadingMessages={chatMessagesQuery.isLoading}
              messageError={chatMessagesQuery.error}
              contextPack={contextPackQuery.data}
              sessionInfo={sessionInfo}
              defaultProvider={preferences.aiConfig.provider}
              defaultModel={preferences.aiConfig.model}
              pendingAttachment={pendingChatAttachment}
              onChangePendingAttachment={setPendingChatAttachment}
              pendingQuestion={pendingChatQuestion}
              onClearPendingQuestion={() => setPendingChatQuestion(null)}
              outgoing={chatSend.outgoing}
              onSendMessage={chatSend.send}
              onStopMessage={chatSend.stop}
              onDismissOutgoing={chatSend.dismiss}
              onUpdateThread={async (threadId, patch) => {
                const updated = await api.updateChatThread(threadId, patch);
                queryClient.setQueryData<ChatThread[]>(['pr-chat-threads', owner, repo, prNumber],
                  threads => threads?.map(thread => thread.id === updated.id ? updated : thread));
                void queryClient.invalidateQueries({
                  queryKey: ['pr-chat-threads', owner, repo, prNumber],
                });
                return updated;
              }}
              onNewChat={async () => {
                const current = chatThreadsQuery.data?.[0];
                const created = await api.createChatThread(owner, repo, prNumber, current
                  ? { provider: current.activeProvider, model: current.activeModel ?? undefined }
                  : undefined);
                queryClient.setQueryData<ChatThread[]>(['pr-chat-threads', owner, repo, prNumber],
                  threads => [created, ...(threads ?? []).filter(thread => thread.id !== created.id)]);
                queryClient.setQueryData(['pr-chat-messages', created.id], []);
                void queryClient.invalidateQueries({
                  queryKey: ['pr-chat-threads', owner, repo, prNumber],
                });
              }}
              onFollowCitation={(c) => handleFollowCitation(c, 'pr-chat')}
              onOpenRecap={() => switchTab('story')}
              onProposeReviewComments={(threadId, messageId, approveRemoteTransmission, signal) =>
                api.proposeChatReviewComments(owner, repo, prNumber, threadId, {
                  messageId, snapshotId: snapshot.snapshotId, approveRemoteTransmission,
                }, signal)}
              onAddReviewComments={async (result, comments) => {
                let created = 0;
                try {
                  for (const comment of comments) {
                    await api.createDraft(owner, repo, prNumber, {
                      kind: comment.path ? 'inline' : 'general',
                      snapshotId: result.snapshotId,
                      headSha: result.headSha,
                      path: comment.path,
                      side: comment.side,
                      startLine: comment.startLine,
                      endLine: comment.endLine,
                      anchorContext: null,
                      body: comment.body,
                    });
                    created += 1;
                  }
                } catch (error) {
                  const reason = error instanceof Error ? error.message : 'Could not save a comment.';
                  throw new PartialReviewCommentsError(
                    created ? `Added ${created} of ${comments.length} comments; the rest were kept here. ${reason}` : reason, created);
                } finally {
                  await queryClient.invalidateQueries({ queryKey: ['pr-drafts', owner, repo, prNumber] });
                }
              }}
              onOpenPublish={() => setShowPublishModal(true)}
            />
          )}

          {activeTab === 'stack' && (
            <PrStackTab
              owner={owner}
              repo={repo}
              currentPrNumber={prNumber}
              stackId={activeStackId}
              discoveredStack={discoveredStackQuery.data}
              isLoadingDiscovery={discoveredStackQuery.isLoading}
              isRefreshingDiscovery={refreshingStack || discoveredStackQuery.isFetching}
              sessionInfo={sessionInfo}
              prCreditWarningThreshold={preferences.aiConfig.prCreditWarningThreshold}
              onRefreshDiscovery={async () => {
                setRefreshingStack(true);
                try {
                  const fresh = await api.discoverPrStack(owner, repo, prNumber, true);
                  queryClient.removeQueries({ queryKey: ['discovered-stack', owner, repo], type: 'inactive' });
                  for (const pr of fresh.prs) {
                    queryClient.setQueryData(['discovered-stack', owner, repo, pr.number], fresh);
                  }
                } catch (error) {
                  notify(error instanceof Error ? error.message : 'Stack discovery failed.', 'error');
                } finally {
                  setRefreshingStack(false);
                }
              }}
              onOpenPrTab={onOpenPrTab}
              onOpenSettings={onOpenSettings}
            />
          )}
        </main>

        {activeTab === 'review' && !preferences.rightPanelCollapsed && (
          <>
            <div
              className={`resize-handle ${draggingSide === 'right' ? 'dragging' : ''}`}
              onMouseDown={(e) => {
                dragStartRef.current = { x: e.clientX, initial: rightWidth };
                setDraggingSide('right');
              }}
            />
            <aside className="sidebar-panel sidebar-right" style={{ width: rightWidth }}>
              <ThreadsAndDraftsPanel
                snapshot={snapshot}
                selectedPath={selectedPath}
                conversations={conversationsQuery.data}
                drafts={drafts}
                summaryDraft={summaryDraft}
                publishAttempts={publishAttempts}
                onSaveSummaryDraft={saveSummaryDraft}
                onDeleteDraft={async (draftId) => {
                  await api.deleteDraft(draftId);
                  await queryClient.invalidateQueries({
                    queryKey: ['pr-drafts', owner, repo, prNumber],
                  });
                  notify('Deleted draft.', 'info');
                }}
                onOpenPublishModal={() => setShowPublishModal(true)}
                onResolveAmbiguousAttempt={async (attemptId, resolution) => {
                  const res = await api.resolvePublishAttempt(attemptId, { resolution });
                  await queryClient.invalidateQueries({
                    queryKey: ['pr-drafts', owner, repo, prNumber],
                  });
                  await queryClient.invalidateQueries({
                    queryKey: ['pr-conversations', owner, repo, prNumber],
                  });
                  notify(`Publish attempt resolved as "${res.attempt.status}".`, 'info');
                }}
                onJumpToLocation={jumpToLocation}
              />
            </aside>
          </>
        )}
      </div>

      {showPublishModal && (
        <PublishReviewModal
          snapshot={snapshot}
          drafts={drafts}
          overallBody={summaryDraft?.body ?? ''}
          onClose={() => setShowPublishModal(false)}
          onConfirmPublish={async (draftIds, overallBody, event) => {
            const res = await api.publishReview(owner, repo, prNumber, {
              snapshotId: snapshot.snapshotId,
              headSha: snapshot.headSha,
              overallBody,
              draftIds,
              event,
            });
            await queryClient.invalidateQueries({ queryKey: ['pr-drafts', owner, repo, prNumber] });
            await queryClient.invalidateQueries({
              queryKey: ['pr-conversations', owner, repo, prNumber],
            });
            if (res.attempt.status === 'published') {
              notify('Review published to GitHub!', 'success');
            }
            return res;
          }}
          onRefreshPr={() => void handleRefreshSnapshot()}
        />
      )}
    </div>
  );
}
