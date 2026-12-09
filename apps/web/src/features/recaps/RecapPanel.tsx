import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  BookOpen,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Compass,
  Edit3,
  Eye,
  Layers,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Target,
  X,
} from 'lucide-react';
import type {
  AiProviderKind,
  AiUsageSummary,
  CodeCitation,
  LinkedSpecRecord,
  ModelOptimizationSuggestion,
  PrComplexityScore,
  ReasoningEffort,
  RecapContextPreview,
  RecapDocument,
  RecapGenerationStatus,
  RecapRecord,
  SessionInfo,
  StackComplexityScore,
  UpsertManualSpecInput,
} from '@pr-studio/contracts';
import { useToast } from '../../shared/ui/ToastContext';
import { formatModelOptionLabel, useAiModels } from '../../api/useAiModels';
import { ComplexityCard, LinkedSpecsCard, UsageTelemetryCard } from './RecapInsightsCards';

interface RecapPanelProps {
  stackPanel?: ReactNode;
  title: string;
  subtitle: string;
  preview: RecapContextPreview | undefined;
  recaps: RecapRecord[];
  isLoading: boolean;
  onGenerate: (
    opts: {
      architecturalNotes?: string;
      approveRemoteTransmission: boolean;
      providerOverride?: AiProviderKind;
      modelOverride?: string;
      effortOverride?: ReasoningEffort;
    },
    signal: AbortSignal,
  ) => Promise<RecapRecord>;
  onSaveEdits: (recapId: string, editedDocument: RecapDocument) => Promise<RecapRecord>;
  onFollowCitation: (citation: CodeCitation) => void;
  onOpenSettings: () => void;
  complexity?: PrComplexityScore | StackComplexityScore;
  usage?: AiUsageSummary;
  prCreditWarningThreshold?: number;
  linkedSpecs?: LinkedSpecRecord[];
  onRefreshSpecs?: () => Promise<void>;
  onAddManualSpec?: (input: UpsertManualSpecInput) => Promise<void>;
  onDeleteSpec?: (specId: string) => Promise<void>;
  sessionInfo?: SessionInfo;
  focusedFilePath?: string | null;
  onClearFocusedFile?: () => void;
  onOpenChat?: () => void;
  onOpenGuidedReview?: () => void;
  generationStatus?: RecapGenerationStatus | null;
  onRefreshGenerationStatus?: () => Promise<void>;
  onCancelGeneration?: () => Promise<void>;
}

