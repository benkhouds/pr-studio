import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  Bot,
  CheckCircle2,
  Edit3,
  FolderGit2,
  Info,
  Loader2,
  Play,
  Plus,
  RotateCcw,
  Settings2,
  StopCircle,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AgentReviewFinding,
  AgentReviewRun,
  CodeCitation,
  PullRequestSnapshot,
  ReasoningEffort,
  UserPreferences,
} from '@pr-studio/contracts';
import { api } from '../../api/client';
import { formatModelOptionLabel, useAiModels } from '../../api/useAiModels';
import { useToast } from '../../shared/ui/ToastContext';
import { renderAgentIcon } from './AgentsPage';

interface PrAgentsPanelProps {
  owner: string;
  repo: string;
  prNumber: number;
  snapshot: PullRequestSnapshot;
  preferences: UserPreferences;
  draftCount: number;
  onFollowCitation: (citation: CodeCitation) => void;
  onOpenPublish: () => void;
  onOpenManageAgents: () => void;
}

const SEVERITY_ORDER: Record<AgentReviewFinding['severity'], number> = {
  critical: 0,
  warning: 1,
  suggestion: 2,
};

function formatLocation(finding: AgentReviewFinding): string {
  if (!finding.path) return 'General PR comment';
  const line =
    finding.startLine && finding.endLine
      ? finding.startLine === finding.endLine
        ? `:${finding.startLine}`
        : `:${finding.startLine}-${finding.endLine}`
      : finding.endLine
        ? `:${finding.endLine}`
        : '';
  return `${finding.path}${line}`;
}

