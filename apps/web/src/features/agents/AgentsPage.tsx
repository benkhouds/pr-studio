import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bot,
  Check,
  Layers,
  Loader2,
  Lock,
  Pencil,
  Plus,
  ShieldAlert,
  Sparkles,
  Square,
  TestTube2,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import type {
  ReviewAgent,
  ReviewAgentIcon,
  UserPreferences,
} from '@pr-studio/contracts';
import { api } from '../../api/client';
import { formatModelOptionLabel, useAiModels } from '../../api/useAiModels';

const ICON_OPTIONS: { value: ReviewAgentIcon; label: string }[] = [
  { value: 'security', label: 'Security' },
  { value: 'perf', label: 'Performance' },
  { value: 'api', label: 'API / Contracts' },
  { value: 'tests', label: 'Tests / Quality' },
  { value: 'architecture', label: 'Architecture' },
  { value: 'custom', label: 'General / Custom' },
];

export function renderAgentIcon(icon: ReviewAgentIcon, size = 16) {
  if (icon === 'security') return <ShieldAlert size={size} style={{ color: 'var(--danger)' }} />;
  if (icon === 'perf') return <Zap size={size} style={{ color: 'var(--warning)' }} />;
  if (icon === 'tests') return <TestTube2 size={size} style={{ color: 'var(--success)' }} />;
  if (icon === 'api') return <Lock size={size} style={{ color: 'var(--accent)' }} />;
  if (icon === 'architecture') return <Layers size={size} style={{ color: 'var(--accent)' }} />;
  return <Bot size={size} style={{ color: 'var(--accent)' }} />;
}

interface AgentFormState {
  name: string;
  role: string;
  description: string;
  systemInstructions: string;
  recommendedTriggersText: string;
  recommendedModel: string;
  defaultEnabled: boolean;
  icon: ReviewAgentIcon;
}

const EMPTY_FORM: AgentFormState = {
  name: '',
  role: 'Specialist',
  description: '',
  systemInstructions: '',
  recommendedTriggersText: '',
  recommendedModel: '',
  defaultEnabled: true,
  icon: 'custom',
};

function formFromAgent(agent: ReviewAgent): AgentFormState {
  return {
    name: agent.name,
    role: agent.role,
    description: agent.description,
    systemInstructions: agent.systemInstructions,
    recommendedTriggersText: agent.recommendedTriggers.join(', '),
    recommendedModel: agent.recommendedModel ?? '',
    defaultEnabled: agent.defaultEnabled,
    icon: agent.icon,
  };
}

