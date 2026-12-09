import { Clock, ExternalLink, GitBranch, Layers, MessageSquare } from 'lucide-react';
import type {
  LinkedSpecRecord,
  PrComplexityScore,
  PrConversations,
  PrStack,
  PullRequestSnapshot,
  UpsertManualSpecInput,
} from '@pr-studio/contracts';
import { MarkdownView } from '../../shared/ui/MarkdownView';
import { ComplexityCard, LinkedSpecsCard } from '../recaps/RecapInsightsCards';
import type { ReactNode } from 'react';

interface PrOverviewViewProps {
  stackPanel?: ReactNode;
  guidedReviewCard?: ReactNode;
  snapshot: PullRequestSnapshot;
  conversations: PrConversations | undefined;
  complexity?: PrComplexityScore;
  linkedSpecs?: LinkedSpecRecord[];
  onRefreshSpecs?: () => Promise<void>;
  onAddManualSpec?: (input: UpsertManualSpecInput) => Promise<void>;
  onDeleteSpec?: (specId: string) => Promise<void>;
  detectedStacks?: PrStack[];
}

export function PrOverviewView({
  snapshot,
  conversations,
  complexity,
  linkedSpecs,
  onRefreshSpecs,
  onAddManualSpec,
  onDeleteSpec,
  detectedStacks = [],
  stackPanel,
  guidedReviewCard,
}: PrOverviewViewProps) {
  const estimatedMinutes = Math.max(
    3,
    Math.min(
      90,
      Math.round(
        3 +
          snapshot.changedFilesCount * 1.1 +
          (snapshot.additions + snapshot.deletions) / 65 +
          (complexity ? complexity.score * 0.18 : 0),
      ),
    ),
  );

  return (
    <div style={{ flex: 1, overflowY: 'auto', padding: '22px 26px 48px' }}>
      <div style={{ maxWidth: 920, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 18 }}>
        <section className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span
                  className={`pill ${
                    snapshot.state === 'MERGED'
                      ? 'pill-merged'
                      : snapshot.state === 'CLOSED'
                        ? 'pill-closed'
                        : 'pill-open'
                  }`}
                >
                  {snapshot.state}
                </span>
                {snapshot.draft && <span className="pill pill-draft">Draft</span>}
                <span className="pill pill-neutral" title="Estimated human review time">
                  <Clock size={11} /> Est. review: ~{estimatedMinutes} min
                </span>
                <span className="muted mono">
                  {snapshot.owner}/{snapshot.repo}#{snapshot.number}
                </span>
              </div>
              <h2 style={{ margin: '8px 0 4px', fontSize: 20, fontWeight: 650 }}>
                {snapshot.title}
              </h2>
              <div className="muted" style={{ fontSize: 12.5, display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                <span>
                  Author: <strong>@{snapshot.author}</strong>
                </span>
                <span className="mono" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <GitBranch size={13} /> {snapshot.headRef} → {snapshot.baseRef}
                </span>
                <span>
                  <span className="add-stat">+{snapshot.additions}</span>{' '}
                  <span className="del-stat">-{snapshot.deletions}</span> ({snapshot.changedFilesCount}{' '}
                  files)
                </span>
              </div>
            </div>

            <a
              href={snapshot.url}
              target="_blank"
              rel="noreferrer"
              className="btn btn-sm"
            >
              <ExternalLink size={13} /> Open on GitHub
            </a>
          </div>

          <div
            style={{
              marginTop: 14,
              paddingTop: 12,
              borderTop: '1px solid var(--border-subtle)',
              display: 'flex',
              gap: 16,
              flexWrap: 'wrap',
              fontSize: 11.5,
            }}
            className="mono muted"
          >
            <span>head: {snapshot.headSha.slice(0, 12)}</span>
            <span>merge-base: {snapshot.mergeBaseSha.slice(0, 12)}</span>
            <span>base: {snapshot.baseSha.slice(0, 12)}</span>
            <span>fetched: {new Date(snapshot.fetchedAt).toLocaleTimeString()}</span>
          </div>
        </section>

        {guidedReviewCard}

        {stackPanel}
        {!stackPanel && detectedStacks.length > 0 && (
          <section className="card">
            <h3 className="card-title">
              <Layers size={15} /> Detected in stacked PRs
            </h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {detectedStacks.map((stack) => (
                <div
                  key={stack.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    padding: '8px 10px',
                    borderRadius: 'var(--radius-sm)',
                    background: 'var(--bg-subtle)',
                    border: '1px solid var(--border-subtle)',
                  }}
                >
                  <strong style={{ fontSize: 12.5 }}>{stack.name}</strong>
                  <span className="muted mono" style={{ fontSize: 11.5 }}>
                    {stack.orderedPrNumbers.map((number) => `#${number}`).join(' → ')}
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}

        {complexity && <ComplexityCard complexity={complexity} />}

        {linkedSpecs && (
          <LinkedSpecsCard
            specs={linkedSpecs}
            onRefresh={onRefreshSpecs}
            onAddManual={onAddManualSpec}
            onDelete={onDeleteSpec}
          />
        )}

        <section className="card">
          <h3 className="card-title">Description</h3>
          {snapshot.body.trim() ? (
            <MarkdownView content={snapshot.body} />
          ) : (
            <div className="muted">No pull request description provided.</div>
          )}
        </section>

        <section className="card">
          <h3 className="card-title">
            <MessageSquare size={15} /> Conversation ({conversations?.generalComments.length ?? 0})
          </h3>
          {!conversations || conversations.generalComments.length === 0 ? (
            <div className="muted" style={{ fontSize: 12.5 }}>
              No general PR comments or review summaries yet.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {conversations.generalComments.map((comment) => (
                <div
                  key={comment.id}
                  style={{
                    border: '1px solid var(--border-subtle)',
                    borderRadius: 'var(--radius-sm)',
                    padding: 12,
                    background: 'var(--bg-subtle)',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      fontSize: 12,
                      marginBottom: 6,
                    }}
                  >
                    <strong>@{comment.author}</strong>
                    <span className="muted">
                      {comment.state ? `${comment.state} · ` : ''}
                      {new Date(comment.createdAt).toLocaleString()}
                    </span>
                  </div>
                  <MarkdownView content={comment.body} />
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