export function PrAgentsPanel({
  owner,
  repo,
  prNumber,
  snapshot,
  preferences,
  draftCount,
  onFollowCitation,
  onOpenPublish,
  onOpenManageAgents,
}: PrAgentsPanelProps) {
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const { copilotModels, claudeModels } = useAiModels();

  const agentsQuery = useQuery({
    queryKey: ['review-agents'],
    queryFn: () => api.listReviewAgents(),
  });

  const runsQuery = useQuery({
    queryKey: ['pr-agent-runs', owner, repo, prNumber],
    queryFn: () => api.listAgentReviewRuns(owner, repo, prNumber),
    refetchInterval: (query) => {
      const data = query.state.data;
      return data?.some((r) => r.status === 'running') ? 2000 : false;
    },
  });

  const agents = useMemo(() => agentsQuery.data ?? [], [agentsQuery.data]);
  const runs = useMemo(() => runsQuery.data ?? [], [runsQuery.data]);

  const [selectedAgentIds, setSelectedAgentIds] = useState<string[] | null>(null);
  const [usePrCheckout, setUsePrCheckout] = useState(true);
  const [modelOverride, setModelOverride] = useState('');
  const [effortOverride, setEffortOverride] = useState<ReasoningEffort | ''>('');
  const [launching, setLaunching] = useState(false);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [editingFindingId, setEditingFindingId] = useState<string | null>(null);
  const [editingBody, setEditingBody] = useState('');
  const [busyFindingId, setBusyFindingId] = useState<string | null>(null);

  const prevRunningIdsRef = useRef<Set<string>>(new Set());

  // Automatically refresh drafts and usage when any running agent finishes.
  useEffect(() => {
    const runningNow = new Set(runs.filter((r) => r.status === 'running').map((r) => r.id));
    let anyFinished = false;
    for (const prevId of prevRunningIdsRef.current) {
      if (!runningNow.has(prevId)) {
        anyFinished = true;
        break;
      }
    }
    prevRunningIdsRef.current = runningNow;
    if (anyFinished) {
      void queryClient.invalidateQueries({ queryKey: ['pr-drafts', owner, repo, prNumber] });
      void queryClient.invalidateQueries({ queryKey: ['pr-usage', owner, repo, prNumber] });
    }
  }, [runs, owner, repo, prNumber, queryClient]);

  const effectiveSelectedIds = useMemo(() => {
    if (selectedAgentIds !== null) {
      const valid = new Set(agents.map((a) => a.id));
      return selectedAgentIds.filter((id) => valid.has(id));
    }
    return agents.filter((a) => a.defaultEnabled).map((a) => a.id);
  }, [agents, selectedAgentIds]);

  // Group runs: latest run per agent for clean top-level agent tabs, while keeping history accessible.
  const latestRunByAgent = useMemo(() => {
    const map = new Map<string, AgentReviewRun>();
    for (const run of runs) {
      if (!map.has(run.agentId)) {
        map.set(run.agentId, run);
      }
    }
    return Array.from(map.values());
  }, [runs]);

  const activeRun = useMemo(() => {
    if (activeRunId) {
      const found = runs.find((r) => r.id === activeRunId);
      if (found) return found;
    }
    return latestRunByAgent[0] ?? null;
  }, [activeRunId, runs, latestRunByAgent]);

  const activeAgentHistory = useMemo(() => {
    if (!activeRun) return [];
    return runs.filter((r) => r.agentId === activeRun.agentId);
  }, [runs, activeRun]);

  const sortedFindings = useMemo(() => {
    if (!activeRun) return [];
    return [...activeRun.findings].sort((a, b) => {
      if (a.status !== b.status) return a.status === 'active' ? -1 : 1;
      return SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
    });
  }, [activeRun]);

  const isLocalAnalyzer = preferences.aiConfig.provider === 'local-analyzer';
  const isRemoteProvider =
    preferences.aiConfig.provider === 'openai' ||
    preferences.aiConfig.provider === 'openai-compatible' || preferences.aiConfig.provider === 'anthropic';
  const isCliProvider = preferences.aiConfig.provider === 'copilot-cli' || preferences.aiConfig.provider === 'claude-cli';
  const models = preferences.aiConfig.provider === 'claude-cli' ? claudeModels : copilotModels;

  const toggleAgentSelection = (agentId: string) => {
    setSelectedAgentIds(() => {
      const base = effectiveSelectedIds;
      return base.includes(agentId) ? base.filter((id) => id !== agentId) : [...base, agentId];
    });
  };

  const launchAgents = async (agentIds: string[]) => {
    if (agentIds.length === 0) return;
    setLaunching(true);
    try {
      const created = await api.launchAgentReviews(owner, repo, prNumber, {
        agentIds,
        snapshotId: snapshot.snapshotId,
        usePrCheckout,
        modelOverrides: modelOverride
          ? Object.fromEntries(agentIds.map((id) => [id, modelOverride]))
          : undefined,
        effortOverride: isCliProvider ? effortOverride || undefined : undefined,
        approveRemoteTransmission: isRemoteProvider && preferences.aiConfig.remoteEnabled,
      });
      await queryClient.invalidateQueries({ queryKey: ['pr-agent-runs', owner, repo, prNumber] });
      if (created[0]) {
        setActiveRunId(created[0].id);
      }
      notify(
        `Launched ${created.length} review agent${created.length === 1 ? '' : 's'}.`,
        'info',
      );
    } catch (error) {
      notify(
        error instanceof Error ? error.message : 'Could not launch review agents.',
        'error',
      );
    } finally {
      setLaunching(false);
    }
  };

  const handleCancelRun = async (runId: string) => {
    try {
      await api.cancelAgentReviewRun(runId);
      await queryClient.invalidateQueries({ queryKey: ['pr-agent-runs', owner, repo, prNumber] });
      notify('Cancelled agent run.', 'info');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not cancel run.', 'error');
    }
  };

  const handleDeleteRun = async (run: AgentReviewRun, deleteDrafts: boolean) => {
    try {
      await api.deleteAgentReviewRun(run.id, deleteDrafts);
      await queryClient.invalidateQueries({ queryKey: ['pr-agent-runs', owner, repo, prNumber] });
      if (deleteDrafts) {
        await queryClient.invalidateQueries({ queryKey: ['pr-drafts', owner, repo, prNumber] });
      }
      if (activeRunId === run.id) setActiveRunId(null);
      notify(
        deleteDrafts ? 'Deleted run and removed its drafts.' : 'Deleted run (drafts kept).',
        'info',
      );
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not delete run.', 'error');
    }
  };

  const handleFindingAction = async (
    finding: AgentReviewFinding,
    action: 'dismiss' | 'restore-draft' | 'update-comment',
    commentBody?: string,
  ) => {
    setBusyFindingId(finding.id);
    try {
      await api.updateAgentFinding(finding.id, { action, commentBody });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['pr-agent-runs', owner, repo, prNumber] }),
        queryClient.invalidateQueries({ queryKey: ['pr-drafts', owner, repo, prNumber] }),
      ]);
      if (action === 'dismiss') {
        notify('Dismissed finding and removed its local draft.', 'info');
      } else if (action === 'restore-draft') {
        notify('Added finding back to your local drafts.', 'success');
      } else {
        setEditingFindingId(null);
        notify('Updated finding and synced draft comment.', 'success');
      }
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not update finding.', 'error');
    } finally {
      setBusyFindingId(null);
    }
  };

  const openFindingInReview = (finding: AgentReviewFinding) => {
    if (!finding.path) return;
    const startLine = finding.startLine ?? finding.endLine ?? 1;
    const endLine = finding.endLine ?? startLine;
    onFollowCitation({
      id: finding.id,
      owner,
      repo,
      prNumber,
      snapshotId: snapshot.snapshotId,
      path: finding.path,
      side: finding.side ?? 'RIGHT',
      startLine,
      endLine,
      label: formatLocation(finding),
      verified: true,
      outsidePr: finding.outsidePr || undefined,
    });
  };

  const runningCount = runs.filter((r) => r.status === 'running').length;

  return (
    <div className="pr-agents-workspace">
      {/* Top launcher card */}
      <section className="card pr-agents-launcher">
        <div className="pr-agents-launcher-header">
          <div>
            <strong style={{ fontSize: 14, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Bot size={15} style={{ color: 'var(--accent)' }} /> Run Review Agents
            </strong>
            <span className="muted" style={{ fontSize: 12, marginLeft: 8 }}>
              Select agents to run in parallel. Actionable findings are saved to Drafts automatically so they appear in Review &amp; Publish Review.
            </span>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-sm" onClick={onOpenManageAgents}>
              <Settings2 size={13} /> Manage / Create Agents
            </button>
            {draftCount > 0 && (
              <button type="button" className="btn btn-sm btn-primary" onClick={onOpenPublish}>
                Publish Review ({draftCount})
              </button>
            )}
          </div>
        </div>

        {isLocalAnalyzer && (
          <div className="banner banner-warning" style={{ marginTop: 10 }}>
            Switch your AI provider in Settings to Copilot CLI, Claude CLI, or another AI provider to run review agents.
          </div>
        )}

        <div className="pr-agents-chip-list">
          {agents.map((agent) => {
            const checked = effectiveSelectedIds.includes(agent.id);
            const latest = latestRunByAgent.find((r) => r.agentId === agent.id);
            const isRunning = latest?.status === 'running';
            return (
              <label
                key={agent.id}
                className={`pr-agent-chip ${checked ? 'selected' : ''}`}
                title={agent.description || agent.systemInstructions}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={launching || isLocalAnalyzer}
                  onChange={() => toggleAgentSelection(agent.id)}
                />
                {renderAgentIcon(agent.icon, 14)}
                <span className="pr-agent-chip-name">{agent.name}</span>
                <span className="muted" style={{ fontSize: 11 }}>{agent.role}</span>
                {isRunning && <Loader2 size={12} className="spin" style={{ color: 'var(--accent)' }} />}
              </label>
            );
          })}
          {agents.length === 0 && !agentsQuery.isLoading && (
            <button type="button" className="btn btn-sm" onClick={onOpenManageAgents}>
              <Plus size={13} /> Create your first agent
            </button>
          )}
        </div>

        <div className="pr-agents-launcher-actions">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={launching || isLocalAnalyzer || effectiveSelectedIds.length === 0}
              onClick={() => void launchAgents(effectiveSelectedIds)}
            >
              {launching ? (
                <>
                  <Loader2 size={13} className="spin" /> Launching…
                </>
              ) : (
                <>
                  <Play size={13} /> Run {effectiveSelectedIds.length} Agent
                  {effectiveSelectedIds.length === 1 ? '' : 's'}
                </>
              )}
            </button>

            <button
              type="button"
              className="btn btn-sm"
              disabled={agents.length === 0}
              onClick={() =>
                setSelectedAgentIds(
                  effectiveSelectedIds.length === agents.length ? [] : agents.map((a) => a.id),
                )
              }
            >
              {effectiveSelectedIds.length === agents.length ? 'Select none' : 'Select all'}
            </button>

            <label
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}
              title="Requires Copilot or Claude CLI and a linked workspace or managed clone. Some files are excluded from the checkout."
            >
              <input
                type="checkbox"
                checked={usePrCheckout}
                onChange={(e) => setUsePrCheckout(e.target.checked)}
              />
              <FolderGit2 size={13} />
              Search repository code at PR head
              <span className="muted">({usePrCheckout ? 'repository review' : 'diff-only'})</span>
            </label>
            {isCliProvider ? (
              <select aria-label="Review model override" className="select" value={modelOverride}
                onChange={(e) => setModelOverride(e.target.value)}>
                <option value="">Model: agent / workspace default</option>
                {models.filter((model) => model.id !== 'auto').map((model) => (
                  <option key={model.id} value={model.id}>{formatModelOptionLabel(model)}</option>
                ))}
                {modelOverride && !models.some((model) => model.id === modelOverride) && (
                  <option value={modelOverride}>{modelOverride}</option>
                )}
              </select>
            ) : (
              <input aria-label="Review model override" className="input" placeholder="Model: default"
                value={modelOverride} onChange={(e) => setModelOverride(e.target.value)} />
            )}
            {isCliProvider && <select aria-label="Review reasoning effort" className="select" value={effortOverride}
              title="Copilot requires an explicit model that supports the selected effort."
              onChange={(e) => setEffortOverride(e.target.value as ReasoningEffort | '')}>
              <option value="">Effort: default</option>
              <option value="low">Effort: Low</option>
              <option value="medium">Effort: Medium</option>
              <option value="high">Effort: High</option>
              <option value="xhigh">Effort: Extra (xhigh)</option>
            </select>}
          </div>

          {runningCount > 0 && (
            <span className="pill pill-accent" style={{ fontSize: 11 }}>
              <Loader2 size={11} className="spin" /> {runningCount} running
            </span>
          )}
        </div>
      </section>

      {/* Results area: per-agent tabs + selected agent findings */}
      {latestRunByAgent.length === 0 ? (
        <div className="card pr-agents-empty">
          <Bot size={26} style={{ color: 'var(--accent)', opacity: 0.7 }} />
          <strong>No agent runs for this PR yet</strong>
          <p className="muted" style={{ margin: 0, maxWidth: 460, fontSize: 12.5 }}>
            Pick one or more specialist agents above and click <strong>Run</strong>. Each agent reviews the PR independently, shows its results in its own tab below, and saves actionable findings straight to your local review drafts.
          </p>
        </div>
      ) : (
        <div className="pr-agents-results-shell">
          {/* Per-agent selector rail */}
          <div className="pr-agents-tabs" role="tablist" aria-label="Agent review results">
            {latestRunByAgent.map((run) => {
              const isSelected = activeRun?.agentId === run.agentId;
              const activeFindingsCount = run.findings.filter((f) => f.status === 'active').length;
              return (
                <button
                  key={run.agentId}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  className={`pr-agent-result-tab ${isSelected ? 'active' : ''}`}
                  onClick={() => setActiveRunId(run.id)}
                >
                  {renderAgentIcon(run.agentIcon, 14)}
                  <span className="pr-agent-result-tab-title">{run.agentName}</span>
                  {run.status === 'running' ? (
                    <Loader2 size={12} className="spin" style={{ color: 'var(--accent)' }} />
                  ) : run.status === 'failed' ? (
                    <span className="pill pill-danger" style={{ fontSize: 10 }}>Failed</span>
                  ) : run.status === 'cancelled' ? (
                    <span className="pill pill-neutral" style={{ fontSize: 10 }}>Cancelled</span>
                  ) : (
                    <span
                      className={`pill ${activeFindingsCount > 0 ? 'pill-warning' : 'pill-open'}`}
                      style={{ fontSize: 10 }}
                    >
                      {activeFindingsCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {activeRun && (
            <section className="card pr-agent-detail-card">
              <div className="pr-agent-detail-header">
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  {renderAgentIcon(activeRun.agentIcon, 18)}
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <strong style={{ fontSize: 15 }}>{activeRun.agentName}</strong>
                      <span className="pill pill-neutral" style={{ fontSize: 10.5 }}>
                        {activeRun.agentRole}
                      </span>
                      <span className="pill pill-neutral mono" style={{ fontSize: 10.5 }}>
                        {activeRun.model}
                      </span>
                      <span className="pill pill-neutral" style={{ fontSize: 10.5 }}>
                        {activeRun.codeView === 'pr-checkout'
                          ? 'PR checkout'
                          : activeRun.codeView === 'diff-only'
                            ? 'Diff-only'
                            : activeRun.codeAccessMode === 'pr-checkout'
                              ? 'PR checkout requested'
                              : 'Diff-only requested'}
                      </span>
                    </div>
                    <div className="muted" style={{ fontSize: 11.5, marginTop: 2 }}>
                      Commit <code className="mono">{activeRun.headSha.slice(0, 8)}</code>
                      {activeRun.durationMs > 0 && ` · ${(activeRun.durationMs / 1000).toFixed(1)}s`}
                      {activeRun.aiCredits > 0 && ` · ${Number(activeRun.aiCredits.toFixed(2))} credits`}
                      {activeRun.headSha !== snapshot.headSha && ' · Older PR commit'}
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  {activeAgentHistory.length > 1 && (
                    <select
                      className="select"
                      style={{ fontSize: 11.5, height: 28 }}
                      aria-label="Select run history"
                      value={activeRun.id}
                      onChange={(e) => setActiveRunId(e.target.value)}
                    >
                      {activeAgentHistory.map((r, idx) => (
                        <option key={r.id} value={r.id}>
                          {idx === 0 ? 'Latest run' : `Run #${activeAgentHistory.length - idx}`} ·{' '}
                          {r.status} ({r.findings.length})
                        </option>
                      ))}
                    </select>
                  )}

                  {activeRun.status === 'running' ? (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => void handleCancelRun(activeRun.id)}
                    >
                      <StopCircle size={13} /> Cancel
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={launching || isLocalAnalyzer}
                        onClick={() => void launchAgents([activeRun.agentId])}
                      >
                        <RotateCcw size={12} /> Re-run
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        title="Delete run and remove its active drafts"
                        onClick={() => void handleDeleteRun(activeRun, true)}
                      >
                        <Trash2 size={12} /> Clear
                      </button>
                    </>
                  )}
                </div>
              </div>

              {activeRun.status === 'running' && (
                <div className="pr-agent-running-banner" role="status">
                  <Loader2 size={16} className="spin" style={{ color: 'var(--accent)' }} />
                  <div>
                    <strong>{activeRun.agentName} is reviewing this PR…</strong>
                    <div className="muted" style={{ fontSize: 12 }}>
                      You can switch tabs or inspect other agents while this runs. Findings will be added to Drafts automatically when it finishes.
                    </div>
                  </div>
                </div>
              )}

              {activeRun.status === 'failed' && (
                <div className="banner banner-danger" role="alert">
                  {activeRun.error || 'Agent review failed.'}
                </div>
              )}

              {activeRun.status === 'cancelled' && (
                <div className="banner banner-warning">
                  {activeRun.error || 'Agent review was cancelled.'}
                </div>
              )}

              {activeRun.status === 'completed' && (
                <>
                  {activeRun.summary && (
                    <p className="pr-agent-summary">{activeRun.summary}</p>
                  )}

                  {sortedFindings.length === 0 ? (
                    <div className="pr-agent-clean-pass">
                      <CheckCircle2 size={16} style={{ color: 'var(--success)' }} />
                      <span>No issues flagged by {activeRun.agentName}.</span>
                    </div>
                  ) : (
                    <div className="pr-agent-findings-list">
                      {sortedFindings.map((finding) => {
                        const isDismissed = finding.status === 'dismissed';
                        const isEditing = editingFindingId === finding.id;
                        const isBusy = busyFindingId === finding.id;
                        return (
                          <article
                            key={finding.id}
                            className={`pr-agent-finding-card ${isDismissed ? 'dismissed' : ''}`}
                          >
                            <div className="pr-agent-finding-top">
                              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                                <SeverityBadge severity={finding.severity} />
                                <strong style={{ fontSize: 13.5 }}>{finding.title}</strong>
                                {finding.outsidePr && (
                                  <span className="pill pill-neutral" style={{ fontSize: 10 }}>
                                    Workspace file
                                  </span>
                                )}
                              </div>

                              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                {isDismissed ? (
                                  <span className="pill pill-neutral" style={{ fontSize: 10.5 }}>
                                    Dismissed
                                  </span>
                                ) : finding.draftActive ? (
                                  <span className="pill pill-open" style={{ fontSize: 10.5 }}>
                                    <CheckCircle2 size={11} /> In Drafts
                                  </span>
                                ) : (
                                  <span className="pill pill-neutral" style={{ fontSize: 10.5 }}>
                                    Published / Removed
                                  </span>
                                )}
                              </div>
                            </div>

                            <div className="pr-agent-finding-meta">
                              {finding.path ? (
                                <button
                                  type="button"
                                  className="pr-chat-source-link mono"
                                  onClick={() => openFindingInReview(finding)}
                                >
                                  <span>{formatLocation(finding)}</span>
                                  <ArrowUpRight size={12} />
                                </button>
                              ) : (
                                <span className="mono muted" style={{ fontSize: 11.5 }}>
                                  General PR comment
                                </span>
                              )}
                              {finding.anchorNote && (
                                <span className="muted" style={{ fontSize: 11.5 }}>
                                  · {finding.anchorNote}
                                </span>
                              )}
                            </div>

                            {finding.explanation && (
                              <p className="muted" style={{ margin: '6px 0 8px', fontSize: 12.5, lineHeight: 1.5 }}>
                                {finding.explanation}
                              </p>
                            )}

                            {isEditing ? (
                              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 6 }}>
                                <textarea
                                  className="input"
                                  rows={3}
                                  style={{ padding: 8 }}
                                  value={editingBody}
                                  disabled={isBusy}
                                  onChange={(e) => setEditingBody(e.target.value)}
                                />
                                <div style={{ display: 'flex', gap: 6 }}>
                                  <button
                                    type="button"
                                    className="btn btn-sm btn-primary"
                                    disabled={isBusy || !editingBody.trim()}
                                    onClick={() =>
                                      void handleFindingAction(
                                        finding,
                                        'update-comment',
                                        editingBody,
                                      )
                                    }
                                  >
                                    Save comment
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-sm"
                                    disabled={isBusy}
                                    onClick={() => setEditingFindingId(null)}
                                  >
                                    Cancel
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <div className="pr-agent-comment-box">
                                <div className="muted" style={{ fontSize: 11, marginBottom: 4 }}>
                                  Review comment:
                                </div>
                                <div style={{ fontSize: 12.5, whiteSpace: 'pre-wrap', lineHeight: 1.5 }}>
                                  {finding.commentBody}
                                </div>
                              </div>
                            )}

                            <div className="pr-agent-finding-actions">
                              {finding.path && (
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  onClick={() => openFindingInReview(finding)}
                                >
                                  <ArrowUpRight size={12} /> Open in Review
                                </button>
                              )}

                              {!isEditing && (
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  disabled={isBusy}
                                  onClick={() => {
                                    setEditingFindingId(finding.id);
                                    setEditingBody(finding.commentBody);
                                  }}
                                >
                                  <Edit3 size={12} /> Edit comment
                                </button>
                              )}

                              {!isDismissed && finding.draftActive ? (
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  disabled={isBusy}
                                  onClick={() => void handleFindingAction(finding, 'dismiss')}
                                >
                                  <X size={12} /> Dismiss &amp; remove draft
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  className="btn btn-sm btn-primary"
                                  disabled={isBusy}
                                  onClick={() => void handleFindingAction(finding, 'restore-draft')}
                                >
                                  <Plus size={12} /> Add to Drafts
                                </button>
                              )}
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  )}
                </>
              )}
            </section>
          )}
        </div>
      )}
    </div>
  );
}

function SeverityBadge({ severity }: { severity: AgentReviewFinding['severity'] }) {
  if (severity === 'critical') {
    return (
      <span className="pill pill-danger" style={{ fontSize: 10.5 }}>
        <AlertCircle size={11} /> Critical
      </span>
    );
  }
  if (severity === 'warning') {
    return (
      <span className="pill pill-warning" style={{ fontSize: 10.5 }}>
        <AlertTriangle size={11} /> Warning
      </span>
    );
  }
  return (
    <span className="pill pill-accent" style={{ fontSize: 10.5 }}>
      <Info size={11} /> Suggestion
    </span>
  );
}
