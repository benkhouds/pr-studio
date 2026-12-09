import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Route, Routes, useLocation, useMatch, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BarChart3,
  Bot,
  ChevronLeft,
  ChevronRight,
  GitPullRequest,
  Home,
  Monitor,
  Moon,
  Plus,
  Settings,
  Sun,
  X,
} from 'lucide-react';
import type { OpenPrTab, UpdatePreferencesInput, UserPreferences } from '@pr-studio/contracts';
import { api } from '../api/client';
import { HomeView } from '../features/pull-requests/HomeView';
import { SettingsPage } from '../features/settings/SettingsPage';
import { AgentsPage } from '../features/agents/AgentsPage';
import { WorkspacePage, type OpenPrTabOptions } from './WorkspacePage';
import { StackWorkspacePage } from './StackWorkspacePage';
import { useToast } from '../shared/ui/ToastContext';
import { UsageOverviewPage } from '../features/usage/UsageOverviewPage';

const DEFAULT_PREFERENCES: UserPreferences = {
  theme: 'system',
  defaultPrTab: 'story',
  diffViewMode: 'split',
  fileScopeMode: 'changes',
  fileListMode: 'tree',
  codeFontSize: 12.5,
  leftPanelWidth: 280,
  rightPanelWidth: 340,
  leftPanelCollapsed: false,
  rightPanelCollapsed: false,
  recentRepos: [],
  recentPrs: [],
  savedQueries: [],
  openPrTabs: [],
  repositoryWorkspaces: {},
  managedCloneRepos: [],
  aiConfig: {
    provider: 'copilot-cli',
    maxContextChars: 240000,
    remoteEnabled: false,
    autoRouteByComplexity: true,
    maxAiCreditsPerCall: 120,
    maxUsdPerCall: 1.5,
    prCreditWarningThreshold: 15,
    modelTiers: {
      copilot: {
        low: 'claude-haiku-5.5',
        medium: 'claude-sonnet-5.5',
        high: 'gpt-6.2-astra',
      },
      claude: {
        low: 'haiku',
        medium: 'sonnet',
        high: 'opus',
      },
    },
  },
};

function prTabKey(owner: string, repo: string, number: number): string {
  return `${owner.toLowerCase()}/${repo.toLowerCase()}#${number}`;
}

function prTabPath({ owner, repo, number }: Pick<OpenPrTab, 'owner' | 'repo' | 'number'>): string {
  return `/pr/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${number}`;
}

