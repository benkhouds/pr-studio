import { useState } from 'react';
import {
  AlertTriangle,
  Compass,
  FileCode2,
  Loader2,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  AiProviderKind,
  GenerateGuidedReviewInput,
  GuidedReviewDepth,
  GuidedReviewGenerationStatus,
  GuidedReviewPreview,
  GuidedReviewSession,
  ReasoningEffort,
  SessionInfo,
} from '@pr-studio/contracts';
import { formatModelOptionLabel, useAiModels } from '../../api/useAiModels';

interface GuidedBriefingViewProps {
  prNumber: number;
  preview: GuidedReviewPreview | undefined;
  existingSession?: GuidedReviewSession | null;
  isLoadingPreview: boolean;
  generationStatus: GuidedReviewGenerationStatus | null | undefined;
  sessionInfo?: SessionInfo;
  onResumeSession?: () => void;
  onGenerate: (
    input: Omit<GenerateGuidedReviewInput, 'snapshotId'>,
  ) => Promise<GuidedReviewSession | void>;
  onCancelGeneration: () => Promise<void>;
  onSwitchToClassic: () => void;
  onOpenSettings: () => void;
}

const DEPTH_META: Record<
  GuidedReviewDepth,
  { label: string; description: string }
> = {
  quick: {
    label: 'Quick Scan',
    description: 'Fast 1-pass route prioritizing high-risk stops, safety/quality signals, and verified waypoints.',
  },
  standard: {
    label: 'Standard',
    description: 'Balanced narrative walkthrough with full waypoint coverage and thorough functional & structural breakdown.',
  },
  deep: {
    label: 'Deep Audit',
    description: 'Two-stage review: Stage 1 route + Stage 2 targeted deep audit on Needs Attention stops.',
  },
};

