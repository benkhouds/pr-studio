import { useState } from 'react';
import { BookOpen, GitBranch, Layers, RefreshCw } from 'lucide-react';
import type { DiscoveredStack } from '@pr-studio/contracts';

interface Props {
  stack: DiscoveredStack | undefined;
  currentPr: number;
  loading: boolean;
  error: Error | null;
  onRefresh: () => void;
  onReviewPr: (number: number) => void;
  onOpenRecap: () => Promise<void>;
}

export function DiscoveredStackPanel({ stack, currentPr, loading, error, onRefresh, onReviewPr, onOpenRecap }: Props) {
  const [opening, setOpening] = useState(false);
  const [openError, setOpenError] = useState<string | null>(null);

  const openRecap = async () => {
    setOpening(true);
    setOpenError(null);
    try {
      await onOpenRecap();
    } catch (reason) {
      setOpenError(reason instanceof Error ? reason.message : 'Failed to prepare stack recap.');
    } finally {
      setOpening(false);
    }
  };

  return (
    <section className="card">
      <div style={{ maxWidth: 960, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
          <h2 style={{ margin: 0, fontSize: 15, display: 'flex', alignItems: 'center', gap: 8 }}><Layers size={16} /> Stacked and continuation PRs</h2>
          <button type="button" className="btn btn-sm" onClick={onRefresh} disabled={loading}><RefreshCw size={12} /> Refresh</button>
        </div>
        <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>
          Discovered from branch dependencies and stack/continuation references. Saved until you refresh discovery or purge the PR cache.
        </p>
        {loading && <div className="card muted">Discovering related PRs…</div>}
        {error && <div className="banner banner-danger">{error.message}</div>}
        {openError && <div className="banner banner-danger">{openError}</div>}
        {!loading && stack && stack.prs.length < 2 && <div className="card muted">No related stacked or continuation PRs found.</div>}
        {stack && stack.prs.length > 1 && (
          <>
            {stack.warnings.map((warning) => <div className="banner banner-warning" key={warning}>{warning}</div>)}
            <div>
              <button type="button" className="btn btn-primary" disabled={opening || stack.warnings.length > 0} onClick={() => void openRecap()}>
                <BookOpen size={13} /> {opening ? 'Preparing…' : 'Open full stack recap'}
              </button>
            </div>
            <details><summary>Related PRs ({stack.prs.length})</summary>
            {stack.prs.map((pr) => (
              <div className="card" key={pr.number} style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                  <strong>#{pr.number} {pr.title}{pr.number === currentPr ? ' (current)' : ''}</strong>
                  {pr.number !== currentPr && <button className="btn btn-sm" type="button" onClick={() => onReviewPr(pr.number)}>Review PR</button>}
                </div>
                <div className="muted mono" style={{ fontSize: 12 }}><GitBranch size={12} /> {pr.headRef} → {pr.baseRef} · {pr.state}</div>
                {pr.dependsOn.length > 0 && <div className="muted" style={{ fontSize: 12 }}>Depends on {pr.dependsOn.map((n) => `#${n}`).join(', ')}</div>}
              </div>
            ))}
            </details>
          </>
        )}
      </div>
    </section>
  );
}