export function App() {
  const navigate = useNavigate();
  const location = useLocation();
  const prMatch = useMatch('/pr/:owner/:repo/:number');
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const tabSearch = useRef(new Map<string, string>());

  const [navCollapsed, setNavCollapsed] = useState(() => location.pathname.startsWith('/pr/'));
  useEffect(() => {
    setNavCollapsed(location.pathname.startsWith('/pr/'));
  }, [location.pathname]);
  const [showQuickAddTab, setShowQuickAddTab] = useState(false);
  const [quickPrInput, setQuickPrInput] = useState('');
  const [quickAdding, setQuickAdding] = useState(false);

  const sessionQuery = useQuery({
    queryKey: ['session'],
    queryFn: () => api.getSession(),
    staleTime: Infinity,
  });

  const diagnosticsQuery = useQuery({
    queryKey: ['gh-diagnostics'],
    queryFn: () => api.getGhDiagnostics(),
    staleTime: 60_000,
  });

  const preferencesQuery = useQuery({
    queryKey: ['preferences'],
    queryFn: () => api.getPreferences(),
  });

  const stacksQuery = useQuery({
    queryKey: ['stacks'],
    queryFn: () => api.listStacks(),
  });

  const preferences = preferencesQuery.data ?? DEFAULT_PREFERENCES;
  const openTabs: OpenPrTab[] = useMemo(
    () => {
      const unique = new Map<string, OpenPrTab>();
      for (const tab of preferences.openPrTabs ?? []) {
        const key = prTabKey(tab.owner, tab.repo, tab.number);
        if (!unique.has(key)) unique.set(key, tab);
      }
      return [...unique.values()];
    },
    [preferences.openPrTabs],
  );

  useEffect(() => {
    const { owner, repo, number } = prMatch?.params ?? {};
    if (owner && repo && number) {
      tabSearch.current.set(prTabKey(owner, repo, Number(number)), location.search);
    }
  }, [prMatch, location.search]);

  // Apply light/dark theme reactively to documentElement
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const resolved =
        preferences.theme === 'system' ? (media.matches ? 'dark' : 'light') : preferences.theme;
      document.documentElement.dataset.theme = resolved;
    };
    apply();
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [preferences.theme]);

  const updatePreferences = useCallback(
    async (patch: UpdatePreferencesInput) => {
      const updated = await api.updatePreferences(patch);
      queryClient.setQueryData(['preferences'], updated);
    },
    [queryClient],
  );

  const cycleTheme = useCallback(() => {
    const next =
      preferences.theme === 'system'
        ? 'light'
        : preferences.theme === 'light'
          ? 'dark'
          : 'system';
    void updatePreferences({ theme: next }).then(() => notify(`Theme: ${next}`, 'info'));
  }, [preferences.theme, updatePreferences, notify]);

  // Ensure any direct PR URL visit registers a tab automatically
  useEffect(() => {
    if (!prMatch || !preferencesQuery.data) return;
    const owner = decodeURIComponent(prMatch.params.owner ?? '');
    const repo = decodeURIComponent(prMatch.params.repo ?? '');
    const num = Number(prMatch.params.number);
    if (!owner || !repo || !Number.isInteger(num) || num <= 0) return;

    const current = preferencesQuery.data.openPrTabs ?? [];
    const exists = current.some((t) => prTabKey(t.owner, t.repo, t.number) === prTabKey(owner, repo, num));
    if (!exists) {
      const recentMatch = preferencesQuery.data.recentPrs.find(
        (r) => prTabKey(r.owner, r.repo, r.number) === prTabKey(owner, repo, num),
      );
      const next: OpenPrTab[] = [
        ...current,
        { owner, repo, number: num, title: recentMatch?.title, state: recentMatch?.state },
      ].slice(-12);
      void updatePreferences({ openPrTabs: next });
    }
  }, [prMatch, preferencesQuery.data, updatePreferences]);

  const openPrTab = useCallback(
    (owner: string, repo: string, number: number, options?: OpenPrTabOptions) => {
      const key = prTabKey(owner, repo, number);
      const existing = openTabs.find((t) => prTabKey(t.owner, t.repo, t.number) === key);
      const params = new URLSearchParams();
      if (options?.stackId) params.set('stack', options.stackId);
      if (options?.file) params.set('file', options.file);
      if (options?.side) params.set('side', options.side);
      if (options?.line) params.set('line', String(options.line));
      if (options?.endLine) params.set('endLine', String(options.endLine));
      if (options?.tab) params.set('tab', options.tab);
      const qs = params.toString();
      const target = prTabPath(existing ?? { owner, repo, number }) +
        (qs ? `?${qs}` : existing ? tabSearch.current.get(key) ?? '' : '');
      if (target !== location.pathname + location.search) navigate(target);
    },
    [navigate, openTabs, location.pathname, location.search],
  );

  const syncTabMeta = useCallback(
    (owner: string, repo: string, number: number, meta: { title: string; state?: 'OPEN' | 'CLOSED' | 'MERGED' }) => {
      const current = queryClient.getQueryData<UserPreferences>(['preferences'])?.openPrTabs;
      if (!current) return;
      const key = prTabKey(owner, repo, number);
      const existing = current.find((t) => prTabKey(t.owner, t.repo, t.number) === key);
      if (existing && existing.title === meta.title && existing.state === meta.state) return;
      const next = existing
        ? current.map((t) => (prTabKey(t.owner, t.repo, t.number) === key ? { ...t, ...meta } : t))
        : [...current, { owner, repo, number, ...meta }].slice(-12);
      void updatePreferences({ openPrTabs: next });
    },
    [queryClient, updatePreferences],
  );

  const closePrTab = useCallback(
    (tab: OpenPrTab) => {
      const key = prTabKey(tab.owner, tab.repo, tab.number);
      tabSearch.current.delete(key);
      const idx = openTabs.findIndex((t) => prTabKey(t.owner, t.repo, t.number) === key);
      const next = openTabs.filter((t) => prTabKey(t.owner, t.repo, t.number) !== key);
      void updatePreferences({ openPrTabs: next });

      const isActive =
        prMatch &&
        prTabKey(
          decodeURIComponent(prMatch.params.owner ?? ''),
          decodeURIComponent(prMatch.params.repo ?? ''),
          Number(prMatch.params.number),
        ) === key;

      if (isActive) {
        const fallback = next[Math.min(idx, next.length - 1)];
        if (fallback) {
          navigate(prTabPath(fallback) + (tabSearch.current.get(prTabKey(fallback.owner, fallback.repo, fallback.number)) ?? ''));
        } else {
          navigate('/');
        }
      }
    },
    [openTabs, prMatch, navigate, updatePreferences],
  );

  const handleQuickAddPr = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickPrInput.trim()) return;
    setQuickAdding(true);
    try {
      const parsed = await api.parsePrUrl(quickPrInput.trim());
      setQuickPrInput('');
      setShowQuickAddTab(false);
      openPrTab(parsed.owner, parsed.repo, parsed.number);
    } catch (error) {
      notify(
        error instanceof Error ? error.message : 'Enter a GitHub PR URL or owner/repo#123.',
        'error',
      );
    } finally {
      setQuickAdding(false);
    }
  };

  const activePrKey = prMatch
    ? prTabKey(
        decodeURIComponent(prMatch.params.owner ?? ''),
        decodeURIComponent(prMatch.params.repo ?? ''),
        Number(prMatch.params.number),
      )
    : null;

  const isNavActive = (path: string) =>
    path === '/' ? location.pathname === '/' : location.pathname.startsWith(path);

  return (
    <div className="app-shell-v2">
      {/* Persistent Left Navigation Sidebar */}
      <aside className={`app-nav-rail ${navCollapsed ? 'collapsed' : ''}`}>
        <div className="app-nav-brand">
          <button type="button" className="brand-btn" onClick={() => navigate('/')}>
            <GitPullRequest size={16} style={{ color: 'var(--accent)', flexShrink: 0 }} />
            {!navCollapsed && <span>PR Studio</span>}
          </button>
          <button
            type="button"
            className="icon-btn"
            title={navCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-label={navCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            onClick={() => setNavCollapsed((v) => !v)}
          >
            {navCollapsed ? <ChevronRight size={14} /> : <ChevronLeft size={14} />}
          </button>
        </div>

        <nav className="app-nav-links" aria-label="Main navigation">
          <button
            type="button"
            className={`app-nav-item ${isNavActive('/') ? 'active' : ''}`}
            onClick={() => navigate('/')}
            title="Home — PR List & Queries"
          >
            <Home size={16} />
            {!navCollapsed && <span>Home</span>}
          </button>

          <button
            type="button"
            className={`app-nav-item ${isNavActive('/usage') ? 'active' : ''}`}
            onClick={() => navigate('/usage')}
            title="AI Usage & Cache"
          >
            <BarChart3 size={16} />
            {!navCollapsed && <span>AI Usage</span>}
          </button>

          <button
            type="button"
            className={`app-nav-item ${isNavActive('/agents') ? 'active' : ''}`}
            onClick={() => navigate('/agents')}
            title="Specialist Review Agents"
          >
            <Bot size={16} />
            {!navCollapsed && <span>Agents</span>}
            {!navCollapsed && (
              <span className="pill pill-accent" style={{ fontSize: 9.5, padding: '0 5px', marginLeft: 'auto' }}>
                Beta
              </span>
            )}
          </button>

          <button
            type="button"
            className={`app-nav-item ${isNavActive('/settings') ? 'active' : ''}`}
            onClick={() => navigate('/settings')}
            title="Settings"
          >
            <Settings size={16} />
            {!navCollapsed && <span>Settings</span>}
          </button>
        </nav>

        <div className="app-nav-footer">
          {!navCollapsed && diagnosticsQuery.data?.authenticated && diagnosticsQuery.data.login && (
            <div className="app-nav-user mono" title={`Authenticated on ${diagnosticsQuery.data.host}`}>
              @{diagnosticsQuery.data.login}
            </div>
          )}
          <button
            type="button"
            className="app-nav-item"
            onClick={cycleTheme}
            title={`Theme: ${preferences.theme} (click to switch)`}
            aria-label="Toggle color theme"
          >
            {preferences.theme === 'dark' ? (
              <Moon size={15} />
            ) : preferences.theme === 'light' ? (
              <Sun size={15} />
            ) : (
              <Monitor size={15} />
            )}
            {!navCollapsed && (
              <span style={{ textTransform: 'capitalize' }}>Theme: {preferences.theme}</span>
            )}
          </button>
        </div>
      </aside>

      {/* Right Main Column: Multi-PR Top Tab Bar + Route Content */}
      <div className="app-content-column">
        <div className="pr-tabbar" role="tablist" aria-label="Open pull requests">
          <div className="pr-tabbar-scroll">
            {openTabs.length === 0 ? (
              <span className="muted" style={{ fontSize: 11.5, padding: '0 10px' }}>
                No PR tabs open — open any PR from Home or click +
              </span>
            ) : (
              openTabs.map((tab) => {
                const key = prTabKey(tab.owner, tab.repo, tab.number);
                const isActive = activePrKey === key;
                return (
                  <div
                    key={key}
                    role="tab"
                    aria-selected={isActive}
                    className={`pr-tab ${isActive ? 'active' : ''}`}
                    onMouseDown={(e) => {
                      if (e.button === 1) {
                        e.preventDefault();
                        closePrTab(tab);
                      }
                    }}
                  >
                    <button
                      type="button"
                      className="pr-tab-main"
                      title={`${tab.owner}/${tab.repo}#${tab.number}${tab.title ? ` — ${tab.title}` : ''}`}
                      onClick={() => openPrTab(tab.owner, tab.repo, tab.number)}
                    >
                      <span
                        className={`pr-tab-dot ${
                          tab.state === 'MERGED'
                            ? 'merged'
                            : tab.state === 'CLOSED'
                              ? 'closed'
                              : 'open'
                        }`}
                      />
                      <span className="mono" style={{ fontWeight: 600, flexShrink: 0 }}>
                        {tab.repo}#{tab.number}
                      </span>
                      {tab.title && <span className="pr-tab-title">{tab.title}</span>}
                    </button>
                    <button
                      type="button"
                      className="pr-tab-close"
                      title={`Close ${tab.repo}#${tab.number}`}
                      aria-label={`Close ${tab.repo}#${tab.number}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        closePrTab(tab);
                      }}
                    >
                      <X size={12} />
                    </button>
                  </div>
                );
              })
            )}
          </div>

          <div className="pr-tabbar-actions">
            {showQuickAddTab ? (
              <form onSubmit={(e) => void handleQuickAddPr(e)} className="pr-tab-quick-form">
                <input
                  className="input mono"
                  style={{ height: 26, fontSize: 11.5, width: 220 }}
                  value={quickPrInput}
                  onChange={(e) => setQuickPrInput(e.target.value)}
                  placeholder="owner/repo#123 or URL"
                  autoFocus
                />
                <button
                  type="submit"
                  className="btn btn-primary btn-sm"
                  style={{ height: 26 }}
                  disabled={quickAdding || !quickPrInput.trim()}
                >
                  Open
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => {
                    setShowQuickAddTab(false);
                    setQuickPrInput('');
                  }}
                >
                  <X size={13} />
                </button>
              </form>
            ) : (
              <button
                type="button"
                className="icon-btn"
                title="Open another pull request in a new tab"
                aria-label="Open another pull request in a new tab"
                onClick={() => setShowQuickAddTab(true)}
              >
                <Plus size={15} />
              </button>
            )}
          </div>
        </div>

        <div className="app-route-body">
          <Routes>
            <Route
              path="/"
              element={
                <HomeView
                  diagnostics={diagnosticsQuery.data}
                  isLoadingDiagnostics={diagnosticsQuery.isLoading}
                  onRefreshDiagnostics={() => void diagnosticsQuery.refetch()}
                  preferences={preferences}
                  onUpdatePreferences={updatePreferences}
                  stacks={stacksQuery.data ?? []}
                  onOpenPr={(owner, repo, number, stackId) =>
                    openPrTab(owner, repo, number, { stackId })
                  }
                  onOpenStack={(stackId) => navigate(`/stacks/${encodeURIComponent(stackId)}`)}
                />
              }
            />
            <Route
              path="/usage"
              element={
                <UsageOverviewPage
                  preferences={preferences}
                  onOpenPr={(owner, repo, number) => openPrTab(owner, repo, number)}
                />
              }
            />
            <Route
              path="/settings"
              element={
                <SettingsPage
                  preferences={preferences}
                  sessionInfo={sessionQuery.data}
                  onSave={async (patch) => {
                    await updatePreferences(patch);
                    notify('Settings saved.', 'success');
                  }}
                />
              }
            />
            <Route path="/agents" element={<AgentsPage preferences={preferences} />} />
            <Route
              path="/pr/:owner/:repo/:number"
              element={
                <WorkspacePage
                  preferences={preferences}
                  sessionInfo={sessionQuery.data}
                  onUpdatePreferences={updatePreferences}
                  stacks={stacksQuery.data ?? []}
                  onRefreshStacks={async () => {
                    await queryClient.invalidateQueries({ queryKey: ['stacks'] });
                  }}
                  onOpenPrTab={openPrTab}
                  onSyncTabMeta={syncTabMeta}
                  onOpenSettings={() => navigate('/settings')}
                  onOpenAgents={() => navigate('/agents')}
                />
              }
            />
            <Route
              path="/stacks/:stackId"
              element={
                <StackWorkspacePage
                  stacks={stacksQuery.data ?? []}
                  sessionInfo={sessionQuery.data}
                  prCreditWarningThreshold={preferences.aiConfig.prCreditWarningThreshold}
                  onRefreshStacks={async () => {
                    await queryClient.invalidateQueries({ queryKey: ['stacks'] });
                  }}
                  onOpenSettings={() => navigate('/settings')}
                />
              }
            />
          </Routes>
        </div>
      </div>
    </div>
  );
}
