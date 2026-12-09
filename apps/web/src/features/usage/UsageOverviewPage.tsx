import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  Activity,
  BarChart3,
  Coins,
  Cpu,
  Database,
  DollarSign,
  History,
  Zap,
} from 'lucide-react';
import type { UsageGroup, UserPreferences } from '@pr-studio/contracts';
import { api } from '../../api/client';
import { CachePurgeButton } from './CacheControls';

const number = (value: number) => value.toLocaleString(undefined, { maximumFractionDigits: 2 });
const dollars = (value: number) => `$${value.toFixed(4)}`;

function Breakdown({
  title,
  subtitle,
  groups,
  onOpenPr,
}: {
  title: string;
  subtitle?: string;
  groups: UsageGroup[];
  onOpenPr?: (owner: string, repo: string, number: number) => void;
}) {
  const maxCredits = useMemo(
    () => Math.max(0.001, ...groups.map((g) => g.totals.aiCredits)),
    [groups],
  );

  return (
    <section className="card" style={{ overflowX: 'auto' }}>
      <div style={{ marginBottom: 10 }}>
        <h3 className="card-title" style={{ margin: 0 }}>{title}</h3>
        {subtitle && <p className="muted" style={{ margin: '3px 0 0', fontSize: 12 }}>{subtitle}</p>}
      </div>
      {groups.length === 0 ? (
        <p className="muted" style={{ fontSize: 12.5 }}>No usage in this period.</p>
      ) : (
        <table className="usage-table">
          <thead>
            <tr>
              <th>Scope</th>
              <th style={{ minWidth: 110 }}>Share</th>
              <th>Calls</th>
              <th>App hits</th>
              <th>Input / Output</th>
              <th>Cache R / W</th>
              <th>Credits</th>
              <th>USD</th>
            </tr>
          </thead>
          <tbody>
            {groups.map(({ key, totals: t }) => {
              const pct = Math.min(100, Math.round((t.aiCredits / maxCredits) * 100));
              const prMatch = key.startsWith('pr:') ? /^pr:(.+)\/(.+)#(\d+)$/.exec(key) : null;
              return (
                <tr key={key}>
                  <td className="mono" style={{ fontSize: 12 }}>
                    {prMatch ? (
                      onOpenPr ? (
                        <button
                          type="button"
                          className="link-btn mono"
                          onClick={() => onOpenPr(prMatch[1]!, prMatch[2]!, Number(prMatch[3]!))}
                        >
                          {key.slice(3)}
                        </button>
                      ) : (
                        <Link
                          to={`/pr/${encodeURIComponent(prMatch[1]!)}/${encodeURIComponent(prMatch[2]!)}/${prMatch[3]}`}
                        >
                          {key.slice(3)}
                        </Link>
                      )
                    ) : key.startsWith('stack:') ? (
                      <Link to={`/stacks/${encodeURIComponent(key.slice(6))}?tab=recap`}>{key}</Link>
                    ) : (
                      key
                    )}
                  </td>
                  <td>
                    <div className="usage-bar-track">
                      <div className="usage-bar-fill" style={{ width: `${Math.max(4, pct)}%` }} />
                    </div>
                  </td>
                  <td>{t.calls}</td>
                  <td>{t.cacheHits}</td>
                  <td className="mono" style={{ fontSize: 11.5 }}>
                    {number(t.inputTokens)} / {number(t.outputTokens)}
                  </td>
                  <td className="mono" style={{ fontSize: 11.5 }}>
                    {number(t.cacheReadTokens)} / {number(t.cacheWriteTokens)}
                  </td>
                  <td className="mono" style={{ fontWeight: 650 }}>{number(t.aiCredits)}</td>
                  <td className="mono">{dollars(t.costUsd)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}

export function UsageOverviewPage({
  preferences,
  onOpenPr,
}: {
  preferences: UserPreferences;
  onOpenPr?: (owner: string, repo: string, number: number) => void;
}) {
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const [day, setDay] = useState('');
  const [pr, setPr] = useState('');
  const [activeSection, setActiveSection] = useState<'overview' | 'history' | 'cache'>('overview');

  const usage = useQuery({
    queryKey: ['usage-overview', month],
    queryFn: () => api.getUsageOverview(month),
    refetchInterval: 10_000,
  });
  const cache = useQuery({ queryKey: ['cache-overview'], queryFn: api.getCacheOverview });
  const report = usage.data;
  const records = report?.records.filter((record) => !day || record.createdAt.startsWith(day)) ?? [];
  const selectedPr = preferences.recentPrs.find((entry) => `${entry.owner}/${entry.repo}#${entry.number}` === pr);

  const cacheHitRate = report
    ? report.totals.calls + report.totals.cacheHits > 0
      ? Math.round((report.totals.cacheHits / (report.totals.calls + report.totals.cacheHits)) * 100)
      : 0
    : 0;

  return (
    <main className="page-scroll">
      <div className="page-container" style={{ maxWidth: 1340 }}>
        <header className="page-header-row">
          <div>
            <h1 className="page-title">
              <BarChart3 size={20} style={{ color: 'var(--accent)' }} /> AI Usage &amp; Cache
            </h1>
            <p className="muted" style={{ margin: '4px 0 0', fontSize: 13 }}>
              Calendar months and days use UTC. Shared stack costs are counted once in global totals.
            </p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12.5 }}>
              <span className="muted">Month (UTC)</span>
              <input
                aria-label="Usage month"
                className="input"
                type="month"
                value={month}
                style={{ width: 155 }}
                onChange={(e) => {
                  if (e.target.value) {
                    setMonth(e.target.value);
                    setDay('');
                  }
                }}
              />
            </label>
            <div className="segmented">
              <button
                type="button"
                className={activeSection === 'overview' ? 'active' : ''}
                onClick={() => setActiveSection('overview')}
              >
                <Activity size={12} /> Breakdowns
              </button>
              <button
                type="button"
                className={activeSection === 'history' ? 'active' : ''}
                onClick={() => setActiveSection('history')}
              >
                <History size={12} /> Call History ({records.length})
              </button>
              <button
                type="button"
                className={activeSection === 'cache' ? 'active' : ''}
                onClick={() => setActiveSection('cache')}
              >
                <Database size={12} /> Cache
              </button>
            </div>
          </div>
        </header>

        {usage.isError && <div className="banner banner-danger">{usage.error.message}</div>}
        {usage.isLoading && <p className="muted">Loading usage…</p>}

        {report && (
          <>
            <div className="kpi-grid">
              <div className="kpi-card">
                <div className="kpi-label">
                  <Coins size={14} style={{ color: 'var(--accent)' }} /> AI Credits ({month})
                </div>
                <div className="kpi-value">{number(report.totals.aiCredits)}</div>
                <div className="kpi-sub">
                  {number(report.totals.premiumRequests)} premium request(s)
                </div>
              </div>

              <div className="kpi-card">
                <div className="kpi-label">
                  <DollarSign size={14} style={{ color: 'var(--success)' }} /> Estimated Cost
                </div>
                <div className="kpi-value">{dollars(report.totals.costUsd)}</div>
                <div className="kpi-sub">
                  {number(report.totals.calls)} AI invocation(s)
                  {report.totals.failedCalls > 0 ? ` · ${report.totals.failedCalls} failed` : ''}
                </div>
              </div>

              <div className="kpi-card">
                <div className="kpi-label">
                  <Zap size={14} style={{ color: 'var(--warning)' }} /> App Cache Hit Rate
                </div>
                <div className="kpi-value">{cacheHitRate}%</div>
                <div className="kpi-sub">
                  {number(report.totals.cacheHits)} cache hit(s) saved credits
                </div>
              </div>

              <div className="kpi-card">
                <div className="kpi-label">
                  <Cpu size={14} style={{ color: 'var(--text-muted)' }} /> Token Volume
                </div>
                <div className="kpi-value">
                  {number((report.totals.inputTokens + report.totals.outputTokens) / 1000)}k
                </div>
                <div className="kpi-sub">
                  In {number(report.totals.inputTokens)} · Out {number(report.totals.outputTokens)} · Cache R {number(report.totals.cacheReadTokens)}
                </div>
              </div>
            </div>

            {report.totals.unknownUsageCalls > 0 && (
              <div className="banner banner-warning">
                {report.totals.unknownUsageCalls} call(s) have incomplete or legacy telemetry. Reported totals are not a complete bill. Missing usage is never assumed to be free.
              </div>
            )}

            {activeSection === 'overview' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                <div className="usage-two-col">
                  <Breakdown title="By model" subtitle="Credit & token mix across models" groups={report.models} />
                  <Breakdown title="By operation" subtitle="Story, Recap, Chat, Explain & Stack Analysis" groups={report.operations} />
                </div>
                <Breakdown
                  title="By PR / stack"
                  subtitle="Shared stack costs are separate, not duplicated per member PR"
                  groups={report.scopes}
                  onOpenPr={onOpenPr}
                />
                <div className="usage-two-col">
                  <Breakdown title="Daily breakdown (UTC)" groups={report.days} />
                  <Breakdown title="By provider" groups={report.providers} />
                </div>
              </div>
            )}

            {activeSection === 'history' && (
              <section className="card" style={{ overflowX: 'auto' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, gap: 10, flexWrap: 'wrap' }}>
                  <h3 className="card-title" style={{ margin: 0 }}>Call history</h3>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
                    <span className="muted">Day (UTC)</span>
                    <select className="select" style={{ width: 160 }} value={day} onChange={(e) => setDay(e.target.value)}>
                      <option value="">Full month</option>
                      {report.days.map((d) => <option key={d.key} value={d.key}>{d.key}</option>)}
                    </select>
                  </label>
                </div>
                <table className="usage-table">
                  <thead>
                    <tr>
                      <th>Timestamp (UTC)</th>
                      <th>PR / stack</th>
                      <th>Operation / stage</th>
                      <th>Provider / model</th>
                      <th>Status</th>
                      <th>Credits</th>
                      <th>USD</th>
                    </tr>
                  </thead>
                  <tbody>
                    {records.map((r) => (
                      <tr key={r.id}>
                        <td className="mono" style={{ fontSize: 11.5 }}>{r.createdAt.replace('T', ' ').replace('Z', ' UTC')}</td>
                        <td className="mono" style={{ fontSize: 11.5 }} title={r.relatedPrKeys?.join(', ')}>
                          {r.scopeKind}: {r.scopeKey}
                          {r.scopeKind === 'stack' && <small style={{ display: 'block' }}>{r.relatedPrKeys?.join(', ')}</small>}
                        </td>
                        <td>{r.operation} / {r.stage ?? 'legacy aggregate'}</td>
                        <td className="mono" style={{ fontSize: 11.5 }}>{r.provider} / {r.model}</td>
                        <td title={r.error}>
                          <span
                            className={`pill ${
                              r.status === 'failed'
                                ? 'pill-danger'
                                : r.status === 'cache-hit'
                                  ? 'pill-accent'
                                  : 'pill-open'
                            }`}
                            style={{ fontSize: 10.5 }}
                          >
                            {r.status ?? 'legacy'}{r.usageKnown === false ? ' (incomplete)' : ''}
                          </span>
                        </td>
                        <td className="mono">{number(r.aiCredits)}</td>
                        <td className="mono">{dollars(r.costUsd)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            )}
          </>
        )}

        {activeSection === 'cache' && (
          <section className="card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div>
              <h3 className="card-title" style={{ margin: 0 }}>Cache management</h3>
              <p className="muted" style={{ margin: '4px 0 0', fontSize: 12.5 }}>
                Purging never removes drafts, recaps, stories, chats, manual specs or the usage ledger. A PR purge also clears shared stack caches involving that PR.
              </p>
            </div>
            {cache.isError && <div className="banner banner-danger">{cache.error.message}</div>}
            {cache.data && (
              <div className="kpi-grid" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
                <div className="kpi-card">
                  <div className="kpi-label">Reusable Entries</div>
                  <div className="kpi-value">{cache.data.entries}</div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-label">Cached Full Files</div>
                  <div className="kpi-value">{cache.data.fileContents}</div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-label">Context Packs</div>
                  <div className="kpi-value">{cache.data.contextPacks}</div>
                </div>
              </div>
            )}
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
              <select
                className="select"
                style={{ width: 280 }}
                aria-label="PR cache to purge"
                value={pr}
                onChange={(e) => setPr(e.target.value)}
              >
                <option value="">Choose a recently viewed PR</option>
                {preferences.recentPrs.map((p) => {
                  const key = `${p.owner}/${p.repo}#${p.number}`;
                  return <option key={key} value={key}>{key}</option>;
                })}
              </select>
              {selectedPr && (
                <CachePurgeButton
                  target={{ owner: selectedPr.owner, repo: selectedPr.repo, number: selectedPr.number }}
                  label="Purge selected PR cache"
                />
              )}
              <CachePurgeButton target={{ all: true }} label="Purge all caches" />
            </div>
            <details>
              <summary style={{ cursor: 'pointer', fontSize: 12.5 }}>What is cached?</summary>
              <p className="muted" style={{ fontSize: 12.5, lineHeight: 1.55 }}>
                Stack discovery, PR snapshots, exact AI recap/story/explanation requests (30 days), full files, and context packs are cached locally. Fresh head checks and publishing are never cached. App cache hits cost no new AI credits.
              </p>
            </details>
          </section>
        )}
      </div>
    </main>
  );
}
