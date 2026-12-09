import { useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Coins,
  ExternalLink,
  FileText,
  Gauge,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  AiUsageSummary,
  LinkedSpecRecord,
  ModelOptimizationSuggestion,
  PrComplexityScore,
  StackComplexityScore,
  UpsertManualSpecInput,
} from '@pr-studio/contracts';

function tierStyle(tier: 'low' | 'medium' | 'high' | 'critical') {
  switch (tier) {
    case 'low':
      return { bg: 'var(--diff-add-bg)', fg: 'var(--diff-add-fg)' };
    case 'medium':
      return { bg: 'var(--accent-soft)', fg: 'var(--accent)' };
    case 'high':
      return { bg: 'var(--warning-bg)', fg: 'var(--warning-fg)' };
    case 'critical':
      return { bg: 'var(--danger-bg)', fg: 'var(--danger-fg)' };
  }
}

export function ComplexityCard({
  complexity,
  onApplyRecommendation,
}: {
  complexity: PrComplexityScore | StackComplexityScore;
  onApplyRecommendation?: (opt: ModelOptimizationSuggestion) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const badge = tierStyle(complexity.tier);
  const isStack = complexity.scopeKind === 'stack';

  return (
    <section className="card" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <Gauge size={16} style={{ color: badge.fg }} />
          <strong style={{ fontSize: 13.5 }}>
            {isStack ? 'Full Stack Complexity Score' : 'PR Complexity Score'}
          </strong>
          <span
            className="pill mono"
            style={{ background: badge.bg, color: badge.fg, fontWeight: 700, fontSize: 12 }}
          >
            {complexity.score} / 100 · {complexity.tier.toUpperCase()}
          </span>
          {!isStack && (
            <span className="pill pill-neutral" style={{ textTransform: 'capitalize', fontSize: 11 }}>
              {complexity.prKind}
            </span>
          )}
          {isStack && (
            <span className="pill pill-neutral mono" style={{ fontSize: 11 }}>
              {complexity.prCount} PRs · {complexity.uniqueFunctionalFiles} unique functional files
            </span>
          )}
        </div>

        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          {expanded ? 'Hide factors' : 'Score breakdown'}
        </button>
      </div>

      {/* Quick summary metrics */}
      <div className="muted" style={{ fontSize: 12, display: 'flex', flexWrap: 'wrap', gap: 12 }}>
        {!isStack ? (
          <>
            <span>
              <strong>{complexity.functionalFileCount}</strong> functional files (
              <span className="add-stat">+{complexity.functionalAdditions}</span>{' '}
              <span className="del-stat">-{complexity.functionalDeletions}</span>)
            </span>
            {complexity.excludedTranslationCount > 0 && (
              <span>
                <strong>{complexity.excludedTranslationCount}</strong> translation file(s) excluded
              </span>
            )}
            <span>
              <strong>{complexity.layerCount}</strong> layer(s)
            </span>
            <span>Tests touched: {complexity.hasTests ? 'Yes' : 'No'}</span>
          </>
        ) : (
          <>
            <span>
              Net functional diff:{' '}
              <span className="add-stat">+{complexity.netFunctionalAdditions}</span>{' '}
              <span className="del-stat">-{complexity.netFunctionalDeletions}</span>
            </span>
            <span>
              <strong>{complexity.layerCount}</strong> layer(s)
            </span>
            {complexity.crossPrHotspotFiles.length > 0 && (
              <span>
                <strong>{complexity.crossPrHotspotFiles.length}</strong> cross-PR hotspot file(s)
              </span>
            )}
          </>
        )}
        <span className="mono">~{complexity.estimatedPromptTokens.toLocaleString()} est. tokens</span>
      </div>

      {complexity.riskFlags.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {complexity.riskFlags.map((flag) => (
            <span
              key={flag}
              className="pill"
              style={{ background: 'var(--warning-bg)', color: 'var(--warning-fg)', fontSize: 11 }}
            >
              <AlertTriangle size={11} style={{ marginRight: 4 }} />
              {flag}
            </span>
          ))}
        </div>
      )}

      {/* Model optimization recommendation banner */}
      <div
        style={{
          padding: '9px 11px',
          borderRadius: 'var(--radius-sm)',
          background: 'var(--bg-subtle)',
          border: '1px solid var(--border-subtle)',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 10,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 3 }}>
          <div>
            <Sparkles size={12} style={{ color: 'var(--accent)', marginRight: 5, verticalAlign: -1 }} />
            <strong>Recommended model tier:</strong>{' '}
            <span className="pill pill-open mono" style={{ fontSize: 11 }}>
              {complexity.optimization.recommendedTier}
            </span>{' '}
            · Copilot: <code className="mono">{complexity.optimization.recommendedCopilotModel}</code>{' '}
            · Claude: <code className="mono">{complexity.optimization.recommendedClaudeModel}</code>{' '}
            (effort: <code className="mono">{complexity.optimization.recommendedEffort}</code>)
          </div>
          <div className="muted" style={{ fontSize: 11.5 }}>
            {complexity.optimization.rationale}
            {complexity.optimization.potentialSavingsHint
              ? ` — ${complexity.optimization.potentialSavingsHint}`
              : ''}
          </div>
        </div>
        {onApplyRecommendation && (
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => onApplyRecommendation(complexity.optimization)}
          >
            Use recommended model
          </button>
        )}
      </div>

      {expanded && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 4 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 6 }}>
            {complexity.factors.map((f) => (
              <div
                key={f.label}
                style={{
                  padding: '6px 8px',
                  borderRadius: 'var(--radius-sm)',
                  border: '1px solid var(--border-subtle)',
                  fontSize: 11.5,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 600 }}>
                  <span>{f.label}</span>
                  <span className="mono">
                    {f.score}/{f.maxScore}
                  </span>
                </div>
                <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>
                  {f.detail}
                </div>
              </div>
            ))}
          </div>

          {isStack && complexity.perPrScores.length > 0 && (
            <div>
              <div style={{ fontSize: 11.5, fontWeight: 650, marginBottom: 4 }}>Per-PR Scores in Stack</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {complexity.perPrScores.map((p) => {
                  const pStyle = tierStyle(p.tier);
                  return (
                    <span
                      key={p.prNumber}
                      className="pill mono"
                      style={{ background: pStyle.bg, color: pStyle.fg, fontSize: 11 }}
                      title={p.title}
                    >
                      PR #{p.prNumber}: {p.score}/100 ({p.tier})
                    </span>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

export function UsageTelemetryCard({
  usage,
  creditWarningThreshold = 80,
}: {
  usage: AiUsageSummary;
  creditWarningThreshold?: number;
}) {
  const [showTable, setShowTable] = useState(usage.byModel.length > 0);
  const totalTokens = usage.totalInputTokens + usage.totalOutputTokens;
  const overWarning = usage.totalAiCredits >= creditWarningThreshold;

  return (
    <section className="card" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <Coins size={15} style={{ color: 'var(--accent)' }} />
          <strong style={{ fontSize: 13.5 }}>AI Token, Credit &amp; Cost Telemetry</strong>
          <span className="pill pill-neutral mono" style={{ fontSize: 11 }}>
            {usage.callCount} call{usage.callCount === 1 ? '' : 's'}
          </span>
          {usage.records.some((r) => r.status === 'cache-hit') && (
            <span className="pill pill-neutral mono" style={{ fontSize: 11 }}>
              {usage.records.filter((r) => r.status === 'cache-hit').length} app cache hit(s)
            </span>
          )}
          <span className="pill pill-neutral mono" style={{ fontSize: 11 }}>
            {totalTokens.toLocaleString()} tok ({usage.totalInputTokens.toLocaleString()} in /{' '}
            {usage.totalOutputTokens.toLocaleString()} out)
          </span>
          {usage.totalAiCredits > 0 && (
            <span
              className="pill mono"
              style={{
                background: overWarning ? 'var(--warning-bg)' : 'var(--accent-soft)',
                color: overWarning ? 'var(--warning-fg)' : 'var(--accent)',
                fontSize: 11,
                fontWeight: 650,
              }}
            >
              {usage.totalAiCredits.toFixed(1)} AI credits
            </span>
          )}
          {usage.totalCostUsd > 0 && (
            <span className="pill pill-open mono" style={{ fontSize: 11, fontWeight: 650 }}>
              ${usage.totalCostUsd.toFixed(4)} USD
            </span>
          )}
        </div>

        {usage.byModel.length > 0 && (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setShowTable((v) => !v)}
          >
            {showTable ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            Per-model breakdown
          </button>
        )}
      </div>

      {overWarning && (
        <div className="banner banner-warning" style={{ padding: '7px 10px', fontSize: 12 }}>
          <AlertTriangle size={14} />
          <span>
            This PR has consumed <strong>{usage.totalAiCredits.toFixed(1)} AI credits</strong> (warning
            threshold: {creditWarningThreshold}). Consider using the Chat tab&apos;s cached Context
            Pack or switching to a faster model tier for follow-up questions.
          </span>
        </div>
      )}
      {usage.scopeKind === 'pr' && usage.records.some((r) => r.scopeKind === 'stack') && (
        <p className="muted" style={{ fontSize: 12, margin: 0 }}>
          Includes the full shared cost of stacks containing this PR, not an allocated per-PR share.
          Global monthly totals count each stack call only once.
        </p>
      )}
      {usage.records.some((r) => r.usageKnown === false) && (
        <p className="banner banner-warning" style={{ fontSize: 12, margin: 0 }}>Some calls have incomplete provider telemetry. Totals may understate actual consumption.</p>
      )}
      <a href="/usage" style={{ fontSize: 12 }}>Daily &amp; monthly usage overview (UTC)</a>

      {usage.callCount === 0 ? (
        <div className="muted" style={{ fontSize: 12 }}>
          No AI calls recorded for this scope yet. Generate a recap, ask in Chat, or explain lines to
          track exact tokens, credits, and USD spend per model.
        </div>
      ) : (
        showTable &&
        usage.byModel.length > 0 && (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11.5 }} className="mono">
              <thead>
                <tr style={{ borderBottom: '1px solid var(--border-subtle)', textAlign: 'left' }} className="muted">
                  <th style={{ padding: '4px 6px' }}>Model</th>
                  <th style={{ padding: '4px 6px', textAlign: 'right' }}>Input</th>
                  <th style={{ padding: '4px 6px', textAlign: 'right' }}>Output</th>
                  <th style={{ padding: '4px 6px', textAlign: 'right' }}>Cache</th>
                  <th style={{ padding: '4px 6px', textAlign: 'right' }}>Reasoning</th>
                  <th style={{ padding: '4px 6px', textAlign: 'right' }}>Credits / USD</th>
                </tr>
              </thead>
              <tbody>
                {usage.byModel.map((m) => (
                  <tr key={m.model} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                    <td style={{ padding: '5px 6px' }}>
                      <strong>{m.model}</strong>
                    </td>
                    <td style={{ padding: '5px 6px', textAlign: 'right' }}>
                      {m.inputTokens.toLocaleString()}
                    </td>
                    <td style={{ padding: '5px 6px', textAlign: 'right' }}>
                      {m.outputTokens.toLocaleString()}
                    </td>
                    <td style={{ padding: '5px 6px', textAlign: 'right' }}>
                      {m.cacheReadTokens.toLocaleString()}
                    </td>
                    <td style={{ padding: '5px 6px', textAlign: 'right' }}>
                      {m.reasoningTokens.toLocaleString()}
                    </td>
                    <td style={{ padding: '5px 6px', textAlign: 'right' }}>
                      {m.aiCredits > 0 ? `${m.aiCredits.toFixed(1)} cr` : ''}
                      {m.aiCredits > 0 && m.costUsd > 0 ? ' · ' : ''}
                      {m.costUsd > 0 ? `$${m.costUsd.toFixed(4)}` : m.aiCredits === 0 ? '—' : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}
    </section>
  );
}

export function LinkedSpecsCard({
  specs,
  onRefresh,
  onAddManual,
  onDelete,
}: {
  specs: LinkedSpecRecord[];
  onRefresh?: () => Promise<void>;
  onAddManual?: (input: UpsertManualSpecInput) => Promise<void>;
  onDelete?: (specId: string) => Promise<void>;
}) {
  const [refreshing, setRefreshing] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  const [content, setContent] = useState('');
  const [saving, setSaving] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const handleRefresh = async () => {
    if (!onRefresh) return;
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  };

  const handleSaveManual = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onAddManual || !title.trim() || !content.trim()) return;
    setSaving(true);
    try {
      await onAddManual({
        title: title.trim(),
        url: url.trim() || undefined,
        kind: 'tech-spec',
        content: content.trim(),
      });
      setTitle('');
      setUrl('');
      setContent('');
      setShowForm(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="card" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
          <FileText size={15} style={{ color: 'var(--accent)' }} />
          <strong style={{ fontSize: 13.5 }}>Linked Tech Specs &amp; User Stories</strong>
          <span className="pill pill-neutral mono" style={{ fontSize: 11 }}>
            {specs.length}
          </span>
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          {onRefresh && (
            <button
              type="button"
              className="btn btn-sm"
              disabled={refreshing}
              onClick={() => void handleRefresh()}
              title="Re-scan PR description, branch name, GitHub issues, Azure DevOps work items, and repo docs"
            >
              <RefreshCw size={12} /> {refreshing ? 'Scanning...' : 'Refresh'}
            </button>
          )}
          {onAddManual && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setShowForm((v) => !v)}
            >
              <Plus size={12} /> Attach / Paste Spec
            </button>
          )}
        </div>
      </div>

      {showForm && onAddManual && (
        <form
          onSubmit={(e) => void handleSaveManual(e)}
          style={{
            padding: 10,
            borderRadius: 'var(--radius-sm)',
            background: 'var(--bg-subtle)',
            border: '1px solid var(--border-subtle)',
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}
        >
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <input
              className="input"
              placeholder="Spec or User Story title (e.g. RFC-42 Billing Migration)"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
            />
            <input
              className="input"
              placeholder="Optional URL (Notion, Confluence, Jira, ADO...)"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
            />
          </div>
          <textarea
            className="textarea"
            style={{ minHeight: 84 }}
            placeholder="Paste acceptance criteria, tech spec summary, or key requirements. This will be injected into AI Recaps and PR Chat..."
            value={content}
            onChange={(e) => setContent(e.target.value)}
            required
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
            <button type="button" className="btn btn-sm" onClick={() => setShowForm(false)}>
              Cancel
            </button>
            <button
              type="submit"
              className="btn btn-primary btn-sm"
              disabled={saving || !title.trim() || !content.trim()}
            >
              {saving ? 'Saving...' : 'Save Spec'}
            </button>
          </div>
        </form>
      )}

      {specs.length === 0 ? (
        <div className="muted" style={{ fontSize: 12 }}>
          No tech specs or user stories auto-detected from this PR yet (checks GitHub `#issues`,
          Azure DevOps `AB#123` / work item URLs, repo Markdown docs, and external spec links). Use{' '}
          <strong>Attach / Paste Spec</strong> to include requirements in recaps &amp; chat.
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {specs.map((spec) => {
            const isOpen = expandedId === spec.id;
            const previewText = spec.content ?? spec.summary;
            return (
              <div
                key={spec.id}
                style={{
                  border: '1px solid var(--border-subtle)',
                  borderRadius: 'var(--radius-sm)',
                  padding: '8px 10px',
                  background: 'var(--bg-subtle)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', minWidth: 0 }}>
                    <span className="pill pill-neutral mono" style={{ fontSize: 10.5 }}>
                      {spec.kind}
                    </span>
                    <strong style={{ fontSize: 12.5 }}>{spec.title}</strong>
                    <span className="muted" style={{ fontSize: 11 }}>
                      ({spec.externalId ?? spec.repoPath ?? spec.discoveredFrom})
                    </span>
                    {spec.contentStatus !== 'fetched' && (
                      <span className="pill" style={{ background: 'var(--warning-bg)', color: 'var(--warning-fg)', fontSize: 10 }}>
                        {spec.contentStatus}
                      </span>
                    )}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    {previewText && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => setExpandedId(isOpen ? null : spec.id)}
                      >
                        {isOpen ? 'Hide' : 'Preview'}
                      </button>
                    )}
                    {spec.url && (
                      <a
                        href={spec.url}
                        target="_blank"
                        rel="noreferrer"
                        className="icon-btn"
                        title="Open external link"
                      >
                        <ExternalLink size={12} />
                      </a>
                    )}
                    {onDelete && spec.source === 'manual' && (
                      <button
                        type="button"
                        className="icon-btn"
                        title="Remove manual spec"
                        onClick={() => void onDelete(spec.id)}
                      >
                        <Trash2 size={12} />
                      </button>
                    )}
                  </div>
                </div>
                {isOpen && previewText && (
                  <pre
                    style={{
                      margin: '8px 0 0',
                      padding: 8,
                      borderRadius: 'var(--radius-sm)',
                      background: 'var(--bg-code)',
                      border: '1px solid var(--border-subtle)',
                      fontSize: 11.5,
                      whiteSpace: 'pre-wrap',
                      maxHeight: 200,
                      overflowY: 'auto',
                      fontFamily: 'var(--font-sans)',
                    }}
                  >
                    {previewText}
                  </pre>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
