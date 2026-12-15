import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Bot,
  Check,
  CheckSquare,
  Columns2,
  Copy,
  ExternalLink,
  FileText,
  Link2,
  MessageSquarePlus,
  Pencil,
  Rows3,
  Sparkles,
  Square,
  Trash2,
  UnfoldVertical,
  X,
} from 'lucide-react';
import type {
  CodeCitation,
  CodeExplanation,
  CodeUsageReference,
  DiffSide,
  DiffViewMode,
  DraftComment,
  FileContentPayload,
  FileScopeMode,
  PullRequestFileSummary,
  ReviewThread,
} from '@pr-studio/contracts';
import { MarkdownView } from '../../shared/ui/MarkdownView';
import { useToast } from '../../shared/ui/ToastContext';
import { useVirtualizer } from '@tanstack/react-virtual';
import { CodeExplainDrawer, type SelectedCodeRange } from './CodeExplainDrawer';
import {
  buildDisplayBlocks,
  computeFullFileDiff,
  computePatchOnlyDiff,
  highlightCodeLine,
  type ComputedFileDiff,
  type DisplayBlock,
  type SplitDiffRow,
  type UnifiedDiffRow,
  type WordSegment,
} from './diff-engine';
import { computeFullFileDiffAsync } from './diff-worker-client';

const SPLIT_RATIO_STORAGE_KEY = 'pr-studio.split-left-pct';

type RowNavigationRef = React.MutableRefObject<((index: number, behavior: ScrollBehavior) => void) | null>;

type TableBlock<T> =
  | DisplayBlock<T>
  | {
      type: 'slot';
      id: string;
      anchorRowIndex: number;
      keys: Array<{ side: DiffSide; line: number }>;
    };

function useDiffVirtualizer<T extends { index: number }>(
  blocks: TableBlock<T>[],
  scrollRef: React.RefObject<HTMLDivElement>,
  virtualize: boolean,
  estimatedRowHeight: number,
  navigationRef: RowNavigationRef,
) {
  const estimateSize = useCallback(
    (index: number) => {
      const block = blocks[index];
      if (block?.type === 'slot') return 180;
      if (block?.type === 'collapsed') return 40;
      return estimatedRowHeight;
    },
    [blocks, estimatedRowHeight],
  );

  const virtualizer = useVirtualizer({
    count: blocks.length,
    getScrollElement: () => scrollRef.current,
    estimateSize,
    initialRect: { width: 1000, height: 720 },
    measureElement: (element, _entry, instance) => {
      const measured = element.getBoundingClientRect().height;
      if (measured > 0) return measured;
      const idx = Number(element.getAttribute('data-index'));
      return Number.isFinite(idx) ? instance.options.estimateSize(idx) : estimatedRowHeight;
    },
    overscan: 18,
    enabled: virtualize,
  });
  useLayoutEffect(() => {
    let navigationFrame: number | null = null;
    navigationRef.current = (rowIndex, behavior) => {
      if (navigationFrame !== null) window.cancelAnimationFrame(navigationFrame);
      const scroll = scrollRef.current;
      if (!scroll) return;
      const blockIndex = blocks.findIndex((block) => block.type === 'row' && block.row.index === rowIndex);
      if (blockIndex < 0) return;
      const target = () => scroll.querySelector(`[data-row-index="${rowIndex}"]`);
      if (virtualize) virtualizer.scrollToIndex(blockIndex, { align: 'center', behavior: 'auto' });
      let retries = 0;
      const center = () => {
        navigationFrame = null;
        const row = target();
        if (row) centerInDiff(scroll, row, virtualize ? 'auto' : behavior);
        else if (++retries < 6) navigationFrame = window.requestAnimationFrame(center);
      };
      navigationFrame = window.requestAnimationFrame(center);
    };
    return () => {
      if (navigationFrame !== null) window.cancelAnimationFrame(navigationFrame);
      navigationRef.current = null;
    };
  }, [blocks, scrollRef, virtualize, virtualizer, navigationRef]);
  return virtualizer;
}

function centerInDiff(scroll: HTMLElement | null, element: Element | null, behavior: ScrollBehavior) {
  if (!scroll || !element) return;
  const scrollRect = scroll.getBoundingClientRect();
  const elementRect = element.getBoundingClientRect();
  const top = scroll.scrollTop + elementRect.top - scrollRect.top - (scroll.clientHeight - elementRect.height) / 2;
  if (typeof scroll.scrollTo === 'function') {
    scroll.scrollTo({ top, behavior });
  } else {
    scroll.scrollTop = top;
  }
}

function loadSplitLeftPct(): number {
  try {
    const raw = window.localStorage.getItem(SPLIT_RATIO_STORAGE_KEY);
    if (!raw) return 50;
    const n = Number(raw);
    if (Number.isFinite(n) && n >= 20 && n <= 80) return n;
  } catch {
    // ignore storage failures
  }
  return 50;
}

function closestCodeCell(node: Node | null): HTMLElement | null {
  if (!node) return null;
  const el = node.nodeType === Node.ELEMENT_NODE ? (node as HTMLElement) : node.parentElement;
  return el?.closest<HTMLElement>('td[data-code-line]') ?? null;
}

function sliceLinesFromContent(
  fileContent: FileContentPayload | undefined,
  side: DiffSide,
  startLine: number,
  endLine: number,
  fallbackText: string,
): string {
  const source =
    side === 'LEFT'
      ? fileContent?.baseKind === 'text'
        ? fileContent.baseContent
        : null
      : fileContent?.headKind === 'text'
        ? fileContent.headContent
        : null;
  if (!source) return fallbackText;
  const lines = source.split(/\r?\n/);
  const sliced = lines.slice(Math.max(0, startLine - 1), Math.min(lines.length, endLine)).join('\n');
  return sliced.trim().length > 0 ? sliced : fallbackText;
}

export interface ActiveCitationHighlight {
  citation: CodeCitation;
  returnLabel?: string;
}

export interface WaypointSpotlight {
  path: string;
  side: DiffSide;
  startLine: number;
  endLine: number;
  label: string;
  callout?: string;
}

interface CommentAnchorTarget {
  side: DiffSide;
  startLine: number;
  endLine: number;
  reviewable: boolean;
  anchorContext: string;
  initialBody?: string;
}

interface DiffViewerProps {
  fileSummary: PullRequestFileSummary;
  fileContent: FileContentPayload | undefined;
  isLoading: boolean;
  error: Error | null;
  diffViewMode: DiffViewMode;
  onChangeDiffViewMode: (mode: DiffViewMode) => void;
  fileScopeMode: FileScopeMode;
  onChangeFileScopeMode: (mode: FileScopeMode) => void;
  onToggleViewed: () => void;
  threads: ReviewThread[];
  drafts: DraftComment[];
  onCreateInlineDraft: (input: {
    path: string;
    side: DiffSide;
    startLine: number;
    endLine: number;
    anchorContext: string;
    body: string;
  }) => Promise<void>;
  onCreateGeneralDraft: (body: string) => Promise<void>;
  onUpdateDraft: (draftId: string, body: string) => Promise<void>;
  onDeleteDraft: (draftId: string) => Promise<void>;
  activeCitation: ActiveCitationHighlight | null;
  waypointSpotlight?: WaypointSpotlight | null;
  onBackToRecap?: () => void;
  focusLineRequest?: { side: DiffSide; line: number; seq: number } | null;
  isRemoteAiProvider?: boolean;
  onExplainSelection?: (input: {
    path: string;
    side: DiffSide;
    startLine: number;
    endLine: number;
    selectedCode: string;
    question?: string;
    approveRemoteTransmission?: boolean;
  }) => Promise<CodeExplanation>;
  onJumpToUsage?: (usage: CodeUsageReference) => void;
  codeFontSize?: number;
  onChangeCodeFontSize?: (size: number) => void;
  recapMatchCount?: number;
  onJumpToRecapForFile?: (path: string) => void;
  onAskInChat?: (selection: SelectedCodeRange) => void;
  keyboardShortcutsEnabled?: boolean;
}

