import { useState } from 'react';
import {
  Check,
  Cpu,
  Keyboard,
  RefreshCw,
  Settings,
  Shield,
  Sliders,
  Sparkles,
} from 'lucide-react';
import type {
  AiProviderKind,
  PrWorkspaceTab,
  SessionInfo,
  UpdatePreferencesInput,
  UserPreferences,
} from '@pr-studio/contracts';
import { formatModelOptionLabel, useAiModels } from '../../api/useAiModels';

interface SettingsPageProps {
  preferences: UserPreferences;
  sessionInfo: SessionInfo | undefined;
  onSave: (patch: UpdatePreferencesInput) => Promise<void>;
}

export function SettingsPage({
  preferences,
  sessionInfo,
  onSave,
}: SettingsPageProps) {
  const [theme, setTheme] = useState(preferences.theme);
  const [defaultPrTab, setDefaultPrTab] = useState<PrWorkspaceTab>(
    preferences.defaultPrTab ?? 'story',
  );
  const [diffViewMode, setDiffViewMode] = useState(preferences.diffViewMode);
  const [fileScopeMode, setFileScopeMode] = useState(preferences.fileScopeMode);
  const [fileListMode, setFileListMode] = useState(preferences.fileListMode);
  const [codeFontSize, setCodeFontSize] = useState(preferences.codeFontSize ?? 12.5);

  const { copilotModels, claudeModels, refreshModels } = useAiModels();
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
  const [savedAt, setSavedAt] = useState<string | null>(null);

  const isRemote = provider === 'openai' || provider === 'anthropic';
  const copilotCli = sessionInfo?.localClis?.copilot;
  const claudeCli = sessionInfo?.localClis?.claude;
  const activeCatalogModels =
    provider === 'copilot-cli'
      ? copilotModels
      : provider === 'claude-cli'
        ? claudeModels
        : [];

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSave({
        theme,
        defaultPrTab,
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
      setSavedAt(new Date().toLocaleTimeString());
    } finally {
      setSaving(false);
    }
  };

  return (
    <main className="page-scroll">
      <form className="page-container" style={{ maxWidth: 980 }} onSubmit={handleSave}>
        <div className="page-header-row">
          <div>
            <h1 className="page-title">
              <Settings size={20} style={{ color: 'var(--accent)' }} /> Settings
            </h1>
            <p className="muted" style={{ margin: '4px 0 0', fontSize: 13 }}>
              Configure default editor behavior, default PR tab, AI models, complexity auto-routing, and context limits.
            </p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {savedAt && (
              <span className="pill pill-open" style={{ fontSize: 11.5 }}>
                <Check size={12} /> Saved {savedAt}
              </span>
            )}
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Saving…' : 'Save Settings'}
            </button>
          </div>
        </div>

        {/* Section 1: Editor & Workspace Defaults */}
        <section className="card">
          <h3 className="card-title">
            <Sliders size={15} style={{ color: 'var(--accent)' }} /> Editor &amp; Workspace Defaults
          </h3>
          <div className="settings-grid-2">
            <label className="settings-field">
              <span className="settings-label">Default tab when opening a PR</span>
              <select
                className="select"
                value={defaultPrTab}
                onChange={(e) => setDefaultPrTab(e.target.value as PrWorkspaceTab)}
              >
                <option value="story">Story (Guided Review)</option>
                <option value="overview">Overview (Complexity &amp; Specs)</option>
                <option value="review">Review (Classic Diff &amp; Files)</option>
                <option value="chat">Chat</option>
                <option value="stack">Stack</option>
              </select>
              <span className="muted" style={{ fontSize: 11.5 }}>
                Applies whenever you open a pull request from Home or Stack.
              </span>
            </label>

            <label className="settings-field">
              <span className="settings-label">Color theme</span>
              <select
                className="select"
                value={theme}
                onChange={(e) => setTheme(e.target.value as 'system' | 'light' | 'dark')}
              >
                <option value="system">System default</option>
                <option value="light">Light</option>
                <option value="dark">Dark</option>
              </select>
            </label>

            <label className="settings-field">
              <span className="settings-label">Default diff layout</span>
              <select
                className="select"
                value={diffViewMode}
                onChange={(e) => setDiffViewMode(e.target.value as 'split' | 'inline')}
              >
                <option value="split">Side-by-side (Split)</option>
                <option value="inline">Unified (Inline)</option>
              </select>
            </label>

            <label className="settings-field">
              <span className="settings-label">Default diff scope</span>
              <select
                className="select"
                value={fileScopeMode}
                onChange={(e) => setFileScopeMode(e.target.value as 'changes' | 'full')}
              >
                <option value="changes">Changed hunks with context</option>
                <option value="full">Full file diff</option>
              </select>
            </label>

            <label className="settings-field">
              <span className="settings-label">File explorer layout</span>
              <select
                className="select"
                value={fileListMode}
                onChange={(e) => setFileListMode(e.target.value as 'tree' | 'flat')}
              >
                <option value="tree">Nested directory tree</option>
                <option value="flat">Flat file list</option>
              </select>
            </label>

            <label className="settings-field">
              <span className="settings-label">
                Editor code font size: <strong className="mono">{codeFontSize}px</strong>
              </span>
              <input
                type="range"
                min={11}
                max={20}
                step={0.5}
                value={codeFontSize}
                onChange={(e) => setCodeFontSize(Number(e.target.value))}
              />
            </label>
          </div>
        </section>

        {/* Section 2: AI Provider, Models & Recommended Routing */}
        <section className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
            <h3 className="card-title" style={{ margin: 0 }}>
              <Cpu size={15} style={{ color: 'var(--accent)' }} /> AI Provider, Default Model &amp; Context
            </h3>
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
              <RefreshCw size={12} /> {refreshingModels ? 'Discovering…' : 'Refresh CLI Models'}
            </button>
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
            <span className={`pill ${copilotCli?.installed ? 'pill-open' : 'pill-neutral'}`}>
              Copilot CLI: {copilotCli?.installed ? `v${copilotCli.version ?? 'ready'}` : 'Not found'}
            </span>
            <span className={`pill ${claudeCli?.installed ? 'pill-open' : 'pill-neutral'}`}>
              Claude Code: {claudeCli?.installed ? `v${claudeCli.version ?? 'ready'}` : 'Not found'}
            </span>
            {(copilotModels.length > 0 || claudeModels.length > 0) && (
              <span className="muted" style={{ fontSize: 11.5, alignSelf: 'center' }}>
                {copilotModels.length} Copilot / {claudeModels.length} Claude models discovered
              </span>
            )}
          </div>

          <div className="settings-grid-2">
            <label className="settings-field">
              <span className="settings-label">Default AI provider</span>
              <select
                className="select"
                value={provider}
                onChange={(e) => setProvider(e.target.value as AiProviderKind)}
              >
                <option value="copilot-cli">GitHub Copilot CLI (Local)</option>
                <option value="claude-cli">Claude Code CLI (Local)</option>
                <option value="ollama">Ollama (Local HTTP)</option>
                <option value="openai-compatible">OpenAI-compatible endpoint</option>
                <option value="openai">OpenAI API (Remote)</option>
                <option value="anthropic">Anthropic API (Remote)</option>
              </select>
            </label>

            <label className="settings-field">
              <span className="settings-label">Default model override (optional)</span>
              {activeCatalogModels.length > 0 ? (
                <select
                  className="select"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                >
                  <option value="">Use recommended model automatically</option>
                  {activeCatalogModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {formatModelOptionLabel(m)}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  className="input mono"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  placeholder="Leave empty for recommended model"
                />
              )}
            </label>

            {(provider === 'ollama' || provider === 'openai-compatible') && (
              <label className="settings-field">
                <span className="settings-label">Endpoint Base URL</span>
                <input
                  className="input mono"
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  placeholder={provider === 'ollama' ? 'http://127.0.0.1:11434' : 'http://127.0.0.1:8080/v1'}
                />
              </label>
            )}

            <label className="settings-field">
              <span className="settings-label">
                Max AI context budget (characters): <strong className="mono">{maxContextChars.toLocaleString()}</strong>
              </span>
              <input
                type="number"
                className="input mono"
                min={4000}
                max={600000}
                step={10000}
                value={maxContextChars}
                onChange={(e) => setMaxContextChars(Number(e.target.value))}
              />
              <span className="muted" style={{ fontSize: 11.5 }}>
                ~{Math.round(maxContextChars / 3.8).toLocaleString()} estimated tokens. Larger budgets include more full-file context.
              </span>
            </label>

            <label className="settings-field">
              <span className="settings-label">PR credit warning threshold</span>
              <input
                type="number"
                className="input mono"
                min={1}
                max={1000}
                value={prCreditWarningThreshold}
                onChange={(e) => setPrCreditWarningThreshold(Number(e.target.value))}
              />
            </label>

            <label className="settings-field">
              <span className="settings-label">Max AI credits per call</span>
              <input
                type="number"
                className="input mono"
                min={30}
                max={5000}
                value={maxAiCreditsPerCall}
                onChange={(e) => setMaxAiCreditsPerCall(Number(e.target.value))}
              />
            </label>

            <label className="settings-field">
              <span className="settings-label">Max estimated USD per call</span>
              <input
                type="number"
                className="input mono"
                min={0.05}
                max={50}
                step={0.05}
                value={maxUsdPerCall}
                onChange={(e) => setMaxUsdPerCall(Number(e.target.value))}
              />
            </label>
          </div>

          {isRemote && (
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                marginTop: 12,
                padding: '10px 12px',
                borderRadius: 'var(--radius-sm)',
                background: 'var(--warning-bg)',
              }}
            >
              <Shield size={14} />
              <input
                type="checkbox"
                checked={remoteEnabled}
                onChange={(e) => setRemoteEnabled(e.target.checked)}
              />
              <span style={{ fontSize: 12.5 }}>
                Allow transmitting PR diffs to remote API provider ({provider})
              </span>
            </label>
          )}
        </section>

        {/* Section 3: Recommended Models by Complexity Tier */}
        <section className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 10 }}>
            <div>
              <h3 className="card-title" style={{ margin: 0 }}>
                <Sparkles size={15} style={{ color: 'var(--accent)' }} /> Recommended Models for Story &amp; Agents
              </h3>
              <p className="muted" style={{ margin: '4px 0 0', fontSize: 12 }}>
                Automatically selects fast, cost-efficient 1x models for Story generation, Stack reports, and Agent reviews based on PR complexity (always overrideable per run).
              </p>
            </div>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12.5, fontWeight: 600 }}>
              <input
                type="checkbox"
                checked={autoRouteByComplexity}
                onChange={(e) => setAutoRouteByComplexity(e.target.checked)}
              />
              Auto-route by PR complexity
            </label>
          </div>

          <div className="settings-grid-3">
            <label className="settings-field">
              <span className="settings-label">Copilot · Low complexity</span>
              <input
                className="input mono"
                value={copilotLow}
                onChange={(e) => setCopilotLow(e.target.value)}
                list="copilot-models-datalist"
              />
            </label>
            <label className="settings-field">
              <span className="settings-label">Copilot · Medium (Story default)</span>
              <input
                className="input mono"
                value={copilotMedium}
                onChange={(e) => setCopilotMedium(e.target.value)}
                list="copilot-models-datalist"
              />
            </label>
            <label className="settings-field">
              <span className="settings-label">Copilot · High / Complex</span>
              <input
                className="input mono"
                value={copilotHigh}
                onChange={(e) => setCopilotHigh(e.target.value)}
                list="copilot-models-datalist"
              />
            </label>

            <label className="settings-field">
              <span className="settings-label">Claude · Low complexity</span>
              <input
                className="input mono"
                value={claudeLow}
                onChange={(e) => setClaudeLow(e.target.value)}
                list="claude-models-datalist"
              />
            </label>
            <label className="settings-field">
              <span className="settings-label">Claude · Medium (Story default)</span>
              <input
                className="input mono"
                value={claudeMedium}
                onChange={(e) => setClaudeMedium(e.target.value)}
                list="claude-models-datalist"
              />
            </label>
            <label className="settings-field">
              <span className="settings-label">Claude · High / Complex</span>
              <input
                className="input mono"
                value={claudeHigh}
                onChange={(e) => setClaudeHigh(e.target.value)}
                list="claude-models-datalist"
              />
            </label>
          </div>

          <datalist id="copilot-models-datalist">
            {copilotModels.map((m) => (
              <option key={m.id} value={m.id} />
            ))}
          </datalist>
          <datalist id="claude-models-datalist">
            {claudeModels.map((m) => (
              <option key={m.id} value={m.id} />
            ))}
          </datalist>
        </section>

        {/* Section 4: Keyboard Shortcuts */}
        <section className="card">
          <h3 className="card-title">
            <Keyboard size={15} style={{ color: 'var(--accent)' }} /> Keyboard Shortcuts
          </h3>
          <div className="shortcuts-grid">
            <div><code>g</code> Toggle Story ↔ Review tab</div>
            <div><code>[</code> / <code>]</code> Previous / Next Story step</div>
            <div><code>a</code> Mark Story step reviewed</div>
            <div><code>Alt + ← / →</code> Previous / Next focus point</div>
            <div><code>j</code> / <code>k</code> Next / Previous file in Review</div>
            <div><code>v</code> Toggle file viewed in Review</div>
          </div>
        </section>
      </form>
    </main>
  );
}
