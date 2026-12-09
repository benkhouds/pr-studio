import { useState } from 'react';
import { Keyboard, RefreshCw, Shield, X } from 'lucide-react';
import type {
  AiProviderKind,
  SessionInfo,
  UpdatePreferencesInput,
  UserPreferences,
} from '@pr-studio/contracts';
import { formatModelOptionLabel, useAiModels } from '../../api/useAiModels';

interface SettingsModalProps {
  preferences: UserPreferences;
  sessionInfo: SessionInfo | undefined;
  onSave: (patch: UpdatePreferencesInput) => Promise<void>;
  onClose: () => void;
}

export function SettingsModal({
  preferences,
  sessionInfo,
  onSave,
  onClose,
}: SettingsModalProps) {
  const [theme, setTheme] = useState(preferences.theme);
  const [diffViewMode, setDiffViewMode] = useState(preferences.diffViewMode);
  const [fileScopeMode, setFileScopeMode] = useState(preferences.fileScopeMode);
  const [fileListMode, setFileListMode] = useState(preferences.fileListMode);
  const [codeFontSize, setCodeFontSize] = useState(preferences.codeFontSize ?? 12.5);

  const { copilotModels, claudeModels, catalog, refreshModels } = useAiModels();
  const [refreshingModels, setRefreshingModels] = useState(false);

  const [provider, setProvider] = useState<AiProviderKind>(preferences.aiConfig.provider);
  const [baseUrl, setBaseUrl] = useState(preferences.aiConfig.baseUrl ?? '');
  const [model, setModel] = useState(preferences.aiConfig.model ?? '');
  const [copilotLow, setCopilotLow] = useState(
    preferences.aiConfig.modelTiers?.copilot?.low ?? 'claude-haiku-5.5',
  );
  const [copilotMedium, setCopilotMedium] = useState(
    preferences.aiConfig.modelTiers?.copilot?.medium ?? 'claude-sonnet-5.5',
  );
  const [copilotHigh, setCopilotHigh] = useState(
    preferences.aiConfig.modelTiers?.copilot?.high ?? 'gpt-6.2-astra',
  );
  const [claudeLow, setClaudeLow] = useState(
    preferences.aiConfig.modelTiers?.claude?.low ?? 'haiku',
  );
  const [claudeMedium, setClaudeMedium] = useState(
    preferences.aiConfig.modelTiers?.claude?.medium ?? 'sonnet',
  );
  const [claudeHigh, setClaudeHigh] = useState(
    preferences.aiConfig.modelTiers?.claude?.high ?? 'opus',
  );
  const [autoRouteByComplexity, setAutoRouteByComplexity] = useState(
    preferences.aiConfig.autoRouteByComplexity ?? true,
  );
  const [maxAiCreditsPerCall, setMaxAiCreditsPerCall] = useState(
    preferences.aiConfig.maxAiCreditsPerCall ?? 120,
  );
  const [maxUsdPerCall, setMaxUsdPerCall] = useState(preferences.aiConfig.maxUsdPerCall ?? 1.5);
  const [prCreditWarningThreshold, setPrCreditWarningThreshold] = useState(
    preferences.aiConfig.prCreditWarningThreshold ?? 15,
  );
  const [maxContextChars, setMaxContextChars] = useState(preferences.aiConfig.maxContextChars);
  const [remoteEnabled, setRemoteEnabled] = useState(preferences.aiConfig.remoteEnabled);
  const [saving, setSaving] = useState(false);

  const isRemote = provider === 'openai' || provider === 'anthropic';
  const isLocalCli = provider === 'copilot-cli' || provider === 'claude-cli';
  const copilotCli = sessionInfo?.localClis?.copilot;
  const claudeCli = sessionInfo?.localClis?.claude;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSave({
        theme,
        diffViewMode,
        fileScopeMode,
        fileListMode,
        codeFontSize: Math.max(11, Math.min(20, Number(codeFontSize) || 12.5)),
        aiConfig: {
          provider,
          baseUrl: baseUrl.trim() || undefined,
          model: model.trim() || undefined,
          autoRouteByComplexity,
          maxAiCreditsPerCall: Math.max(30, Math.min(5000, Number(maxAiCreditsPerCall) || 120)),
          maxUsdPerCall: Math.max(0.05, Math.min(50, Number(maxUsdPerCall) || 1.5)),
          prCreditWarningThreshold: Math.max(
            1,
            Math.min(1000, Number(prCreditWarningThreshold) || 15),
          ),
          maxContextChars: Math.max(4000, Math.min(600000, Number(maxContextChars) || 240000)),
          remoteEnabled,
          modelTiers: {
            copilot: {
              low: copilotLow.trim() || undefined,
              medium: copilotMedium.trim() || undefined,
              high: copilotHigh.trim() || undefined,
            },
            claude: {
              low: claudeLow.trim() || undefined,
              medium: claudeMedium.trim() || undefined,
              high: claudeHigh.trim() || undefined,
            },
          },
        },
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="PR Studio Settings">
      <form className="modal-card" style={{ maxWidth: 640 }} onSubmit={(e) => void handleSave(e)}>
        <div className="modal-header">
          <strong style={{ fontSize: 15 }}>Settings &amp; AI Workspace Configuration</strong>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close settings">
            <X size={16} />
          </button>
        </div>

        <div className="modal-body" style={{ maxHeight: '75vh', overflowY: 'auto' }}>
          {/* Appearance & defaults */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div>
              <label htmlFor="pref-theme" style={{ fontSize: 12, fontWeight: 600 }}>
                Theme
              </label>
              <select
                id="pref-theme"
                className="select"
                style={{ marginTop: 4 }}
                value={theme}
                onChange={(e) => setTheme(e.target.value as UserPreferences['theme'])}
              >
                <option value="system">System default</option>
                <option value="light">Light mode</option>
                <option value="dark">Dark mode</option>
              </select>
            </div>

            <div>
              <label htmlFor="pref-diff-mode" style={{ fontSize: 12, fontWeight: 600 }}>
                Default diff layout
              </label>
              <select
                id="pref-diff-mode"
                className="select"
                style={{ marginTop: 4 }}
                value={diffViewMode}
                onChange={(e) => setDiffViewMode(e.target.value as UserPreferences['diffViewMode'])}
              >
                <option value="split">Side-by-side (Split)</option>
                <option value="inline">Inline (Unified)</option>
              </select>
            </div>

            <div>
              <label htmlFor="pref-scope-mode" style={{ fontSize: 12, fontWeight: 600 }}>
                Default file context
              </label>
              <select
                id="pref-scope-mode"
                className="select"
                style={{ marginTop: 4 }}
                value={fileScopeMode}
                onChange={(e) =>
                  setFileScopeMode(e.target.value as UserPreferences['fileScopeMode'])
                }
              >
                <option value="changes">Changes (expandable unchanged)</option>
                <option value="full">Full file with highlighted diff</option>
              </select>
            </div>

            <div>
              <label htmlFor="pref-file-list" style={{ fontSize: 12, fontWeight: 600 }}>
                File sidebar mode
              </label>
              <select
                id="pref-file-list"
                className="select"
                style={{ marginTop: 4 }}
                value={fileListMode}
                onChange={(e) => setFileListMode(e.target.value as UserPreferences['fileListMode'])}
              >
                <option value="tree">Folder tree</option>
                <option value="flat">Flat list</option>
              </select>
            </div>

            <div style={{ gridColumn: '1 / -1' }}>
              <label htmlFor="pref-code-font-size" style={{ fontSize: 12, fontWeight: 600 }}>
                Code diff font size: <span className="mono">{codeFontSize}px</span> (11–20px)
              </label>
              <input
                id="pref-code-font-size"
                type="range"
                min={11}
                max={20}
                step={0.5}
                style={{ width: '100%', marginTop: 4 }}
                value={codeFontSize}
                onChange={(e) => setCodeFontSize(Number(e.target.value))}
              />
            </div>
          </div>

          <hr style={{ border: 'none', borderTop: '1px solid var(--border-subtle)', width: '100%' }} />

          {/* AI Provider config */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <strong style={{ fontSize: 13.5, display: 'flex', alignItems: 'center', gap: 6 }}>
              <Shield size={14} /> AI Provider, Routing &amp; Credit Guardrails
            </strong>

            <div>
              <label htmlFor="ai-provider" style={{ fontSize: 12, fontWeight: 600 }}>
                Default Recap &amp; Explain Provider
              </label>
              <select
                id="ai-provider"
                className="select"
                style={{ marginTop: 4 }}
                value={provider}
                onChange={(e) => setProvider(e.target.value as AiProviderKind)}
              >
                <option value="copilot-cli">
                  GitHub Copilot CLI (local binary{copilotCli?.installed ? ` · ${copilotCli.version ?? 'installed'}` : ' · not found'})
                </option>
                <option value="claude-cli">
                  Claude Code CLI (local binary{claudeCli?.installed ? ` · ${claudeCli.version ?? 'installed'}` : ' · not found'})
                </option>
                <option value="ollama">Ollama (local LLM at 127.0.0.1:11434)</option>
                <option value="openai-compatible">
                  OpenAI-compatible endpoint (local LM Studio / vLLM / proxy)
                </option>
                <option value="openai">OpenAI API (remote — opt-in required)</option>
                <option value="anthropic">Anthropic API (remote — opt-in required)</option>
              </select>
            </div>

            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                fontSize: 12,
                padding: '7px 9px',
                borderRadius: 'var(--radius-sm)',
                background: 'var(--bg-subtle)',
                border: '1px solid var(--border-subtle)',
                cursor: 'pointer',
              }}
            >
              <input
                type="checkbox"
                checked={autoRouteByComplexity}
                onChange={(e) => setAutoRouteByComplexity(e.target.checked)}
              />
              <span>
                <strong>Auto-route model by PR complexity</strong> — saves credits by using fast
                models on low-complexity PRs and reasoning models only on high/critical PRs.
              </span>
            </label>

            {isLocalCli && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    padding: '6px 9px',
                    borderRadius: 'var(--radius-sm)',
                    background: 'var(--bg-subtle)',
                    border: '1px solid var(--border-subtle)',
                    fontSize: 11.5,
                  }}
                >
                  <span className="muted mono">
                    Account models: Copilot ({copilotModels.length} ·{' '}
                    {catalog?.copilotSource ?? 'loading'}) · Claude ({claudeModels.length} ·{' '}
                    {catalog?.claudeSource ?? 'loading'})
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={refreshingModels}
                    onClick={async () => {
                      setRefreshingModels(true);
                      try {
                        await refreshModels();
                      } finally {
                        setRefreshingModels(false);
                      }
                    }}
                  >
                    <RefreshCw size={11} /> {refreshingModels ? 'Refreshing…' : 'Refresh models'}
                  </button>
                </div>

                <datalist id="copilot-account-models">
                  {copilotModels
                    .filter((m) => m.id !== 'auto')
                    .map((m) => (
                      <option key={m.id} value={m.id} label={formatModelOptionLabel(m)} />
                    ))}
                </datalist>
                <datalist id="claude-account-models">
                  {claudeModels.map((m) => (
                    <option key={m.id} value={m.id} label={formatModelOptionLabel(m)} />
                  ))}
                </datalist>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <div>
                    <label htmlFor="ai-copilot-low" style={{ fontSize: 12, fontWeight: 600 }}>
                      Copilot Fast (low complexity)
                    </label>
                    <input
                      id="ai-copilot-low"
                      list="copilot-account-models"
                      className="input mono"
                      style={{ marginTop: 4 }}
                      value={copilotLow}
                      onChange={(e) => setCopilotLow(e.target.value)}
                      placeholder="claude-haiku-5.5"
                    />
                  </div>
                  <div>
                    <label htmlFor="ai-claude-low" style={{ fontSize: 12, fontWeight: 600 }}>
                      Claude Fast (low complexity)
                    </label>
                    <input
                      id="ai-claude-low"
                      list="claude-account-models"
                      className="input mono"
                      style={{ marginTop: 4 }}
                      value={claudeLow}
                      onChange={(e) => setClaudeLow(e.target.value)}
                      placeholder="haiku"
                    />
                  </div>
                  <div>
                    <label htmlFor="ai-copilot-med" style={{ fontSize: 12, fontWeight: 600 }}>
                      Copilot Balanced (medium)
                    </label>
                    <input
                      id="ai-copilot-med"
                      list="copilot-account-models"
                      className="input mono"
                      style={{ marginTop: 4 }}
                      value={copilotMedium}
                      onChange={(e) => setCopilotMedium(e.target.value)}
                      placeholder="claude-sonnet-5.5"
                    />
                  </div>
                  <div>
                    <label htmlFor="ai-claude-med" style={{ fontSize: 12, fontWeight: 600 }}>
                      Claude Balanced (medium)
                    </label>
                    <input
                      id="ai-claude-med"
                      list="claude-account-models"
                      className="input mono"
                      style={{ marginTop: 4 }}
                      value={claudeMedium}
                      onChange={(e) => setClaudeMedium(e.target.value)}
                      placeholder="sonnet"
                    />
                  </div>
                  <div>
                    <label htmlFor="ai-copilot-high" style={{ fontSize: 12, fontWeight: 600 }}>
                      Copilot Reasoning (high/critical)
                    </label>
                    <input
                      id="ai-copilot-high"
                      list="copilot-account-models"
                      className="input mono"
                      style={{ marginTop: 4 }}
                      value={copilotHigh}
                      onChange={(e) => setCopilotHigh(e.target.value)}
                      placeholder="gpt-6.2-astra"
                    />
                  </div>
                  <div>
                    <label htmlFor="ai-claude-high" style={{ fontSize: 12, fontWeight: 600 }}>
                      Claude Reasoning (high/critical)
                    </label>
                    <input
                      id="ai-claude-high"
                      list="claude-account-models"
                      className="input mono"
                      style={{ marginTop: 4 }}
                      value={claudeHigh}
                      onChange={(e) => setClaudeHigh(e.target.value)}
                      placeholder="opus"
                    />
                  </div>
                  <div>
                    <label htmlFor="ai-max-credits" style={{ fontSize: 12, fontWeight: 600 }}>
                      Max AI credits per Copilot call (min 30)
                    </label>
                    <input
                      id="ai-max-credits"
                      type="number"
                      min={30}
                      max={5000}
                      className="input mono"
                      style={{ marginTop: 4 }}
                      value={maxAiCreditsPerCall}
                      onChange={(e) => setMaxAiCreditsPerCall(Number(e.target.value))}
                    />
                  </div>
                  <div>
                    <label htmlFor="ai-max-usd" style={{ fontSize: 12, fontWeight: 600 }}>
                      Max USD per Claude CLI call
                    </label>
                    <input
                      id="ai-max-usd"
                      type="number"
                      min={0.05}
                      max={50}
                      step={0.1}
                      className="input mono"
                    style={{ marginTop: 4 }}
                    value={maxUsdPerCall}
                    onChange={(e) => setMaxUsdPerCall(Number(e.target.value))}
                  />
                </div>
                <div style={{ gridColumn: '1 / -1' }}>
                    <label htmlFor="ai-pr-warning" style={{ fontSize: 12, fontWeight: 600 }}>
                      PR credit warning threshold
                    </label>
                    <input
                      id="ai-pr-warning"
                      type="number"
                      min={1}
                      max={1000}
                      className="input mono"
                      style={{ marginTop: 4 }}
                      value={prCreditWarningThreshold}
                      onChange={(e) => setPrCreditWarningThreshold(Number(e.target.value))}
                    />
                  </div>
                </div>
              </div>
            )}

            {provider !== 'local-analyzer' && !isLocalCli && (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div>
                  <label htmlFor="ai-model" style={{ fontSize: 12, fontWeight: 600 }}>
                    Model name
                  </label>
                  <input
                    id="ai-model"
                    className="input mono"
                    style={{ marginTop: 4 }}
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                    placeholder={
                      provider === 'ollama'
                        ? 'qwen2.5-coder:7b'
                        : provider === 'anthropic'
                          ? 'claude-3-5-sonnet-latest'
                          : 'gpt-4o-mini'
                    }
                  />
                </div>
                <div>
                  <label htmlFor="ai-baseurl" style={{ fontSize: 12, fontWeight: 600 }}>
                    Base URL (optional)
                  </label>
                  <input
                    id="ai-baseurl"
                    className="input mono"
                    style={{ marginTop: 4 }}
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    placeholder={
                      provider === 'ollama'
                        ? 'http://127.0.0.1:11434'
                        : 'http://127.0.0.1:1234/v1'
                    }
                  />
                </div>
              </div>
            )}

            <div>
              <label htmlFor="ai-context-budget" style={{ fontSize: 12, fontWeight: 600 }}>
                Single-pass context window (characters; larger PRs auto-chunk via map-reduce)
              </label>
              <input
                id="ai-context-budget"
                type="number"
                min={4000}
                max={600000}
                step={10000}
                className="input mono"
                style={{ marginTop: 4 }}
                value={maxContextChars}
                onChange={(e) => setMaxContextChars(Number(e.target.value))}
              />
            </div>

            {isRemote && (
              <label className="banner banner-warning" style={{ cursor: 'pointer' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <input
                    type="checkbox"
                    checked={remoteEnabled}
                    onChange={(e) => setRemoteEnabled(e.target.checked)}
                  />
                  <span>
                    Allow opt-in remote code transmission to <strong>{provider}</strong>. API keys
                    are read strictly from process environment variables (never stored in SQLite).
                  </span>
                </div>
              </label>
            )}

            {sessionInfo && (
              <div
                style={{
                  fontSize: 11.5,
                  padding: '8px 10px',
                  borderRadius: 'var(--radius-sm)',
                  background: 'var(--bg-subtle)',
                  border: '1px solid var(--border-subtle)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                }}
              >
                <div>
                  Local CLIs:{' '}
                  <span className="mono">
                    copilot={copilotCli?.installed ? copilotCli.version ?? 'installed' : 'missing'}
                  </span>{' '}
                  ·{' '}
                  <span className="mono">
                    claude={claudeCli?.installed ? claudeCli.version ?? 'installed' : 'missing'}
                  </span>{' '}
                  ·{' '}
                  <span className="mono">
                    ADO_PAT={sessionInfo.adoPatConfigured ? 'set' : 'unset'}
                  </span>
                </div>
                <div>
                  Env keys detected:{' '}
                  <span className="mono">
                    OPENAI_API_KEY={sessionInfo.aiEnvConfigured.openai ? 'set' : 'unset'}
                  </span>{' '}
                  ·{' '}
                  <span className="mono">
                    ANTHROPIC_API_KEY={sessionInfo.aiEnvConfigured.anthropic ? 'set' : 'unset'}
                  </span>{' '}
                  ·{' '}
                  <span className="mono">
                    PR_STUDIO_AI_API_KEY={sessionInfo.aiEnvConfigured.customKey ? 'set' : 'unset'}
                  </span>
                </div>
                <div className="muted mono">Local data dir: {sessionInfo.dataDir}</div>
              </div>
            )}
          </div>

          <div
            style={{
              padding: '8px 10px',
              borderRadius: 'var(--radius-sm)',
              background: 'var(--bg-subtle)',
              fontSize: 12,
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              flexWrap: 'wrap',
            }}
          >
            <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <Keyboard size={13} /> Shortcuts:
            </strong>
            <span>
              <span className="kbd">j</span> / <span className="kbd">k</span> next/prev file
            </span>
            <span>
              <span className="kbd">v</span> toggle viewed
            </span>
            <span>
              <span className="kbd">Cmd/Ctrl+Enter</span> save draft
            </span>
          </div>
        </div>

        <div className="modal-footer">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? 'Saving...' : 'Save Settings'}
          </button>
        </div>
      </form>
    </div>
  );
}
