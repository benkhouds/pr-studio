import { useState } from 'react';
import {
  Bot,
  CheckCircle2,
  Eye,
  EyeOff,
  Lock,
  Plus,
  ShieldAlert,
  Sparkles,
  TestTube2,
  Zap,
} from 'lucide-react';
import type { UserPreferences } from '@pr-studio/contracts';
import { formatModelOptionLabel, useAiModels } from '../../api/useAiModels';

interface AgentTemplate {
  id: string;
  name: string;
  role: string;
  description: string;
  recommendedTriggers: string[];
  recommendedModel: string;
  defaultEnabled: boolean;
  icon: 'security' | 'perf' | 'api' | 'tests';
  systemInstructions: string;
}

const DEFAULT_AGENT_TEMPLATES: AgentTemplate[] = [
  {
    id: 'security-auditor',
    name: 'Security & Auth Auditor',
    role: 'Security',
    description:
      'Checks auth boundaries, tenant isolation, injection vectors, secret handling, and permission bypasses.',
    recommendedTriggers: ['Auth / security paths', 'API controllers', 'SQL / migrations'],
    recommendedModel: 'claude-sonnet-5.5',
    defaultEnabled: true,
    icon: 'security',
    systemInstructions:
      'Focus strictly on concrete exploitable vulnerabilities, missing authorization checks, tenant data leaks, and unsafe input handling.',
  },
  {
    id: 'perf-nplus1',
    name: 'Performance & Query Reviewer',
    role: 'Performance',
    description:
      'Detects N+1 DB queries, missing indexes, heavy allocations inside loops, uncached hot paths, and async deadlocks.',
    recommendedTriggers: ['Data layer', 'Background workers', 'High LOC diffs'],
    recommendedModel: 'gpt-6.2-astra',
    defaultEnabled: true,
    icon: 'perf',
    systemInstructions:
      'Identify concrete latency, concurrency, transaction-thread, or query-scaling risks with exact line citations.',
  },
  {
    id: 'contract-compat',
    name: 'API & Breaking-Change Guard',
    role: 'Contracts',
    description:
      'Reviews public DTOs, serialization changes, migrations, and backward compatibility with mobile/web clients.',
    recommendedTriggers: ['Shared contracts / DTOs', 'Schema changes', 'REST / GraphQL APIs'],
    recommendedModel: 'claude-sonnet-5.5',
    defaultEnabled: true,
    icon: 'api',
    systemInstructions:
      'Verify wire-format compatibility, nullable/default transitions, and client impact across versions.',
  },
  {
    id: 'test-edge-cases',
    name: 'Test & Edge-Case Auditor',
    role: 'Quality',
    description:
      'Identifies untested failure modes, brittle mocks, missing boundary assertions, and regression gaps.',
    recommendedTriggers: ['PRs with low test ratio', 'Complex branching logic'],
    recommendedModel: 'claude-haiku-5.5',
    defaultEnabled: false,
    icon: 'tests',
    systemInstructions:
      'Flag only high-value missing test cases for real failure paths; ignore trivial coverage padding.',
  },
];

const STORAGE_KEY = 'pr-studio.agent-templates.v1';

function loadSavedAgents(): AgentTemplate[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_AGENT_TEMPLATES;
    const parsed = JSON.parse(raw) as AgentTemplate[];
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : DEFAULT_AGENT_TEMPLATES;
  } catch {
    return DEFAULT_AGENT_TEMPLATES;
  }
}

