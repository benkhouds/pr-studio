import { useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BookOpen, Layers } from 'lucide-react';
import type { CodeCitation, PrStack, RecapDocument, SessionInfo } from '@pr-studio/contracts';
import { api } from '../api/client';
import { RecapPanel } from '../features/recaps/RecapPanel';

interface StackWorkspacePageProps {
  stacks: PrStack[];
  sessionInfo?: SessionInfo;
  prCreditWarningThreshold?: number;
  onRefreshStacks: () => Promise<void>;
  onOpenSettings: () => void;
}

export function StackWorkspacePage({
  stacks,
  sessionInfo,
  prCreditWarningThreshold,
  onOpenSettings,
}: StackWorkspacePageProps) {
  const { stackId } = useParams<{ stackId: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<'analysis' | 'recap'>(searchParams.get('tab') === 'recap' ? 'recap' : 'analysis');

  const activeStackId = stackId ?? stacks[0]?.id ?? null;

  const analysisQuery = useQuery({
    queryKey: ['stack-analysis', activeStackId],
    enabled: Boolean(activeStackId),
    queryFn: () => api.analyzeStack(activeStackId!),
  });

  const complexityQuery = useQuery({
    queryKey: ['stack-complexity', activeStackId],
    enabled: Boolean(activeStackId),
    queryFn: () => api.getStackComplexity(activeStackId!),
  });

  const previewQuery = useQuery({
    queryKey: ['stack-recap-preview', activeStackId],
    enabled: Boolean(activeStackId) && tab === 'recap',
    queryFn: () => api.previewStackRecap(activeStackId!),
  });

  const recapsQuery = useQuery({
    queryKey: ['stack-recaps', activeStackId],
    enabled: Boolean(activeStackId) && tab === 'recap',
    queryFn: () => api.listStackRecaps(activeStackId!),
  });

  const recapGenerationStatusQuery = useQuery({
    queryKey: ['stack-recap-generation-status', activeStackId],
    enabled: Boolean(activeStackId),
    refetchInterval: (query) =>
      query.state.data?.status === 'in_progress' ? 1000 : false,
    queryFn: () => api.getStackRecapGenerationStatus(activeStackId!),
  });

  const usageQuery = useQuery({
    queryKey: ['stack-usage', activeStackId, recapGenerationStatusQuery.data?.updatedAt],
    enabled: Boolean(activeStackId),
    queryFn: () => api.getStackUsage(activeStackId!),
    refetchInterval: recapGenerationStatusQuery.data?.status === 'in_progress' ? 2000 : false,
  });

  const handleFollowCitation = (citation: CodeCitation) => {
    const stack = analysisQuery.data?.stack;
    if (!stack) return;
    const params = new URLSearchParams({
      file: citation.path,
      side: citation.side,
      line: String(citation.startLine),
      endLine: String(citation.endLine),
      stack: stack.id,
      fromStackRecap: '1',
    });
    navigate(
      `/pr/${encodeURIComponent(stack.owner)}/${encodeURIComponent(stack.repo)}/${citation.prNumber}?${params.toString()}`,
    );
  };

  return (
    <div className="main-pane">
      <div className="view-tabs">
        <button
          type="button"
          className={`view-tab ${tab === 'analysis' ? 'active' : ''}`}
          onClick={() => setTab('analysis')}
        >
          <Layers size={14} /> Stack Overview &amp; Order
        </button>
        <button
          type="button"
          className={`view-tab ${tab === 'recap' ? 'active' : ''}`}
          onClick={() => setTab('recap')}
          disabled={!activeStackId}
        >
          <BookOpen size={14} /> Combined Stack Recap
        </button>
      </div>

      {tab === 'analysis' ? (
        <div style={{ flex: 1, overflowY: 'auto', padding: 24 }}>
          {analysisQuery.isLoading && <div className="muted">Loading stack…</div>}
          {analysisQuery.error && <div className="banner banner-danger">{analysisQuery.error instanceof Error ? analysisQuery.error.message : 'Failed to load stack.'}</div>}
          {analysisQuery.data && (
            <div style={{ maxWidth: 960, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 10 }}>
              <h2>{analysisQuery.data.stack.name}</h2>
              {analysisQuery.data.warnings.map((warning) => <div className="banner banner-warning" key={warning}>{warning}</div>)}
              {analysisQuery.data.entries.map((entry) => (
                <div className="card" key={entry.prNumber}>
                  <strong>#{entry.prNumber} {entry.title}</strong>
                  <div className="muted mono">{entry.headRef} → {entry.baseRef}</div>
                  <button type="button" className="btn btn-sm" onClick={() => navigate(`/pr/${encodeURIComponent(analysisQuery.data.stack.owner)}/${encodeURIComponent(analysisQuery.data.stack.repo)}/${entry.prNumber}?stack=${encodeURIComponent(analysisQuery.data.stack.id)}`)}>Review PR</button>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <RecapPanel
          title={`Stack Recap — ${analysisQuery.data?.stack.name ?? ''}`}
          subtitle="Cross-PR functional narrative, architectural layers, and verified citations pointing directly into the PR that introduced each change."
          preview={previewQuery.data}
          recaps={recapsQuery.data ?? []}
          isLoading={recapsQuery.isLoading}
          complexity={complexityQuery.data}
          usage={usageQuery.data}
          prCreditWarningThreshold={prCreditWarningThreshold}
          sessionInfo={sessionInfo}
          generationStatus={recapGenerationStatusQuery.data}
          onCancelGeneration={async () => { await api.cancelStackRecap(activeStackId!); }}
          onRefreshGenerationStatus={async () => {
            const status = await recapGenerationStatusQuery.refetch();
            if (status.data?.status === 'succeeded') {
              await queryClient.invalidateQueries({
                queryKey: ['stack-recaps', activeStackId],
              });
            }
          }}
          onGenerate={async (opts, signal) => {
            const created = await api.generateStackRecap(activeStackId!, opts, signal);
            await Promise.all([
              queryClient.invalidateQueries({ queryKey: ['stack-recaps', activeStackId] }),
              queryClient.invalidateQueries({ queryKey: ['stack-usage', activeStackId] }),
            ]);
            return created;
          }}
          onSaveEdits={async (recapId: string, editedDocument: RecapDocument) => {
            const updated = await api.saveRecapEdits(recapId, editedDocument);
            await queryClient.invalidateQueries({ queryKey: ['stack-recaps', activeStackId] });
            return updated;
          }}
          onFollowCitation={handleFollowCitation}
          onOpenSettings={onOpenSettings}
        />
      )}
    </div>
  );
}
