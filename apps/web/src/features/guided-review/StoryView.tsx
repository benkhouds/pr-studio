import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Bot,
  Check,
  CheckCircle2,
  Compass,
  ExternalLink,
  FileCode2,
  HelpCircle,
  MessageSquarePlus,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import type {
  DiffSide,
  GenerateGuidedReviewInput,
  GuidedFinding,
  GuidedReviewGenerationStatus,
  GuidedReviewPreview,
  GuidedReviewSession,
  GuidedStop,
  GuidedStopReviewStatus,
  GuidedWaypoint,
  PullRequestFileSummary,
  PullRequestSnapshot,
  ReviewLens,
  SessionInfo,
} from '@pr-studio/contracts';
import { GuidedBriefingView } from './GuidedBriefingView';
import { StoryFileCard, storyFileId, type StoryDiffRenderer } from './StoryFileCard';

function isReviewed(stop: GuidedStop): boolean {
  return stop.reviewStatus === 'confirmed' || stop.reviewStatus === 'batch_cleared';
}

interface StoryViewProps {
  prNumber: number;
  snapshot: PullRequestSnapshot;
  sessionInfo?: SessionInfo;
  preview?: GuidedReviewPreview;
  isLoadingPreview: boolean;
  latestReview: GuidedReviewSession | null;
  generationStatus?: GuidedReviewGenerationStatus | null;
  showBriefing: boolean;
  onShowBriefing: (show: boolean) => void;
  orderedStops: GuidedStop[];
  activeStop: GuidedStop | null;
  activeStopIndex: number;
  activeWaypoint: GuidedWaypoint | null;
  selectedPath: string | null;
  diffViewer: ReactNode;
  renderFileDiff?: StoryDiffRenderer;
  undoBanner?: ReactNode;
  onSelectStop: (stop: GuidedStop) => void;
  onSelectWaypoint: (wp: GuidedWaypoint) => void;
  onSelectFile: (path: string) => void;
  onViewInDetail: (path: string, side?: DiffSide, line?: number) => void;
  onSwitchToReview: () => void;
  onGenerate: (
    input: Omit<GenerateGuidedReviewInput, 'snapshotId'>,
  ) => Promise<GuidedReviewSession | void>;
  onCancelGeneration: () => Promise<void>;
  onUpdateStopStatus: (stopId: string, status: GuidedStopReviewStatus) => Promise<void>;
  onBatchClearRoutine: () => Promise<void>;
  onSaveFindingAsDraft: (finding: GuidedFinding) => Promise<void>;
  onAskStepQuestion: (stop: GuidedStop, question: string) => void;
  onRunReviewer?: (stop: GuidedStop, lens: ReviewLens) => void;
  onOpenSettings: () => void;
  onOpenAgents: () => void;
}

function tierBadge(stop: GuidedStop): { label: string; cls: string; dot: string } {
  if (stop.kind === 'mechanical') {
    return { label: 'Mechanical', cls: 'pill-neutral', dot: '⚪' };
  }
  if (stop.attentionTier === 'needs_attention') {
    return { label: 'Needs Attention', cls: 'pill-danger', dot: '🔴' };
  }
  if (stop.attentionTier === 'spot_check') {
    return { label: 'Spot Check', cls: 'pill-warning', dot: '🟡' };
  }
  if (stop.attentionTier === 'ai_cleared') {
    return { label: 'Low Risk', cls: 'pill-open', dot: '🟢' };
  }
  return { label: 'Unassessed', cls: 'pill-neutral', dot: '⚪' };
}