export const DiffViewer = memo(function DiffViewer({
  fileSummary,
  fileContent,
  isLoading,
  error,
  diffViewMode,
  onChangeDiffViewMode,
  fileScopeMode,
  onChangeFileScopeMode,
  onToggleViewed,
  threads,
  drafts,
  onCreateInlineDraft,
  onCreateGeneralDraft,
  onUpdateDraft,
  onDeleteDraft,
  activeCitation,
  waypointSpotlight,
  onBackToRecap,
  focusLineRequest,
  isRemoteAiProvider = false,
  onExplainSelection,
  onJumpToUsage,
  codeFontSize = 12.5,
  onChangeCodeFontSize,
  recapMatchCount = 0,
  onJumpToRecapForFile,
  onAskInChat,
  keyboardShortcutsEnabled = true,
}: DiffViewerProps) {
  const { notify } = useToast();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const rowNavigationRef = useRef<((index: number, behavior: ScrollBehavior) => void) | null>(null);
  const splitTableRef = useRef<HTMLTableElement | null>(null);
  const contentBodyRef = useRef<HTMLTableSectionElement | null>(null);
  const [paddingRows, setPaddingRows] = useState(0);
  const lastFullScrollKeyRef = useRef<string | null>(null);
  const prevScopeRef = useRef<FileScopeMode>(fileScopeMode);
  const [expandedRowIndices, setExpandedRowIndices] = useState<Set<number>>(new Set());
  const [selectSide, setSelectSide] = useState<DiffSide | null>(null);
  const [composerTarget, setComposerTarget] = useState<CommentAnchorTarget | null>(null);
  const [activeChangeCursor, setActiveChangeCursor] = useState<number>(-1);
  const [collapsedThreads, setCollapsedThreads] = useState<Set<string>>(new Set());

  // Resizable split view state (persisted in localStorage, measured via ResizeObserver for exact px cols)
  const [splitLeftPct, setSplitLeftPct] = useState<number>(loadSplitLeftPct);
  const [isResizingSplit, setIsResizingSplit] = useState(false);
  const [scrollWidth, setScrollWidth] = useState<number>(0);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => {
      const next = el.clientWidth;
      if (next > 0) setScrollWidth(next);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [diffViewMode, fileSummary.path]);

  // Selected code range & Code Explanation drawer state
  const [selectedCode, setSelectedCode] = useState<SelectedCodeRange | null>(null);
  const [explainOpen, setExplainOpen] = useState(false);
  const [explanation, setExplanation] = useState<CodeExplanation | null>(null);
  const [explainLoading, setExplainLoading] = useState(false);
  const [explainError, setExplainError] = useState<string | null>(null);

  // Reset per-file ephemeral UI state when switching files
  useEffect(() => {
    setExpandedRowIndices(new Set());
    setComposerTarget(null);
    setActiveChangeCursor(-1);
    setSelectedCode(null);
    setExplainOpen(false);
    setExplanation(null);
    setExplainError(null);
    lastFullScrollKeyRef.current = null;
  }, [fileSummary.path]);

  const patchFallback = useMemo(() => {
    if (!fileContent) return null;
    const kinds = [fileContent.baseKind, fileContent.headKind];
    if (kinds.includes('binary') || kinds.includes('lfs') || kinds.includes('submodule')) {
      return null;
    }
    const needsFallback =
      kinds.includes('oversized') ||
      kinds.includes('inaccessible') ||
      (fileContent.baseKind !== 'text' && fileContent.headKind !== 'text');
    if (needsFallback && fileContent.patch) {
      return fileContent.patch;
    }
    return null;
  }, [fileContent]);

  const [workerComputed, setWorkerComputed] = useState<ComputedFileDiff | null>(null);
  const [diffComputing, setDiffComputing] = useState(false);
  const [diffComputeError, setDiffComputeError] = useState<string | null>(null);
  const synchronousFallback = useMemo(() => {
    if (typeof Worker !== 'undefined' || !fileContent) return null;
    if (patchFallback) {
      return computePatchOnlyDiff(patchFallback, fileContent.reviewableLines);
    }
    const baseText = fileContent.baseKind === 'text' ? fileContent.baseContent : null;
    const headText = fileContent.headKind === 'text' ? fileContent.headContent : null;
    if (baseText === null && headText === null) return null;
    return computeFullFileDiff(baseText, headText, fileContent.reviewableLines);
  }, [fileContent, patchFallback]);
  const computed = typeof Worker === 'undefined' ? synchronousFallback : workerComputed;

  useEffect(() => {
    if (!fileContent) {
      setWorkerComputed(null);
      setDiffComputing(false);
      setDiffComputeError(null);
      return;
    }
    if (typeof Worker === 'undefined') {
      setWorkerComputed(null);
      setDiffComputing(false);
      setDiffComputeError(null);
      return;
    }
    const baseText = fileContent.baseKind === 'text' ? fileContent.baseContent : null;
    const headText = fileContent.headKind === 'text' ? fileContent.headContent : null;
    if (!patchFallback && baseText === null && headText === null) {
      setWorkerComputed(null);
      setDiffComputing(false);
      setDiffComputeError(null);
      return;
    }

    let active = true;
    setWorkerComputed(null);
    setDiffComputing(true);
    setDiffComputeError(null);
    void computeFullFileDiffAsync(
      baseText,
      headText,
      fileContent.reviewableLines,
      patchFallback,
    ).then(
      (result) => {
        if (!active) return;
        setWorkerComputed(result);
        setDiffComputing(false);
      },
      (error: unknown) => {
        if (!active) return;
        setDiffComputing(false);
        setDiffComputeError(error instanceof Error ? error.message : 'Failed to prepare diff.');
      },
    );
    return () => {
      active = false;
    };
  }, [fileContent, patchFallback]);

  // Index existing threads and local drafts by side + endLine for O(1) inline lookup
  const threadsByLine = useMemo(() => {
    const map = new Map<string, ReviewThread[]>();
    for (const thread of threads) {
      const line = thread.line ?? thread.originalLine;
      if (!line) continue;
      const key = `${thread.side}:${line}`;
      const list = map.get(key) ?? [];
      list.push(thread);
      map.set(key, list);
    }
    return map;
  }, [threads]);

  const draftsByLine = useMemo(() => {
    const map = new Map<string, DraftComment[]>();
    for (const draft of drafts) {
      if (draft.kind !== 'inline' || !draft.side || !draft.endLine) continue;
      const key = `${draft.side}:${draft.endLine}`;
      const list = map.get(key) ?? [];
      list.push(draft);
      map.set(key, list);
    }
    return map;
  }, [drafts]);

  // Scroll to active citation, waypoint spotlight, or focused thread line when requested
  useEffect(() => {
    if (!computed) return;
    const targetSide =
      focusLineRequest?.side ??
      (activeCitation?.citation.path === fileSummary.path
        ? activeCitation.citation.side
        : waypointSpotlight?.path === fileSummary.path
          ? waypointSpotlight.side
          : undefined);
    const targetLine =
      focusLineRequest?.line ??
      (activeCitation?.citation.path === fileSummary.path
        ? activeCitation.citation.startLine
        : waypointSpotlight?.path === fileSummary.path
          ? waypointSpotlight.startLine
          : undefined);

    if (!targetSide || !targetLine) return;

    // Ensure the target row is expanded if currently collapsed in changes mode
    const matchingRowIdx =
      diffViewMode === 'split'
        ? computed.split.findIndex((r) =>
            targetSide === 'LEFT' ? r.left.line === targetLine : r.right.line === targetLine,
          )
        : computed.unified.findIndex((r) =>
            targetSide === 'LEFT' ? r.oldLine === targetLine : r.newLine === targetLine,
          );

    if (matchingRowIdx !== -1) {
      setExpandedRowIndices((prev) => {
        if (prev.has(matchingRowIdx)) return prev;
        const next = new Set(prev);
        next.add(matchingRowIdx);
        return next;
      });
    }

    const scroll = scrollRef.current;
    window.requestAnimationFrame(() => {
      if (matchingRowIdx >= 0 && rowNavigationRef.current) {
        rowNavigationRef.current(matchingRowIdx, 'smooth');
        return;
      }
      const el = scroll?.querySelector(`[data-line-key="${targetSide}:${targetLine}"]`);
      if (el) {
        centerInDiff(scroll, el, 'smooth');
      } else if (matchingRowIdx >= 0 && scroll) {
        scroll.scrollTop = matchingRowIdx * Math.round(codeFontSize * 1.56);
        window.requestAnimationFrame(() => {
          const rendered = scroll.querySelector(`[data-line-key="${targetSide}:${targetLine}"]`);
          centerInDiff(scroll, rendered, 'smooth');
        });
      }
    });
  }, [
    activeCitation,
    waypointSpotlight,
    focusLineRequest,
    computed,
    diffViewMode,
    fileSummary.path,
    codeFontSize,
  ]);

  // When switching to Full file (or opening a file in Full file mode without an explicit target line),
  // land directly at the first change while allowing free scrolling above and below.
  useEffect(() => {
    const justSwitchedToFull = prevScopeRef.current !== 'full' && fileScopeMode === 'full';
    prevScopeRef.current = fileScopeMode;

    if (fileScopeMode !== 'full') {
      lastFullScrollKeyRef.current = null;
      return;
    }
    if (!computed) return;

    const hasExplicitTarget = Boolean(
      focusLineRequest ||
        (activeCitation && activeCitation.citation.path === fileSummary.path) ||
        (waypointSpotlight && waypointSpotlight.path === fileSummary.path),
    );
    const scrollKey = `${fileSummary.path}:${diffViewMode}`;
    if (!justSwitchedToFull && (hasExplicitTarget || lastFullScrollKeyRef.current === scrollKey)) {
      return;
    }

    const indices =
      diffViewMode === 'split'
        ? computed.changeRowIndicesSplit
        : computed.changeRowIndicesUnified;
    if (indices.length === 0) return;

    lastFullScrollKeyRef.current = scrollKey;
    setActiveChangeCursor(0);

    const firstRowIndex = indices[0]!;
    rowNavigationRef.current?.(firstRowIndex, 'auto');
  }, [
    fileScopeMode,
    computed,
    diffViewMode,
    fileSummary.path,
    focusLineRequest,
    activeCitation,
    waypointSpotlight,
  ]);

  // Drag handler for resizable split diff view (supports Pointer Events with capture + mouse fallback)
  const splitDragActiveRef = useRef(false);
  const splitLatestPctRef = useRef(splitLeftPct);

  const computeSplitPctFromClientX = useCallback((clientX: number): number | null => {
    const containerEl = scrollRef.current ?? splitTableRef.current;
    if (!containerEl) return null;
    const rect = containerEl.getBoundingClientRect();
    if (rect.width <= 0) return null;
    const fixedGutterLeft = 90; // 24 + 48 + 18
    const fixedTotal = 188; // left 90 + handle 8 + right 90
    const available = Math.max(240, rect.width - fixedTotal);
    const relativeX = clientX - rect.left - fixedGutterLeft;
    const pct = (relativeX / available) * 100;
    return Math.round(Math.max(20, Math.min(80, pct)) * 10) / 10;
  }, []);

  const persistSplitPct = useCallback((pct: number) => {
    try {
      window.localStorage.setItem(SPLIT_RATIO_STORAGE_KEY, String(pct));
    } catch {
      // ignore storage failures
    }
  }, []);

  const handleStartSplitResize = useCallback(
    (e: React.PointerEvent<HTMLTableCellElement>) => {
      e.preventDefault();
      splitDragActiveRef.current = true;
      splitLatestPctRef.current = splitLeftPct;
      setIsResizingSplit(true);

      const cell = e.currentTarget;
      const pointerId = e.pointerId;
      if (typeof cell.setPointerCapture === 'function' && pointerId !== undefined) {
        try {
          cell.setPointerCapture(pointerId);
        } catch {
          // jsdom or synthetic events without active pointerId
        }
      }

      const onMove = (ev: MouseEvent | PointerEvent) => {
        if (!splitDragActiveRef.current) return;
        const nextPct = computeSplitPctFromClientX(ev.clientX);
        if (nextPct !== null) {
          splitLatestPctRef.current = nextPct;
          setSplitLeftPct(nextPct);
        }
      };

      const onUp = () => {
        if (!splitDragActiveRef.current) return;
        splitDragActiveRef.current = false;
        setIsResizingSplit(false);
        persistSplitPct(splitLatestPctRef.current);
        if (typeof cell.releasePointerCapture === 'function' && pointerId !== undefined) {
          try {
            cell.releasePointerCapture(pointerId);
          } catch {
            // ignore
          }
        }
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    },
    [splitLeftPct, computeSplitPctFromClientX, persistSplitPct],
  );

  const handleResetSplit = useCallback(() => {
    setSplitLeftPct(50);
    persistSplitPct(50);
  }, [persistSplitPct]);

  const stepCodeFontSize = useCallback(
    (delta: number) => {
      if (!onChangeCodeFontSize) return;
      const next = Math.round(Math.max(11, Math.min(20, codeFontSize + delta)) * 2) / 2;
      if (next !== codeFontSize) onChangeCodeFontSize(next);
    },
    [codeFontSize, onChangeCodeFontSize],
  );

  // Capture line-range text selection across .diff-code cells for Explain & Usage
  const captureCodeSelection = useCallback(
    (targetEl?: EventTarget | null) => {
      if (
        targetEl instanceof HTMLElement &&
        targetEl.closest('.diff-selection-bar, .explain-drawer, .inline-thread-card')
      ) {
        return;
      }

      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !sel.toString().trim()) {
        setSelectedCode(null);
        return;
      }

      const startCell = closestCodeCell(sel.anchorNode);
      const endCell = closestCodeCell(sel.focusNode);
      if (!startCell && !endCell) return;

      const anchorCell = startCell ?? endCell!;
      const focusCell = endCell ?? startCell!;
      const side = (anchorCell.dataset.codeSide as DiffSide | undefined) ?? 'RIGHT';
      const lineA = Number(anchorCell.dataset.codeLine);
      const lineB =
        focusCell.dataset.codeSide === side ? Number(focusCell.dataset.codeLine) : lineA;

      if (!Number.isInteger(lineA) || lineA < 1) return;
      const startLine = Math.min(lineA, Number.isInteger(lineB) && lineB > 0 ? lineB : lineA);
      const endLine = Math.max(lineA, Number.isInteger(lineB) && lineB > 0 ? lineB : lineA);
      const code = sliceLinesFromContent(
        fileContent,
        side,
        startLine,
        endLine,
        sel.toString(),
      );

      setSelectedCode({
        path: fileSummary.path,
        side,
        startLine,
        endLine,
        selectedCode: code,
      });
    },
    [fileContent, fileSummary.path],
  );

  const runExplainSelection = useCallback(
    async (
      range: SelectedCodeRange,
      opts?: { question?: string; approveRemoteTransmission?: boolean },
    ) => {
      if (!onExplainSelection) return;
      setSelectedCode(range);
      setExplainOpen(true);
      setExplainLoading(true);
      setExplainError(null);
      try {
        const res = await onExplainSelection({
          path: range.path,
          side: range.side,
          startLine: range.startLine,
          endLine: range.endLine,
          selectedCode: range.selectedCode,
          question: opts?.question,
          approveRemoteTransmission: opts?.approveRemoteTransmission,
        });
        setExplanation(res);
      } catch (err) {
        setExplainError(err instanceof Error ? err.message : 'Failed to explain selected lines.');
      } finally {
        setExplainLoading(false);
      }
    },
    [onExplainSelection],
  );

  const openExplainForRange = useCallback(
    (range: SelectedCodeRange) => {
      setSelectedCode(range);
      setExplainOpen(true);
      setExplanation(null);
      setExplainError(null);
      if (!isRemoteAiProvider) {
        void runExplainSelection(range);
      }
    },
    [isRemoteAiProvider, runExplainSelection],
  );

  const handleJumpToLocalOrPeerUsage = useCallback(
    (usage: CodeUsageReference) => {
      if (usage.path === fileSummary.path && computed) {
        const rowIdx =
          diffViewMode === 'split'
            ? computed.split.findIndex((r) =>
                usage.side === 'LEFT' ? r.left.line === usage.line : r.right.line === usage.line,
              )
            : computed.unified.findIndex((r) =>
                usage.side === 'LEFT' ? r.oldLine === usage.line : r.newLine === usage.line,
              );
        if (rowIdx !== -1) {
          setExpandedRowIndices((prev) => {
            if (prev.has(rowIdx)) return prev;
            const next = new Set(prev);
            next.add(rowIdx);
            return next;
          });
        }
        window.requestAnimationFrame(() => {
          const el = scrollRef.current?.querySelector(
            `[data-line-key="${usage.side}:${usage.line}"]`,
          );
          centerInDiff(scrollRef.current, el ?? null, 'smooth');
        });
        return;
      }
      onJumpToUsage?.(usage);
    },
    [fileSummary.path, computed, diffViewMode, onJumpToUsage],
  );

  const jumpToChange = (direction: 1 | -1) => {
    if (!computed) return;
    const indices =
      diffViewMode === 'split'
        ? computed.changeRowIndicesSplit
        : computed.changeRowIndicesUnified;
    if (indices.length === 0) {
      notify('No changed blocks in this file.');
      return;
    }
    const nextCursor =
      activeChangeCursor === -1
        ? direction === 1
          ? 0
          : indices.length - 1
        : (activeChangeCursor + direction + indices.length) % indices.length;
    setActiveChangeCursor(nextCursor);
    const targetRowIndex = indices[nextCursor]!;
    rowNavigationRef.current?.(targetRowIndex, 'smooth');
  };

  // Keyboard shortcuts: Alt+Down / Alt+Up for next/prev change, v for viewed
  useEffect(() => {
    if (!keyboardShortcutsEnabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.altKey && e.key === 'ArrowDown') {
        e.preventDefault();
        jumpToChange(1);
      } else if (e.altKey && e.key === 'ArrowUp') {
        e.preventDefault();
        jumpToChange(-1);
      } else if (!e.metaKey && !e.ctrlKey && !e.altKey && e.key === 'v') {
        e.preventDefault();
        onToggleViewed();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const handleCopyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      notify(`Copied ${label}.`, 'success');
    } catch {
      notify('Clipboard access denied by browser.', 'error');
    }
  };

  const handleCopySelectedSnippet = async () => {
    const selection = window.getSelection()?.toString() ?? '';
    if (!selection.trim()) {
      notify('Select code lines first to copy a snippet.');
      return;
    }
    await handleCopyText(selection, 'code selection');
  };

  const openCommentTarget = useCallback(
    (
      side: DiffSide,
      line: number,
      reviewable: boolean,
      lineText: string,
      shiftKey: boolean,
    ) => {
      setComposerTarget((prev) => {
        if (shiftKey && prev && prev.side === side && prev.reviewable && reviewable) {
          return {
            ...prev,
            startLine: Math.min(prev.startLine, line),
            endLine: Math.max(prev.endLine, line),
          };
        }
        return {
          side,
          startLine: line,
          endLine: line,
          reviewable,
          anchorContext: lineText.slice(0, 200),
        };
      });
    },
    [],
  );

  const handleSaveComposer = useCallback(
    async (target: CommentAnchorTarget, trimmedBody: string) => {
      if (target.reviewable) {
        await onCreateInlineDraft({
          path: fileSummary.path,
          side: target.side,
          startLine: target.startLine,
          endLine: target.endLine,
          anchorContext: target.anchorContext,
          body: trimmedBody,
        });
      } else {
        const lineRef = `${fileContent?.permalinkUrl ?? fileSummary.path}#L${target.endLine}`;
        const formatted = `Regarding [\`${fileSummary.path}:${target.endLine}\`](${lineRef}):\n\n${trimmedBody}`;
        await onCreateGeneralDraft(formatted);
      }
      setComposerTarget(null);
    },
    [fileSummary.path, fileContent?.permalinkUrl, onCreateInlineDraft, onCreateGeneralDraft],
  );

  const expandRange = useCallback((startIdx: number, endIdx: number, count?: number) => {
    setExpandedRowIndices((prev) => {
      const next = new Set(prev);
      const limit = count ? Math.min(endIdx, startIdx + count - 1) : endIdx;
      for (let i = startIdx; i <= limit; i += 1) {
        next.add(i);
      }
      return next;
    });
  }, []);

  const isLineCited = useCallback(
    (side: DiffSide, line: number | null): boolean => {
      if (!line || !activeCitation || activeCitation.citation.path !== fileSummary.path) {
        return false;
      }
      return (
        activeCitation.citation.side === side &&
        line >= activeCitation.citation.startLine &&
        line <= activeCitation.citation.endLine
      );
    },
    [activeCitation, fileSummary.path],
  );

  const isLineWaypointed = useCallback(
    (side: DiffSide, line: number | null): boolean => {
      if (!line || !waypointSpotlight || waypointSpotlight.path !== fileSummary.path) {
        return false;
      }
      return (
        waypointSpotlight.side === side &&
        line >= waypointSpotlight.startLine &&
        line <= waypointSpotlight.endLine
      );
    },
    [waypointSpotlight, fileSummary.path],
  );

  const isLineSelectedForComment = useCallback(
    (side: DiffSide, line: number | null): boolean => {
      if (!line || !composerTarget || composerTarget.side !== side) return false;
      return line >= composerTarget.startLine && line <= composerTarget.endLine;
    },
    [composerTarget],
  );

  const hasInlineContent = useCallback(
    (side: DiffSide, line: number | null): boolean =>
      line !== null &&
      (threadsByLine.has(`${side}:${line}`) || draftsByLine.has(`${side}:${line}`)),
    [threadsByLine, draftsByLine],
  );

  const toggleThreadCollapse = useCallback((id: string) => {
    setCollapsedThreads((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const hasSlotAtKeys = useCallback(
    (keys: Array<{ side: DiffSide; line: number }>): boolean => {
      for (const k of keys) {
        const key = `${k.side}:${k.line}`;
        if (threadsByLine.has(key) || draftsByLine.has(key)) return true;
        if (composerTarget && composerTarget.side === k.side && composerTarget.endLine === k.line) {
          return true;
        }
      }
      return false;
    },
    [threadsByLine, draftsByLine, composerTarget],
  );

  const renderInlineSlotContent = useCallback(
    (keys: Array<{ side: DiffSide; line: number }>) => {
      const slotThreads: ReviewThread[] = [];
      const slotDrafts: DraftComment[] = [];
      let showComposerHere = false;

      for (const k of keys) {
        const key = `${k.side}:${k.line}`;
        const tList = threadsByLine.get(key);
        if (tList) slotThreads.push(...tList);
        const dList = draftsByLine.get(key);
        if (dList) slotDrafts.push(...dList);
        if (composerTarget && composerTarget.side === k.side && composerTarget.endLine === k.line) {
          showComposerHere = true;
        }
      }

      if (slotThreads.length === 0 && slotDrafts.length === 0 && !showComposerHere) {
        return null;
      }

      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {slotThreads.map((thread) => {
            const isCollapsed = collapsedThreads.has(thread.id);
            return (
              <div key={thread.id} className="inline-thread-card">
                <div className="inline-thread-header">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span style={{ fontWeight: 600 }}>
                      {thread.comments[0]?.author ?? 'Reviewer'}
                    </span>
                    <span className="pill pill-neutral mono" style={{ fontSize: 10.5 }}>
                      {thread.side} L{thread.startLine && thread.startLine !== thread.line ? `${thread.startLine}-${thread.line}` : thread.line ?? thread.originalLine}
                    </span>
                    {thread.isResolved && <span className="pill pill-open">Resolved</span>}
                    {thread.isOutdated && <span className="pill pill-draft">Outdated</span>}
                  </div>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => toggleThreadCollapse(thread.id)}
                  >
                    {isCollapsed ? `Show (${thread.comments.length})` : 'Collapse'}
                  </button>
                </div>
                {!isCollapsed &&
                  thread.comments.map((comment) => (
                    <div key={comment.id} className="inline-thread-comment">
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          fontSize: 11.5,
                          color: 'var(--text-muted)',
                          marginBottom: 4,
                        }}
                      >
                        <strong style={{ color: 'var(--text-primary)' }}>{comment.author}</strong>
                        <span>{new Date(comment.createdAt).toLocaleString()}</span>
                      </div>
                      <MarkdownView content={comment.body} />
                    </div>
                  ))}
              </div>
            );
          })}

          {slotDrafts.map((draft) => (
            <InlineDraftCard
              key={draft.id}
              draft={draft}
              onUpdateDraft={onUpdateDraft}
              onDeleteDraft={onDeleteDraft}
            />
          ))}

          {showComposerHere && composerTarget && (
            <InlineComposerCard
              target={composerTarget}
              filePath={fileSummary.path}
              fileContent={fileContent}
              onSave={handleSaveComposer}
              onCancel={() => setComposerTarget(null)}
              onExplainSelection={onExplainSelection ? openExplainForRange : undefined}
              onAskInChat={onAskInChat}
            />
          )}
        </div>
      );
    },
    [
      threadsByLine,
      draftsByLine,
      composerTarget,
      collapsedThreads,
      toggleThreadCollapse,
      onUpdateDraft,
      onDeleteDraft,
      fileSummary.path,
      fileContent,
      handleSaveComposer,
      onExplainSelection,
      openExplainForRange,
      onAskInChat,
    ],
  );

  const splitBlocks = useMemo((): TableBlock<SplitDiffRow>[] => {
    if (!computed) return [];
    const displayBlocks = buildDisplayBlocks(
      computed.split,
      fileScopeMode,
      (row) => {
        if (row.isChanged) return true;
        if (row.left.line && (threadsByLine.has(`LEFT:${row.left.line}`) || draftsByLine.has(`LEFT:${row.left.line}`))) return true;
        if (row.right.line && (threadsByLine.has(`RIGHT:${row.right.line}`) || draftsByLine.has(`RIGHT:${row.right.line}`))) return true;
        if (isLineCited('LEFT', row.left.line) || isLineCited('RIGHT', row.right.line)) return true;
        if (isLineWaypointed('LEFT', row.left.line) || isLineWaypointed('RIGHT', row.right.line)) return true;
        return false;
      },
      expandedRowIndices,
    );
    const out: TableBlock<SplitDiffRow>[] = [];
    for (const block of displayBlocks) {
      out.push(block);
      if (block.type === 'row') {
        const keys: Array<{ side: DiffSide; line: number }> = [];
        if (block.row.left.line !== null) keys.push({ side: 'LEFT', line: block.row.left.line });
        if (block.row.right.line !== null) keys.push({ side: 'RIGHT', line: block.row.right.line });
        if (keys.length > 0 && hasSlotAtKeys(keys)) {
          out.push({
            type: 'slot',
            id: `slot-split-${block.row.index}`,
            anchorRowIndex: block.row.index,
            keys,
          });
        }
      }
    }
    return out;
  }, [computed, fileScopeMode, threadsByLine, draftsByLine, expandedRowIndices, isLineCited, isLineWaypointed, hasSlotAtKeys]);

  const unifiedBlocks = useMemo((): TableBlock<UnifiedDiffRow>[] => {
    if (!computed) return [];
    const displayBlocks = buildDisplayBlocks(
      computed.unified,
      fileScopeMode,
      (row) => {
        if (row.kind !== 'context') return true;
        if (row.oldLine && (threadsByLine.has(`LEFT:${row.oldLine}`) || draftsByLine.has(`LEFT:${row.oldLine}`))) return true;
        if (row.newLine && (threadsByLine.has(`RIGHT:${row.newLine}`) || draftsByLine.has(`RIGHT:${row.newLine}`))) return true;
        if (isLineCited('LEFT', row.oldLine) || isLineCited('RIGHT', row.newLine)) return true;
        if (isLineWaypointed('LEFT', row.oldLine) || isLineWaypointed('RIGHT', row.newLine)) return true;
        return false;
      },
      expandedRowIndices,
    );
    const out: TableBlock<UnifiedDiffRow>[] = [];
    for (const block of displayBlocks) {
      out.push(block);
      if (block.type === 'row') {
        const row = block.row;
        const keys: Array<{ side: DiffSide; line: number }> = [];
        if (row.oldLine !== null && row.kind === 'removed') {
          keys.push({ side: 'LEFT', line: row.oldLine });
        } else {
          if (row.oldLine !== null) keys.push({ side: 'LEFT', line: row.oldLine });
          if (row.newLine !== null) keys.push({ side: 'RIGHT', line: row.newLine });
        }
        if (keys.length > 0 && hasSlotAtKeys(keys)) {
          out.push({
            type: 'slot',
            id: `slot-uni-${row.index}`,
            anchorRowIndex: row.index,
            keys,
          });
        }
      }
    }
    return out;
  }, [computed, fileScopeMode, threadsByLine, draftsByLine, expandedRowIndices, isLineCited, isLineWaypointed, hasSlotAtKeys]);

  const nonTextReason = useMemo(() => {
    if (!fileContent || patchFallback) return null;
    const kinds = [fileContent.baseKind, fileContent.headKind];
    if (kinds.includes('binary')) {
      return {
        title: 'Binary file',
        detail: fileContent.headNote ?? fileContent.baseNote ?? 'Binary files cannot be rendered as a text diff.',
      };
    }
    if (kinds.includes('lfs')) {
      return {
        title: 'Git LFS pointer',
        detail: fileContent.headNote ?? fileContent.baseNote ?? 'Content is managed by Git LFS.',
      };
    }
    if (kinds.includes('submodule')) {
      return {
        title: 'Git submodule update',
        detail: fileContent.headNote ?? fileContent.baseNote ?? 'Submodule commit pointer changed.',
      };
    }
    if (kinds.includes('oversized')) {
      return {
        title: 'File exceeds safe rendering limit',
        detail: fileContent.headNote ?? fileContent.baseNote ?? 'This file is too large to safely render in full.',
      };
    }
    if (kinds.includes('inaccessible')) {
      return {
        title: 'File content inaccessible',
        detail: fileContent.headNote ?? fileContent.baseNote ?? 'GitHub did not allow reading this file.',
      };
    }
    return null;
  }, [fileContent, patchFallback]);

  const activeBlockCount = diffViewMode === 'split' ? splitBlocks.length : unifiedBlocks.length;
  const virtualizeDiff = Boolean(computed && activeBlockCount > 200);

  useEffect(() => {
    if (virtualizeDiff) {
      setPaddingRows(0);
      return;
    }
    const scroll = scrollRef.current;
    const body = contentBodyRef.current;
    if (!scroll || !body) {
      setPaddingRows(0);
      return;
    }

    const measure = () => {
      const lineHeight = Math.round(codeFontSize * 1.56);
      setPaddingRows(Math.max(0, Math.floor((scroll.clientHeight - body.offsetHeight) / lineHeight)));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(scroll);
    observer.observe(body);
    return () => observer.disconnect();
  }, [virtualizeDiff, codeFontSize, computed, diffViewMode, error, isLoading, nonTextReason, splitBlocks, unifiedBlocks, composerTarget, collapsedThreads]);

  const lastLines = useMemo(
    () =>
      computed
        ? { left: computed.lastLeftLine, right: computed.lastRightLine }
        : { left: 0, right: 0 },
    [computed],
  );
  const fillBackground =
    fileSummary.status === 'added' || fileSummary.status === 'removed'
      ? diffViewMode === 'inline'
        ? `var(--diff-${fileSummary.status === 'added' ? 'add' : 'del'}-bg)`
        : `linear-gradient(to right, var(--diff-${fileSummary.status === 'added' ? 'empty' : 'del'}-bg) ${90 + Math.max(100, Math.round((Math.max(240, scrollWidth - 188) * splitLeftPct) / 100)) + 4}px, var(--diff-${fileSummary.status === 'added' ? 'add' : 'empty'}-bg) 0)`
      : undefined;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      {/* Active citation return banner */}
      {activeCitation && activeCitation.citation.path === fileSummary.path && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            padding: '6px 14px',
            background: 'var(--diff-cite-bg)',
            borderBottom: '1px solid var(--diff-cite-border)',
            fontSize: 12.5,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <strong>{activeCitation.citation.outsidePr ? 'Workspace file citation:' : 'Recap citation:'}</strong>
            <span className="mono">
              {activeCitation.citation.path}:{activeCitation.citation.startLine}
              {activeCitation.citation.endLine > activeCitation.citation.startLine
                ? `-${activeCitation.citation.endLine}`
                : ''}{' '}
              ({activeCitation.citation.side})
            </span>
          </div>
          {onBackToRecap && (
            <button type="button" className="btn btn-sm" onClick={onBackToRecap}>
              <ArrowLeft size={13} /> {activeCitation.returnLabel ?? 'Back to Recap'}
            </button>
          )}
        </div>
      )}

      {/* Sticky file review toolbar */}
      <div className="diff-toolbar">
        <div className="diff-toolbar-left">
          <button
            type="button"
            className="btn btn-sm"
            onClick={onToggleViewed}
            title="Toggle viewed state (shortcut: v)"
            aria-pressed={fileSummary.viewed}
          >
            {fileSummary.viewed ? (
              <CheckSquare size={14} style={{ color: 'var(--accent)' }} />
            ) : (
              <Square size={14} />
            )}
            Viewed
          </button>

          <span className="diff-file-path" title={fileSummary.path}>
            {fileSummary.previousPath && fileSummary.previousPath !== fileSummary.path
              ? `${fileSummary.previousPath} → ${fileSummary.path}`
              : fileSummary.path}
          </span>

          <span className="add-stat" style={{ fontSize: 12 }}>
            +{fileSummary.additions}
          </span>
          <span className="del-stat" style={{ fontSize: 12 }}>
            -{fileSummary.deletions}
          </span>

          {fileContent?.lineEnding && fileContent.lineEnding !== 'LF' && fileContent.lineEnding !== 'NONE' && (
            <span className="pill pill-neutral" style={{ fontSize: 11 }}>
              {fileContent.lineEnding}
            </span>
          )}

          <button
            type="button"
            className="icon-btn"
            title="Copy file path"
            aria-label="Copy file path"
            onClick={() => void handleCopyText(fileSummary.path, 'file path')}
          >
            <Copy size={13} />
          </button>

          {fileContent?.permalinkUrl && (
            <>
              <button
                type="button"
                className="icon-btn"
                title="Copy GitHub permalink"
                aria-label="Copy GitHub permalink"
                onClick={() => void handleCopyText(fileContent.permalinkUrl, 'permalink')}
              >
                <Link2 size={13} />
              </button>
              <a
                href={fileContent.permalinkUrl}
                target="_blank"
                rel="noreferrer"
                className="icon-btn"
                title="Open file on GitHub"
                aria-label="Open file on GitHub"
              >
                <ExternalLink size={13} />
              </a>
            </>
          )}
        </div>

        <div className="diff-toolbar-right">
          {recapMatchCount > 0 && onJumpToRecapForFile && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => onJumpToRecapForFile(fileSummary.path)}
              title="View how this file is explained in the AI Recap"
            >
              <Sparkles size={12} style={{ color: 'var(--accent)' }} /> In Recap ({recapMatchCount}) ↗
            </button>
          )}

          {selectedCode && onExplainSelection && (
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => openExplainForRange(selectedCode)}
              title="Explain selected lines and find code usages"
            >
              <Sparkles size={12} /> Explain L{selectedCode.startLine}
              {selectedCode.endLine !== selectedCode.startLine ? `–${selectedCode.endLine}` : ''}
            </button>
          )}

          {onChangeCodeFontSize && (
            <div className="diff-font-control" role="group" aria-label="Code font size">
              <button
                type="button"
                onClick={() => stepCodeFontSize(-1)}
                disabled={codeFontSize <= 11}
                title="Decrease code font size"
                aria-label="Decrease code font size"
              >
                A-
              </button>
              <span
                className="diff-font-value"
                title="Current code font size (click to reset to 12.5px)"
                onClick={() => onChangeCodeFontSize(12.5)}
                style={{ cursor: 'pointer' }}
              >
                {codeFontSize}px
              </span>
              <button
                type="button"
                onClick={() => stepCodeFontSize(1)}
                disabled={codeFontSize >= 20}
                title="Increase code font size"
                aria-label="Increase code font size"
              >
                A+
              </button>
            </div>
          )}

          <button
            type="button"
            className="icon-btn"
            onClick={() => void handleCopySelectedSnippet()}
            title="Copy highlighted code snippet"
            aria-label="Copy highlighted code snippet"
          >
            <Copy size={13} />
          </button>

          <div style={{ display: 'inline-flex', gap: 1 }}>
            <button
              type="button"
              className="icon-btn"
              title="Previous change (Alt+Up)"
              aria-label="Previous change"
              onClick={() => jumpToChange(-1)}
            >
              <ArrowUp size={13} />
            </button>
            <button
              type="button"
              className="icon-btn"
              title="Next change (Alt+Down)"
              aria-label="Next change"
              onClick={() => jumpToChange(1)}
            >
              <ArrowDown size={13} />
            </button>
          </div>

          <div className="segmented" role="group" aria-label="File context scope">
            <button
              type="button"
              className={fileScopeMode === 'changes' ? 'active' : ''}
              onClick={() => onChangeFileScopeMode('changes')}
              title="Show changes with expandable surrounding context"
            >
              Changes
            </button>
            <button
              type="button"
              className={fileScopeMode === 'full' ? 'active' : ''}
              onClick={() => onChangeFileScopeMode('full')}
              title="Show the entire file starting at the first change"
            >
              <FileText size={12} /> Full file
            </button>
          </div>

          <div className="segmented" role="group" aria-label="Diff layout mode">
            <button
              type="button"
              className={diffViewMode === 'split' ? 'active' : ''}
              onClick={() => onChangeDiffViewMode('split')}
              title="Side-by-side diff (drag center divider to resize)"
            >
              <Columns2 size={12} /> Split
            </button>
            <button
              type="button"
              className={diffViewMode === 'inline' ? 'active' : ''}
              onClick={() => onChangeDiffViewMode('inline')}
              title="Inline unified diff"
            >
              <Rows3 size={12} /> Inline
            </button>
          </div>
        </div>
      </div>

      {/* Patch-only fallback banner when full file content wasn't available from GitHub */}
      {computed?.patchOnly && (
        <div
          className="banner banner-info"
          style={{ borderRadius: 0, borderLeft: 'none', borderRight: 'none' }}
        >
          <span>
            Showing unified patch hunks only — full file content was unavailable at one or both
            revisions. Link the local repository in Settings for instant full-file diffs.
          </span>
        </div>
      )}

      {/* Truncated patch disclosure banner */}
      {fileSummary.isTruncatedPatch && (
        <div
          className="banner banner-warning"
          style={{ borderRadius: 0, borderLeft: 'none', borderRight: 'none' }}
        >
          <span>
            GitHub omitted or truncated the patch for this file. Full base and head contents are
            loaded below for complete inspection; inline comment anchors are limited to lines
            accepted by GitHub.
          </span>
        </div>
      )}

      {/* Body */}
      <div
        className="diff-scroll"
        ref={scrollRef}
        style={
          {
            '--diff-font-size': `${codeFontSize}px`,
            '--diff-line-height': `${Math.round(codeFontSize * 1.56)}px`,
            '--diff-ln-font-size': `${Math.max(10, codeFontSize - 1)}px`,
            background: fillBackground,
          } as React.CSSProperties
        }
        onMouseUp={(e) => captureCodeSelection(e.target)}
        onKeyUp={(e) => {
          if (e.shiftKey) captureCodeSelection(e.target);
        }}
      >
        {isLoading ? (
          <div style={{ padding: 36, textAlign: 'center' }} className="muted">
            Loading full file content at merge-base and head revisions...
          </div>
        ) : error ? (
          <div style={{ padding: 24 }}>
            <div className="banner banner-danger">
              <span>Failed to load file content: {error.message}</span>
            </div>
          </div>
        ) : nonTextReason ? (
          <div style={{ padding: 32, maxWidth: 560, margin: '0 auto' }}>
            <div className="card">
              <div className="card-title">
                <AlertTriangle size={16} />
                {nonTextReason.title}
              </div>
              <p className="muted" style={{ margin: 0 }}>
                {nonTextReason.detail}
              </p>
            </div>
          </div>
        ) : diffComputing ? (
          <div style={{ padding: 36, textAlign: 'center' }} className="muted">
            Preparing diff…
          </div>
        ) : diffComputeError ? (
          <div className="banner banner-danger" style={{ margin: 16 }}>
            <span>Failed to prepare diff: {diffComputeError}</span>
          </div>
        ) : !computed || computed.totalLines === 0 ? (
          <div style={{ padding: 32, textAlign: 'center' }} className="muted">
            Empty file ({fileSummary.status}).
          </div>
        ) : diffViewMode === 'split' ? (
          <SplitDiffTable
            scrollRef={scrollRef}
            navigationRef={rowNavigationRef}
            virtualize={virtualizeDiff}
            estimatedRowHeight={Math.round(codeFontSize * 1.56)}
            tableRef={splitTableRef}
            contentBodyRef={contentBodyRef}
            paddingRows={virtualizeDiff ? 0 : paddingRows}
            lastLines={lastLines}
            fileStatus={fileSummary.status}
            containerWidth={scrollWidth}
            splitLeftPct={splitLeftPct}
            isResizingSplit={isResizingSplit}
            onStartSplitResize={handleStartSplitResize}
            onResetSplit={handleResetSplit}
            blocks={splitBlocks}
            languageHint={fileContent?.languageHint ?? 'plaintext'}
            selectSide={selectSide}
            onSelectSide={setSelectSide}
            isLineCited={isLineCited}
            isLineWaypointed={isLineWaypointed}
            isLineSelected={isLineSelectedForComment}
            hasInlineContent={hasInlineContent}
            onClickComment={openCommentTarget}
            onExpandRange={expandRange}
            renderSlot={renderInlineSlotContent}
          />
        ) : (
          <UnifiedDiffTable
            scrollRef={scrollRef}
            navigationRef={rowNavigationRef}
            virtualize={virtualizeDiff}
            estimatedRowHeight={Math.round(codeFontSize * 1.56)}
            contentBodyRef={contentBodyRef}
            paddingRows={virtualizeDiff ? 0 : paddingRows}
            lastLines={lastLines}
            fileStatus={fileSummary.status}
            blocks={unifiedBlocks}
            languageHint={fileContent?.languageHint ?? 'plaintext'}
            isLineCited={isLineCited}
            isLineWaypointed={isLineWaypointed}
            isLineSelected={isLineSelectedForComment}
            hasInlineContent={hasInlineContent}
            onClickComment={openCommentTarget}
            onExpandRange={expandRange}
            renderSlot={renderInlineSlotContent}
          />
        )}

        {/* Floating selection bar when lines are highlighted */}
        {selectedCode && !explainOpen && (onExplainSelection || onAskInChat) && (
          <div className="diff-selection-bar" role="toolbar" aria-label="Selected code actions">
            <span className="pill pill-neutral mono" style={{ fontSize: 11 }}>
              {selectedCode.side} L{selectedCode.startLine}
              {selectedCode.endLine !== selectedCode.startLine ? `–${selectedCode.endLine}` : ''}
            </span>
            {onExplainSelection && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => openExplainForRange(selectedCode)}
              >
                <Sparkles size={12} /> Explain &amp; Usage
              </button>
            )}
            {onAskInChat && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => onAskInChat(selectedCode)}
              >
                <Bot size={12} /> Ask in Chat
              </button>
            )}
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void handleCopyText(selectedCode.selectedCode, 'code selection')}
            >
              <Copy size={12} /> Copy
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={() => setSelectedCode(null)}
              aria-label="Dismiss selection bar"
            >
              <X size={13} />
            </button>
          </div>
        )}
      </div>

      {/* Docked Explanation & Usage drawer */}
      {explainOpen && selectedCode && onExplainSelection && (
        <CodeExplainDrawer
          selection={selectedCode}
          explanation={explanation}
          isLoading={explainLoading}
          error={explainError}
          isRemoteProvider={isRemoteAiProvider}
          onRunExplain={(opts) => void runExplainSelection(selectedCode, opts)}
          onJumpToUsage={handleJumpToLocalOrPeerUsage}
          onDraftFromExplanation={(summaryText) => {
            const reviewableSet =
              selectedCode.side === 'LEFT'
                ? fileContent?.reviewableLines.left ?? []
                : fileContent?.reviewableLines.right ?? [];
            const reviewable = reviewableSet.includes(selectedCode.endLine);
            setComposerTarget({
              side: selectedCode.side,
              startLine: selectedCode.startLine,
              endLine: selectedCode.endLine,
              reviewable,
              anchorContext: selectedCode.selectedCode.slice(0, 200),
              initialBody: summaryText,
            });
            setExplainOpen(false);
          }}
          onClose={() => setExplainOpen(false)}
        />
      )}
    </div>
  );
});

