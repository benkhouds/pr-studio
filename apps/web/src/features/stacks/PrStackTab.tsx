import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  BookOpen,
  Clock,
  ExternalLink,
  GitBranch,
  Layers,
  Plus,
  RefreshCw,
} from 'lucide-react';
import type {
  CodeCitation,
  DiscoveredStack,
  RecapDocument,
  SessionInfo,
} from '@pr-studio/contracts';
import { api } from '../../api/client';
import { RecapPanel } from '../recaps/RecapPanel';
import { ComplexityCard } from '../recaps/RecapInsightsCards';

interface PrStackTabProps {
  owner: string;
  repo: string;
  currentPrNumber: number;
  stackId: string | null;
  discoveredStack?: DiscoveredStack;
  isLoadingDiscovery: boolean;
  isRefreshingDiscovery: boolean;
  sessionInfo?: SessionInfo;
  prCreditWarningThreshold?: number;
  onRefreshDiscovery: () => Promise<void>;
  onOpenPrTab: (
    owner: string,
    repo: string,
    prNumber: number,
    options?: {
      title?: string;
      stackId?: string;
      file?: string;
      side?: 'LEFT' | 'RIGHT';
      line?: number;
      endLine?: number;
      tab?: 'overview' | 'story' | 'review' | 'chat' | 'stack';
    },
  ) => void;
  onOpenSettings: () => void;
}

function openPrInNewWindow(
  owner: string,
  repo: string,
  prNumber: number,
  options?: { stackId?: string; file?: string; side?: string; line?: number; endLine?: number },
): void {
  const params = new URLSearchParams();
  if (options?.stackId) params.set('stack', options.stackId);
  if (options?.file) params.set('file', options.file);
  if (options?.side) params.set('side', options.side);
  if (options?.line) params.set('line', String(options.line));
  if (options?.endLine) params.set('endLine', String(options.endLine));
  const qs = params.toString();
  const url = `${window.location.origin}/pr/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${prNumber}${qs ? `?${qs}` : ''}`;
  window.open(url, '_blank', 'noopener,noreferrer');
}