export function RecapPanel({
  title,
  subtitle,
  preview,
  recaps,
  isLoading,
  onGenerate,
  onSaveEdits,
  onFollowCitation,
  onOpenSettings,
  complexity,
  usage,
  prCreditWarningThreshold,
  linkedSpecs,
  onRefreshSpecs,
  onAddManualSpec,
  onDeleteSpec,
  sessionInfo,
  focusedFilePath,
  onClearFocusedFile,
  onOpenChat,
  onOpenGuidedReview,
  generationStatus,
  onRefreshGenerationStatus,
  onCancelGeneration,
  stackPanel,
}: RecapPanelProps) {
  const { notify } = useToast();
  const { copilotModels, claudeModels } = useAiModels();
  const [selectedRecapId, setSelectedRecapId] = useState<string | null>(null);
  const [showContext, setShowContext] = useState(false);
  const [notes, setNotes] = useState('');
  const [remoteApproved, setRemoteApproved] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [editDraft, setEditDraft] = useState<RecapDocument | null>(null);
  const [savingEdits, setSavingEdits] = useState(false);
  const [providerOverride, setProviderOverride] = useState<AiProviderKind | ''>('');
  const [modelOverride, setModelOverride] = useState<string>('');
  const [effortOverride, setEffortOverride] = useState<ReasoningEffort | ''>('');
  const abortRef = useRef<AbortController | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if ((!generating && generationStatus?.status !== 'in_progress') || !onRefreshGenerationStatus) return;
    const interval = window.setInterval(() => {
      void onRefreshGenerationStatus();
    }, 1000);
    return () => window.clearInterval(interval);
  }, [generating, generationStatus?.status, onRefreshGenerationStatus]);

  useEffect(() => {
    if (generationStatus?.status === 'in_progress') {
      setGenerating(true);
    } else if (!abortRef.current && (generationStatus?.status === 'succeeded' || generationStatus?.status === 'failed')) {
      setGenerating(false);
    }
  }, [generationStatus?.status]);

  useEffect(() => {
    if (recaps.length > 0 && (!selectedRecapId || !recaps.some((r) => r.id === selectedRecapId))) {
      setSelectedRecapId(recaps[0]!.id);
    }
  }, [recaps, selectedRecapId]);

  useEffect(() => {
    if (!focusedFilePath) return;
    window.requestAnimationFrame(() => {
      const target = containerRef.current?.querySelector('[data-recap-file-match="true"]');
      if (target && typeof target.scrollIntoView === 'function') {
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    });
  }, [focusedFilePath, selectedRecapId]);

  const activeRecap = recaps.find((r) => r.id === selectedRecapId) ?? recaps[0] ?? null;
  const activeDocument = activeRecap
    ? activeRecap.editedDocument ?? activeRecap.generatedDocument
    : null;

  const effectiveProvider = providerOverride || preview?.provider;
  const effectiveRequiresRemote =
    effectiveProvider === 'openai' || effectiveProvider === 'anthropic'
      ? true
      : providerOverride
        ? false
        : Boolean(preview?.requiresRemoteApproval);

  const handleApplyRecommendation = (opt: ModelOptimizationSuggestion) => {
    const activeProv = providerOverride || preview?.provider || 'copilot-cli';
    if (activeProv === 'claude-cli') {
      setProviderOverride('claude-cli');
      setModelOverride(opt.recommendedClaudeModel);
    } else if (opt.recommendedTier === 'local') {
      setProviderOverride('copilot-cli');
      setModelOverride(opt.recommendedCopilotModel);
    } else {
      setProviderOverride('copilot-cli');
      setModelOverride(opt.recommendedCopilotModel);
    }
    setEffortOverride(opt.recommendedEffort);
    notify(
      `Selected recommended model (${activeProv === 'claude-cli' ? opt.recommendedClaudeModel : opt.recommendedCopilotModel}) · effort: ${opt.recommendedEffort}`,
      'info',
    );
  };

  const handleGenerate = async () => {
    if (effectiveRequiresRemote && !remoteApproved) {
      setShowContext(true);
      setGenError(
        'Inspect the context scope below and explicitly approve transmitting selected code to the remote AI provider.',
      );
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setGenerating(true);
    setGenError(null);
    void onRefreshGenerationStatus?.();
    try {
      const created = await onGenerate(
        {
          architecturalNotes: notes.trim() || undefined,
          approveRemoteTransmission: remoteApproved,
          providerOverride: providerOverride || undefined,
          modelOverride: modelOverride.trim() || undefined,
          effortOverride: effortOverride || undefined,
        },
        controller.signal,
      );
      setSelectedRecapId(created.id);
      setIsEditing(false);
      await onRefreshGenerationStatus?.();
      notify(`Generated recap revision #${created.revisionNumber}.`, 'success');
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Recap generation failed.';
      setGenError(msg);
      await onRefreshGenerationStatus?.();
      notify(msg, 'error');
    } finally {
      setGenerating(false);
      abortRef.current = null;
    }
  };

  const handleCancelGeneration = async () => {
    if (!onCancelGeneration) {
      abortRef.current?.abort();
      return;
    }
    try {
      await onCancelGeneration();
      await onRefreshGenerationStatus?.();
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Failed to cancel recap generation.', 'error');
    }
  };

  const startEditing = () => {
    if (!activeDocument) return;
    setEditDraft(structuredClone(activeDocument));
    setIsEditing(true);
  };

  const handleSaveEdits = async () => {
    if (!activeRecap || !editDraft) return;
    setSavingEdits(true);
    try {
      await onSaveEdits(activeRecap.id, editDraft);
      setIsEditing(false);
      notify('Saved your recap edits locally.', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Failed to save edits.', 'error');
    } finally {
      setSavingEdits(false);
    }
  };

  return (
    <div
      ref={containerRef}
      style={{ flex: 1, overflowY: 'auto', overflowX: 'hidden', padding: '18px 24px 48px', minWidth: 0 }}
    >
      <div style={{ maxWidth: 940, width: '100%', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
        {stackPanel}
        {/* Header & actions */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            gap: 14,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ minWidth: 0 }}>
            <h2 style={{ margin: 0, fontSize: 18, fontWeight: 650, display: 'flex', alignItems: 'center', gap: 8 }}>
              <BookOpen size={18} />
              {title}
            </h2>
            <p className="muted" style={{ margin: '4px 0 0', fontSize: 12.5 }}>
              {subtitle}
            </p>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <select
              aria-label="Recap provider override"
              className="select mono"
              style={{ width: 'auto', height: 28, padding: '2px 8px', fontSize: 11.5 }}
              value={providerOverride}
              onChange={(e) => {
                setProviderOverride(e.target.value as AiProviderKind | '');
                setModelOverride('');
              }}
            >
              <option value="">
                Default ({preview?.provider ?? 'configured'})
              </option>
              <option value="copilot-cli">
                copilot-cli{sessionInfo?.localClis?.copilot.installed ? ' ●' : ' ○'}
              </option>
              <option value="claude-cli">
                claude-cli{sessionInfo?.localClis?.claude.installed ? ' ●' : ' ○'}
              </option>
            </select>

            {(effectiveProvider === 'copilot-cli' || effectiveProvider === 'claude-cli') && (
              <>
                <select
                  aria-label="Recap model override"
                  className="select mono"
                  style={{ width: 'auto', maxWidth: 260, height: 28, padding: '2px 8px', fontSize: 11.5 }}
                  value={modelOverride}
                  onChange={(e) => setModelOverride(e.target.value)}
                >
                  <option value="">Auto (by complexity)</option>
                  {(effectiveProvider === 'copilot-cli'
                    ? copilotModels.filter((m) => m.id !== 'auto')
                    : claudeModels
                  ).map((m) => (
                    <option key={m.id} value={m.id}>
                      {formatModelOptionLabel(m)}
                    </option>
                  ))}
                  {modelOverride &&
                    !(effectiveProvider === 'copilot-cli' ? copilotModels : claudeModels).some(
                      (m) => m.id === modelOverride,
                    ) && <option value={modelOverride}>{modelOverride}</option>}
                </select>

                <select
                  aria-label="Recap reasoning effort"
                  className="select"
                  style={{ width: 'auto', height: 28, padding: '2px 8px', fontSize: 11.5 }}
                  value={effortOverride}
                  onChange={(e) => setEffortOverride(e.target.value as ReasoningEffort | '')}
                >
                  <option value="">Effort: Auto</option>
                  <option value="low">Effort: Low</option>
                  <option value="medium">Effort: Medium</option>
                  <option value="high">Effort: High</option>
                  <option value="xhigh">Effort: Extra (xhigh)</option>
                </select>
              </>
            )}

            {onOpenGuidedReview && (
              <button type="button" className="btn btn-sm" onClick={onOpenGuidedReview}>
                <Compass size={13} /> Walk through in Guided Mode →
              </button>
            )}

            {onOpenChat && (
              <button type="button" className="btn btn-sm" onClick={onOpenChat}>
                <Bot size={13} /> Ask in Chat
              </button>
            )}

            <button type="button" className="btn btn-sm" onClick={onOpenSettings}>
              Settings
            </button>

            {generating ? (
              <button type="button" className="btn btn-danger btn-sm" onClick={() => void handleCancelGeneration()}>
                <X size={13} /> Cancel
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => void handleGenerate()}
              >
                <Sparkles size={13} />
                {recaps.length > 0 ? 'Regenerate (new revision)' : 'Generate Recap'}
              </button>
            )}
          </div>
        </div>

        {/* Code -> Recap jump highlight banner */}
        {focusedFilePath && (
          <div
            className="banner"
            style={{
              background: 'var(--diff-cite-bg)',
              borderColor: 'var(--diff-cite-border)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 10,
            }}
          >
            <div style={{ fontSize: 12.5 }}>
              <strong>Highlighting recap sections for:</strong>{' '}
              <code className="mono">{focusedFilePath}</code>
            </div>
            {onClearFocusedFile && (
              <button type="button" className="btn btn-sm" onClick={onClearFocusedFile}>
                Clear highlight
              </button>
            )}
          </div>
        )}

        {/* v2 Insights: Complexity & Model Optimization, Token/Cost Telemetry, Linked Tech Specs */}
        {complexity && (
          <ComplexityCard
            complexity={complexity}
            onApplyRecommendation={handleApplyRecommendation}
          />
        )}

        {usage && (
          <UsageTelemetryCard
            usage={usage}
            creditWarningThreshold={prCreditWarningThreshold}
          />
        )}

        {linkedSpecs && (
          <LinkedSpecsCard
            specs={linkedSpecs}
            onRefresh={onRefreshSpecs}
            onAddManual={onAddManualSpec}
            onDelete={onDeleteSpec}
          />
        )}

        {/* AI Context Budget & File Selection inspector */}
        <div className="card" style={{ padding: 14, minWidth: 0 }}>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 10,
              flexWrap: 'wrap',
            }}
          >
            <button
              type="button"
              onClick={() => setShowContext((s) => !s)}
              style={{
                border: 'none',
                background: 'transparent',
                padding: 0,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                fontWeight: 600,
                fontSize: 13,
                cursor: 'pointer',
                textAlign: 'left',
              }}
            >
              {showContext ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
              <Eye size={14} />
              <span>AI prompt context budget</span>
              {preview && (
                <span className="muted" style={{ fontWeight: 400, fontSize: 12 }}>
                  ({preview.includedItems.length} of{' '}
                  {preview.includedItems.length + preview.excludedFiles.length} files sent ·{' '}
                  {Math.min(
                    100,
                    Math.round((preview.totalChars / Math.max(1, preview.maxContextChars)) * 100),
                  )}
                  % of {preview.maxContextChars.toLocaleString()} char limit)
                </span>
              )}
            </button>
            {preview?.isRemoteProvider ? (
              <span className="pill" style={{ background: 'var(--warning-bg)', color: 'var(--warning-fg)' }}>
                Remote AI provider
              </span>
            ) : (
              <span className="pill pill-open">Local only · no external upload</span>
            )}
          </div>

          {showContext && preview && (
            <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
              {/* Plain-language explanation + visual budget meter */}
              <div
                style={{
                  padding: '9px 11px',
                  borderRadius: 'var(--radius-sm)',
                  background: 'var(--bg-subtle)',
                  border: '1px solid var(--border-subtle)',
                  fontSize: 12,
                  lineHeight: 1.5,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                <div className="muted">
                  <strong style={{ color: 'var(--text-primary)' }}>How code is sent:</strong>{' '}
                  <strong>All functional code files are sent in full</strong> (no per-file size cap).
                  If a PR exceeds a single prompt window, it automatically switches to chunked
                  layer-batched map-reduce. Only translation/locale files, binaries, lockfiles, and
                  secrets like <code>.env</code> are omitted from the prompt — every file remains
                  reviewable in the <em>Files</em> tab.
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <div
                    style={{
                      flex: 1,
                      minWidth: 160,
                      height: 6,
                      borderRadius: 999,
                      background: 'var(--border-subtle)',
                      overflow: 'hidden',
                    }}
                  >
                    <div
                      style={{
                        width: `${Math.min(100, Math.round((preview.totalChars / Math.max(1, preview.maxContextChars)) * 100))}%`,
                        height: '100%',
                        background:
                          preview.excludedFiles.some((f) =>
                            f.reason.toLowerCase().includes('budget'),
                          )
                            ? 'var(--warning-fg)'
                            : 'var(--accent)',
                      }}
                    />
                  </div>
                  <span className="mono muted" style={{ fontSize: 11.5 }}>
                    {preview.totalChars.toLocaleString()} / {preview.maxContextChars.toLocaleString()} chars
                  </span>
                  <button type="button" className="btn btn-sm" onClick={onOpenSettings}>
                    Adjust limit in Settings
                  </button>
                </div>
              </div>

              <div>
                <label htmlFor="recap-arch-notes" style={{ fontSize: 12, fontWeight: 600 }}>
                  Optional focus notes for this recap
                </label>
                <input
                  id="recap-arch-notes"
                  className="input"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="e.g. Pay attention to authentication boundaries and SQLite migration safety..."
                  style={{ marginTop: 4 }}
                />
              </div>

              {preview.requiresRemoteApproval && (
                <label
                  className="banner banner-warning"
                  style={{ cursor: 'pointer', alignItems: 'center' }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <input
                      type="checkbox"
                      checked={remoteApproved}
                      onChange={(e) => setRemoteApproved(e.target.checked)}
                    />
                    <span>
                      I have inspected the included files below and approve sending this bounded
                      context to remote provider <strong>{preview.provider}</strong>.
                    </span>
                  </div>
                </label>
              )}

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
                  gap: 12,
                  minWidth: 0,
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>
                    Sent to recap generator ({preview.includedItems.length})
                  </div>
                  <div
                    style={{
                      maxHeight: 170,
                      overflowY: 'auto',
                      overflowX: 'hidden',
                      border: '1px solid var(--border-subtle)',
                      borderRadius: 'var(--radius-sm)',
                      padding: 6,
                      fontSize: 11.5,
                    }}
                    className="mono"
                  >
                    {preview.includedItems.map((item) => (
                      <div
                        key={`${item.prNumber}:${item.path}`}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: 8,
                          padding: '3px 2px',
                          minWidth: 0,
                        }}
                      >
                        <span
                          title={`#${item.prNumber} ${item.path}`}
                          style={{
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                            minWidth: 0,
                            flex: 1,
                          }}
                        >
                          #{item.prNumber} {item.path}
                        </span>
                        <span className="muted" style={{ flexShrink: 0, fontSize: 11 }}>
                          {item.attribution ? `${item.attribution} · ` : ''}
                          {item.chars.toLocaleString()}c
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>
                    Omitted from prompt ({preview.excludedFiles.length})
                  </div>
                  <div
                    style={{
                      maxHeight: 170,
                      overflowY: 'auto',
                      overflowX: 'hidden',
                      border: '1px solid var(--border-subtle)',
                      borderRadius: 'var(--radius-sm)',
                      padding: 6,
                      fontSize: 11.5,
                    }}
                  >
                    {preview.excludedFiles.length === 0 ? (
                      <span className="muted">All changed files fit inside the prompt budget.</span>
                    ) : (
                      preview.excludedFiles.map((ex) => {
                        const lower = ex.reason.toLowerCase();
                        const badge = lower.includes('secret') || lower.includes('sensitive')
                          ? { label: 'Protected', bg: 'var(--danger-bg)', fg: 'var(--danger-fg)' }
                          : lower.includes('budget')
                            ? { label: 'Over budget', bg: 'var(--warning-bg)', fg: 'var(--warning-fg)' }
                            : { label: 'Noise / asset', bg: 'var(--bg-hover)', fg: 'var(--text-secondary)' };
                        return (
                          <div
                            key={ex.path}
                            style={{
                              display: 'flex',
                              flexDirection: 'column',
                              gap: 2,
                              padding: '4px 2px',
                              borderBottom: '1px solid var(--border-subtle)',
                              minWidth: 0,
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, minWidth: 0 }}>
                              <span
                                className="mono"
                                title={ex.path}
                                style={{
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                  minWidth: 0,
                                  flex: 1,
                                }}
                              >
                                {ex.path}
                              </span>
                              <span
                                className="pill"
                                style={{
                                  background: badge.bg,
                                  color: badge.fg,
                                  fontSize: 10,
                                  padding: '0 6px',
                                  flexShrink: 0,
                                }}
                              >
                                {badge.label}
                              </span>
                            </div>
                            <span className="muted" style={{ fontSize: 11, overflowWrap: 'anywhere' }}>
                              {ex.reason}
                            </span>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {genError && (
          <div className="banner banner-danger">
            <span>{genError}</span>
          </div>
        )}
        {!genError && generationStatus?.status === 'failed' && generationStatus.error && (
          <div className="banner banner-danger">{generationStatus.error}</div>
        )}

        {generationStatus?.status === 'in_progress' && (
          <div className="banner banner-warning">
            <RefreshCw size={14} className="spin" />
            <span>Recap generation is in progress. The result will appear automatically when it finishes.</span>
          </div>
        )}

        {/* Revision bar & staleness alerts */}
        {activeRecap && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                flexWrap: 'wrap',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <label htmlFor="recap-rev-select" style={{ fontSize: 12 }} className="muted">
                  Revision:
                </label>
                <select
                  id="recap-rev-select"
                  className="select"
                  style={{ width: 'auto', height: 28, padding: '2px 8px', fontSize: 12 }}
                  value={activeRecap.id}
                  onChange={(e) => {
                    setSelectedRecapId(e.target.value);
                    setIsEditing(false);
                  }}
                >
                  {recaps.map((r) => (
                    <option key={r.id} value={r.id}>
                      Rev #{r.revisionNumber} — {r.provider}/{r.model}
                      {r.hasUserEdits ? ' (edited)' : ''} ·{' '}
                      {new Date(r.createdAt).toLocaleTimeString()}
                    </option>
                  ))}
                </select>

                {activeRecap.hasUserEdits && (
                  <span className="pill pill-open">Contains your edits</span>
                )}
                {activeRecap.rejectedCitationsCount > 0 && (
                  <span className="pill" style={{ background: 'var(--warning-bg)', color: 'var(--warning-fg)' }}>
                    {activeRecap.rejectedCitationsCount} invalid citation(s) filtered
                  </span>
                )}
              </div>

              <div style={{ display: 'flex', gap: 6 }}>
                {isEditing ? (
                  <>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setIsEditing(false)}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={savingEdits}
                      onClick={() => void handleSaveEdits()}
                    >
                      <Check size={13} /> Save Edits
                    </button>
                  </>
                ) : (
                  <button type="button" className="btn btn-sm" onClick={startEditing}>
                    <Edit3 size={13} /> Edit Recap
                  </button>
                )}
              </div>
            </div>

            {activeRecap.isStale && (
              <div className="banner banner-warning">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <AlertTriangle size={15} />
                  <span>{activeRecap.staleReason}</span>
                </div>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => void handleGenerate()}
                >
                  <RefreshCw size={12} /> Generate fresh revision
                </button>
              </div>
            )}
          </div>
        )}

        {/* Recap content */}
        {isLoading ? (
          <div className="card muted" style={{ textAlign: 'center', padding: 36 }}>
            Loading recap history...
          </div>
        ) : !activeDocument ? (
          <div className="card" style={{ textAlign: 'center', padding: 36 }}>
            <p style={{ margin: '0 0 12px', fontSize: 14 }}>
              No architecture recap generated yet.
            </p>
            <p className="muted" style={{ margin: '0 0 18px', fontSize: 12.5 }}>
              Click <strong>Generate Recap</strong> to map functional changes to architectural
              layers with verified, clickable citations into the code review view.
            </p>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void handleGenerate()}
              disabled={generating}
            >
              <Sparkles size={14} /> Generate Recap Now
            </button>
          </div>
        ) : (
          <RecapDocumentView
            document={isEditing && editDraft ? editDraft : activeDocument}
            isEditing={isEditing}
            focusedFilePath={focusedFilePath ?? null}
            onChangeDraft={setEditDraft}
            onFollowCitation={onFollowCitation}
          />
        )}
      </div>
    </div>
  );
}

function RecapDocumentView({
  document,
  isEditing,
  focusedFilePath,
  onChangeDraft,
  onFollowCitation,
}: {
  document: RecapDocument;
  isEditing: boolean;
  focusedFilePath: string | null;
  onChangeDraft: (doc: RecapDocument) => void;
  onFollowCitation: (citation: CodeCitation) => void;
}) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* 1. Functional intent */}
      <section className="card">
        <h3 className="card-title">1. Functional Intent</h3>
        {isEditing ? (
          <textarea
            className="textarea"
            value={document.functionalIntent.summary}
            onChange={(e) =>
              onChangeDraft({
                ...document,
                functionalIntent: { ...document.functionalIntent, summary: e.target.value },
              })
            }
          />
        ) : (
          <p style={{ margin: '0 0 10px' }}>{document.functionalIntent.summary}</p>
        )}

        {document.functionalIntent.behavioralChanges.length > 0 && (
          <ul style={{ margin: '8px 0 0', paddingLeft: 18 }}>
            {document.functionalIntent.behavioralChanges.map((item, idx) => (
              <li key={idx} style={{ marginBottom: 4 }}>
                {item}
              </li>
            ))}
          </ul>
        )}

        {document.functionalIntent.uncertainties.length > 0 && (
          <div
            className="banner banner-warning"
            style={{ marginTop: 12, flexDirection: 'column', gap: 4 }}
          >
            <strong style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
              <ShieldAlert size={14} /> Generated reasoning &amp; uncertainties
            </strong>
            {document.functionalIntent.uncertainties.map((u, idx) => (
              <div key={idx} style={{ fontSize: 12 }}>
                • {u}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 2. Architecture & layers */}
      <section className="card">
        <h3 className="card-title">
          <Layers size={15} /> 2. Architecture &amp; Affected Layers
        </h3>
        {isEditing ? (
          <textarea
            className="textarea"
            value={document.architecture.overview}
            onChange={(e) =>
              onChangeDraft({
                ...document,
                architecture: { ...document.architecture, overview: e.target.value },
              })
            }
          />
        ) : (
          <p style={{ margin: '0 0 12px' }}>{document.architecture.overview}</p>
        )}

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))',
            gap: 10,
            marginTop: 10,
          }}
        >
          {document.architecture.layers.map((layer) => (
            <div
              key={layer.name}
              style={{
                border: '1px solid var(--border-subtle)',
                borderRadius: 'var(--radius-sm)',
                padding: 12,
                background: 'var(--bg-subtle)',
              }}
            >
              <div style={{ fontWeight: 650, fontSize: 13, marginBottom: 4 }}>{layer.name}</div>
              <div style={{ fontSize: 12.5, marginBottom: 6 }}>{layer.summary}</div>
              {layer.dataFlow && (
                <div className="muted" style={{ fontSize: 11.5, marginBottom: 6 }}>
                  {layer.dataFlow}
                </div>
              )}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                {layer.modules.map((mod) => (
                  <span key={mod} className="pill pill-neutral mono" style={{ fontSize: 10.5 }}>
                    {mod}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>

        {document.architecture.flowNotes.length > 0 && (
          <ul style={{ margin: '12px 0 0', paddingLeft: 18 }}>
            {document.architecture.flowNotes.map((note, idx) => (
              <li key={idx} className="muted" style={{ fontSize: 12.5 }}>
                {note}
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* 3. Change map with clickable verified citations */}
      <section className="card">
        <h3 className="card-title">3. Functional Change → Code Map</h3>
        <p className="muted" style={{ margin: '0 0 12px', fontSize: 12 }}>
          Select any verified citation badge to jump directly to the exact file, revision, and line
          range in review mode.
        </p>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {document.changeMap.map((entry, idx) => {
            const matchesFocus =
              Boolean(focusedFilePath) &&
              entry.citations.some((c) => c.path === focusedFilePath);
            return (
            <div
              key={entry.id}
              data-recap-file-match={matchesFocus ? 'true' : undefined}
              style={{
                border: matchesFocus
                  ? '2px solid var(--accent)'
                  : '1px solid var(--border-subtle)',
                borderRadius: 'var(--radius-sm)',
                padding: 12,
                background: matchesFocus ? 'var(--accent-soft)' : 'var(--bg-canvas)',
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <strong style={{ fontSize: 13.5 }}>{entry.functionalChange}</strong>
                <span className="pill pill-neutral">{entry.layer}</span>
              </div>

              {isEditing ? (
                <textarea
                  className="textarea"
                  style={{ minHeight: 54 }}
                  value={entry.explanation}
                  onChange={(e) => {
                    const nextMap = [...document.changeMap];
                    nextMap[idx] = { ...entry, explanation: e.target.value };
                    onChangeDraft({ ...document, changeMap: nextMap });
                  }}
                />
              ) : (
                <div style={{ fontSize: 13 }}>{entry.explanation}</div>
              )}

              {entry.uncertainty && (
                <div className="muted" style={{ fontSize: 11.5 }}>
                  Note: {entry.uncertainty}
                </div>
              )}

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 2 }}>
                {entry.citations.map((citation) => (
                  <button
                    key={citation.id}
                    type="button"
                    className="btn btn-sm"
                    onClick={() => onFollowCitation(citation)}
                    style={{
                      borderColor: 'var(--accent-border)',
                      background: 'var(--accent-soft)',
                      color: 'var(--accent)',
                      maxWidth: '100%',
                    }}
                    title={`Open PR #${citation.prNumber} · ${citation.path}:${citation.startLine}-${citation.endLine} (${citation.side})`}
                  >
                    <span
                      className="mono"
                      style={{
                        fontSize: 11.5,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      #{citation.prNumber} ·{' '}
                      {citation.label ??
                        `${citation.path}:${citation.startLine}-${citation.endLine}`}
                    </span>
                    <ArrowUpRight size={12} style={{ flexShrink: 0 }} />
                  </button>
                ))}
              </div>
            </div>
            );
          })}
        </div>
      </section>

      {/* Human Judgment Focus & Low-Risk Mechanical Files (v2) */}
      {((document.humanJudgmentFocus && document.humanJudgmentFocus.length > 0) ||
        (document.lowRiskMechanicalFiles && document.lowRiskMechanicalFiles.length > 0)) && (
        <section className="card">
          <h3 className="card-title">
            <Target size={15} style={{ color: 'var(--accent)' }} /> Where Human Judgment Matters Most
          </h3>
          {document.humanJudgmentFocus && document.humanJudgmentFocus.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {document.humanJudgmentFocus.map((item, idx) => {
                const matchesFocus = Boolean(focusedFilePath && item.path === focusedFilePath);
                const prioColors =
                  item.priority === 'high'
                    ? { bg: 'var(--danger-bg)', fg: 'var(--danger-fg)' }
                    : item.priority === 'medium'
                      ? { bg: 'var(--warning-bg)', fg: 'var(--warning-fg)' }
                      : { bg: 'var(--bg-hover)', fg: 'var(--text-secondary)' };
                return (
                  <div
                    key={`${item.path}-${idx}`}
                    data-recap-file-match={matchesFocus ? 'true' : undefined}
                    style={{
                      border: matchesFocus
                        ? '2px solid var(--accent)'
                        : '1px solid var(--border-subtle)',
                      borderRadius: 'var(--radius-sm)',
                      padding: 10,
                      background: matchesFocus ? 'var(--accent-soft)' : 'var(--bg-subtle)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                      <span className="mono" style={{ fontWeight: 650, fontSize: 12.5 }}>
                        {item.path}
                      </span>
                      <span
                        className="pill"
                        style={{
                          background: prioColors.bg,
                          color: prioColors.fg,
                          fontSize: 10.5,
                          textTransform: 'uppercase',
                          fontWeight: 700,
                        }}
                      >
                        {item.priority} priority
                      </span>
                    </div>
                    <div style={{ fontSize: 12.5 }}>{item.reason}</div>
                    {item.citations.length > 0 && (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                        {item.citations.map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            className="btn btn-sm"
                            style={{
                              borderColor: 'var(--accent-border)',
                              background: 'var(--accent-soft)',
                              color: 'var(--accent)',
                            }}
                            onClick={() => onFollowCitation(c)}
                          >
                            <span className="mono" style={{ fontSize: 11 }}>
                              {c.label ?? `${c.path}:${c.startLine}-${c.endLine}`}
                            </span>
                            <ArrowUpRight size={11} />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {document.lowRiskMechanicalFiles && document.lowRiskMechanicalFiles.length > 0 && (
            <div style={{ marginTop: 12 }}>
              <div className="muted" style={{ fontSize: 12, fontWeight: 600, marginBottom: 6 }}>
                Low-risk / mechanical files (quick scan):
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {document.lowRiskMechanicalFiles.map((filePath) => (
                  <span key={filePath} className="pill pill-neutral mono" style={{ fontSize: 11 }}>
                    {filePath}
                  </span>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Tech Spec Alignment (v2) */}
      {document.specAlignment && document.specAlignment.length > 0 && (
        <section className="card">
          <h3 className="card-title">
            <CheckCircle2 size={15} style={{ color: 'var(--accent)' }} /> Tech Spec &amp; User Story Alignment
          </h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {document.specAlignment.map((row, idx) => {
              const statusStyle =
                row.status === 'covered'
                  ? { bg: 'var(--diff-add-bg)', fg: 'var(--diff-add-fg)' }
                  : row.status === 'partial'
                    ? { bg: 'var(--warning-bg)', fg: 'var(--warning-fg)' }
                    : row.status === 'missing'
                      ? { bg: 'var(--danger-bg)', fg: 'var(--danger-fg)' }
                      : { bg: 'var(--bg-hover)', fg: 'var(--text-secondary)' };
              return (
                <div
                  key={idx}
                  style={{
                    border: '1px solid var(--border-subtle)',
                    borderRadius: 'var(--radius-sm)',
                    padding: 10,
                    background: 'var(--bg-subtle)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 5,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <strong style={{ fontSize: 12.5 }}>{row.requirement}</strong>
                    <span
                      className="pill"
                      style={{
                        background: statusStyle.bg,
                        color: statusStyle.fg,
                        fontSize: 10.5,
                        textTransform: 'uppercase',
                        fontWeight: 700,
                      }}
                    >
                      {row.status}
                    </span>
                  </div>
                  <div className="muted" style={{ fontSize: 12 }}>
                    {row.notes}
                  </div>
                  {row.citations.length > 0 && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      {row.citations.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          className="btn btn-sm"
                          style={{
                            borderColor: 'var(--accent-border)',
                            background: 'var(--accent-soft)',
                            color: 'var(--accent)',
                          }}
                          onClick={() => onFollowCitation(c)}
                        >
                          <span className="mono" style={{ fontSize: 11 }}>
                            {c.label ?? `${c.path}:${c.startLine}-${c.endLine}`}
                          </span>
                          <ArrowUpRight size={11} />
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* 4. Stack breakdown (when applicable) */}
      {document.stackBreakdown && document.stackBreakdown.length > 0 && (
        <section className="card">
          <h3 className="card-title">4. Stack Contribution Breakdown</h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {document.stackBreakdown.map((item, idx) => (
              <div
                key={item.prNumber}
                style={{
                  border: '1px solid var(--border-subtle)',
                  borderRadius: 'var(--radius-sm)',
                  padding: 10,
                  background: 'var(--bg-subtle)',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                  <strong>
                    {idx + 1}. PR #{item.prNumber} — {item.title}
                  </strong>
                  <span className="muted mono" style={{ fontSize: 11.5 }}>
                    {item.introducedFilesCount} new · {item.inheritedFilesCount} inherited
                  </span>
                </div>
                <div style={{ fontSize: 12.5, marginTop: 4 }}>{item.contribution}</div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Review guidance */}
      <section className="card">
        <h3 className="card-title">
          {document.stackBreakdown ? '5.' : '4.'} Review Guidance &amp; Risks
        </h3>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
            gap: 14,
            minWidth: 0,
          }}
        >
          <div style={{ minWidth: 0 }}>
            <strong style={{ fontSize: 12.5 }}>Key entry points</strong>
            <ul style={{ margin: '6px 0 0', paddingLeft: 18, fontSize: 12.5 }}>
              {document.reviewGuidance.entryPoints.map((e, i) => (
                <li key={i} className="mono" style={{ fontSize: 11.5, overflowWrap: 'anywhere' }}>
                  {e}
                </li>
              ))}
            </ul>
          </div>

          <div style={{ minWidth: 0 }}>
            <strong style={{ fontSize: 12.5 }}>Test coverage</strong>
            <ul style={{ margin: '6px 0 0', paddingLeft: 18, fontSize: 12.5 }}>
              {document.reviewGuidance.testCoverage.map((t, i) => (
                <li key={i}>{t}</li>
              ))}
            </ul>
          </div>

          <div style={{ minWidth: 0 }}>
            <strong style={{ fontSize: 12.5 }}>Cross-layer interactions</strong>
            <ul style={{ margin: '6px 0 0', paddingLeft: 18, fontSize: 12.5 }}>
              {document.reviewGuidance.crossLayerInteractions.map((c, i) => (
                <li key={i}>{c}</li>
              ))}
            </ul>
          </div>

          <div style={{ minWidth: 0 }}>
            <strong style={{ fontSize: 12.5 }}>Risks &amp; checks</strong>
            <ul style={{ margin: '6px 0 0', paddingLeft: 18, fontSize: 12.5 }}>
              {document.reviewGuidance.risks.length === 0 ? (
                <li className="muted">No automated risk flags raised.</li>
              ) : (
                document.reviewGuidance.risks.map((r, i) => <li key={i}>{r}</li>)
              )}
            </ul>
          </div>
        </div>
      </section>
    </div>
  );
}