export function StoryView({
  prNumber,
  snapshot,
  sessionInfo,
  preview,
  isLoadingPreview,
  latestReview,
  generationStatus,
  showBriefing,
  onShowBriefing,
  orderedStops,
  activeStop,
  activeStopIndex,
  activeWaypoint,
  selectedPath,
  diffViewer,
  renderFileDiff,
  undoBanner,
  onSelectStop,
  onSelectWaypoint,
  onSelectFile,
  onViewInDetail,
  onSwitchToReview,
  onGenerate,
  onCancelGeneration,
  onUpdateStopStatus,
  onBatchClearRoutine,
  onSaveFindingAsDraft,
  onAskStepQuestion,
  onRunReviewer,
  onOpenSettings,
  onOpenAgents,
}: StoryViewProps) {
  const [stepQuestion, setStepQuestion] = useState('');
  const [advancing, setAdvancing] = useState(false);
  const [advanceError, setAdvanceError] = useState<string | null>(null);
  const storyScroll = useRef<HTMLDivElement>(null);
  const stepId = activeStop?.id;
  useLayoutEffect(() => {
    if (storyScroll.current) storyScroll.current.scrollTop = 0;
  }, [stepId]);

  const fileMap = useMemo(() => {
    const map = new Map<string, PullRequestFileSummary>();
    for (const f of snapshot.files) map.set(f.path, f);
    return map;
  }, [snapshot.files]);

  const attentionStops = useMemo(
    () => orderedStops.filter((s) => s.attentionTier === 'needs_attention' && s.kind !== 'mechanical'),
    [orderedStops],
  );
  const routineStops = useMemo(
    () => orderedStops.filter((s) => !(s.attentionTier === 'needs_attention' && s.kind !== 'mechanical')),
    [orderedStops],
  );

  const confirmedCount = useMemo(
    () => orderedStops.filter(isReviewed).length,
    [orderedStops],
  );
  const attentionUnvisited = useMemo(
    () => attentionStops.filter((s) => s.reviewStatus !== 'confirmed').length,
    [attentionStops],
  );
  const unconfirmedRoutineCount = useMemo(
    () => routineStops.filter((s) =>
      (s.kind === 'mechanical' || s.attentionTier === 'ai_cleared') && s.reviewStatus === 'pending',
    ).length,
    [routineStops],
  );

  if (!latestReview || showBriefing) {
    return (
      <GuidedBriefingView
        prNumber={prNumber}
        preview={preview}
        existingSession={latestReview}
        isLoadingPreview={isLoadingPreview}
        generationStatus={generationStatus}
        sessionInfo={sessionInfo}
        onResumeSession={latestReview ? () => onShowBriefing(false) : undefined}
        onGenerate={onGenerate}
        onCancelGeneration={onCancelGeneration}
        onSwitchToClassic={onSwitchToReview}
        onOpenSettings={onOpenSettings}
      />
    );
  }

  const isStale = latestReview.isStale;
  const activeStepBadge = activeStop ? tierBadge(activeStop) : null;
  const chosenFiles = activeStop?.coveredFiles ?? [];
  const activeStepFilePath =
    selectedPath && chosenFiles.includes(selectedPath)
      ? selectedPath
      : chosenFiles[0] ?? selectedPath;
  const scrollToFile = (path: string) => {
    const element = document.getElementById(storyFileId(path));
    element?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
  };

  return (
    <div className="story-shell">
      {/* Left Vertical Story Step Sidebar */}
      <aside className="story-sidebar">
        <div className="story-sidebar-header">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 650, fontSize: 13 }}>
              <Compass size={14} style={{ color: 'var(--accent)' }} />
              <span>PR Story</span>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              style={{ padding: '2px 7px', fontSize: 11 }}
              onClick={() => onShowBriefing(true)}
              title="Re-run or configure PR Story"
            >
              <RefreshCw size={11} /> Rebuild
            </button>
          </div>

          <div className="story-summary-meta">
            <span>
              <strong style={{ color: attentionUnvisited > 0 ? 'var(--danger)' : 'var(--success)' }}>
                {attentionStops.length}
              </strong>{' '}
              need attention
            </span>
            <span>·</span>
            <span>
              {confirmedCount}/{orderedStops.length} reviewed
            </span>
          </div>

          <div className="story-progress-track">
            <div
              className="story-progress-fill"
              style={{
                width: `${orderedStops.length > 0 ? Math.round((confirmedCount / orderedStops.length) * 100) : 0}%`,
              }}
            />
          </div>

          {latestReview.executiveSummary && (
            <details className="story-overview-details">
              <summary>PR overview</summary>
              <p className="story-exec-summary">{latestReview.executiveSummary}</p>
            </details>
          )}

          {isStale && (
            <div className="banner banner-warning" style={{ padding: '6px 8px', fontSize: 11, marginTop: 8 }}>
              <span>
                PR updated to <code>{snapshot.headSha.slice(0, 7)}</code> since this story was generated.
              </span>
            </div>
          )}
        </div>

        <div className="story-steps-scroll">
          {orderedStops.length > 0 && (
            <div className="story-step-group">
              <div className="story-group-label" style={{ justifyContent: 'space-between' }}>
                <span>Review steps ({orderedStops.length})</span>
                {unconfirmedRoutineCount > 0 && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    style={{ padding: '1px 6px', fontSize: 10.5 }}
                    onClick={() => void onBatchClearRoutine()}
                    title="Mark all routine / mechanical steps as reviewed"
                  >
                    Clear routine
                  </button>
                )}
              </div>

              {orderedStops.map((stop, idx) => {
                  const isActive = activeStop?.id === stop.id;
                  const isDone = isReviewed(stop);
                  const badge = tierBadge(stop);
                  return (
                    <button
                      key={stop.id}
                      type="button"
                      aria-current={isActive ? 'step' : undefined}
                      disabled={advancing}
                      className={`story-step-item ${stop.attentionTier === 'needs_attention' ? 'story-step-attention' : ''} ${isActive ? 'active' : ''} ${isDone ? 'done' : ''}`}
                      onClick={() => onSelectStop(stop)}
                    >
                      <div className="story-step-num story-step-num-muted">
                        {isDone ? <Check size={11} /> : idx + 1}
                      </div>
                      <div className="story-step-body">
                        <div className="story-step-title">{stop.title}</div>
                        <div className="story-step-sub">
                          <span>{badge.dot} {badge.label}</span>
                          <span>{stop.layer}</span>
                          <span>·</span>
                          <span>{stop.coveredFiles.length} file{stop.coveredFiles.length === 1 ? '' : 's'}</span>
                        </div>
                      </div>
                    </button>
                  );
                })}
            </div>
          )}
        </div>

      </aside>

      {/* Right Main Story Reading & Diff Canvas */}
      <div className="story-main" ref={storyScroll}>
        {activeStop ? (
          <>
            {/* Top Functional Description + Chosen Files Card */}
            <div className="story-step-header-card">
              <div className="story-step-header-top">
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span className="mono muted" style={{ fontSize: 11.5, fontWeight: 600 }}>
                      Step {activeStopIndex + 1} of {orderedStops.length}
                    </span>
                    {activeStepBadge && (
                      <span className={`pill ${activeStepBadge.cls}`} style={{ fontSize: 11 }}>
                        {activeStepBadge.dot} {activeStepBadge.label}
                      </span>
                    )}
                  </div>
                  <h2 style={{ margin: '6px 0 0', fontSize: 16.5, fontWeight: 680 }}>
                    {activeStop.title}
                  </h2>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className={`btn btn-sm ${isReviewed(activeStop) ? 'btn-primary' : ''}`}
                    disabled={advancing}
                    onClick={() => {
                      setAdvanceError(null);
                      void onUpdateStopStatus(
                        activeStop.id, isReviewed(activeStop) ? 'pending' : 'confirmed',
                      ).catch((error: unknown) => setAdvanceError(error instanceof Error ? error.message : 'Could not update the step.'));
                    }}
                    title="Mark step reviewed (shortcut: a)"
                  >
                    <CheckCircle2 size={13} />
                    {isReviewed(activeStop) ? 'Reviewed' : 'Mark Reviewed'}
                  </button>
                </div>
              </div>

              <p className="story-step-purpose">{activeStop.whyItChanged}</p>
              <details className="story-secondary-details" key={`notes-${activeStop.id}`}>
                <summary>
                  Behavior, risks &amp; evidence
                  {activeStop.findings.length > 0 && ` · ${activeStop.findings.length} finding(s)`}
                  {activeStop.decisionPrompt && ' · Decision needed'}
                </summary>
                <p>{activeStop.whyItChanged}</p>
                <p className="muted">{activeStop.layer} · {activeStop.impact} impact · Intent {activeStop.intentSource}</p>
              <div className="story-functional-grid">
                <div className="story-before-after">
                  <div>
                    <span className="story-ba-tag">Before</span>
                    <span className="story-ba-text">{activeStop.beforeBehavior}</span>
                  </div>
                  <div>
                    <span className="story-ba-tag story-ba-after">After</span>
                    <span className="story-ba-text">{activeStop.afterBehavior}</span>
                  </div>
                </div>
              </div>

              {activeStop.whyAttentionNeeded && activeStop.attentionTier === 'needs_attention' && (
                <div className="story-attention-callout">
                  <AlertTriangle size={14} style={{ flexShrink: 0, marginTop: 1 }} />
                  <div>
                    <strong>Focus here: </strong>
                    {activeStop.whyAttentionNeeded}
                  </div>
                </div>
              )}

              {(
                <div className="story-safety-drawer">
                  <div>
                    <strong>Safety ({activeStop.safety.score === 'unknown' ? 'Unknown' : `${activeStop.safety.score}/5`})</strong>
                    <div className="muted" style={{ fontSize: 12 }}>{activeStop.safety.summary}</div>
                    {activeStop.safety.gaps.length > 0 && (
                      <ul className="story-gap-list">
                        {activeStop.safety.gaps.map((g, i) => (
                          <li key={i}>{g}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <div>
                    <strong>Quality ({activeStop.quality.score === 'unknown' ? 'Unknown' : `${activeStop.quality.score}/5`})</strong>
                    <div className="muted" style={{ fontSize: 12 }}>{activeStop.quality.summary}</div>
                    {activeStop.quality.gaps.length > 0 && (
                      <ul className="story-gap-list">
                        {activeStop.quality.gaps.map((g, i) => (
                          <li key={i}>{g}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              )}

              {/* Findings or Decision prompt (only when present) */}
              {(activeStop.findings.length > 0 || activeStop.decisionPrompt) && (
                <div className="story-alerts-strip">
                  {activeStop.findings.map((finding) => (
                    <div key={finding.id} className="story-finding-chip">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <span
                          className={`pill ${finding.severity === 'blocking' ? 'pill-danger' : 'pill-warning'}`}
                          style={{ fontSize: 10 }}
                        >
                          {finding.severity}
                        </span>
                        <strong style={{ fontSize: 12 }}>{finding.title}</strong>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm mono"
                          style={{ fontSize: 11, padding: '1px 5px' }}
                          onClick={() => onSelectFile(finding.citation.path)}
                        >
                          {finding.citation.label}
                        </button>
                      </div>
                      <div className="muted" style={{ fontSize: 11.5 }}>{finding.claim}</div>
                      <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                        <button
                          type="button"
                          className="btn btn-sm"
                          style={{ fontSize: 11, padding: '2px 8px' }}
                          onClick={() => void onSaveFindingAsDraft(finding)}
                        >
                          <MessageSquarePlus size={11} /> Save as draft comment
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          style={{ fontSize: 11, padding: '2px 8px' }}
                          onClick={() =>
                            onViewInDetail(
                              finding.citation.path,
                              finding.citation.side,
                              finding.citation.startLine,
                            )
                          }
                        >
                          Inspect in Review →
                        </button>
                      </div>
                    </div>
                  ))}
                  {activeStop.decisionPrompt && (
                    <div className="story-finding-chip" style={{ borderColor: 'var(--accent)' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <HelpCircle size={13} style={{ color: 'var(--accent)' }} />
                        <strong style={{ fontSize: 12 }}>Decision needed:</strong>
                        <span style={{ fontSize: 12 }}>{activeStop.decisionPrompt.question}</span>
                      </div>
                      <div className="muted" style={{ fontSize: 11.5 }}>
                        {activeStop.decisionPrompt.consequences}
                      </div>
                    </div>
                  )}
                </div>
              )}
              </details>

              {/* Chosen Files for THIS step ONLY + Waypoint quick-jump */}
              <div className="story-files-bar">
                <label className="story-files-label" htmlFor="story-file-jump">
                  <FileCode2 size={12} />
                  <span>Step files ({chosenFiles.length})</span>
                </label>
                <select id="story-file-jump" className="input" value={activeStepFilePath ?? ''}
                  onChange={(event) => { onSelectFile(event.target.value); scrollToFile(event.target.value); }}>
                  {chosenFiles.map((path) => <option key={path} value={path}>{path}</option>)}
                </select>
              </div>

              {activeStop.waypoints.length > 1 && (
                <details className="story-secondary-details" key={`focus-${activeStop.id}`}>
                  <summary>Focus points ({activeStop.waypoints.length})</summary>
                <div className="story-waypoints-strip">
                  <span className="muted" style={{ fontSize: 11, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <Sparkles size={11} /> Focus points:
                  </span>
                  {activeStop.waypoints.map((wp) => {
                    const active = activeWaypoint?.id === wp.id;
                    return (
                      <button
                        key={wp.id}
                        type="button"
                        className={`story-waypoint-chip ${active ? 'active' : ''}`}
                        onClick={() => { onSelectWaypoint(wp); scrollToFile(wp.citation.path); }}
                        title={wp.note}
                      >
                        <span>{wp.label}</span>
                        <span className="mono muted" style={{ fontSize: 10 }}>
                          :{wp.citation.startLine}
                        </span>
                      </button>
                    );
                  })}
                </div>
                </details>
              )}

              {/* Quick Ask a Question about this Step */}
              <details className="story-secondary-details" key={`ask-${activeStop.id}`}>
                <summary>Ask a question or run a reviewer</summary>
              <form
                className="story-ask-bar"
                onSubmit={(e) => {
                  e.preventDefault();
                  const q = stepQuestion.trim();
                  if (!q) return;
                  onAskStepQuestion(activeStop, q);
                  setStepQuestion('');
                }}
              >
                <Bot size={13} style={{ color: 'var(--accent)', flexShrink: 0 }} />
                <input
                  className="story-ask-input"
                  value={stepQuestion}
                  onChange={(e) => setStepQuestion(e.target.value)}
                  placeholder={`Ask an extra question about "${activeStop.title}"…`}
                />
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  style={{ fontSize: 11, padding: '2px 7px' }}
                  onClick={() =>
                    onAskStepQuestion(
                      activeStop,
                      `What edge cases or regressions could happen in "${activeStop.title}"?`,
                    )
                  }
                >
                  Edge cases?
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  style={{ fontSize: 11, padding: '2px 7px' }}
                  onClick={() =>
                    onAskStepQuestion(
                      activeStop,
                      `Explain the design and caller impact of "${activeStop.title}" in more detail.`,
                    )
                  }
                >
                  Caller impact?
                </button>
                <button
                  type="submit"
                  className="btn btn-sm"
                  disabled={!stepQuestion.trim()}
                  style={{ fontSize: 11, padding: '2px 9px' }}
                >
                  Ask Chat →
                </button>
              </form>
              {onRunReviewer && <div className="story-reviewer-actions">
                <button type="button" className="btn btn-sm" onClick={() => onRunReviewer(activeStop, 'functional')}>
                  Functional reviewer
                </button>
                <button type="button" className="btn btn-sm" onClick={() => onRunReviewer(activeStop, 'technical')}>
                  Technical reviewer
                </button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={onOpenAgents}>Agent blueprints</button>
              </div>}
              </details>
            </div>

            {undoBanner}

            {/* Clean Full-Width DiffViewer for the chosen file */}
            {renderFileDiff ? chosenFiles.map((path) => {
              const file = fileMap.get(path);
              if (!file) return <div key={path} className="banner banner-warning">File unavailable: {path}</div>;
              return <StoryFileCard key={`${activeStop.id}:${path}`} snapshot={snapshot} stop={activeStop} file={file}
                active={activeStepFilePath === path} scrollRoot={storyScroll} renderDiff={renderFileDiff}
                onSelect={() => onSelectFile(path)} onView={() => {
                  const waypoint = activeStop.waypoints.find((entry) => entry.citation.path === path);
                  onViewInDetail(path, waypoint?.citation.side, waypoint?.citation.startLine);
                }} />;
            }) : <div className={`story-code${diffViewer ? ' story-code-loaded' : ''}`}>{diffViewer}</div>}

            {/* Bottom Step Navigation Bar */}
            {advanceError && <div className="banner banner-danger" role="alert">{advanceError}</div>}
            <div className="story-bottom-nav">
              <button
                type="button"
                className="btn btn-sm"
                disabled={advancing || activeStopIndex <= 0}
                onClick={() => {
                  const prev = orderedStops[activeStopIndex - 1];
                  if (prev) onSelectStop(prev);
                }}
              >
                <ArrowLeft size={13} /> Previous Step
              </button>
              {!renderFileDiff && <button
                type="button"
                className="btn btn-sm"
                disabled={!activeStepFilePath}
                onClick={() => {
                  if (!activeStepFilePath) return;
                  const wp = activeWaypoint?.citation.path === activeStepFilePath ? activeWaypoint : null;
                  onViewInDetail(activeStepFilePath, wp?.citation.side, wp?.citation.startLine);
                }}
              >
                <ExternalLink size={13} /> View file in Review
              </button>}
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={advancing || (isReviewed(activeStop) && activeStopIndex >= orderedStops.length - 1)}
                onClick={async () => {
                  const next = orderedStops[activeStopIndex + 1];
                  setAdvanceError(null);
                  setAdvancing(true);
                  try {
                    if (!isReviewed(activeStop)) await onUpdateStopStatus(activeStop.id, 'confirmed');
                    if (next && storyScroll.current) onSelectStop(next);
                  } catch (error) {
                    setAdvanceError(error instanceof Error ? error.message : 'Could not mark the step reviewed.');
                  } finally {
                    setAdvancing(false);
                  }
                }}
              >
                {advancing ? 'Saving…' : activeStopIndex >= orderedStops.length - 1
                  ? isReviewed(activeStop) ? 'Story complete' : 'Mark reviewed'
                  : isReviewed(activeStop) ? 'Next step' : 'Mark reviewed and next'}
                <ArrowRight size={13} />
              </button>
            </div>
          </>
        ) : (
          <div style={{ padding: 36, textAlign: 'center' }} className="muted">
            Select a step from the Story sidebar to begin reviewing.
          </div>
        )}
      </div>
    </div>
  );
}
