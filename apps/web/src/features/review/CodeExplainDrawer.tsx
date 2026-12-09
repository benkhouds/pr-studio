import { useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  Code2,
  Copy,
  MessageSquarePlus,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import type { CodeExplanation, CodeUsageReference, DiffSide } from '@pr-studio/contracts';
import { useToast } from '../../shared/ui/ToastContext';

export interface SelectedCodeRange {
  path: string;
  side: DiffSide;
  startLine: number;
  endLine: number;
  selectedCode: string;
}

interface CodeExplainDrawerProps {
  selection: SelectedCodeRange;
  explanation: CodeExplanation | null;
  isLoading: boolean;
  error: string | null;
  isRemoteProvider: boolean;
  onRunExplain: (opts: { question?: string; approveRemoteTransmission: boolean }) => void;
  onJumpToUsage: (usage: CodeUsageReference) => void;
  onDraftFromExplanation: (summaryText: string) => void;
  onClose: () => void;
}

export function CodeExplainDrawer({
  selection,
  explanation,
  isLoading,
  error,
  isRemoteProvider,
  onRunExplain,
  onJumpToUsage,
  onDraftFromExplanation,
  onClose,
}: CodeExplainDrawerProps) {
  const { notify } = useToast();
  const [question, setQuestion] = useState('');
  const [remoteApproved, setRemoteApproved] = useState(false);
  const [copied, setCopied] = useState(false);

  const rangeLabel =
    selection.startLine === selection.endLine
      ? `L${selection.startLine}`
      : `L${selection.startLine}–L${selection.endLine}`;

  const handleCopy = async () => {
    if (!explanation) return;
    const text = [
      `${explanation.path} (${rangeLabel} · ${explanation.side})`,
      '',
      explanation.summary,
      ...explanation.detailedExplanation.map((d) => `- ${d}`),
      '',
      explanation.usageSummary,
    ].join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      notify('Copied explanation.', 'success');
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      notify('Clipboard access denied.', 'error');
    }
  };

  return (
    <section className="explain-drawer" aria-label="Selected code explanation and usage">
      <div className="explain-drawer-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          <Sparkles size={14} style={{ color: 'var(--accent)', flexShrink: 0 }} />
          <strong style={{ fontSize: 12.5 }}>Code Explanation &amp; Usage</strong>
          <span
            className="pill pill-neutral mono"
            style={{
              fontSize: 11,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
            title={`${selection.path}:${rangeLabel}`}
          >
            {selection.path.split('/').slice(-2).join('/')}:{rangeLabel} ({selection.side})
          </span>
          {explanation && (
            <span className="muted mono" style={{ fontSize: 11 }}>
              {explanation.provider}/{explanation.model}
            </span>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          {explanation && (
            <>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => void handleCopy()}
                title="Copy explanation"
              >
                {copied ? <Check size={12} /> : <Copy size={12} />} Copy
              </button>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() =>
                  onDraftFromExplanation(
                    `**Explanation (${rangeLabel}):** ${explanation.summary}`,
                  )
                }
                title="Start an inline draft comment using this summary"
              >
                <MessageSquarePlus size={12} /> Draft comment
              </button>
            </>
          )}
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close explanation">
            <X size={14} />
          </button>
        </div>
      </div>

      <div className="explain-drawer-body">
        {/* Selected snippet preview + optional follow-up question */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <pre className="explain-snippet-preview">
            <code>{selection.selectedCode}</code>
          </pre>

          <form
            style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}
            onSubmit={(e) => {
              e.preventDefault();
              onRunExplain({
                question: question.trim() || undefined,
                approveRemoteTransmission: remoteApproved,
              });
            }}
          >
            <input
              className="input"
              style={{ flex: 1, minWidth: 200, height: 28, fontSize: 12 }}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Optional question about these lines (e.g. edge cases, callers, side effects)..."
            />
            {isRemoteProvider && (
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11.5 }}>
                <input
                  type="checkbox"
                  checked={remoteApproved}
                  onChange={(e) => setRemoteApproved(e.target.checked)}
                />
                Approve remote AI
              </label>
            )}
            <button type="submit" className="btn btn-primary btn-sm" disabled={isLoading}>
              <Send size={12} /> {isLoading ? 'Analyzing...' : 'Explain'}
            </button>
          </form>
        </div>

        {error && (
          <div className="banner banner-danger" style={{ padding: '7px 10px' }}>
            <span>{error}</span>
          </div>
        )}

        {isLoading && !explanation && (
          <div className="muted" style={{ fontSize: 12.5, padding: '8px 0' }}>
            Analyzing selected lines and tracing symbol usages across this file and PR...
          </div>
        )}

        {explanation && (
          <div className="explain-grid">
            {/* Left column: explanation & symbols */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }}>
              <div>
                <div className="explain-section-label">What it does</div>
                <p style={{ margin: '4px 0 6px', fontSize: 13 }}>{explanation.summary}</p>
                {explanation.detailedExplanation.length > 0 && (
                  <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5 }}>
                    {explanation.detailedExplanation.map((line, idx) => (
                      <li key={idx} style={{ marginBottom: 3 }}>
                        {line}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {explanation.keySymbols.length > 0 && (
                <div>
                  <div className="explain-section-label">Key symbols</div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 4 }}>
                    {explanation.keySymbols.map((sym) => (
                      <span
                        key={sym.name}
                        className="pill pill-neutral"
                        style={{ fontSize: 11.5 }}
                        title={sym.role}
                      >
                        <Code2 size={11} />
                        <span className="mono">{sym.name}</span>
                        <span className="muted">· {sym.role}</span>
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {explanation.potentialGotchas.length > 0 && (
                <div className="banner banner-warning" style={{ flexDirection: 'column', gap: 4, padding: '8px 10px' }}>
                  <strong style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12 }}>
                    <AlertTriangle size={13} /> Review checks
                  </strong>
                  {explanation.potentialGotchas.map((g, idx) => (
                    <div key={idx} style={{ fontSize: 12 }}>
                      • {g}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Right column: grounded usages & references */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }}>
              <div>
                <div className="explain-section-label">
                  Usage &amp; references ({explanation.usages.length})
                </div>
                <p className="muted" style={{ margin: '4px 0 6px', fontSize: 12 }}>
                  {explanation.usageSummary}
                </p>
              </div>

              {explanation.usages.length > 0 && (
                <div className="explain-usage-list">
                  {explanation.usages.map((usage, idx) => (
                    <button
                      key={`${usage.path}:${usage.line}:${usage.symbol}:${idx}`}
                      type="button"
                      className="explain-usage-item"
                      onClick={() => onJumpToUsage(usage)}
                      title={`Jump to ${usage.path}:${usage.line}`}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, width: '100%' }}>
                        <span
                          className="mono"
                          style={{
                            fontSize: 11.5,
                            color: 'var(--accent)',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {usage.inCurrentFile ? 'This file' : usage.path.split('/').slice(-2).join('/')}:L{usage.line}
                        </span>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                          <span className="pill pill-neutral" style={{ fontSize: 10, padding: '0 6px' }}>
                            {usage.kind} · {usage.symbol}
                          </span>
                          <ArrowUpRight size={11} style={{ color: 'var(--accent)' }} />
                        </span>
                      </div>
                      <code className="explain-usage-preview">{usage.preview}</code>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