const InlineDraftCard = memo(function InlineDraftCard({
  draft,
  onUpdateDraft,
  onDeleteDraft,
}: {
  draft: DraftComment;
  onUpdateDraft: (draftId: string, body: string) => Promise<void>;
  onDeleteDraft: (draftId: string) => Promise<void>;
}) {
  const [isEditing, setIsEditing] = useState(false);
  const [editBody, setEditBody] = useState(draft.body);

  return (
    <div className="inline-thread-card inline-draft-card">
      <div className="inline-thread-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span className="pill" style={{ background: 'var(--accent)', color: 'var(--text-inverse)' }}>
            Local Draft
          </span>
          <span className="mono muted" style={{ fontSize: 11.5 }}>
            {draft.side} L
            {draft.startLine && draft.endLine && draft.startLine !== draft.endLine
              ? `${draft.startLine}-${draft.endLine}`
              : draft.endLine}
          </span>
        </div>
        <div style={{ display: 'flex', gap: 4 }}>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              setEditBody(draft.body);
              setIsEditing(true);
            }}
          >
            <Pencil size={12} /> Edit
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => void onDeleteDraft(draft.id)}
          >
            <Trash2 size={12} /> Delete
          </button>
        </div>
      </div>
      <div className="inline-thread-comment">
        {isEditing ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <textarea
              className="textarea"
              value={editBody}
              onChange={(e) => setEditBody(e.target.value)}
              autoFocus
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setIsEditing(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={!editBody.trim()}
                onClick={async () => {
                  await onUpdateDraft(draft.id, editBody.trim());
                  setIsEditing(false);
                }}
              >
                Save draft
              </button>
            </div>
          </div>
        ) : (
          <MarkdownView content={draft.body} />
        )}
      </div>
    </div>
  );
});