export function GuidedBriefingView({
  prNumber,
  preview,
  existingSession,
  isLoadingPreview,
  generationStatus,
  sessionInfo,
  onResumeSession,
  onGenerate,
  onCancelGeneration,
  onSwitchToClassic,
  onOpenSettings,
}: GuidedBriefingViewProps) {
  const { copilotModels, claudeModels } = useAiModels();
  const [depth, setDepth] = useState<GuidedReviewDepth>('standard');
  const [focusNotes, setFocusNotes] = useState('');
  const [budgetCapInput, setBudgetCapInput] = useState('');
  const [providerOverride, setProviderOverride] = useState<AiProviderKind | ''>('');
  const [modelOverride, setModelOverride] = useState('');
  const [effortOverride, setEffortOverride] = useState<ReasoningEffort | ''>('');
  const [remoteApproved, setRemoteApproved] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const coverageAvailable =
    Array.isArray(preview?.missingPatchFiles) &&
    Number.isInteger(preview?.omittedFileCount);
  const missingPatchFiles = Array.isArray(preview?.missingPatchFiles)
    ? preview.missingPatchFiles
    : [];
  const omittedFileCount = preview?.omittedFileCount ?? 0;

  const isGenerating = submitting || generationStatus?.status === 'in_progress';
  const effectiveProvider = providerOverride || preview?.provider || 'local-analyzer';
  const requiresRemoteApproval =
    effectiveProvider === 'openai' || effectiveProvider === 'anthropic';

  const modelChoices =
    effectiveProvider === 'copilot-cli'
      ? copilotModels
      : effectiveProvider === 'claude-cli'
        ? claudeModels
        : [];

  const handleLaunch = async () => {
    setError(null);
    setSubmitting(true);
    try {
      const parsedCap = Number(budgetCapInput.trim());
      await onGenerate({
        depth,
        focusNotes: focusNotes.trim() || undefined,
        budgetCapCredits:
          Number.isFinite(parsedCap) && parsedCap > 0 ? parsedCap : undefined,
        providerOverride: providerOverride || undefined,
        modelOverride: modelOverride.trim() || undefined,
        effortOverride: effortOverride || undefined,
        approveRemoteTransmission: requiresRemoteApproval ? remoteApproved : true,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start guided review.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="guided-briefing-scroll">
      <div className="guided-briefing-container">
        <section className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Compass size={18} style={{ color: 'var(--accent)' }} />
                <h2 style={{ margin: 0, fontSize: 18, fontWeight: 650 }}>
                  PR Story — #{prNumber}
                </h2>
                {preview?.estimatesByDepth[depth] && (
                  <span className="pill pill-accent mono" style={{ fontSize: 11 }}>
                    <Sparkles size={11} /> Recommended: {preview.estimatesByDepth[depth].model}
                  </span>
                )}
              </div>
              <p className="muted" style={{ margin: '6px 0 0', fontSize: 13 }}>
                Break this PR into clear narrative steps with only the riskiest parts flagged for attention, step-scoped files, verified diff spotlights, and recommended 1x model routing (overrideable below).
              </p>
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              {existingSession && onResumeSession && (
                <button type="button" className="btn btn-primary btn-sm" onClick={onResumeSession}>
                  <Compass size={13} /> Resume Walkthrough
                </button>
              )}
              <button type="button" className="btn btn-sm" onClick={onSwitchToClassic}>
                <FileCode2 size={13} /> Classic Files
              </button>
            </div>
          </div>
        </section>

        {isLoadingPreview && !preview && (
          <section className="card">
            <div className="muted" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Loader2 size={14} className="spin" /> Running 0-token mechanical pre-triage…
            </div>
          </section>
        )}

        {preview && (
          <>
            <section className="card">
              <h3 className="card-title" style={{ marginBottom: 10 }}>
                0-Token Mechanical Pre-Triage Summary
              </h3>
              <div className="guided-triage-stats">
                <div className="guided-stat-box">
                  <span className="guided-stat-value">{preview.functionalFileCount}</span>
                  <span className="muted" style={{ fontSize: 11.5 }}>Functional files for AI</span>
                </div>
                <div className="guided-stat-box">
                  <span className="guided-stat-value">{preview.mechanicalFiles.length}</span>
                  <span className="muted" style={{ fontSize: 11.5 }}>Mechanical (0 tokens)</span>
                </div>
                <div className="guided-stat-box">
                  <span className="guided-stat-value">{preview.highRiskZones.length}</span>
                  <span className="muted" style={{ fontSize: 11.5 }}>High-risk paths</span>
                </div>
                <div className="guided-stat-box">
                  <span className="guided-stat-value">
                    ~{preview.estimatedInputTokens.toLocaleString()}
                  </span>
                  <span className="muted" style={{ fontSize: 11.5 }}>Est. input tokens</span>
                </div>
              </div>

              {!coverageAvailable && (
                <div className="banner banner-warning" style={{ marginTop: 12 }}>
                  <span>
                    Coverage information is unavailable. Restart the PR Studio server and reload
                    this page to use the current API.
                  </span>
                </div>
              )}
              {coverageAvailable && (missingPatchFiles.length > 0 || omittedFileCount > 0) && (
                <div className="banner banner-warning" style={{ marginTop: 12, display: 'block' }}>
                  <strong>Incomplete GitHub diff coverage.</strong>{' '}
                  {missingPatchFiles.length > 0 &&
                    `${missingPatchFiles.length} listed file(s) have no diff patch; the reviewer must inspect their full contents.`}
                  {omittedFileCount > 0 &&
                    ` GitHub reported ${omittedFileCount} changed file(s) without returning their paths.`}
                  {missingPatchFiles.length > 0 && (
                    <details style={{ marginTop: 6 }}>
                      <summary>Files missing patches</summary>
                      <div className="mono" style={{ display: 'grid', gap: 3, marginTop: 6 }}>
                        {missingPatchFiles.map((path) => <span key={path}>{path}</span>)}
                      </div>
                    </details>
                  )}
                </div>
              )}

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10, fontSize: 12 }}>
                {preview.hasReusableRecap && (
                  <span className="pill pill-open">Reusing existing PR Recap (saves tokens)</span>
                )}
                {preview.linkedSpecsCount > 0 && (
                  <span className="pill pill-neutral">
                    {preview.linkedSpecsCount} linked spec{preview.linkedSpecsCount === 1 ? '' : 's'} included
                  </span>
                )}
                {preview.excludedFiles.length > 0 && (
                  <span className="pill pill-neutral">
                    {preview.excludedFiles.length} excluded binary/oversized file(s)
                  </span>
                )}
              </div>

              {preview.highRiskZones.length > 0 && (
                <div style={{ marginTop: 12 }}>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      fontSize: 12,
                      fontWeight: 600,
                      color: 'var(--warning-fg)',
                      marginBottom: 6,
                    }}
                  >
                    <ShieldAlert size={14} /> High-risk paths detected (cannot be AI-cleared)
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    {preview.highRiskZones.slice(0, 8).map((zone) => (
                      <div key={zone} style={{ fontSize: 12, display: 'flex', gap: 8 }}>
                        <span className="mono">{zone}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>

            <section className="card">
              <h3 className="card-title" style={{ marginBottom: 10 }}>
                Choose Review Depth
              </h3>
              <div className="guided-depth-grid">
                {(['quick', 'standard', 'deep'] as GuidedReviewDepth[]).map((depthKey) => {
                  const est = preview.estimatesByDepth[depthKey];
                  const meta = DEPTH_META[depthKey];
                  const selected = depth === depthKey;
                  return (
                    <button
                      key={depthKey}
                      type="button"
                      className={`guided-depth-card ${selected ? 'selected' : ''}`}
                      onClick={() => setDepth(depthKey)}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                        <strong style={{ fontSize: 13.5 }}>{meta.label}</strong>
                        <span className="pill pill-neutral mono" style={{ fontSize: 11 }}>
                          ~{est.estimatedCredits} credit{est.estimatedCredits === 1 ? '' : 's'}
                        </span>
                      </div>
                      <p className="muted" style={{ margin: '6px 0 8px', fontSize: 12, textAlign: 'left' }}>
                        {meta.description}
                      </p>
                      <div className="mono muted" style={{ fontSize: 11, textAlign: 'left' }}>
                        {est.model} · effort: {est.effort}
                        {est.willUseMapReduce ? ' · map-reduce' : ''}
                      </div>
                    </button>
                  );
                })}
              </div>

              <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <span style={{ fontSize: 12, fontWeight: 500 }}>
                    Optional reviewer focus notes
                  </span>
                  <textarea
                    className="input"
                    rows={2}
                    value={focusNotes}
                    onChange={(e) => setFocusNotes(e.target.value)}
                    placeholder="e.g. Pay special attention to tenant shard isolation, backwards compatibility, or auth checks…"
                    style={{ resize: 'vertical', padding: '6px 8px', fontSize: 12.5 }}
                  />
                </label>

                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 150 }}>
                    <span className="muted" style={{ fontSize: 11.5 }}>Provider override</span>
                    <select
                      className="input"
                      value={providerOverride}
                      onChange={(e) => {
                        setProviderOverride(e.target.value as AiProviderKind | '');
                        setModelOverride('');
                      }}
                      style={{ height: 30, fontSize: 12 }}
                    >
                      <option value="">Default ({preview.provider})</option>
                      <option value="local-analyzer">Local Analyzer (0 credits)</option>
                      {sessionInfo?.localClis?.copilot?.installed && (
                        <option value="copilot-cli">Copilot CLI</option>
                      )}
                      {sessionInfo?.localClis?.claude?.installed && (
                        <option value="claude-cli">Claude CLI</option>
                      )}
                      <option value="openai">OpenAI API</option>
                      <option value="anthropic">Anthropic API</option>
                    </select>
                  </label>

                  {modelChoices.length > 0 && (
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 200 }}>
                      <span className="muted" style={{ fontSize: 11.5 }}>Model override (auto avoids &gt;1x)</span>
                      <select
                        className="input"
                        value={modelOverride}
                        onChange={(e) => setModelOverride(e.target.value)}
                        style={{ height: 30, fontSize: 12 }}
                      >
                        <option value="">Auto (1x safe routing)</option>
                        {modelChoices.map((m) => (
                          <option key={m.id} value={m.id}>
                            {formatModelOptionLabel(m)}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}

                  <label style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 115 }}>
                    <span className="muted" style={{ fontSize: 11.5 }}>Effort</span>
                    <select
                      className="input"
                      value={effortOverride}
                      onChange={(e) => setEffortOverride(e.target.value as ReasoningEffort | '')}
                      style={{ height: 30, fontSize: 12 }}
                    >
                      <option value="">Auto</option>
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                    </select>
                  </label>

                  <label style={{ display: 'flex', flexDirection: 'column', gap: 4, width: 130 }}>
                    <span className="muted" style={{ fontSize: 11.5 }}>Credit cap (opt.)</span>
                    <input
                      type="number"
                      min="1"
                      step="1"
                      className="input"
                      value={budgetCapInput}
                      onChange={(e) => setBudgetCapInput(e.target.value)}
                      placeholder="e.g. 3"
                      style={{ height: 30, fontSize: 12 }}
                    />
                  </label>
                </div>

                {requiresRemoteApproval && (
                  <label
                    className="banner banner-warning"
                    style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 12.5 }}
                  >
                    <input
                      type="checkbox"
                      checked={remoteApproved}
                      onChange={(e) => setRemoteApproved(e.target.checked)}
                    />
                    <span>
                      Approve sending PR diff context to remote provider <strong>{effectiveProvider}</strong>.{' '}
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        style={{ padding: '0 4px', height: 'auto' }}
                        onClick={(e) => {
                          e.preventDefault();
                          onOpenSettings();
                        }}
                      >
                        AI Settings
                      </button>
                    </span>
                  </label>
                )}

                {(error || generationStatus?.status === 'failed') && (
                  <div className="banner banner-danger" style={{ fontSize: 12.5 }}>
                    <AlertTriangle size={14} />
                    <span>{error ?? generationStatus?.error ?? 'Generation failed.'}</span>
                  </div>
                )}

                {isGenerating && (
                  <div className="banner" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5 }}>
                      <Loader2 size={14} className="spin" />
                      <span>
                        {generationStatus?.stageLabel ?? 'Generating guided review…'}
                        {generationStatus?.elapsedMs
                          ? ` (${Math.round(generationStatus.elapsedMs / 1000)}s)`
                          : ''}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => void onCancelGeneration()}
                    >
                      <X size={13} /> Cancel
                    </button>
                  </div>
                )}

                <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 4 }}>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={isGenerating || (requiresRemoteApproval && !remoteApproved)}
                    onClick={() => void handleLaunch()}
                  >
                    <Sparkles size={14} />
                    {isGenerating ? 'Building Guided Route…' : 'Start Guided Review'}
                  </button>
                </div>
              </div>
            </section>
          </>
        )}
      </div>
    </div>
  );
}
