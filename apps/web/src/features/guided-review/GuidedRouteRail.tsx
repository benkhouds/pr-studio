import { useMemo } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCheck,
  Circle,
  Compass,
  Eye,
  HelpCircle,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
import type {
  GuidedAttentionTier,
  GuidedReviewSession,
  GuidedStop,
} from '@pr-studio/contracts';

interface GuidedRouteRailProps {
  session: GuidedReviewSession;
  activeStopId: string | null;
  onSelectStop: (stop: GuidedStop) => void;
  onBatchClearAiCleared: (stopIds: string[]) => Promise<void>;
  onOpenBriefing: () => void;
}

const TIER_ORDER: GuidedAttentionTier[] = [
  'needs_attention',
  'spot_check',
  'unassessed',
  'ai_cleared',
];

const TIER_META: Record<
  GuidedAttentionTier,
  { label: string; badgeClass: string }
> = {
  needs_attention: { label: 'Needs Attention', badgeClass: 'guided-tier-danger' },
  spot_check: { label: 'Spot Check', badgeClass: 'guided-tier-warning' },
  unassessed: { label: 'Unassessed', badgeClass: 'guided-tier-warning' },
  ai_cleared: { label: 'AI-Cleared', badgeClass: 'guided-tier-success' },
};

export function GuidedRouteRail({
  session,
  activeStopId,
  onSelectStop,
  onBatchClearAiCleared,
  onOpenBriefing,
}: GuidedRouteRailProps) {
  const orderedStops = useMemo(
    () => [...session.stops].sort((a, b) => a.order - b.order),
    [session.stops],
  );

  const reviewedCount = useMemo(
    () =>
      orderedStops.filter(
        (s) => s.reviewStatus === 'confirmed' || s.reviewStatus === 'batch_cleared',
      ).length,
    [orderedStops],
  );

  const progressPct =
    orderedStops.length > 0 ? Math.round((reviewedCount / orderedStops.length) * 100) : 0;

  const batchClearableStops = useMemo(
    () =>
      orderedStops.filter(
        (s) =>
          (s.attentionTier === 'ai_cleared' || s.kind === 'mechanical') &&
          s.reviewStatus === 'pending',
      ),
    [orderedStops],
  );

  const groupedByTier = useMemo(() => {
    const groups = new Map<GuidedAttentionTier, GuidedStop[]>();
    for (const tier of TIER_ORDER) groups.set(tier, []);
    for (const stop of orderedStops) {
      groups.get(stop.attentionTier)?.push(stop);
    }
    return groups;
  }, [orderedStops]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
      <div
        style={{
          padding: '10px 10px 8px',
          borderBottom: '1px solid var(--border-subtle)',
          display: 'flex',
          flexDirection: 'column',
          gap: 7,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
          <span style={{ fontSize: 12, fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <Compass size={13} style={{ color: 'var(--accent)' }} />
            Guided Route ({orderedStops.length})
          </span>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            style={{ height: 22, padding: '0 6px', fontSize: 11 }}
            onClick={onOpenBriefing}
            title="Open briefing to re-run or change depth"
          >
            New run
          </button>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5 }} className="muted">
          <span>
            {reviewedCount}/{orderedStops.length} stops reviewed
          </span>
          <span>{progressPct}%</span>
        </div>

        <div
          style={{
            height: 4,
            borderRadius: 99,
            background: 'var(--border-subtle)',
            overflow: 'hidden',
          }}
        >
          <div
            style={{
              height: '100%',
              width: `${progressPct}%`,
              background: 'var(--accent)',
              transition: 'width 0.2s ease',
            }}
          />
        </div>

        {session.isStale && (
          <div className="banner banner-warning" style={{ padding: '5px 7px', fontSize: 11 }}>
            PR updated since this walkthrough ({session.staleStopIds.length} stop(s) changed).
          </div>
        )}

        {batchClearableStops.length > 0 && (
          <button
            type="button"
            className="btn btn-sm"
            style={{ width: '100%', fontSize: 11.5, justifyContent: 'center' }}
            onClick={() => void onBatchClearAiCleared(batchClearableStops.map((s) => s.id))}
          >
            <CheckCheck size={13} /> Clear {batchClearableStops.length} AI-cleared &amp; mark viewed
          </button>
        )}
      </div>

      <div style={{ flex: 1, overflowY: 'auto', padding: '6px 6px 14px' }}>
        {TIER_ORDER.map((tier) => {
          const items = groupedByTier.get(tier) ?? [];
          if (items.length === 0) return null;
          const meta = TIER_META[tier];
          return (
            <div key={tier} style={{ marginBottom: 10 }}>
              <div className="guided-rail-group-header">
                <span className={`guided-tier-dot ${meta.badgeClass}`} />
                <span>{meta.label}</span>
                <span className="muted">({items.length})</span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                {items.map((stop) => {
                  const isActive = stop.id === activeStopId;
                  const isDone =
                    stop.reviewStatus === 'confirmed' || stop.reviewStatus === 'batch_cleared';
                  return (
                    <button
                      key={stop.id}
                      type="button"
                      className={`guided-stop-item ${isActive ? 'active' : ''} ${isDone ? 'reviewed' : ''}`}
                      onClick={() => onSelectStop(stop)}
                    >
                      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 6, width: '100%' }}>
                        <span style={{ marginTop: 2, flexShrink: 0 }}>
                          {isDone ? (
                            <Check size={12} style={{ color: 'var(--success-fg)' }} />
                          ) : tier === 'needs_attention' ? (
                            <AlertTriangle size={12} style={{ color: 'var(--danger-fg)' }} />
                          ) : tier === 'spot_check' ? (
                            <Eye size={12} style={{ color: 'var(--warning-fg)' }} />
                          ) : tier === 'unassessed' ? (
                            <HelpCircle size={12} style={{ color: 'var(--warning-fg)' }} />
                          ) : stop.kind === 'mechanical' ? (
                            <Wrench size={12} className="muted" />
                          ) : (
                            <ShieldCheck size={12} style={{ color: 'var(--success-fg)' }} />
                          )}
                        </span>
                        <div style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
                          <div className="guided-stop-title">
                            {stop.order + 1}. {stop.title}
                          </div>
                          <div className="guided-stop-meta">
                            <span>{stop.coveredFiles.length} file(s)</span>
                            <span>·</span>
                            <span>
                              S:{stop.safety.score === 'unknown' ? '?' : stop.safety.score}/5
                            </span>
                            <span>
                              Q:{stop.quality.score === 'unknown' ? '?' : stop.quality.score}/5
                            </span>
                            {stop.isStaleSinceCommit && (
                              <span style={{ color: 'var(--warning-fg)', fontWeight: 600 }}>
                                · stale
                              </span>
                            )}
                          </div>
                        </div>
                        {stop.reviewStatus === 'deferred' && (
                          <Circle
                            size={8}
                            fill="var(--warning-fg)"
                            color="var(--warning-fg)"
                            style={{ marginTop: 4, flexShrink: 0 }}
                          />
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