const InlineComposerCard = memo(function InlineComposerCard({
  target,
  filePath,
  fileContent,
  onSave,
  onCancel,
  onExplainSelection,
  onAskInChat,
}: {
  target: CommentAnchorTarget;
  filePath: string;
  fileContent: FileContentPayload | undefined;
  onSave: (target: CommentAnchorTarget, trimmedBody: string) => Promise<void>;
  onCancel: () => void;
  onExplainSelection?: (range: SelectedCodeRange) => void;
  onAskInChat?: (range: SelectedCodeRange) => void;
}) {
  const [body, setBody] = useState(target.initialBody ?? '');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    setBody(target.initialBody ?? '');
  }, [target.side, target.endLine, target.initialBody]);

  const handleSubmit = async () => {
    const trimmed = body.trim();
    if (!trimmed || submitting) return;
    setSubmitting(true);
    try {
      await onSave(target, trimmed);
      setBody('');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="inline-thread-card inline-draft-card">
      <div className="inline-thread-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <strong>
            {target.reviewable ? 'New inline draft comment' : 'General PR comment (with permalink)'}
          </strong>
          <span className="pill pill-neutral mono" style={{ fontSize: 11 }}>
            {target.side} L
            {target.startLine !== target.endLine
              ? `${target.startLine}-${target.endLine}`
              : target.endLine}
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {onExplainSelection && (
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => {
                const code = sliceLinesFromContent(
                  fileContent,
                  target.side,
                  target.startLine,
                  target.endLine,
                  target.anchorContext,
                );
                onExplainSelection({
                  path: filePath,
                  side: target.side,
                  startLine: target.startLine,
                  endLine: target.endLine,
                  selectedCode: code,
                });
              }}
            >
              <Sparkles size={12} /> Explain lines
            </button>
          )}
          {onAskInChat && (
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => {
                const code = sliceLinesFromContent(
                  fileContent,
                  target.side,
                  target.startLine,
                  target.endLine,
                  target.anchorContext,
                );
                onAskInChat({
                  path: filePath,
                  side: target.side,
                  startLine: target.startLine,
                  endLine: target.endLine,
                  selectedCode: code,
                });
              }}
            >
              <Bot size={12} /> Ask in Chat
            </button>
          )}
          {target.reviewable && (
            <span className="muted" style={{ fontSize: 11 }}>
              Tip: Shift-click another line for a range
            </span>
          )}
        </div>
      </div>
      <div className="inline-thread-comment" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {!target.reviewable && (
          <div className="banner banner-warning" style={{ padding: '7px 10px' }}>
            <span>
              Line {target.endLine} is outside GitHub&apos;s diff hunks, so GitHub does not
              accept an inline review comment here. Saving will add a general review comment
              referencing this line&apos;s permalink instead.
            </span>
          </div>
        )}
        <textarea
          className="textarea"
          placeholder="Write your review comment (Markdown supported). Saved locally until you explicitly publish..."
          value={body}
          onChange={(e) => setBody(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
              e.preventDefault();
              void handleSubmit();
            } else if (e.key === 'Escape') {
              onCancel();
            }
          }}
          autoFocus
        />
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span className="muted" style={{ fontSize: 11.5 }}>
            Saved locally to SQLite · never auto-published · <span className="kbd">⌘/Ctrl+Enter</span>
          </span>
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              type="button"
              className="btn btn-sm"
              onClick={onCancel}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={submitting || !body.trim()}
              onClick={() => void handleSubmit()}
            >
              <Check size={13} />
              {target.reviewable ? 'Add draft comment' : 'Add general draft'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
});

