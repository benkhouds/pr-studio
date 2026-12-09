import { useState } from 'react';
import { AlertTriangle, Send, X } from 'lucide-react';
import type {
  DraftComment,
  PublishReviewResult,
  PullRequestSnapshot,
  ReviewEvent,
} from '@pr-studio/contracts';
import { MarkdownView } from '../../shared/ui/MarkdownView';

interface PublishReviewModalProps {
  snapshot: PullRequestSnapshot;
  drafts: DraftComment[];
  overallBody: string;
  onClose: () => void;
  onConfirmPublish: (draftIds: string[], overallBody: string, event: ReviewEvent) => Promise<PublishReviewResult>;
  onRefreshPr: () => void;
}

export function PublishReviewModal({
  snapshot,
  drafts,
  overallBody,
  onClose,
  onConfirmPublish,
  onRefreshPr,
}: PublishReviewModalProps) {
  const [selectedIds, setSelectedIds] = useState<Set<string>>(
    () => new Set(drafts.map((d) => d.id)),
  );
  const [body, setBody] = useState(overallBody);
  const [event, setEvent] = useState<ReviewEvent>('COMMENT');
  const [publishing, setPublishing] = useState(false);
  const [result, setResult] = useState<PublishReviewResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const toggleDraft = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handlePublish = async () => {
    setPublishing(true);
    setErrorMsg(null);
    setResult(null);
    try {
      const res = await onConfirmPublish(Array.from(selectedIds), body, event);
      setResult(res);
      if (res.attempt.status === 'published') {
        window.setTimeout(() => onClose(), 800);
      }
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : 'Failed to publish review.');
    } finally {
      setPublishing(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Publish review to GitHub">
      <div className="modal-card">
        <div className="modal-header">
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            <strong style={{ fontSize: 15 }}>Publish review to GitHub via gh CLI</strong>
            <span className="muted mono" style={{ fontSize: 12 }}>
              {snapshot.owner}/{snapshot.repo}#{snapshot.number} · commit {snapshot.headSha.slice(0, 10)}
            </span>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close modal">
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          {errorMsg && (
            <div className="banner banner-danger">
              <span>{errorMsg}</span>
            </div>
          )}

          {result?.staleHead && (
            <div className="banner banner-warning" style={{ flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                <AlertTriangle size={15} />
                PR head changed on GitHub — publication blocked to protect line anchors
              </div>
              <div style={{ fontSize: 12 }}>
                Expected <span className="mono">{result.staleHead.expectedHeadSha.slice(0, 10)}</span>,
                but GitHub is now at{' '}
                <span className="mono">{result.staleHead.currentHeadSha.slice(0, 10)}</span>. Your
                local drafts were preserved.
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  onRefreshPr();
                  onClose();
                }}
              >
                Refresh PR snapshot
              </button>
            </div>
          )}

          {result?.invalidDrafts && result.invalidDrafts.length > 0 && (
            <div className="banner banner-danger" style={{ flexDirection: 'column', gap: 6 }}>
              <strong>Invalid or stale draft anchors:</strong>
              {result.invalidDrafts.map((inv) => (
                <div key={inv.draftId} style={{ fontSize: 12 }}>
                  • {inv.reason}
                </div>
              ))}
            </div>
          )}

          {result?.attempt.status === 'published' && (
            <div className="banner banner-success">
              <span>
                Review published{result.reconciled ? ' (reconciled with GitHub)' : ''}!
              </span>
              {result.attempt.remoteReviewUrl && (
                <a href={result.attempt.remoteReviewUrl} target="_blank" rel="noreferrer">
                  View on GitHub
                </a>
              )}
            </div>
          )}

          {result?.attempt.status === 'ambiguous' && (
            <div className="banner banner-warning">
              <span>{result.attempt.errorMessage}</span>
            </div>
          )}

          {result?.attempt.status === 'failed' && !result.staleHead && (
            <div className="banner banner-danger" role="alert">{result.attempt.errorMessage ?? 'GitHub rejected the review.'}</div>
          )}

          <fieldset disabled={publishing} style={{ border: 0, padding: 0 }}>
            <legend>Review decision</legend>
            <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
              {([
                ['COMMENT', 'Comment'], ['APPROVE', 'Approve'], ['REQUEST_CHANGES', 'Request changes'],
              ] as const).map(([value, label]) => <label key={value}>
                <input type="radio" name="review-event" value={value} checked={event === value}
                  disabled={value !== 'COMMENT' && snapshot.state !== 'OPEN'}
                  onChange={() => setEvent(value)} /> {label}
              </label>)}
            </div>
          </fieldset>

          <div>
            <label htmlFor="publish-overall-body" style={{ fontSize: 12.5, fontWeight: 600 }}>
              {event === 'REQUEST_CHANGES' ? 'Explain the requested changes' : 'Overall review comment'}
            </label>
            <textarea
              id="publish-overall-body"
              className="textarea"
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder={event === 'REQUEST_CHANGES' ? 'What must change before this can be approved?' : 'Optional top-level review summary...'}
              disabled={publishing}
              style={{ marginTop: 6 }}
            />
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <strong style={{ fontSize: 12.5 }}>
              Included drafts ({selectedIds.size} of {drafts.length})
            </strong>
            {drafts.length === 0 ? (
              <div className="muted" style={{ fontSize: 12 }}>
                No inline drafts selected — only the overall review comment will be posted.
              </div>
            ) : (
              drafts.map((draft) => (
                <label
                  key={draft.id}
                  style={{
                    display: 'flex',
                    gap: 10,
                    padding: 10,
                    border: '1px solid var(--border-subtle)',
                    borderRadius: 'var(--radius-sm)',
                    background: 'var(--bg-subtle)',
                    cursor: 'pointer',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={selectedIds.has(draft.id)}
                    disabled={publishing}
                    onChange={() => toggleDraft(draft.id)}
                  />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                      {draft.kind === 'inline'
                        ? `${draft.path}:${draft.startLine && draft.startLine !== draft.endLine ? `${draft.startLine}-${draft.endLine}` : draft.endLine} (${draft.side})`
                        : 'General PR comment'}
                    </div>
                    <div style={{ marginTop: 4 }}>
                      <MarkdownView content={draft.body} />
                    </div>
                  </div>
                </label>
              ))
            )}
          </div>
        </div>

        <div className="modal-footer">
          <button type="button" className="btn" onClick={onClose} disabled={publishing}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={publishing || (event === 'COMMENT' && selectedIds.size === 0 && body.trim() === '')
              || (event === 'REQUEST_CHANGES' && body.trim() === ''
                && !drafts.some((draft) => draft.kind === 'general' && selectedIds.has(draft.id) && draft.body.trim()))}
            onClick={() => void handlePublish()}
          >
            <Send size={13} />
            {publishing ? 'Publishing via gh...' : 'Confirm & Publish Review'}
          </button>
        </div>
      </div>
    </div>
  );
}
