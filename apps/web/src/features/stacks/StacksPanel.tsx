import { useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  BookOpen,
  GitBranch,
  Layers,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import type { PrStack, StackAnalysis } from '@pr-studio/contracts';
import { useToast } from '../../shared/ui/ToastContext';

interface StacksPanelProps {
  defaultOwner: string;
  defaultRepo: string;
  stacks: PrStack[];
  activeStackId: string | null;
  activeAnalysis: StackAnalysis | undefined;
  isAnalyzing: boolean;
  onSelectStack: (stackId: string | null) => void;
  onCreateStack: (input: {
    name: string;
    owner: string;
    repo: string;
    orderedPrNumbers: number[];
    notes: string;
  }) => Promise<PrStack>;
  onUpdateStackOrder: (stackId: string, orderedPrNumbers: number[]) => Promise<void>;
  onDeleteStack: (stackId: string) => Promise<void>;
  onRefreshAnalysis: () => void;
  onReviewStackPr: (owner: string, repo: string, prNumber: number, stackId: string) => void;
  onOpenStackRecap: (stackId: string) => void;
}

export function StacksPanel({
  defaultOwner,
  defaultRepo,
  stacks,
  activeStackId,
  activeAnalysis,
  isAnalyzing,
  onSelectStack,
  onCreateStack,
  onUpdateStackOrder,
  onDeleteStack,
  onRefreshAnalysis,
  onReviewStackPr,
  onOpenStackRecap,
}: StacksPanelProps) {
  const { notify } = useToast();
  const [name, setName] = useState('');
  const [repoInput, setRepoInput] = useState(
    defaultOwner && defaultRepo ? `${defaultOwner}/${defaultRepo}` : '',
  );
  const [prListInput, setPrListInput] = useState('');
  const [notes, setNotes] = useState('');
  const [creating, setCreating] = useState(false);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const parts = repoInput.trim().split('/');
    if (parts.length !== 2 || !parts[0] || !parts[1]) {
      notify('Enter repository as owner/repo.', 'error');
      return;
    }
    const nums = prListInput
      .split(/[\s,#]+/)
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n) && n > 0);
    if (nums.length === 0) {
      notify('Enter one or more PR numbers (e.g. 101, 102, 103).', 'error');
      return;
    }

    setCreating(true);
    try {
      const created = await onCreateStack({
        name: name.trim() || `Stack (${nums.map((n) => `#${n}`).join(' → ')})`,
        owner: parts[0],
        repo: parts[1],
        orderedPrNumbers: nums,
        notes: notes.trim(),
      });
      setName('');
      setPrListInput('');
      setNotes('');
      onSelectStack(created.id);
      notify(`Created stack "${created.name}".`, 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Failed to create stack.', 'error');
    } finally {
      setCreating(false);
    }
  };

  const movePr = async (index: number, delta: -1 | 1) => {
    if (!activeAnalysis) return;
    const order = [...activeAnalysis.stack.orderedPrNumbers];
    const target = index + delta;
    if (target < 0 || target >= order.length) return;
    const [moved] = order.splice(index, 1);
    order.splice(target, 0, moved!);
    await onUpdateStackOrder(activeAnalysis.stack.id, order);
  };

  return (
    <div style={{ flex: 1, overflowY: 'auto', padding: '20px 26px 48px' }}>
      <div style={{ maxWidth: 960, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 20 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 19, fontWeight: 650, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Layers size={19} /> Stacked PRs
          </h2>
          <p className="muted" style={{ margin: '4px 0 0', fontSize: 13 }}>
            Group dependent PRs in one repository to inspect ancestry, avoid double-counting
            inherited files, and generate a combined architecture recap with cross-PR citations.
          </p>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '300px 1fr', gap: 18, alignItems: 'start' }}>
          {/* Left column: saved stacks + create form */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className="card" style={{ padding: 14 }}>
              <div className="card-title" style={{ fontSize: 13.5 }}>
                Saved stacks ({stacks.length})
              </div>
              {stacks.length === 0 ? (
                <div className="muted" style={{ fontSize: 12 }}>
                  No stacks created yet.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {stacks.map((s) => (
                    <div
                      key={s.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 6,
                        padding: '7px 8px',
                        borderRadius: 'var(--radius-sm)',
                        background: s.id === activeStackId ? 'var(--bg-active)' : 'var(--bg-subtle)',
                        border: `1px solid ${s.id === activeStackId ? 'var(--accent-border)' : 'var(--border-subtle)'}`,
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => onSelectStack(s.id)}
                        style={{
                          flex: 1,
                          minWidth: 0,
                          border: 'none',
                          background: 'transparent',
                          padding: 0,
                          textAlign: 'left',
                          cursor: 'pointer',
                        }}
                      >
                        <div style={{ fontWeight: 600, fontSize: 12.5 }}>{s.name}</div>
                        <div className="muted mono" style={{ fontSize: 11 }}>
                          {s.owner}/{s.repo}: {s.orderedPrNumbers.map((n) => `#${n}`).join(' → ')}
                        </div>
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label={`Delete stack ${s.name}`}
                        onClick={() => void onDeleteStack(s.id)}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <form className="card" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }} onSubmit={(e) => void handleCreate(e)}>
              <div className="card-title" style={{ fontSize: 13.5, marginBottom: 0 }}>
                <Plus size={14} /> New ordered stack
              </div>
              <div>
                <label className="muted" style={{ fontSize: 11.5 }}>Stack name</label>
                <input
                  className="input"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Auth v2 rollout"
                />
              </div>
              <div>
                <label className="muted" style={{ fontSize: 11.5 }}>Repository (owner/repo)</label>
                <input
                  className="input mono"
                  value={repoInput}
                  onChange={(e) => setRepoInput(e.target.value)}
                  placeholder="octocat/hello-world"
                  required
                />
              </div>
              <div>
                <label className="muted" style={{ fontSize: 11.5 }}>
                  Ordered PR numbers (base → top)
                </label>
                <input
                  className="input mono"
                  value={prListInput}
                  onChange={(e) => setPrListInput(e.target.value)}
                  placeholder="101, 102, 103"
                  required
                />
              </div>
              <div>
                <label className="muted" style={{ fontSize: 11.5 }}>Notes (optional)</label>
                <textarea
                  className="textarea"
                  style={{ minHeight: 54 }}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Context or architectural intent for this stack..."
                />
              </div>
              <button type="submit" className="btn btn-primary" disabled={creating}>
                <Plus size={13} /> Create Stack
              </button>
            </form>
          </div>

          {/* Right column: stack dependency & attribution analysis */}
          <div className="card" style={{ padding: 18 }}>
            {!activeStackId ? (
              <div className="muted" style={{ textAlign: 'center', padding: 36 }}>
                Select or create a stack to inspect branch dependencies, newly introduced vs
                inherited files, and combined recaps.
              </div>
            ) : isAnalyzing || !activeAnalysis ? (
              <div className="muted" style={{ textAlign: 'center', padding: 36 }}>
                Analyzing stack ancestry and file attribution...
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
                  <div>
                    <h3 style={{ margin: 0, fontSize: 16 }}>{activeAnalysis.stack.name}</h3>
                    <div className="muted mono" style={{ fontSize: 12 }}>
                      {activeAnalysis.stack.owner}/{activeAnalysis.stack.repo}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button type="button" className="btn btn-sm" onClick={onRefreshAnalysis}>
                      <RefreshCw size={12} /> Refresh
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => onOpenStackRecap(activeAnalysis.stack.id)}
                    >
                      <BookOpen size={13} /> Combined Stack Recap
                    </button>
                  </div>
                </div>

                {activeAnalysis.warnings.length > 0 && (
                  <div className="banner banner-warning" style={{ flexDirection: 'column', gap: 4 }}>
                    <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <AlertTriangle size={14} /> Stack warnings
                    </strong>
                    {activeAnalysis.warnings.map((w, idx) => (
                      <div key={idx} style={{ fontSize: 12 }}>
                        • {w}
                      </div>
                    ))}
                  </div>
                )}

                {JSON.stringify(activeAnalysis.suggestedOrder) !==
                  JSON.stringify(activeAnalysis.stack.orderedPrNumbers) &&
                  !activeAnalysis.hasCycle && (
                    <div className="banner">
                      <span>
                        Branch refs suggest order:{' '}
                        <strong className="mono">
                          {activeAnalysis.suggestedOrder.map((n) => `#${n}`).join(' → ')}
                        </strong>
                      </span>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() =>
                          void onUpdateStackOrder(
                            activeAnalysis.stack.id,
                            activeAnalysis.suggestedOrder,
                          )
                        }
                      >
                        Apply suggested order
                      </button>
                    </div>
                  )}

                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {activeAnalysis.entries.map((entry, idx) => (
                    <div
                      key={entry.prNumber}
                      style={{
                        border: '1px solid var(--border-default)',
                        borderRadius: 'var(--radius-md)',
                        padding: 12,
                        background: 'var(--bg-subtle)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 8,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                          <span className="pill pill-neutral mono">#{idx + 1}</span>
                          <strong className="mono">PR #{entry.prNumber}</strong>
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {entry.title}
                          </span>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                          <button
                            type="button"
                            className="icon-btn"
                            disabled={idx === 0}
                            title="Move earlier in stack"
                            aria-label={`Move PR #${entry.prNumber} up`}
                            onClick={() => void movePr(idx, -1)}
                          >
                            <ArrowUp size={13} />
                          </button>
                          <button
                            type="button"
                            className="icon-btn"
                            disabled={idx === activeAnalysis.entries.length - 1}
                            title="Move later in stack"
                            aria-label={`Move PR #${entry.prNumber} down`}
                            onClick={() => void movePr(idx, 1)}
                          >
                            <ArrowDown size={13} />
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() =>
                              onReviewStackPr(
                                activeAnalysis.stack.owner,
                                activeAnalysis.stack.repo,
                                entry.prNumber,
                                activeAnalysis.stack.id,
                              )
                            }
                          >
                            Review PR <ArrowRight size={12} />
                          </button>
                        </div>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 12, flexWrap: 'wrap' }}>
                        <span className="mono muted" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          <GitBranch size={12} /> {entry.headRef} → {entry.baseRef}
                        </span>
                        <span className="pill pill-open">
                          {entry.introducedFiles.length} introduced file(s)
                        </span>
                        {entry.inheritedFiles.length > 0 && (
                          <span className="pill pill-neutral">
                            {entry.inheritedFiles.length} inherited file(s)
                          </span>
                        )}
                        {entry.dependencyStatus !== 'ok' && (
                          <span
                            className="pill"
                            style={{ background: 'var(--warning-bg)', color: 'var(--warning-fg)' }}
                          >
                            {entry.dependencyStatus}
                          </span>
                        )}
                      </div>

                      {entry.introducedFiles.length > 0 && (
                        <div className="mono muted" style={{ fontSize: 11.5 }}>
                          New here: {entry.introducedFiles.slice(0, 6).join(', ')}
                          {entry.introducedFiles.length > 6
                            ? ` (+${entry.introducedFiles.length - 6} more)`
                            : ''}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