const SplitDiffTable = memo(function SplitDiffTable({
  scrollRef,
  navigationRef,
  virtualize,
  estimatedRowHeight,
  tableRef,
  contentBodyRef,
  paddingRows,
  lastLines,
  fileStatus,
  containerWidth,
  splitLeftPct,
  isResizingSplit,
  onStartSplitResize,
  onResetSplit,
  blocks,
  languageHint,
  selectSide,
  onSelectSide,
  isLineCited,
  isLineWaypointed,
  isLineSelected,
  hasInlineContent,
  onClickComment,
  onExpandRange,
  renderSlot,
}: {
  scrollRef: React.RefObject<HTMLDivElement>;
  navigationRef: RowNavigationRef;
  virtualize: boolean;
  estimatedRowHeight: number;
  tableRef: React.RefObject<HTMLTableElement>;
  contentBodyRef: React.RefObject<HTMLTableSectionElement>;
  paddingRows: number;
  lastLines: { left: number; right: number };
  fileStatus: PullRequestFileSummary['status'];
  containerWidth: number;
  splitLeftPct: number;
  isResizingSplit: boolean;
  onStartSplitResize: (e: React.PointerEvent<HTMLTableCellElement>) => void;
  onResetSplit: () => void;
  blocks: TableBlock<SplitDiffRow>[];
  languageHint: string;
  selectSide: DiffSide | null;
  onSelectSide: (side: DiffSide) => void;
  isLineCited: (side: DiffSide, line: number | null) => boolean;
  isLineWaypointed: (side: DiffSide, line: number | null) => boolean;
  isLineSelected: (side: DiffSide, line: number | null) => boolean;
  hasInlineContent: (side: DiffSide, line: number | null) => boolean;
  onClickComment: (
    side: DiffSide,
    line: number,
    reviewable: boolean,
    text: string,
    shiftKey: boolean,
  ) => void;
  onExpandRange: (startIdx: number, endIdx: number, count?: number) => void;
  renderSlot: (keys: Array<{ side: DiffSide; line: number }>) => React.ReactNode;
}) {
  const virtualizer = useDiffVirtualizer(blocks, scrollRef, virtualize, estimatedRowHeight, navigationRef);
  const virtualItems = virtualize ? virtualizer.getVirtualItems() : null;
  const startPadding = virtualItems?.[0]?.start ?? 0;
  const endPadding = virtualItems
    ? Math.max(0, virtualizer.getTotalSize() - (virtualItems.at(-1)?.end ?? 0))
    : 0;
  const measureRef = virtualize ? virtualizer.measureElement : undefined;

  const fixedTotal = 188; // left gutters (24+48+18=90) + handle (8) + right gutters (90)
  const measuredWidth = containerWidth > 0 ? containerWidth : 1000;
  const availableCodeWidth = Math.max(240, measuredWidth - fixedTotal);
  const leftCodePx = Math.max(100, Math.round((availableCodeWidth * splitLeftPct) / 100));
  const rightCodePx = Math.max(100, availableCodeWidth - leftCodePx);

  return (
    <table
      ref={tableRef}
      className="diff-table"
      data-select-side={selectSide ?? undefined}
      data-resizing-split={isResizingSplit ? 'true' : undefined}
      data-split-left-pct={splitLeftPct}
    >
      <colgroup>
        <col style={{ width: '24px' }} />
        <col style={{ width: '48px' }} />
        <col style={{ width: '18px' }} />
        <col style={{ width: `${leftCodePx}px` }} />
        <col style={{ width: '8px' }} />
        <col style={{ width: '24px' }} />
        <col style={{ width: '48px' }} />
        <col style={{ width: '18px' }} />
        <col style={{ width: `${rightCodePx}px` }} />
      </colgroup>
      <tbody ref={contentBodyRef}>
        {startPadding > 0 && (
          <tr aria-hidden="true"><td colSpan={9} style={{ height: startPadding, padding: 0, border: 0 }} /></tr>
        )}
        {(virtualItems ? virtualItems.map((item) => item.index) : blocks.map((_, index) => index)).map((blockIndex) => {
          const block = blocks[blockIndex]!;
          if (block.type === 'collapsed') {
            return (
              <tr key={block.id} data-index={blockIndex} ref={measureRef} className="diff-hunk-row">
                <td colSpan={9}>
                  <div className="diff-expander-bar">
                    <UnfoldVertical size={13} />
                    <span>{block.hiddenCount} unchanged lines hidden</span>
                    <button
                      type="button"
                      className="diff-expander-btn"
                      onClick={() => onExpandRange(block.startIdx, block.endIdx, 20)}
                    >
                      Show 20 lines
                    </button>
                    <button
                      type="button"
                      className="diff-expander-btn"
                      onClick={() => onExpandRange(block.startIdx, block.endIdx)}
                    >
                      Expand all ({block.hiddenCount})
                    </button>
                  </div>
                </td>
              </tr>
            );
          }

          if (block.type === 'slot') {
            const slot = renderSlot(block.keys);
            if (!slot) return null;
            return (
              <tr key={block.id} data-index={blockIndex} ref={measureRef} className="diff-inline-slot">
                <td colSpan={9}>{slot}</td>
              </tr>
            );
          }

          const row = block.row;
          const cited =
            isLineCited('LEFT', row.left.line) || isLineCited('RIGHT', row.right.line);
          const waypointed =
            isLineWaypointed('LEFT', row.left.line) || isLineWaypointed('RIGHT', row.right.line);
          const selected =
            isLineSelected('LEFT', row.left.line) || isLineSelected('RIGHT', row.right.line);

          const rowClass = `${cited ? 'diff-row-cited' : ''} ${waypointed ? 'diff-row-waypoint' : ''} ${selected ? 'diff-row-selected' : ''}`;

          return (
            <tr
              key={`split-${row.index}`}
              data-index={blockIndex}
              ref={measureRef}
              className={rowClass}
              data-row-index={row.index}
            >
              {/* LEFT side */}
              <td
                className={`diff-action-cell ${row.left.kind === 'removed' ? 'diff-gutter-removed' : row.left.kind === 'empty' ? 'diff-cell-empty' : ''}`}
                data-line-key={row.left.line ? `LEFT:${row.left.line}` : undefined}
              >
                {row.left.line !== null && (
                  <button
                    type="button"
                    className={`diff-add-comment-btn ${row.left.reviewable ? '' : 'non-reviewable'} ${hasInlineContent('LEFT', row.left.line) ? 'has-comments' : ''}`}
                    title={
                      row.left.reviewable
                        ? `Comment on old line ${row.left.line} (Shift-click to select range)`
                        : `Reference old line ${row.left.line} in general comment`
                    }
                    aria-label={`Comment on left line ${row.left.line}`}
                    onClick={(e) =>
                      onClickComment(
                        'LEFT',
                        row.left.line!,
                        row.left.reviewable,
                        row.left.text,
                        e.shiftKey,
                      )
                    }
                  >
                    {row.left.reviewable ? '+' : <MessageSquarePlus size={11} />}
                  </button>
                )}
              </td>
              <td
                className={`diff-ln ${row.left.kind === 'removed' ? 'diff-gutter-removed' : row.left.kind === 'empty' ? 'diff-cell-empty' : ''}`}
                onClick={(e) => {
                  if (row.left.line !== null) {
                    onClickComment(
                      'LEFT',
                      row.left.line,
                      row.left.reviewable,
                      row.left.text,
                      e.shiftKey,
                    );
                  }
                }}
              >
                {row.left.line ?? ''}
              </td>
              <td
                className={`diff-marker ${row.left.kind === 'removed' ? 'diff-marker-removed' : row.left.kind === 'empty' ? 'diff-cell-empty' : ''}`}
              >
                {row.left.kind === 'removed' ? '-' : ''}
              </td>
              <td
                className={`diff-code diff-code-left ${row.left.kind === 'removed' ? 'diff-cell-removed' : row.left.kind === 'empty' ? 'diff-cell-empty' : ''}`}
                data-code-side={row.left.line !== null ? 'LEFT' : undefined}
                data-code-line={row.left.line ?? undefined}
                onMouseDown={() => onSelectSide('LEFT')}
              >
                <CodeLineContent
                  text={row.left.text}
                  segments={row.left.segments}
                  wordClass="diff-word-del"
                  languageHint={languageHint}
                />
              </td>

              {/* Draggable split divider */}
              <td
                className="diff-split-handle"
                role="separator"
                aria-orientation="vertical"
                aria-label="Resize split diff panes"
                title="Drag to resize left/right panes (double-click to reset 50/50)"
                onPointerDown={onStartSplitResize}
                onMouseDown={(e) => {
                  if (typeof window !== 'undefined' && 'PointerEvent' in window) return;
                  onStartSplitResize(e as unknown as React.PointerEvent<HTMLTableCellElement>);
                }}
                onDoubleClick={onResetSplit}
              />

              {/* RIGHT side */}
              <td
                className={`diff-action-cell ${row.right.kind === 'added' ? 'diff-gutter-added' : row.right.kind === 'empty' ? 'diff-cell-empty' : ''}`}
                data-line-key={row.right.line ? `RIGHT:${row.right.line}` : undefined}
              >
                {row.right.line !== null && (
                  <button
                    type="button"
                    className={`diff-add-comment-btn ${row.right.reviewable ? '' : 'non-reviewable'} ${hasInlineContent('RIGHT', row.right.line) ? 'has-comments' : ''}`}
                    title={
                      row.right.reviewable
                        ? `Comment on new line ${row.right.line} (Shift-click to select range)`
                        : `Reference new line ${row.right.line} in general comment`
                    }
                    aria-label={`Comment on right line ${row.right.line}`}
                    onClick={(e) =>
                      onClickComment(
                        'RIGHT',
                        row.right.line!,
                        row.right.reviewable,
                        row.right.text,
                        e.shiftKey,
                      )
                    }
                  >
                    {row.right.reviewable ? '+' : <MessageSquarePlus size={11} />}
                  </button>
                )}
              </td>
              <td
                className={`diff-ln ${row.right.kind === 'added' ? 'diff-gutter-added' : row.right.kind === 'empty' ? 'diff-cell-empty' : ''}`}
                onClick={(e) => {
                  if (row.right.line !== null) {
                    onClickComment(
                      'RIGHT',
                      row.right.line,
                      row.right.reviewable,
                      row.right.text,
                      e.shiftKey,
                    );
                  }
                }}
              >
                {row.right.line ?? ''}
              </td>
              <td
                className={`diff-marker ${row.right.kind === 'added' ? 'diff-marker-added' : row.right.kind === 'empty' ? 'diff-cell-empty' : ''}`}
              >
                {row.right.kind === 'added' ? '+' : ''}
              </td>
              <td
                className={`diff-code diff-code-right ${row.right.kind === 'added' ? 'diff-cell-added' : row.right.kind === 'empty' ? 'diff-cell-empty' : ''}`}
                data-code-side={row.right.line !== null ? 'RIGHT' : undefined}
                data-code-line={row.right.line ?? undefined}
                onMouseDown={() => onSelectSide('RIGHT')}
              >
                <CodeLineContent
                  text={row.right.text}
                  segments={row.right.segments}
                  wordClass="diff-word-add"
                  languageHint={languageHint}
                />
              </td>
            </tr>
          );
        })}
        {endPadding > 0 && (
          <tr aria-hidden="true"><td colSpan={9} style={{ height: endPadding, padding: 0, border: 0 }} /></tr>
        )}
      </tbody>
      <tbody aria-hidden="true">
        {Array.from({ length: paddingRows }, (_, index) => (
          <tr className="diff-padding-row" key={index}>
            <td className={`diff-action-cell ${fileStatus === 'added' ? 'diff-cell-empty' : fileStatus === 'removed' ? 'diff-gutter-removed' : ''}`} />
            <td className={`diff-ln ${fileStatus === 'added' ? 'diff-cell-empty' : fileStatus === 'removed' ? 'diff-gutter-removed' : ''}`}>
              {fileStatus !== 'added' ? lastLines.left + index + 1 : ''}
            </td>
            <td className={`diff-marker ${fileStatus === 'added' ? 'diff-cell-empty' : fileStatus === 'removed' ? 'diff-marker-removed' : ''}`} />
            <td className={`diff-code ${fileStatus === 'added' ? 'diff-cell-empty' : fileStatus === 'removed' ? 'diff-cell-removed' : ''}`} />
            <td className="diff-split-divider" />
            <td className={`diff-action-cell ${fileStatus === 'removed' ? 'diff-cell-empty' : fileStatus === 'added' ? 'diff-gutter-added' : ''}`} />
            <td className={`diff-ln ${fileStatus === 'removed' ? 'diff-cell-empty' : fileStatus === 'added' ? 'diff-gutter-added' : ''}`}>
              {fileStatus !== 'removed' ? lastLines.right + index + 1 : ''}
            </td>
            <td className={`diff-marker ${fileStatus === 'removed' ? 'diff-cell-empty' : fileStatus === 'added' ? 'diff-marker-added' : ''}`} />
            <td className={`diff-code ${fileStatus === 'removed' ? 'diff-cell-empty' : fileStatus === 'added' ? 'diff-cell-added' : ''}`} />
          </tr>
        ))}
      </tbody>
    </table>
  );
});