export function AgentsPage({ preferences }: { preferences: UserPreferences }) {
  const { copilotModels, claudeModels } = useAiModels();
  const [agents, setAgents] = useState<AgentTemplate[]>(loadSavedAgents);
  const [showCreate, setShowCreate] = useState(false);
  const [previewOverlayVisible, setPreviewOverlayVisible] = useState(true);
  const [newName, setNewName] = useState('');
  const [newRole, setNewRole] = useState('Architecture');
  const [newDesc, setNewDesc] = useState('');
  const [newModel, setNewModel] = useState(
    preferences.aiConfig.modelTiers?.copilot?.medium ?? 'claude-sonnet-5.5',
  );
  const [newTriggers, setNewTriggers] = useState('');
  const [newInstructions, setNewInstructions] = useState('');

  const allModels =
    preferences.aiConfig.provider === 'claude-cli' ? claudeModels : copilotModels;

  const persistAgents = (next: AgentTemplate[]) => {
    setAgents(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
  };

  const handleModelChange = (agentId: string, model: string) => {
    persistAgents(
      agents.map((a) => (a.id === agentId ? { ...a, recommendedModel: model } : a)),
    );
  };

  const handleToggleDefault = (agentId: string) => {
    persistAgents(
      agents.map((a) => (a.id === agentId ? { ...a, defaultEnabled: !a.defaultEnabled } : a)),
    );
  };

  const handleCreateAgent = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    const created: AgentTemplate = {
      id: `custom-${Date.now()}`,
      name: newName.trim(),
      role: newRole.trim() || 'Specialist',
      description: newDesc.trim() || 'Custom specialist code review agent.',
      recommendedTriggers: newTriggers
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      recommendedModel: newModel || 'claude-sonnet-5.5',
      defaultEnabled: true,
      icon: 'security',
      systemInstructions: newInstructions.trim(),
    };
    persistAgents([created, ...agents]);
    setNewName('');
    setNewDesc('');
    setNewTriggers('');
    setNewInstructions('');
    setShowCreate(false);
  };

  const renderIcon = (icon: AgentTemplate['icon']) => {
    if (icon === 'security') return <ShieldAlert size={16} style={{ color: 'var(--danger)' }} />;
    if (icon === 'perf') return <Zap size={16} style={{ color: 'var(--warning)' }} />;
    if (icon === 'tests') return <TestTube2 size={16} style={{ color: 'var(--success)' }} />;
    return <Lock size={16} style={{ color: 'var(--accent)' }} />;
  };

  return (
    <main className="page-scroll">
      <div className="page-container" style={{ maxWidth: 1080 }}>
        <div className="page-header-row">
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <h1 className="page-title">
                <Bot size={20} style={{ color: 'var(--accent)' }} /> Specialist Review Agents
              </h1>
              <span className="pill pill-accent" style={{ fontSize: 11 }}>
                Roadmap · Blueprint Studio
              </span>
            </div>
            <p className="muted" style={{ margin: '4px 0 0', fontSize: 13 }}>
              Configure specialized reviewer agents that will be auto-recommended from PR context during Story review, with recommended models and toggleable comment overlays.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setShowCreate((v) => !v)}
          >
            <Plus size={14} /> New Agent Blueprint
          </button>
        </div>

        {/* How Agent Reviews Will Work */}
        <section className="card" style={{ borderColor: 'var(--accent)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <div>
              <h3 className="card-title" style={{ marginBottom: 4 }}>
                <Sparkles size={15} style={{ color: 'var(--accent)' }} /> Reviewers available in PR Story
              </h3>
              <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>
                Open a Story step and choose Functional reviewer for behavior changes that need confirmation, or Technical reviewer for a bounded search of relevant definitions, callers and tests. Both open a draft in Chat; nothing runs until you send it. The inline overlays and custom specialist blueprints below are previews, not live agents.
              </p>
            </div>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setPreviewOverlayVisible((v) => !v)}
            >
              {previewOverlayVisible ? <EyeOff size={13} /> : <Eye size={13} />}
              {previewOverlayVisible ? 'Hide Overlay Preview' : 'Show Overlay Preview'}
            </button>
          </div>

          {previewOverlayVisible && (
            <div className="agent-overlay-preview">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span className="pill pill-danger" style={{ fontSize: 10 }}>Security Auditor</span>
                  <span className="mono muted" style={{ fontSize: 11 }}>
                    Recommended model: claude-sonnet-5.5
                  </span>
                </div>
                <span className="muted" style={{ fontSize: 11 }}>Toggleable inline comment preview</span>
              </div>
              <div style={{ fontSize: 12.5, marginTop: 6 }}>
                <code>Controller.cs:84</code> — Missing tenant scope guard before loading company record; verify scoped query context is passed.
              </div>
              <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                <span className="pill pill-open" style={{ fontSize: 10.5 }}>
                  <CheckCircle2 size={11} /> Apply to Drafts
                </span>
                <span className="pill pill-neutral" style={{ fontSize: 10.5 }}>
                  Hide / Dismiss
                </span>
              </div>
            </div>
          )}
        </section>

        {showCreate && (
          <form className="card" onSubmit={handleCreateAgent} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <h3 className="card-title" style={{ margin: 0 }}>Create Custom Agent Blueprint</h3>
            <div className="settings-grid-2">
              <label className="settings-field">
                <span className="settings-label">Agent Name</span>
                <input
                  className="input"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="e.g. Localization & i18n Guard"
                  required
                />
              </label>
              <label className="settings-field">
                <span className="settings-label">Specialty / Role</span>
                <input
                  className="input"
                  value={newRole}
                  onChange={(e) => setNewRole(e.target.value)}
                  placeholder="e.g. Security, Backend, React"
                />
              </label>
              <label className="settings-field">
                <span className="settings-label">Recommended Model</span>
                {allModels.length > 0 ? (
                  <select className="select" value={newModel} onChange={(e) => setNewModel(e.target.value)}>
                    {allModels.map((m) => (
                      <option key={m.id} value={m.id}>
                        {formatModelOptionLabel(m)}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input className="input mono" value={newModel} onChange={(e) => setNewModel(e.target.value)} />
                )}
              </label>
              <label className="settings-field">
                <span className="settings-label">Auto-recommend triggers (comma-separated)</span>
                <input
                  className="input"
                  value={newTriggers}
                  onChange={(e) => setNewTriggers(e.target.value)}
                  placeholder="e.g. SQL migrations, Auth middleware, Payment webhooks"
                />
              </label>
            </div>
            <label className="settings-field">
              <span className="settings-label">Description</span>
              <input
                className="input"
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                placeholder="Short description shown when recommending this agent on a PR"
              />
            </label>
            <label className="settings-field">
              <span className="settings-label">Review Instructions</span>
              <textarea
                className="input"
                rows={3}
                value={newInstructions}
                onChange={(e) => setNewInstructions(e.target.value)}
                placeholder="What should this agent check, and what should it ignore?"
                style={{ padding: 8 }}
              />
            </label>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="btn" onClick={() => setShowCreate(false)}>Cancel</button>
              <button type="submit" className="btn btn-primary">Save Agent Blueprint</button>
            </div>
          </form>
        )}

        {/* Agent Cards Grid */}
        <div className="agents-grid">
          {agents.map((agent) => (
            <article key={agent.id} className="card agent-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  {renderIcon(agent.icon)}
                  <div>
                    <strong style={{ fontSize: 14 }}>{agent.name}</strong>
                    <div className="muted" style={{ fontSize: 11 }}>{agent.role}</div>
                  </div>
                </div>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11.5, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={agent.defaultEnabled}
                    onChange={() => handleToggleDefault(agent.id)}
                  />
                  Auto-suggest
                </label>
              </div>

              <p className="muted" style={{ fontSize: 12.5, margin: '8px 0 10px', lineHeight: 1.5 }}>
                {agent.description}
              </p>

              <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginBottom: 12 }}>
                {agent.recommendedTriggers.map((t) => (
                  <span key={t} className="pill pill-neutral" style={{ fontSize: 10.5 }}>
                    {t}
                  </span>
                ))}
              </div>

              <div style={{ marginTop: 'auto', paddingTop: 10, borderTop: '1px solid var(--border-subtle)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <span className="muted" style={{ fontSize: 11.5 }}>Recommended model:</span>
                {allModels.length > 0 ? (
                  <select
                    className="select mono"
                    style={{ fontSize: 11.5, height: 28, maxWidth: 210 }}
                    value={agent.recommendedModel}
                    onChange={(e) => handleModelChange(agent.id, e.target.value)}
                  >
                    {!allModels.some((m) => m.id === agent.recommendedModel) && (
                      <option value={agent.recommendedModel}>{agent.recommendedModel}</option>
                    )}
                    {allModels.map((m) => (
                      <option key={m.id} value={m.id}>
                        {formatModelOptionLabel(m)}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="pill pill-accent mono" style={{ fontSize: 11 }}>
                    {agent.recommendedModel}
                  </span>
                )}
              </div>
            </article>
          ))}
        </div>
      </div>
    </main>
  );
}
