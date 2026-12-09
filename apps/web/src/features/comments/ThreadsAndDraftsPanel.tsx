import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  MessageSquare,
  RefreshCw,
  Send,
  Trash2,
} from 'lucide-react';
import type {
  DiffSide,
  DraftComment,
  PrConversations,
  PublishAttempt,
  PullRequestSnapshot,
  ReviewSummaryDraft,
} from '@pr-studio/contracts';
import { MarkdownView } from '../../shared/ui/MarkdownView';

interface ThreadsAndDraftsPanelProps {
  snapshot: PullRequestSnapshot;
  selectedPath: string | null;
  conversations: PrConversations | undefined;
  drafts: DraftComment[];
  summaryDraft: ReviewSummaryDraft | null;
  publishAttempts: PublishAttempt[];
  onSaveSummaryDraft: (body: string) => Promise<void>;
  onDeleteDraft: (draftId: string) => Promise<void>;
  onOpenPublishModal: () => void;
  onResolveAmbiguousAttempt: (
    attemptId: string,
    resolution: 'reconcile' | 'mark_published' | 'mark_failed',
  ) => Promise<void>;
  onJumpToLocation: (path: string, side: DiffSide, line: number) => void;
}

export function ThreadsAndDraftsPanel({
  snapshot,
  selectedPath,
  conversations,
  drafts,
  summaryDraft,
  publishAttempts,
  onSaveSummaryDraft,
  onDeleteDraft,
  onOpenPublishModal,
  onResolveAmbiguousAttempt,
  onJumpToLocation,
}: ThreadsAndDraftsPanelProps) {
  const [activeTab, setActiveTab] = useState<'drafts' | 'threads'>('drafts');
  const [threadFilter, setThreadFilter] = useState<'all' | 'unresolved' | 'file'>('all');
  const [summaryText, setSummaryText] = useState(summaryDraft?.body ?? '');
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [resolvingId, setResolvingId] = useState<string | null>(null);

  useEffect(() => {
    setSummaryText(summaryDraft?.body ?? '');
  }, [summaryDraft?.body, snapshot.number, snapshot.owner, snapshot.repo]);

  // Debounced durable local persistence for overall review comment
  useEffect(() => {
    if (summaryText === (summaryDraft?.body ?? '')) return;
    setSaveState('saving');
    const timer = window.setTimeout(() => {
      onSaveSummaryDraft(summaryText)
        .then(() => setSaveState('saved'))
        .catch(() => setSaveState('error'));
    }, 500);
    return () => window.clearTimeout(timer);
  }, [summaryText, summaryDraft?.body, onSaveSummaryDraft]);

  const ambiguousAttempt = useMemo(
    () => publishAttempts.find((a) => a.status === 'ambiguous') ?? null,
    [publishAttempts],
  );

  const staleDraftsCount = useMemo(
    () => drafts.filter((d) => d.headSha !== snapshot.headSha).length,
    [drafts, snapshot.headSha],
  );

  const filteredThreads = useMemo(() => {
    const all = conversations?.reviewThreads ?? [];
    if (threadFilter === 'unresolved') return all.filter((t) => !t.isResolved);
    if (threadFilter === 'file' && selectedPath) return all.filter((t) => t.path === selectedPath);
    return all;
  }, [conversations?.reviewThreads, threadFilter, selectedPath]);

  const canPublish =
    !ambiguousAttempt && (drafts.length > 0 || summaryText.trim().length > 0);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
      <div
        style={{
          display: 'flex',
          borderBottom: '1px solid var(--border-subtle)',
          background: 'var(--bg-topbar)',
        }}
      >
        <button
          type="button"
          className={`view-tab ${activeTab === 'drafts' ? 'active' : ''}`}
          style={{ flex: 1, justifyContent: 'center' }}
          onClick={() => setActiveTab('drafts')}
        >
          Drafts &amp; Publish
          {drafts.length > 0 && (
            <span
              className="pill"
              style={{
                background: 'var(--accent)',
                color: 'var(--text-inverse)',
                padding: '1px 6px',
                fontSize: 10.5,
              }}
            >
              {drafts.length}
            </span>
          )}
        </button>
        <button
          type="button"
          className={`view-tab ${activeTab === 'threads' ? 'active' : ''}`}
          style={{ flex: 1, justifyContent: 'center' }}
          onClick={() => setActiveTab('threads')}
        >
          Threads ({conversations?.reviewThreads.length ?? 0})
        </button>
      </div>

      {activeTab === 'drafts' ? (
        <div
          style={{
            flex: 1,
            overflowY: 'auto',
            padding: 12,
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
          }}
        >
          {ambiguousAttempt && (
            <div className="banner banner-warning" style={{ flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                <AlertTriangle size={14} />
                Previous publish outcome uncertain
              </div>
              <div style={{ fontSize: 12 }}>
                {ambiguousAttempt.errorMessage ??
                  'The request timed out before GitHub responded. Check remote reviews before retrying.'}
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  disabled={resolvingId === ambiguousAttempt.id}
                  onClick={async () => {
                    setResolvingId(ambiguousAttempt.id);
                    try {
                      await onResolveAmbiguousAttempt(ambiguousAttempt.id, 'reconcile');
                    } finally {
                      setResolvingId(null);
                    }
                  }}
                >
                  <RefreshCw size={12} /> Reconcile with GitHub
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={resolvingId === ambiguousAttempt.id}
                  onClick={() =>
                    void onResolveAmbiguousAttempt(ambiguousAttempt.id, 'mark_published')
                  }
                >
                  Already published
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={resolvingId === ambiguousAttempt.id}
                  onClick={() =>
                    void onResolveAmbiguousAttempt(ambiguousAttempt.id, 'mark_failed')
                  }
                >
                  Not published (keep drafts)
                </button>
              </div>
            </div>
          )}

          {staleDraftsCount > 0 && (
            <div className="banner banner-warning">
              <span>
                {staleDraftsCount} draft(s) belong to an older PR head revision. Inspect and update
                or delete them before publishing.
              </span>
            </div>
          )}

          {/* Overall review comment */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <label htmlFor="overall-review-comment" style={{ fontSize: 12, fontWeight: 600 }}>
                Overall review comment
              </label>
              <span className="muted" style={{ fontSize: 11 }}>
                {saveState === 'saving'
                  ? 'Saving...'
                  : saveState === 'saved'
                    ? 'Saved locally'
                    : saveState === 'error'
                      ? 'Save failed!'
                      : 'Local draft'}
              </span>
            </div>
            <textarea
              id="overall-review-comment"
              className="textarea"
              value={summaryText}
              onChange={(e) => setSummaryText(e.target.value)}
              placeholder="Optional summary comment published with your review..."
              style={{ minHeight: 84 }}
            />
          </div>

          {/* Pending local drafts list */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ fontSize: 12, fontWeight: 600 }}>
              Pending local drafts ({drafts.length})
            </div>

            {drafts.length === 0 ? (
              <div
                className="muted"
                style={{
                  fontSize: 12,
                  padding: '12px 10px',
                  border: '1px dashed var(--border-default)',
                  borderRadius: 'var(--radius-sm)',
                }}
              >
                Click the <span className="kbd">+</span> gutter button on any diff line to draft an
                inline review comment. Drafts persist locally across restarts.
              </div>
            ) : (
              drafts.map((draft) => {
                const isStale = draft.headSha !== snapshot.headSha;
                return (
                  <div
                    key={draft.id}
                    style={{
                      border: `1px solid ${isStale ? 'var(--warning-border)' : 'var(--border-default)'}`,
                      borderRadius: 'var(--radius-sm)',
                      background: 'var(--bg-elevated)',
                      padding: 9,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 6,
                      }}
                    >
                      {draft.kind === 'inline' && draft.path && draft.side && draft.endLine ? (
                        <button
                          type="button"
                          onClick={() =>
                            onJumpToLocation(draft.path!, draft.side!, draft.endLine!)
                          }
                          style={{
                            border: 'none',
                            background: 'transparent',
                            padding: 0,
                            color: 'var(--accent)',
                            fontSize: 11.5,
                            fontFamily: 'var(--font-mono)',
                            textAlign: 'left',
                            cursor: 'pointer',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                          title={`${draft.path}:${draft.endLine}`}
                        >
                          {draft.path.split('/').slice(-2).join('/')}:
                          {draft.startLine && draft.startLine !== draft.endLine
                            ? `${draft.startLine}-${draft.endLine}`
                            : draft.endLine}{' '}
                          ({draft.side})
                        </button>
                      ) : (
                        <span className="pill pill-neutral" style={{ fontSize: 11 }}>
                          General PR comment
                        </span>
                      )}

                      <button
                        type="button"
                        className="icon-btn"
                        title="Delete draft"
                        aria-label="Delete draft"
                        onClick={() => void onDeleteDraft(draft.id)}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>

                    {isStale && (
                      <div style={{ fontSize: 11, color: 'var(--warning-fg)' }}>
                        Created on older SHA {draft.headSha.slice(0, 8)}
                      </div>
                    )}

                    <div style={{ fontSize: 12.5 }}>
                      <MarkdownView content={draft.body} />
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Publish action */}
          <div style={{ marginTop: 4 }}>
            <button
              type="button"
              className="btn btn-primary"
              style={{ width: '100%', height: 34 }}
              disabled={!canPublish}
              onClick={onOpenPublishModal}
            >
              <Send size={13} />
              Review &amp; Publish to GitHub ({drafts.length} inline/draft)
            </button>
            <div className="muted" style={{ fontSize: 11, marginTop: 5, textAlign: 'center' }}>
              Target: {snapshot.owner}/{snapshot.repo}#{snapshot.number} @{' '}
              <span className="mono">{snapshot.headSha.slice(0, 8)}</span>
            </div>
          </div>

          {/* Recent publish history */}
          {publishAttempts.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}>
              <div style={{ fontSize: 11.5, fontWeight: 600 }} className="muted">
                Recent publish attempts
              </div>
              {publishAttempts.slice(0, 4).map((att) => (
                <div
                  key={att.id}
                  style={{
                    fontSize: 11.5,
                    padding: '6px 8px',
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid var(--border-subtle)',
                    background: 'var(--bg-canvas)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 6,
                  }}
                >
                  <div>
                    <strong
                      style={{
                        color:
                          att.status === 'published'
                            ? 'var(--success-fg)'
                            : att.status === 'ambiguous'
                              ? 'var(--warning-fg)'
                              : 'var(--danger-fg)',
                      }}
                    >
                      {att.status}
                    </strong>{' '}
                    <span className="muted">{new Date(att.createdAt).toLocaleTimeString()}</span>
                    {att.errorMessage && (
                      <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>
                        {att.errorMessage}
                      </div>
                    )}
                  </div>
                  {att.remoteReviewUrl && (
                    <a
                      href={att.remoteReviewUrl}
                      target="_blank"
                      rel="noreferrer"
                      title="Open published review on GitHub"
                    >
                      <ExternalLink size={12} />
                    </a>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div
          style={{
            flex: 1,
            overflowY: 'auto',
            padding: 12,
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          <div className="segmented" style={{ width: '100%' }}>
            <button
              type="button"
              style={{ flex: 1, justifyContent: 'center' }}
              className={threadFilter === 'all' ? 'active' : ''}
              onClick={() => setThreadFilter('all')}
            >
              All
            </button>
            <button
              type="button"
              style={{ flex: 1, justifyContent: 'center' }}
              className={threadFilter === 'unresolved' ? 'active' : ''}
              onClick={() => setThreadFilter('unresolved')}
            >
              Unresolved
            </button>
            <button
              type="button"
              style={{ flex: 1, justifyContent: 'center' }}
              className={threadFilter === 'file' ? 'active' : ''}
              onClick={() => setThreadFilter('file')}
            >
              This file
            </button>
          </div>

          {filteredThreads.length === 0 ? (
            <div className="muted" style={{ fontSize: 12, padding: 12, textAlign: 'center' }}>
              No review threads match this filter.
            </div>
          ) : (
            filteredThreads.map((thread) => {
              const line = thread.line ?? thread.originalLine ?? 1;
              return (
                <div
                  key={thread.id}
                  style={{
                    border: '1px solid var(--border-default)',
                    borderRadius: 'var(--radius-sm)',
                    background: 'var(--bg-elevated)',
                    padding: 9,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                    <button
                      type="button"
                      onClick={() => onJumpToLocation(thread.path, thread.side, line)}
                      style={{
                        border: 'none',
                        background: 'transparent',
                        padding: 0,
                        color: 'var(--accent)',
                        fontSize: 11.5,
                        fontFamily: 'var(--font-mono)',
                        cursor: 'pointer',
                        textAlign: 'left',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {thread.path.split('/').slice(-2).join('/')}:{line}
                    </button>
                    <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
                      {thread.isResolved && (
                        <span className="pill pill-open" style={{ fontSize: 10 }}>
                          <CheckCircle2 size={10} /> Resolved
                        </span>
                      )}
                      {thread.isOutdated && (
                        <span className="pill pill-draft" style={{ fontSize: 10 }}>
                          Outdated
                        </span>
                      )}
                    </div>
                  </div>
                  {thread.comments.slice(0, 2).map((c) => (
                    <div key={c.id} style={{ fontSize: 12 }}>
                      <strong>{c.author}</strong>:{' '}
                      <span className="muted">{c.body.slice(0, 140)}</span>
                    </div>
                  ))}
                  {thread.comments.length > 2 && (
                    <div className="muted" style={{ fontSize: 11 }}>
                      +{thread.comments.length - 2} more replies
                    </div>
                  )}
                </div>
              );
            })
          )}

          {(conversations?.generalComments.length ?? 0) > 0 && (
            <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ fontSize: 12, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 5 }}>
                <MessageSquare size={13} />
                PR conversation ({conversations!.generalComments.length})
              </div>
              {conversations!.generalComments.map((c) => (
                <div
                  key={c.id}
                  style={{
                    border: '1px solid var(--border-subtle)',
                    borderRadius: 'var(--radius-sm)',
                    background: 'var(--bg-elevated)',
                    padding: 9,
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      fontSize: 11.5,
                      marginBottom: 4,
                    }}
                  >
                    <strong>{c.author}</strong>
                    <span className="muted">{c.state ?? 'comment'}</span>
                  </div>
                  <MarkdownView content={c.body} />
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