const UnifiedDiffTable = memo(function UnifiedDiffTable({
  scrollRef,
  navigationRef,
  virtualize,
  estimatedRowHeight,
  contentBodyRef,
  paddingRows,
  lastLines,
  fileStatus,
  blocks,
  languageHint,
  isLineCited,
  isLineWaypointed,
  isLineSelected,
  hasInlineContent,
  onClickComment,
  onExpandRange,
  renderSlot,
}: {
  scrollRef: React.RefObject<HTMLDivElement>;
  navigationRef: RowNavigationRef;
  virtualize: boolean;
  estimatedRowHeight: number;
  contentBodyRef: React.RefObject<HTMLTableSectionElement>;
  paddingRows: number;
  lastLines: { left: number; right: number };
  fileStatus: PullRequestFileSummary['status'];
  blocks: TableBlock<UnifiedDiffRow>[];
  languageHint: string;
  isLineCited: (side: DiffSide, line: number | null) => boolean;
  isLineWaypointed: (side: DiffSide, line: number | null) => boolean;
  isLineSelected: (side: DiffSide, line: number | null) => boolean;
  hasInlineContent: (side: DiffSide, line: number | null) => boolean;
  onClickComment: (
    side: DiffSide,
    line: number,
    reviewable: boolean,
    text: string,
    shiftKey: boolean,
  ) => void;
  onExpandRange: (startIdx: number, endIdx: number, count?: number) => void;
  renderSlot: (keys: Array<{ side: DiffSide; line: number }>) => React.ReactNode;
}) {
  const virtualizer = useDiffVirtualizer(blocks, scrollRef, virtualize, estimatedRowHeight, navigationRef);
  const virtualItems = virtualize ? virtualizer.getVirtualItems() : null;
  const startPadding = virtualItems?.[0]?.start ?? 0;
  const endPadding = virtualItems
    ? Math.max(0, virtualizer.getTotalSize() - (virtualItems.at(-1)?.end ?? 0))
    : 0;
  const measureRef = virtualize ? virtualizer.measureElement : undefined;

  return (
    <table className="diff-table">
      <colgroup>
        <col style={{ width: 24 }} />
        <col style={{ width: 48 }} />
        <col style={{ width: 48 }} />
        <col style={{ width: 18 }} />
        <col />
      </colgroup>
      <tbody ref={contentBodyRef}>
        {startPadding > 0 && (
          <tr aria-hidden="true"><td colSpan={5} style={{ height: startPadding, padding: 0, border: 0 }} /></tr>
        )}
        {(virtualItems ? virtualItems.map((item) => item.index) : blocks.map((_, index) => index)).map((blockIndex) => {
          const block = blocks[blockIndex]!;
          if (block.type === 'collapsed') {
            return (
              <tr key={block.id} data-index={blockIndex} ref={measureRef} className="diff-hunk-row">
                <td colSpan={5}>
                  <div className="diff-expander-bar">
                    <UnfoldVertical size={13} />
                    <span>{block.hiddenCount} unchanged lines hidden</span>
                    <button
                      type="button"
                      className="diff-expander-btn"
                      onClick={() => onExpandRange(block.startIdx, block.endIdx, 20)}
                    >
                      Show 20 lines
                    </button>
                    <button
                      type="button"
                      className="diff-expander-btn"
                      onClick={() => onExpandRange(block.startIdx, block.endIdx)}
                    >
                      Expand all ({block.hiddenCount})
                    </button>
                  </div>
                </td>
              </tr>
            );
          }

          if (block.type === 'slot') {
            const slot = renderSlot(block.keys);
            if (!slot) return null;
            return (
              <tr key={block.id} data-index={blockIndex} ref={measureRef} className="diff-inline-slot">
                <td colSpan={5}>{slot}</td>
              </tr>
            );
          }

          const row = block.row;
          const primarySide: DiffSide = row.kind === 'removed' ? 'LEFT' : 'RIGHT';
          const primaryLine = primarySide === 'LEFT' ? row.oldLine : row.newLine;
          const primaryReviewable =
            primarySide === 'LEFT' ? row.leftReviewable : row.rightReviewable;

          const cited =
            isLineCited('LEFT', row.oldLine) || isLineCited('RIGHT', row.newLine);
          const waypointed =
            isLineWaypointed('LEFT', row.oldLine) || isLineWaypointed('RIGHT', row.newLine);
          const selected =
            isLineSelected('LEFT', row.oldLine) || isLineSelected('RIGHT', row.newLine);

          const kindClass =
            row.kind === 'added'
              ? 'diff-row-added'
              : row.kind === 'removed'
                ? 'diff-row-removed'
                : '';

          return (
            <tr
              key={`uni-${row.index}`}
              data-index={blockIndex}
              ref={measureRef}
              className={`${kindClass} ${cited ? 'diff-row-cited' : ''} ${waypointed ? 'diff-row-waypoint' : ''} ${selected ? 'diff-row-selected' : ''}`}
              data-row-index={row.index}
            >
              <td
                className="diff-action-cell"
                data-line-key={primaryLine ? `${primarySide}:${primaryLine}` : undefined}
              >
                {primaryLine !== null && (
                  <button
                    type="button"
                    className={`diff-add-comment-btn ${primaryReviewable ? '' : 'non-reviewable'} ${hasInlineContent(primarySide, primaryLine) ? 'has-comments' : ''}`}
                    title={
                      primaryReviewable
                        ? `Comment on ${primarySide} line ${primaryLine} (Shift-click for range)`
                        : `Reference line ${primaryLine} in general comment`
                    }
                    aria-label={`Comment on ${primarySide.toLowerCase()} line ${primaryLine}`}
                    onClick={(e) =>
                      onClickComment(
                        primarySide,
                        primaryLine,
                        primaryReviewable,
                        row.text,
                        e.shiftKey,
                      )
                    }
                  >
                    {primaryReviewable ? '+' : <MessageSquarePlus size={11} />}
                  </button>
                )}
              </td>
              <td
                className="diff-ln"
                onClick={(e) => {
                  if (row.oldLine !== null) {
                    onClickComment('LEFT', row.oldLine, row.leftReviewable, row.text, e.shiftKey);
                  }
                }}
              >
                {row.oldLine ?? ''}
              </td>
              <td
                className="diff-ln"
                onClick={(e) => {
                  if (row.newLine !== null) {
                    onClickComment('RIGHT', row.newLine, row.rightReviewable, row.text, e.shiftKey);
                  }
                }}
              >
                {row.newLine ?? ''}
              </td>
              <td className="diff-marker">
                {row.kind === 'added' ? '+' : row.kind === 'removed' ? '-' : ''}
              </td>
              <td
                className="diff-code"
                data-code-side={primaryLine !== null ? primarySide : undefined}
                data-code-line={primaryLine ?? undefined}
              >
                <CodeLineContent
                  text={row.text}
                  segments={row.segments}
                  wordClass={row.kind === 'removed' ? 'diff-word-del' : 'diff-word-add'}
                  languageHint={languageHint}
                />
              </td>
            </tr>
          );
        })}
        {endPadding > 0 && (
          <tr aria-hidden="true"><td colSpan={5} style={{ height: endPadding, padding: 0, border: 0 }} /></tr>
        )}
      </tbody>
      <tbody aria-hidden="true">
        {Array.from({ length: paddingRows }, (_, index) => (
          <tr
            className={`diff-padding-row ${fileStatus === 'added' ? 'diff-row-added' : fileStatus === 'removed' ? 'diff-row-removed' : ''}`}
            key={index}
          >
            <td className="diff-action-cell" />
            <td className="diff-ln">{fileStatus !== 'added' ? lastLines.left + index + 1 : ''}</td>
            <td className="diff-ln">{fileStatus !== 'removed' ? lastLines.right + index + 1 : ''}</td>
            <td className="diff-marker" />
            <td className="diff-code" />
          </tr>
        ))}
      </tbody>
    </table>
  );
});

const CodeLineContent = memo(function CodeLineContent({
  text,
  segments,
  wordClass,
  languageHint,
}: {
  text: string;
  segments?: WordSegment[];
  wordClass: string;
  languageHint: string;
}) {
  if (segments && segments.length > 0) {
    return (
      <>
        {segments.map((seg, idx) =>
          seg.changed ? (
            <span key={idx} className={wordClass}>
              {seg.text}
            </span>
          ) : (
            <Fragment key={idx}>{seg.text}</Fragment>
          ),
        )}
      </>
    );
  }

  if (text === '') {
    return <span>{'\u00A0'}</span>;
  }

  const html = highlightCodeLine(text, languageHint);
  return <span dangerouslySetInnerHTML={{ __html: html }} />;
});