export function AgentsPage({ preferences }: { preferences: UserPreferences }) {
  const queryClient = useQueryClient();
  const { copilotModels, claudeModels } = useAiModels();

  const agentsQuery = useQuery({
    queryKey: ['review-agents'],
    queryFn: api.listReviewAgents,
    staleTime: 15_000,
  });

  const agents = agentsQuery.data ?? [];
  const allModels =
    preferences.aiConfig.provider === 'claude-cli' ? claudeModels : copilotModels;
  const isRemoteProvider =
    preferences.aiConfig.provider === 'openai-compatible' ||
    preferences.aiConfig.provider === 'anthropic';
  const aiCliAvailable = preferences.aiConfig.provider !== 'local-analyzer';

  const [formOpen, setFormOpen] = useState(false);
  const [editingAgentId, setEditingAgentId] = useState<string | null>(null);
  const [form, setForm] = useState<AgentFormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // AI CLI authoring assistant state
  const [aiIntent, setAiIntent] = useState('');
  const [aiDrafting, setAiDrafting] = useState(false);
  const [aiDraftNote, setAiDraftNote] = useState<string | null>(null);
  const [aiDraftError, setAiDraftError] = useState<string | null>(null);
  const aiAbortRef = useRef<AbortController | null>(null);

  const [busyAgentId, setBusyAgentId] = useState<string | null>(null);

  const openCreateForm = () => {
    aiAbortRef.current?.abort();
    setEditingAgentId(null);
    setForm(EMPTY_FORM);
    setAiIntent('');
    setAiDraftNote(null);
    setAiDraftError(null);
    setFormError(null);
    setFormOpen(true);
  };

  const openEditForm = (agent: ReviewAgent) => {
    aiAbortRef.current?.abort();
    setEditingAgentId(agent.id);
    setForm(formFromAgent(agent));
    setAiIntent('');
    setAiDraftNote(null);
    setAiDraftError(null);
    setFormError(null);
    setFormOpen(true);
  };

  const closeForm = () => {
    aiAbortRef.current?.abort();
    setFormOpen(false);
    setEditingAgentId(null);
    setAiDrafting(false);
    setFormError(null);
    setAiDraftError(null);
  };

  const parseTriggers = (raw: string): string[] =>
    raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

  const handleDraftWithAi = async () => {
    const trimmedIntent = aiIntent.trim();
    if (trimmedIntent.length < 3) {
      setAiDraftError('Describe what you want this agent to check (at least a few words).');
      return;
    }
    aiAbortRef.current?.abort();
    const controller = new AbortController();
    aiAbortRef.current = controller;

    setAiDrafting(true);
    setAiDraftError(null);
    setAiDraftNote(null);

    try {
      const hasCurrentDraft =
        Boolean(form.name.trim()) ||
        Boolean(form.description.trim()) ||
        Boolean(form.systemInstructions.trim());

      const result = await api.draftAgentWithAi(
        {
          intent: trimmedIntent,
          currentDraft: hasCurrentDraft
            ? {
                name: form.name.trim() || undefined,
                role: form.role.trim() || undefined,
                description: form.description.trim() || undefined,
                systemInstructions: form.systemInstructions.trim() || undefined,
                recommendedTriggers: parseTriggers(form.recommendedTriggersText),
              }
            : undefined,
          approveRemoteTransmission: isRemoteProvider && preferences.aiConfig.remoteEnabled,
        },
        controller.signal,
      );

      setForm((prev) => ({
        ...prev,
        name: result.name,
        role: result.role,
        description: result.description,
        systemInstructions: result.systemInstructions,
        recommendedTriggersText: result.recommendedTriggers.join(', '),
        icon: result.icon,
      }));
      setAiDraftNote(`Drafted with ${result.provider} (${result.model}). Review and tweak below, then save.`);
    } catch (error) {
      if (controller.signal.aborted) {
        setAiDraftNote('AI drafting cancelled.');
      } else {
        setAiDraftError(
          error instanceof Error ? error.message : 'Failed to draft agent with AI CLI.',
        );
      }
    } finally {
      if (aiAbortRef.current === controller) {
        aiAbortRef.current = null;
      }
      setAiDrafting(false);
    }
  };

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) {
      setFormError('Agent name is required.');
      return;
    }
    if (!form.systemInstructions.trim()) {
      setFormError('Review instructions are required.');
      return;
    }

    setSaving(true);
    setFormError(null);
    setStatusMessage(null);

    const payload = {
      name: form.name.trim(),
      role: form.role.trim() || 'Specialist',
      description: form.description.trim(),
      systemInstructions: form.systemInstructions.trim(),
      recommendedTriggers: parseTriggers(form.recommendedTriggersText),
      recommendedModel: form.recommendedModel.trim() || null,
      defaultEnabled: form.defaultEnabled,
      icon: form.icon,
    };

    try {
      if (editingAgentId) {
        await api.updateReviewAgent(editingAgentId, payload);
        setStatusMessage(`Updated "${payload.name}".`);
      } else {
        await api.createReviewAgent(payload);
        setStatusMessage(`Created "${payload.name}".`);
      }
      await queryClient.invalidateQueries({ queryKey: ['review-agents'] });
      closeForm();
    } catch (error) {
      setFormError(error instanceof Error ? error.message : 'Could not save review agent.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleDefault = async (agent: ReviewAgent) => {
    setBusyAgentId(agent.id);
    try {
      await api.updateReviewAgent(agent.id, { defaultEnabled: !agent.defaultEnabled });
      await queryClient.invalidateQueries({ queryKey: ['review-agents'] });
    } finally {
      setBusyAgentId(null);
    }
  };

  const handleModelChange = async (agent: ReviewAgent, model: string) => {
    setBusyAgentId(agent.id);
    try {
      await api.updateReviewAgent(agent.id, { recommendedModel: model || null });
      await queryClient.invalidateQueries({ queryKey: ['review-agents'] });
    } finally {
      setBusyAgentId(null);
    }
  };

  const handleDeleteAgent = async (agent: ReviewAgent) => {
    if (!window.confirm(`Delete review agent "${agent.name}"?`)) return;
    setBusyAgentId(agent.id);
    setStatusMessage(null);
    try {
      await api.deleteReviewAgent(agent.id);
      if (editingAgentId === agent.id) {
        closeForm();
      }
      await queryClient.invalidateQueries({ queryKey: ['review-agents'] });
      setStatusMessage(`Deleted "${agent.name}".`);
    } finally {
      setBusyAgentId(null);
    }
  };

  const hasDraftFields =
    Boolean(form.name.trim()) ||
    Boolean(form.description.trim()) ||
    Boolean(form.systemInstructions.trim());

  return (
    <main className="page-scroll">
      <div className="page-container" style={{ maxWidth: 1080 }}>
        <div className="page-header-row">
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <h1 className="page-title">
                <Bot size={20} style={{ color: 'var(--accent)' }} /> Review Agents
              </h1>
              <span className="pill pill-accent" style={{ fontSize: 11 }}>
                {agents.length} configured
              </span>
            </div>
            <p className="muted" style={{ margin: '4px 0 0', fontSize: 13 }}>
              Configure specialist review agents to launch in parallel from any PR&apos;s{' '}
              <strong>Agents</strong> tab. Findings become local draft comments automatically so you can inspect, edit, or publish them in Review.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-primary"
            onClick={openCreateForm}
          >
            <Plus size={14} /> New Agent
          </button>
        </div>

        {statusMessage && (
          <div className="banner banner-info" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span>
              <Check size={13} style={{ verticalAlign: -2, marginRight: 5 }} />
              {statusMessage}
            </span>
            <button type="button" className="btn btn-sm" onClick={() => setStatusMessage(null)}>
              <X size={12} />
            </button>
          </div>
        )}

        {agentsQuery.isError && (
          <div className="banner banner-danger">
            Could not load review agents:{' '}
            {agentsQuery.error instanceof Error ? agentsQuery.error.message : 'Unknown error'}
          </div>
        )}

        {formOpen && (
          <form
            className="card"
            onSubmit={handleSaveForm}
            style={{ display: 'flex', flexDirection: 'column', gap: 14, borderColor: 'var(--accent)' }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <h3 className="card-title" style={{ margin: 0 }}>
                {editingAgentId ? 'Edit Review Agent' : 'Create Review Agent'}
              </h3>
              <button type="button" className="btn btn-sm" onClick={closeForm}>
                <X size={13} /> Close
              </button>
            </div>

            {/* AI CLI Authoring Assistant */}
            <div className="agent-ai-author-box">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Sparkles size={15} style={{ color: 'var(--accent)' }} />
                  <strong style={{ fontSize: 13 }}>
                    {hasDraftFields ? 'Refine with AI CLI' : 'Write with AI CLI'}
                  </strong>
                  <span className="pill pill-neutral mono" style={{ fontSize: 10.5 }}>
                    {preferences.aiConfig.provider}
                  </span>
                </div>
                <span className="muted" style={{ fontSize: 11.5 }}>
                  Describe what you want this agent to catch — AI fills out the fields below.
                </span>
              </div>

              <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', flexWrap: 'wrap' }}>
                <textarea
                  className="input"
                  rows={2}
                  style={{ flex: 1, minWidth: 260, padding: 8 }}
                  value={aiIntent}
                  onChange={(e) => setAiIntent(e.target.value)}
                  placeholder={
                    hasDraftFields
                      ? 'e.g. Make it stricter on EF Core N+1 loops, check tenant filtering, and ignore style nits'
                      : 'e.g. A specialist reviewer for .NET async code that catches deadlocks, missing CancellationToken forwarding, and unawaited tasks'
                  }
                  disabled={aiDrafting}
                />
                <div style={{ display: 'flex', gap: 6 }}>
                  {aiDrafting ? (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => aiAbortRef.current?.abort()}
                    >
                      <Square size={12} /> Stop
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={handleDraftWithAi}
                      disabled={!aiCliAvailable || aiIntent.trim().length < 3}
                      title={
                        aiCliAvailable
                          ? 'Use configured AI CLI to generate or refine this agent'
                          : 'Configure Copilot CLI, Claude CLI, or an AI provider in Settings first'
                      }
                    >
                      <Sparkles size={13} />
                      {hasDraftFields ? 'Refine with AI' : 'Draft with AI'}
                    </button>
                  )}
                </div>
              </div>

              {!aiCliAvailable && (
                <div className="muted" style={{ fontSize: 11.5 }}>
                  AI drafting requires Copilot CLI, Claude CLI, or another AI provider configured in Settings.
                </div>
              )}
              {aiDrafting && (
                <div className="muted" style={{ fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <Loader2 size={13} className="spin" style={{ color: 'var(--accent)' }} />
                  Drafting agent specification via {preferences.aiConfig.provider}…
                </div>
              )}
              {aiDraftNote && !aiDrafting && (
                <div style={{ fontSize: 12, color: 'var(--accent)' }}>{aiDraftNote}</div>
              )}
              {aiDraftError && (
                <div style={{ fontSize: 12, color: 'var(--danger)' }}>{aiDraftError}</div>
              )}
            </div>

            {formError && <div className="banner banner-danger">{formError}</div>}

            <div className="settings-grid-2">
              <label className="settings-field">
                <span className="settings-label">Agent Name</span>
                <input
                  className="input"
                  value={form.name}
                  onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                  placeholder="e.g. Async & Concurrency Auditor"
                  required
                />
              </label>

              <label className="settings-field">
                <span className="settings-label">Specialty / Role</span>
                <input
                  className="input"
                  value={form.role}
                  onChange={(e) => setForm((f) => ({ ...f, role: e.target.value }))}
                  placeholder="e.g. Security, Performance, Backend"
                />
              </label>

              <label className="settings-field">
                <span className="settings-label">Icon</span>
                <select
                  className="select"
                  value={form.icon}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, icon: e.target.value as ReviewAgentIcon }))
                  }
                >
                  {ICON_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="settings-field">
                <span className="settings-label">Model Override (optional)</span>
                {allModels.length > 0 ? (
                  <select
                    className="select mono"
                    value={form.recommendedModel}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, recommendedModel: e.target.value }))
                    }
                  >
                    <option value="">Use workspace default ({preferences.aiConfig.model || 'auto'})</option>
                    {form.recommendedModel &&
                      !allModels.some((m) => m.id === form.recommendedModel) && (
                        <option value={form.recommendedModel}>{form.recommendedModel}</option>
                      )}
                    {allModels.map((m) => (
                      <option key={m.id} value={m.id}>
                        {formatModelOptionLabel(m)}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    className="input mono"
                    value={form.recommendedModel}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, recommendedModel: e.target.value }))
                    }
                    placeholder="Leave blank for workspace default"
                  />
                )}
              </label>
            </div>

            <label className="settings-field">
              <span className="settings-label">Short Description</span>
              <input
                className="input"
                value={form.description}
                onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                placeholder="Shown on the agent card and in the PR Agents launcher"
              />
            </label>

            <label className="settings-field">
              <span className="settings-label">Focus Tags (comma-separated, optional)</span>
              <input
                className="input"
                value={form.recommendedTriggersText}
                onChange={(e) =>
                  setForm((f) => ({ ...f, recommendedTriggersText: e.target.value }))
                }
                placeholder="e.g. EF Core, Auth middleware, Public DTOs"
              />
            </label>

            <label className="settings-field">
              <span className="settings-label">Review Instructions</span>
              <textarea
                className="input"
                rows={5}
                style={{ padding: 8, lineHeight: 1.45 }}
                value={form.systemInstructions}
                onChange={(e) =>
                  setForm((f) => ({ ...f, systemInstructions: e.target.value }))
                }
                placeholder="Describe concrete defects to look for, evidence to verify before reporting, and low-value nits to ignore."
                required
              />
            </label>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={form.defaultEnabled}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, defaultEnabled: e.target.checked }))
                  }
                />
                Pre-selected by default in PR Agents launcher
              </label>

              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="btn" onClick={closeForm}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={saving}>
                  {saving ? (
                    <>
                      <Loader2 size={13} className="spin" /> Saving…
                    </>
                  ) : editingAgentId ? (
                    'Save Changes'
                  ) : (
                    'Create Agent'
                  )}
                </button>
              </div>
            </div>
          </form>
        )}

        {agentsQuery.isLoading ? (
          <div className="card" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Loader2 size={15} className="spin" /> Loading review agents…
          </div>
        ) : (
          <div className="agents-grid">
            {agents.map((agent) => {
              const isBusy = busyAgentId === agent.id;
              return (
                <article key={agent.id} className="card agent-card">
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        {renderAgentIcon(agent.icon, 17)}
                        <div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            <strong style={{ fontSize: 14 }}>{agent.name}</strong>
                            {agent.isBuiltIn && (
                              <span className="pill pill-neutral" style={{ fontSize: 10 }}>
                                Built-in
                              </span>
                            )}
                          </div>
                          <div className="muted" style={{ fontSize: 11 }}>{agent.role}</div>
                        </div>
                      </div>
                      <label
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 5,
                          fontSize: 11.5,
                          cursor: 'pointer',
                          whiteSpace: 'nowrap',
                        }}
                        title="Pre-select this agent when opening a PR's Agents tab"
                      >
                        <input
                          type="checkbox"
                          checked={agent.defaultEnabled}
                          disabled={isBusy}
                          onChange={() => handleToggleDefault(agent)}
                        />
                        Default on
                      </label>
                    </div>

                    {agent.description && (
                      <p className="muted" style={{ fontSize: 12.5, margin: '8px 0 8px', lineHeight: 1.5 }}>
                        {agent.description}
                      </p>
                    )}

                    <div className="agent-instructions-preview">{agent.systemInstructions}</div>

                    {agent.recommendedTriggers.length > 0 && (
                      <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginTop: 10, marginBottom: 12 }}>
                        {agent.recommendedTriggers.map((t) => (
                          <span key={t} className="pill pill-neutral" style={{ fontSize: 10.5 }}>
                            {t}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="agent-card-footer">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flex: 1, minWidth: 0 }}>
                      <span className="muted" style={{ fontSize: 11.5, whiteSpace: 'nowrap' }}>
                        Model:
                      </span>
                      {allModels.length > 0 ? (
                        <select
                          className="select mono"
                          style={{ fontSize: 11.5, height: 28, maxWidth: 200 }}
                          value={agent.recommendedModel ?? ''}
                          disabled={isBusy}
                          onChange={(e) => handleModelChange(agent, e.target.value)}
                        >
                          <option value="">Workspace default</option>
                          {agent.recommendedModel &&
                            !allModels.some((m) => m.id === agent.recommendedModel) && (
                              <option value={agent.recommendedModel}>{agent.recommendedModel}</option>
                            )}
                          {allModels.map((m) => (
                            <option key={m.id} value={m.id}>
                              {formatModelOptionLabel(m)}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="pill pill-neutral mono" style={{ fontSize: 11 }}>
                          {agent.recommendedModel || 'Workspace default'}
                        </span>
                      )}
                    </div>

                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => openEditForm(agent)}
                        disabled={isBusy}
                      >
                        <Pencil size={12} /> Edit
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => handleDeleteAgent(agent)}
                        disabled={isBusy}
                        title={`Delete ${agent.name}`}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </main>
  );
}
