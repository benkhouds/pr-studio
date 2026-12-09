import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowRight,
  Bookmark,
  BookmarkPlus,
  CheckCircle2,
  Clock,
  ExternalLink,
  Filter,
  FolderGit2,
  GitPullRequest,
  Layers,
  RefreshCw,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import type {
  GhDiagnostics,
  PrStack,
  PullRequestSummary,
  SavedPrQuery,
  SavedPrQueryPreset,
  UserPreferences,
} from '@pr-studio/contracts';
import { api } from '../../api/client';
import { useToast } from '../../shared/ui/ToastContext';
import { prAuthorListSchema } from '@pr-studio/contracts';

interface HomeViewProps {
  diagnostics: GhDiagnostics | undefined;
  isLoadingDiagnostics: boolean;
  onRefreshDiagnostics: () => void;
  preferences: UserPreferences;
  onUpdatePreferences: (patch: Partial<UserPreferences>) => Promise<void>;
  stacks: PrStack[];
  onOpenPr: (owner: string, repo: string, number: number, stackId?: string) => void;
  onOpenStack: (stackId: string) => void;
}

const COMPLEXITY_PILL: Record<
  NonNullable<PullRequestSummary['complexityTier']>,
  { label: string; className: string }
> = {
  low: { label: 'Low', className: 'pill-open' },
  medium: { label: 'Medium', className: 'pill-accent' },
  high: { label: 'High', className: 'pill-warning' },
  critical: { label: 'Critical', className: 'pill-danger' },
};

const PRESET_LABELS: Array<{ id: SavedPrQueryPreset; label: string; hint: string }> = [
  { id: 'repo', label: 'Repository', hint: 'Browse PRs in one owner/repo' },
  { id: 'team_review', label: 'Team PRs', hint: 'PRs requesting review from your team' },
  { id: 'review_requested', label: 'Review Requested', hint: 'PRs awaiting your review' },
  { id: 'authored', label: 'My PRs', hint: 'PRs authored by you' },
  { id: 'custom', label: 'Custom', hint: 'Combine author, team, status and text filters' },
];

const REPOSITORIES = [
  'Expense', 'Expense-WebE2E', 'Expense-pipelines', 'Expense-Tools',
  'Expense-Mobile', 'Expense-Foundations', 'Expense-FeatureManagementConfig',
].map((repo) => `Medius-Engineering/${repo}`);
const DEFAULT_REPO = 'Medius-Engineering/Expense';
type InboxFilter = Pick<SavedPrQuery, 'preset' | 'state' | 'team' | 'text' | 'authors'> & { repo: string };
const DEFAULT_FILTER: InboxFilter = { preset: 'repo', repo: DEFAULT_REPO, state: 'open' };

