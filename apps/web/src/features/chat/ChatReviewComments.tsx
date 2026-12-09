import { useEffect, useRef, useState } from 'react';
import { Loader2, MessageSquarePlus } from 'lucide-react';
import type { ProposeChatReviewCommentsResult, ProposedReviewComment } from '@pr-studio/contracts';

/** Thrown by onAdd when only the first `added` comments were saved, so a retry does not duplicate them. */
export class PartialReviewCommentsError extends Error {
  constructor(message: string, readonly added: number) {
    super(message);
  }
}

interface EditableComment extends ProposedReviewComment {
  key: string;
  include: boolean;
}

export interface ChatReviewCommentsProps {
  load: (signal: AbortSignal) => Promise<ProposeChatReviewCommentsResult>;
  onAdd: (result: ProposeChatReviewCommentsResult, comments: ProposedReviewComment[]) => Promise<void>;
  onOpenPublish: () => void;
  onClose: () => void;
}

const location = (comment: ProposedReviewComment) => comment.path
  ? `${comment.path}:${comment.startLine === comment.endLine ? comment.endLine : `${comment.startLine}-${comment.endLine}`}${comment.side === 'LEFT' ? ' (removed code)' : ''}`
  : 'General PR comment';

export function ChatReviewComments({ load, onAdd, onOpenPublish, onClose }: ChatReviewCommentsProps) {
  const [result, setResult] = useState<ProposeChatReviewCommentsResult | null>(null);
  const [comments, setComments] = useState<EditableComment[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [added, setAdded] = useState<number | null>(null);
  const loadOnce = useRef(load);
  const savedEarlier = useRef(0);

  useEffect(() => {
    const controller = new AbortController();
    loadOnce.current(controller.signal).then(next => {
      setResult(next);
      setComments(next.comments.map((comment, index) => ({ ...comment, key: `${index}`, include: true })));
    }).catch((err: unknown) => {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Could not draft review comments.');
    });
    return () => controller.abort();
  }, []);

  const selected = comments.filter(comment => comment.include && comment.body.trim());
  const update = (key: string, patch: Partial<EditableComment>) =>
    setComments(previous => previous.map(comment => comment.key === key ? { ...comment, ...patch } : comment));

  const add = async () => {
    if (!result || !selected.length) return;
    setSaving(true);
    setError(null);
    try {
      await onAdd(result, selected.map(({ key: _key, include: _include, ...comment }) => ({ ...comment, body: comment.body.trim() })));
      setAdded(savedEarlier.current + selected.length);
    } catch (err) {
      if (err instanceof PartialReviewCommentsError && err.added > 0) {
        savedEarlier.current += err.added;
        const saved = new Set(selected.slice(0, err.added).map(comment => comment.key));
        setComments(previous => previous.filter(comment => !saved.has(comment.key)));
      }
      setError(err instanceof Error ? err.message : 'Could not add the comments to your review.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="pr-chat-review-comments" aria-label="Review comments from this reply">
      <header>
        <strong><MessageSquarePlus size={14} /> Review comments</strong>
        {result?.usage && result.usage.aiCredits > 0 && <small className="muted">{Number(result.usage.aiCredits.toFixed(2))} credits</small>}
      </header>
      {added !== null ? (
        <div className="pr-chat-review-comments-done" role="status">
          <span>Added {added} comment{added === 1 ? '' : 's'} to your pending review.</span>
          <button type="button" className="btn btn-sm btn-primary" onClick={onOpenPublish}>Publish review…</button>
          <button type="button" className="btn btn-sm" onClick={onClose}>Close</button>
        </div>
      ) : !result && !error ? (
        <p className="muted" role="status"><Loader2 className="spin" size={14} /> Drafting comments from this conversation…</p>
      ) : (
        <>
          {error && <p className="banner banner-danger" role="alert">{error}</p>}
          {result && comments.length === 0 && <p className="muted">Nothing in this reply needs a review comment.</p>}
          {comments.map(comment => (
            <div key={comment.key} className="pr-chat-review-comment">
              <label className="pr-chat-review-comment-anchor">
                <input type="checkbox" checked={comment.include} disabled={saving}
                  onChange={event => update(comment.key, { include: event.target.checked })} />
                <code>{location(comment)}</code>
              </label>
              {comment.anchorNote && <small className="muted">{comment.anchorNote}</small>}
              <textarea className="textarea" aria-label={`Comment for ${location(comment)}`} value={comment.body}
                disabled={saving || !comment.include} onChange={event => update(comment.key, { body: event.target.value })} />
            </div>
          ))}
          <div className="pr-chat-review-comments-actions">
            <button type="button" className="btn btn-sm btn-primary" disabled={saving || !selected.length} onClick={() => void add()}>
              {saving ? 'Adding…' : `Add ${selected.length} to review`}
            </button>
            <button type="button" className="btn btn-sm" disabled={saving} onClick={onClose}>Discard</button>
          </div>
        </>
      )}
    </section>
  );
}