export function PrStackTab({
  owner,
  repo,
  currentPrNumber,
  stackId,
  discoveredStack,
  isLoadingDiscovery,
  isRefreshingDiscovery,
  sessionInfo,
  prCreditWarningThreshold,
  onRefreshDiscovery,
  onOpenPrTab,
  onOpenSettings,
}: PrStackTabProps) {
  const queryClient = useQueryClient();
  const [subView, setSubView] = useState<'overview' | 'report'>('overview');
  const [preparedStackId, setPreparedStackId] = useState<string | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [prepareError, setPrepareError] = useState<string | null>(null);
  const effectiveStackId = stackId ?? preparedStackId;
  const openReport = async () => {
    if (effectiveStackId) { setSubView('report'); return; }
    setPreparing(true);
    setPrepareError(null);
    try {
      const stack = await api.preparePrStackRecap(owner, repo, currentPrNumber);
      setPreparedStackId(stack.id);
      setSubView('report');
    } catch (error) {
      setPrepareError(error instanceof Error ? error.message : 'Could not prepare the discovered stack.');
    } finally {
      setPreparing(false);
    }
  };

  const analysisQuery = useQuery({
    queryKey: ['stack-analysis', effectiveStackId],
    enabled: Boolean(effectiveStackId),
    queryFn: () => api.analyzeStack(effectiveStackId!),
  });

  const complexityQuery = useQuery({
    queryKey: ['stack-complexity', effectiveStackId],
    enabled: Boolean(effectiveStackId),
    queryFn: () => api.getStackComplexity(effectiveStackId!),
  });

  const previewQuery = useQuery({
    queryKey: ['stack-recap-preview', effectiveStackId],
    enabled: Boolean(effectiveStackId) && subView === 'report',
    queryFn: () => api.previewStackRecap(effectiveStackId!),
  });

  const recapsQuery = useQuery({
    queryKey: ['stack-recaps', effectiveStackId],
    enabled: Boolean(effectiveStackId) && subView === 'report',
    queryFn: () => api.listStackRecaps(effectiveStackId!),
  });

  const recapGenStatusQuery = useQuery({
    queryKey: ['stack-recap-generation-status', effectiveStackId],
    enabled: Boolean(effectiveStackId),
    refetchInterval: (q) => (q.state.data?.status === 'in_progress' ? 1000 : false),
    queryFn: () => api.getStackRecapGenerationStatus(effectiveStackId!),
  });

  const stackUsageQuery = useQuery({
    queryKey: ['stack-usage', effectiveStackId, recapGenStatusQuery.data?.updatedAt],
    enabled: Boolean(effectiveStackId),
    queryFn: () => api.getStackUsage(effectiveStackId!),
  });

  const handleFollowCitation = (citation: CodeCitation) => {
    onOpenPrTab(owner, repo, citation.prNumber, {
      stackId: effectiveStackId ?? undefined,
      file: citation.path,
      side: citation.side,
      line: citation.startLine,
      endLine: citation.endLine,
      tab: 'review',
    });
  };

  if (isLoadingDiscovery && !effectiveStackId) {
    return (
      <div style={{ padding: 36, textAlign: 'center' }} className="muted">
        Discovering PR stack relationships for #{currentPrNumber}…
      </div>
    );
  }

  const orderedNumbers =
    analysisQuery.data?.stack.orderedPrNumbers ??
    discoveredStack?.prs.map((p) => p.number) ??
    [];

  if (orderedNumbers.length <= 1) {
    return (
      <div style={{ flex: 1, overflowY: 'auto', padding: '28px 32px' }}>
        <div className="card" style={{ maxWidth: 680, margin: '0 auto', textAlign: 'center', padding: 32 }}>
          <Layers size={28} style={{ color: 'var(--text-muted)', marginBottom: 10 }} />
          <h3 style={{ margin: '0 0 6px', fontSize: 16 }}>Standalone Pull Request</h3>
          <p className="muted" style={{ fontSize: 13, marginBottom: 16 }}>
            No parent or child stacked PRs were detected for <strong>{owner}/{repo}#{currentPrNumber}</strong>.
            If you recently stacked another PR onto this branch, re-run discovery.
          </p>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={isRefreshingDiscovery}
            onClick={() => void onRefreshDiscovery()}
          >
            <RefreshCw size={13} /> {isRefreshingDiscovery ? 'Scanning…' : 'Re-scan Stack'}
          </button>
        </div>
      </div>
    );
  }

  const complexity = complexityQuery.data;
  const estStackMinutes = complexity
    ? Math.max(
        5,
        Math.round(
          3 +
            (complexity.netFunctionalAdditions + complexity.netFunctionalDeletions) / 35 +
            complexity.uniqueFunctionalFiles * 0.9,
        ),
      )
    : null;

  const perPrScoreMap = new Map(
    (complexity?.perPrScores ?? []).map((p) => [p.prNumber, p]),
  );
  const entries = analysisQuery.data?.entries ?? discoveredStack?.prs.map((pr) => ({
    prNumber: pr.number, title: pr.title, headRef: pr.headRef, baseRef: pr.baseRef,
  })) ?? [];

  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0, overflow: 'hidden' }}>
      {/* Inline Stack sub-header */}
      <div className="stack-inline-bar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 650, fontSize: 13 }}>
            <Layers size={14} style={{ color: 'var(--accent)' }} />
            {analysisQuery.data?.stack.name ?? `Stack (${orderedNumbers.length} PRs)`}
          </span>
          {complexity && (
            <>
              <span
                className={`pill ${
                  complexity.tier === 'critical'
                    ? 'pill-danger'
                    : complexity.tier === 'high'
                      ? 'pill-warning'
                      : complexity.tier === 'medium'
                        ? 'pill-accent'
                        : 'pill-open'
                }`}
                style={{ fontSize: 11 }}
              >
                Stack Score {complexity.score}/100 ({complexity.tier})
              </span>
              {estStackMinutes && (
                <span className="pill pill-neutral" style={{ fontSize: 11 }}>
                  <Clock size={11} /> ~{estStackMinutes} min review
                </span>
              )}
            </>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <div className="segmented">
            <button
              type="button"
              className={subView === 'overview' ? 'active' : ''}
              onClick={() => setSubView('overview')}
            >
              <Layers size={12} /> Stack PRs &amp; Score
            </button>
            <button
              type="button"
              className={subView === 'report' ? 'active' : ''}
              disabled={preparing}
              onClick={() => void openReport()}
            >
              <BookOpen size={12} /> Stack Report
            </button>
          </div>
          <button
            type="button"
            className="btn btn-sm"
            disabled={isRefreshingDiscovery}
            onClick={() => void onRefreshDiscovery()}
            title="Re-scan stack branches and relationships"
          >
            <RefreshCw size={12} /> {isRefreshingDiscovery ? 'Scanning…' : 'Refresh'}
          </button>
        </div>
      </div>

      {prepareError && <div className="banner banner-danger" role="alert">{prepareError}</div>}
      {analysisQuery.error && <div className="banner banner-danger" role="alert">
        {analysisQuery.error instanceof Error ? analysisQuery.error.message : 'Could not load stack details.'}
      </div>}
      {subView === 'overview' || !effectiveStackId ? (
        <div style={{ flex: 1, overflowY: 'auto', padding: '20px 24px 40px' }}>
          <div style={{ maxWidth: 960, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
            {complexity && <ComplexityCard complexity={complexity} />}

            {analysisQuery.data?.warnings && analysisQuery.data.warnings.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {analysisQuery.data.warnings.map((w, i) => (
                  <div key={i} className="banner banner-warning">
                    <AlertTriangle size={14} />
                    <span>{w}</span>
                  </div>
                ))}
              </div>
            )}

            <section className="card">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
                <h3 className="card-title" style={{ margin: 0 }}>
                  Ordered Stack ({analysisQuery.data?.entries.length ?? orderedNumbers.length} PRs · Base → Head)
                </h3>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={preparing}
                  onClick={() => void openReport()}
                >
                  <BookOpen size={13} /> Generate Stack Report
                </button>
              </div>

              {analysisQuery.isLoading ? (
                <div className="muted" style={{ padding: 12 }}>Loading stack details…</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {entries.map((entry, idx) => {
                    const isCurrent = entry.prNumber === currentPrNumber;
                    const prScore = perPrScoreMap.get(entry.prNumber);
                    return (
                      <div
                        key={entry.prNumber}
                        className={`stack-pr-row ${isCurrent ? 'current' : ''}`}
                      >
                        <div className="stack-pr-index">{idx + 1}</div>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                            <strong className="mono" style={{ fontSize: 12.5 }}>#{entry.prNumber}</strong>
                            <span style={{ fontWeight: 600, fontSize: 13 }}>{entry.title}</span>
                            {isCurrent && (
                              <span className="pill pill-accent" style={{ fontSize: 10 }}>Current Tab</span>
                            )}
                            {prScore && (
                              <span
                                className={`pill ${
                                  prScore.tier === 'critical'
                                    ? 'pill-danger'
                                    : prScore.tier === 'high'
                                      ? 'pill-warning'
                                      : prScore.tier === 'medium'
                                        ? 'pill-accent'
                                        : 'pill-open'
                                }`}
                                style={{ fontSize: 10 }}
                              >
                                {prScore.score}/100 {prScore.tier}
                              </span>
                            )}
                          </div>
                          <div className="muted mono" style={{ fontSize: 11.5, marginTop: 3, display: 'flex', alignItems: 'center', gap: 6 }}>
                            <GitBranch size={11} />
                            <span>{entry.headRef} → {entry.baseRef}</span>
                          </div>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                          {!isCurrent && (
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              onClick={() =>
                                onOpenPrTab(owner, repo, entry.prNumber, {
                                  title: entry.title,
                                  stackId: effectiveStackId ?? undefined,
                                })
                              }
                            >
                              <Plus size={12} /> Open Tab
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() =>
                              openPrInNewWindow(owner, repo, entry.prNumber, {
                                stackId: effectiveStackId ?? undefined,
                              })
                            }
                            title="Open this PR in a new browser window"
                          >
                            <ExternalLink size={12} /> New Window
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        </div>
      ) : (
        <RecapPanel
          title={`Stack Report — ${analysisQuery.data?.stack.name ?? ''}`}
          subtitle="Combined cross-PR report with clickable citations that open the target PR right in a PR tab."
          preview={previewQuery.data}
          recaps={recapsQuery.data ?? []}
          isLoading={recapsQuery.isLoading}
          complexity={complexityQuery.data}
          usage={stackUsageQuery.data}
          prCreditWarningThreshold={prCreditWarningThreshold}
          sessionInfo={sessionInfo}
          generationStatus={recapGenStatusQuery.data}
          onCancelGeneration={async () => {
            await api.cancelStackRecap(effectiveStackId);
          }}
          onRefreshGenerationStatus={async () => {
            const status = await recapGenStatusQuery.refetch();
            if (status.data?.status === 'succeeded') {
              await queryClient.invalidateQueries({ queryKey: ['stack-recaps', effectiveStackId] });
              await queryClient.invalidateQueries({ queryKey: ['stack-usage', effectiveStackId] });
            }
          }}
          onGenerate={async (options) => {
            const recap = await api.generateStackRecap(effectiveStackId, options);
            await queryClient.invalidateQueries({ queryKey: ['stack-recaps', effectiveStackId] });
            await queryClient.invalidateQueries({ queryKey: ['stack-usage', effectiveStackId] });
            await queryClient.invalidateQueries({
              queryKey: ['stack-recap-generation-status', effectiveStackId],
            });
            return recap;
          }}
          onSaveEdits={async (recapId: string, editedDocument: RecapDocument) => {
            const updated = await api.saveRecapEdits(recapId, editedDocument);
            await queryClient.invalidateQueries({ queryKey: ['stack-recaps', effectiveStackId] });
            return updated;
          }}
          onFollowCitation={handleFollowCitation}
          onOpenSettings={onOpenSettings}
        />
      )}
    </div>
  );
}