export function HomeView({
  diagnostics,
  isLoadingDiagnostics,
  onRefreshDiagnostics,
  preferences,
  onUpdatePreferences,
  stacks,
  onOpenPr,
  onOpenStack,
}: HomeViewProps) {
  const { notify } = useToast();
  const [prInput, setPrInput] = useState('');
  const [parsing, setParsing] = useState(false);

  // Filter / query state
  const [filter, setFilter] = useState(DEFAULT_FILTER);
  const [applied, setApplied] = useState(DEFAULT_FILTER);
  const [authorInput, setAuthorInput] = useState('');
  const [activeSavedQueryId, setActiveSavedQueryId] = useState<string | null>(null);
  const [showSaveQuery, setShowSaveQuery] = useState(false);
  const [saveQueryName, setSaveQueryName] = useState('');

  const savedQueries = preferences.savedQueries ?? [];
  const searchEnabled = Boolean(diagnostics?.authenticated);
  const { preset } = filter;
  const awaitingTeam = preset === 'team_review' && applied.preset !== 'team_review';

  const prsQuery = useQuery({
    queryKey: ['home-prs', applied],
    enabled: searchEnabled,
    queryFn: () => api.searchPullRequests({ ...applied, limit: 40 }),
  });

  const filteredPrs = prsQuery.data?.items ?? [];

  const handleOpenPrInput = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prInput.trim()) return;
    setParsing(true);
    try {
      const key = await api.parsePrUrl(prInput.trim());
      const slug = `${key.owner}/${key.repo}`;
      const nextRecent = [slug, ...preferences.recentRepos.filter((r) => r !== slug)].slice(0, 12);
      void onUpdatePreferences({ recentRepos: nextRecent });
      setPrInput('');
      onOpenPr(key.owner, key.repo, key.number);
    } catch (error) {
      notify(
        error instanceof Error
          ? error.message
          : 'Enter a GitHub PR URL or owner/repo#number.',
        'error',
      );
    } finally {
      setParsing(false);
    }
  };

  const buildFilter = (): InboxFilter | undefined => {
    const authors = preset === 'authored' ? [] : [...new Set(authorInput
      .split(/[,\s]+/).map((name) => name.replace(/^@/, '').toLowerCase()).filter(Boolean))];
    if (!prAuthorListSchema.safeParse(authors).success) {
      notify('Enter up to five GitHub usernames, separated by commas or spaces.', 'error');
      return;
    }
    const team = (filter.team ?? '').trim().replace(/^@/, '');
    if ((team || preset === 'team_review') && !/^[\w-]+\/[\w-]+$/.test(team)) {
      notify('Enter the GitHub team as org/team-slug.', 'error');
      return;
    }
    return { ...filter, authors, team: team || undefined, text: filter.text?.trim() || undefined };
  };

  const handleApplyFilter = (e: React.FormEvent) => {
    e.preventDefault();
    const next = buildFilter();
    if (next) {
      setApplied(next);
      setActiveSavedQueryId(null);
    }
  };

  const handleSaveQuery = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!saveQueryName.trim()) return;
    const nextFilter = buildFilter();
    if (!nextFilter) return;
    const entry: SavedPrQuery = {
      ...nextFilter,
      id: `q-${Date.now()}`,
      name: saveQueryName.trim(),
    };
    const next = [entry, ...savedQueries].slice(0, 20);
    try {
      await onUpdatePreferences({ savedQueries: next });
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not save the query.', 'error');
      return;
    }
    setApplied(nextFilter);
    setActiveSavedQueryId(entry.id);
    setSaveQueryName('');
    setShowSaveQuery(false);
    notify(`Saved query "${entry.name}".`, 'success');
  };

  const handleLoadSavedQuery = (q: SavedPrQuery) => {
    const next: InboxFilter = {
      preset: q.preset, repo: q.repo ?? DEFAULT_REPO, state: q.state,
      team: q.team, authors: q.authors ?? (q.author ? [q.author.replace(/^@/, '')] : []), text: q.text,
    };
    setActiveSavedQueryId(q.id);
    setFilter(next);
    setApplied(next);
    setAuthorInput((next.authors ?? []).join(', '));
  };

  const handleDeleteSavedQuery = async (id: string) => {
    const next = savedQueries.filter((q) => q.id !== id);
    try {
      await onUpdatePreferences({ savedQueries: next });
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not delete the query.', 'error');
      return;
    }
    if (activeSavedQueryId === id) setActiveSavedQueryId(null);
  };

  return (
    <div className="page-scroll">
      <div className="page-container" style={{ maxWidth: 1120 }}>
        {/* Header & Quick Open */}
        <div className="page-header-row">
          <div>
            <h1 className="page-title">
              <GitPullRequest size={20} style={{ color: 'var(--accent)' }} /> Pull Requests
            </h1>
            <p className="muted" style={{ margin: '4px 0 0', fontSize: 13 }}>
              Open multiple PRs in tabs, filter by team or owner, save queries, and triage by complexity &amp; review time.
            </p>
          </div>

          <form
            onSubmit={(e) => void handleOpenPrInput(e)}
            style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}
          >
            <input
              className="input mono"
              style={{ width: 300, maxWidth: '100%' }}
              value={prInput}
              onChange={(e) => setPrInput(e.target.value)}
              placeholder="Paste PR URL or owner/repo#123"
              aria-label="Pull request URL or shorthand"
            />
            <button type="submit" className="btn btn-primary" disabled={parsing || !prInput.trim()}>
              Open Tab <ArrowRight size={14} />
            </button>
          </form>
        </div>

        {/* Compact gh CLI status */}
        {isLoadingDiagnostics ? (
          <div className="banner">Checking GitHub CLI (gh) authentication…</div>
        ) : diagnostics && diagnostics.installed && diagnostics.authenticated ? null : (
          <div className="banner banner-warning" style={{ flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%', alignItems: 'center' }}>
              <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <AlertTriangle size={16} />
                GitHub CLI setup required
              </strong>
              <button type="button" className="btn btn-sm" onClick={onRefreshDiagnostics}>
                <RefreshCw size={12} /> Recheck
              </button>
            </div>
            {diagnostics?.error && <div style={{ fontSize: 12.5 }}>{diagnostics.error}</div>}
            {diagnostics?.remediation && diagnostics.remediation.length > 0 && (
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5 }}>
                {diagnostics.remediation.map((step, i) => (
                  <li key={i}>{step}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        {/* Saved Queries Strip */}
        {savedQueries.length > 0 && (
          <div className="saved-queries-bar">
            <span className="muted" style={{ fontSize: 11.5, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <Bookmark size={12} /> Saved queries:
            </span>
            {savedQueries.map((q) => (
              <div
                key={q.id}
                className={`saved-query-chip ${activeSavedQueryId === q.id ? 'active' : ''}`}
              >
                <button
                  type="button"
                  className="saved-query-chip-btn"
                  onClick={() => handleLoadSavedQuery(q)}
                >
                  {q.name}
                </button>
                <button
                  type="button"
                  className="saved-query-chip-del"
                  title="Delete saved query"
                  onClick={() => void handleDeleteSavedQuery(q.id)}
                >
                  <X size={11} />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* PR Inbox & Filter Panel */}
        <section className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <div className="segmented">
              {PRESET_LABELS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  title={item.hint}
                  className={preset === item.id ? 'active' : ''}
                  onClick={() => {
                    setFilter({ ...applied, preset: item.id });
                    setAuthorInput((applied.authors ?? []).join(', '));
                    setActiveSavedQueryId(null);
                    if (item.id !== 'team_review' || applied.team) {
                      setApplied({ ...applied, preset: item.id });
                    }
                  }}
                >
                  {item.id === 'team_review' && <Users size={12} />}
                  {item.id === 'repo' && <FolderGit2 size={12} />}
                  {item.label}
                </button>
              ))}
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setShowSaveQuery((v) => !v)}
                title="Save current filter as a reusable query"
              >
                <BookmarkPlus size={13} /> Save Query
              </button>
              <button
                type="button"
                className="icon-btn"
                title="Refresh pull requests"
                disabled={!searchEnabled || awaitingTeam}
                onClick={() => void prsQuery.refetch()}
              >
                <RefreshCw size={13} />
              </button>
            </div>
          </div>

          {/* Save query inline form */}
          {showSaveQuery && (
            <form
              onSubmit={(e) => void handleSaveQuery(e)}
              style={{
                display: 'flex',
                gap: 8,
                padding: '8px 10px',
                borderRadius: 'var(--radius-sm)',
                background: 'var(--bg-subtle)',
                border: '1px solid var(--border-subtle)',
                alignItems: 'center',
              }}
            >
              <BookmarkPlus size={14} style={{ color: 'var(--accent)', flexShrink: 0 }} />
              <input
                className="input"
                style={{ flex: 1, height: 30 }}
                value={saveQueryName}
                maxLength={80}
                onChange={(e) => setSaveQueryName(e.target.value)}
                placeholder="Query name (e.g. Payments Team Open PRs)"
                autoFocus
              />
              <button type="submit" className="btn btn-primary btn-sm" disabled={!saveQueryName.trim()}>
                Save
              </button>
              <button type="button" className="btn btn-sm" onClick={() => setShowSaveQuery(false)}>
                Cancel
              </button>
            </form>
          )}

          <form onSubmit={handleApplyFilter} className="home-filter-row">
            <label>Repository
              <select className="input" value={filter.repo} onChange={(e) => setFilter({ ...filter, repo: e.target.value })}>
                {!REPOSITORIES.includes(filter.repo) && <option>{filter.repo}</option>}
                {REPOSITORIES.map((repo) => <option key={repo}>{repo}</option>)}
              </select>
            </label>
            <label>Status
              <select className="input" value={filter.state} onChange={(e) => setFilter({ ...filter, state: e.target.value as InboxFilter['state'] })}>
                <option value="open">Open</option><option value="closed">Closed</option>
                <option value="merged">Merged</option><option value="all">All</option>
              </select>
            </label>
            {preset !== 'authored' && <label>Authors (any)
              <input className="input" value={authorInput} onChange={(e) => setAuthorInput(e.target.value)} placeholder="alice, bob" />
            </label>}
            <label>Team requested for review{preset === 'team_review' ? ' (required)' : ''}
              <input className="input" maxLength={120} value={filter.team ?? ''} onChange={(e) => setFilter({ ...filter, team: e.target.value })} placeholder="org/team-slug" />
            </label>
            <label>Search text
              <input className="input" maxLength={200} value={filter.text ?? ''} onChange={(e) => setFilter({ ...filter, text: e.target.value })} placeholder="Title or description" />
            </label>
            <button type="submit" className="btn btn-sm">
              <Filter size={12} /> Apply filters
            </button>
            <button type="button" className="btn btn-sm" onClick={() => {
              setFilter(DEFAULT_FILTER);
              setApplied(DEFAULT_FILTER);
              setAuthorInput('');
              setActiveSavedQueryId(null);
            }}>
              Reset
            </button>
          </form>
          {!awaitingTeam && prsQuery.data && <details className="muted">
            <summary>Applied GitHub query</summary>
            <pre style={{ whiteSpace: 'pre-wrap' }}>{prsQuery.data.query}</pre>
          </details>}

          {/* Results list */}
          {!searchEnabled ? (
            <div className="muted" style={{ padding: 20, textAlign: 'center', fontSize: 13 }}>
              Authenticate GitHub CLI to load pull requests.
            </div>
          ) : awaitingTeam ? (
            <div className="muted" style={{ padding: 20 }}>Enter a team slug and apply the filters.</div>
          ) : prsQuery.isLoading ? (
            <div className="muted" style={{ padding: 20, textAlign: 'center' }}>
              Fetching pull requests…
            </div>
          ) : prsQuery.error ? (
            <div className="banner banner-danger">
              <span>
                {prsQuery.error instanceof Error
                  ? prsQuery.error.message
                  : 'Failed to fetch pull requests.'}
              </span>
            </div>
          ) : filteredPrs.length === 0 ? (
            <div className="muted" style={{ padding: 20, textAlign: 'center' }}>
              No matching pull requests found.
            </div>
          ) : (
            <div className="pr-list">
              {filteredPrs.map((pr) => {
                const complexityMeta = pr.complexityTier
                  ? COMPLEXITY_PILL[pr.complexityTier]
                  : null;
                return (
                  <div
                    key={`${pr.owner}/${pr.repo}#${pr.number}`}
                    className="pr-row"
                  >
                    <button
                      type="button"
                      className="pr-row-main"
                      onClick={() => onOpenPr(pr.owner, pr.repo, pr.number)}
                    >
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                          <span className="mono muted" style={{ fontSize: 12 }}>
                            {applied.preset === 'repo' ? `#${pr.number}` : `${pr.repo}#${pr.number}`}
                          </span>
                          <strong className="pr-row-title">{pr.title}</strong>
                          {pr.draft && <span className="pill pill-draft">Draft</span>}
                        </div>
                        <div className="muted pr-row-meta">
                          <span>by <strong>@{pr.author}</strong></span>
                          {pr.headRef && pr.baseRef && (
                            <span className="mono">
                              {pr.headRef} → {pr.baseRef}
                            </span>
                          )}
                          {(pr.additions !== undefined || pr.changedFiles !== undefined) && (
                            <span className="mono">
                              <span className="add-stat">+{pr.additions ?? 0}</span>{' '}
                              <span className="del-stat">-{pr.deletions ?? 0}</span>
                              {pr.changedFiles !== undefined && ` · ${pr.changedFiles}f`}
                            </span>
                          )}
                          <span>updated {new Date(pr.updatedAt).toLocaleDateString()}</span>
                        </div>
                      </div>

                      <div className="pr-row-badges">
                        {complexityMeta && (
                          <span
                            className={`pill ${complexityMeta.className}`}
                            style={{ fontSize: 10.5 }}
                            title={
                              pr.complexityScore !== undefined
                                ? `Complexity score: ${pr.complexityScore}/100`
                                : 'Estimated complexity'
                            }
                          >
                            {complexityMeta.label}
                            {pr.complexityScore !== undefined ? ` · ${pr.complexityScore}` : ''}
                          </span>
                        )}
                        {pr.estimatedReviewMinutes !== undefined && (
                          <span
                            className="pill pill-neutral"
                            style={{ fontSize: 10.5 }}
                            title="Estimated human review time"
                          >
                            <Clock size={10} /> ~{pr.estimatedReviewMinutes}m
                          </span>
                        )}
                        <span
                          className={`pill ${
                            pr.state === 'MERGED'
                              ? 'pill-merged'
                              : pr.state === 'CLOSED'
                                ? 'pill-closed'
                                : 'pill-open'
                          }`}
                          style={{ fontSize: 10.5 }}
                        >
                          {pr.state}
                        </span>
                      </div>
                    </button>

                    <button
                      type="button"
                      className="icon-btn"
                      title="Open PR in new browser window"
                      onClick={() =>
                        window.open(
                          `/pr/${encodeURIComponent(pr.owner)}/${encodeURIComponent(pr.repo)}/${pr.number}`,
                          '_blank',
                          'noopener',
                        )
                      }
                    >
                      <ExternalLink size={13} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Bottom 2-column strip: Recently Viewed & Saved Stacks */}
        <div className="home-bottom-grid">
          {preferences.recentPrs.length > 0 && (
            <section className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <h2 className="card-title" style={{ marginBottom: 0 }}>
                  <Clock size={15} /> Recently Viewed ({preferences.recentPrs.length})
                </h2>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => void onUpdatePreferences({ recentPrs: [] })}
                >
                  Clear
                </button>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                {preferences.recentPrs.slice(0, 6).map((pr) => (
                  <div
                    key={`${pr.owner}/${pr.repo}#${pr.number}`}
                    className="pr-mini-row"
                  >
                    <button
                      type="button"
                      className="pr-mini-btn"
                      onClick={() => onOpenPr(pr.owner, pr.repo, pr.number)}
                    >
                      <span className="mono muted" style={{ fontSize: 11.5, flexShrink: 0 }}>
                        {pr.repo}#{pr.number}
                      </span>
                      <span className="pr-mini-title">{pr.title}</span>
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      title="Remove from history"
                      onClick={() =>
                        void onUpdatePreferences({
                          recentPrs: preferences.recentPrs.filter(
                            (item) =>
                              !(
                                item.owner === pr.owner &&
                                item.repo === pr.repo &&
                                item.number === pr.number
                              ),
                          ),
                        })
                      }
                    >
                      <X size={12} />
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}

          <section className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h2 className="card-title" style={{ marginBottom: 0 }}>
                <Layers size={15} /> Saved PR Stacks ({stacks.length})
              </h2>
              <span className="muted" style={{ fontSize: 11.5, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <Sparkles size={12} /> Open inside any PR&apos;s Stack tab
              </span>
            </div>

            {stacks.length === 0 ? (
              <div className="muted" style={{ fontSize: 12.5 }}>
                Open any PR and switch to its <strong>Stack</strong> tab to inspect linked PRs, stack complexity, and combined reports.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {stacks.map((stack) => (
                  <button
                    key={stack.id}
                    type="button"
                    className="pr-mini-row"
                    style={{ cursor: 'pointer', justifyContent: 'space-between', textAlign: 'left' }}
                    onClick={() => {
                      const first = stack.orderedPrNumbers[0];
                      if (first) {
                        onOpenPr(stack.owner, stack.repo, first, stack.id);
                      } else {
                        onOpenStack(stack.id);
                      }
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 12.5 }}>{stack.name}</div>
                      <div className="mono muted" style={{ fontSize: 11 }}>
                        {stack.owner}/{stack.repo} · {stack.orderedPrNumbers.map((n) => `#${n}`).join(' → ')}
                      </div>
                    </div>
                    <ArrowRight size={13} className="muted" />
                  </button>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Footer auth pill */}
        {diagnostics?.authenticated && (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 11.5 }} className="muted">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <CheckCircle2 size={13} style={{ color: 'var(--success)' }} />
              GitHub CLI authenticated on <strong>{diagnostics.host}</strong>
              {diagnostics.login ? ` as @${diagnostics.login}` : ''}
            </span>
            <span>Local-only · 127.0.0.1</span>
          </div>
        )}
      </div>
    </div>
  );
}
