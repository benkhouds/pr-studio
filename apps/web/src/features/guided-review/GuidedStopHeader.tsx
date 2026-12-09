import {
  ArrowLeft,
  ArrowRight,
  Check,
  FileCode2,
  MapPin,
} from 'lucide-react';
import type { GuidedStop, GuidedWaypoint } from '@pr-studio/contracts';

interface GuidedStopHeaderProps {
  stop: GuidedStop;
  stopIndex: number;
  totalStops: number;
  activeWaypointId: string | null;
  onPrevStop: () => void;
  onNextStop: () => void;
  onSelectWaypoint: (waypoint: GuidedWaypoint) => void;
  onToggleReviewed: () => void;
  onSwitchToClassic: () => void;
}

const TIER_LABEL: Record<GuidedStop['attentionTier'], string> = {
  needs_attention: 'Needs Attention',
  spot_check: 'Spot Check',
  ai_cleared: 'AI-Cleared',
  unassessed: 'Unassessed',
};

const TIER_PILL_CLASS: Record<GuidedStop['attentionTier'], string> = {
  needs_attention: 'guided-pill-danger',
  spot_check: 'guided-pill-warning',
  ai_cleared: 'guided-pill-success',
  unassessed: 'guided-pill-warning',
};

export function GuidedStopHeader({
  stop,
  stopIndex,
  totalStops,
  activeWaypointId,
  onPrevStop,
  onNextStop,
  onSelectWaypoint,
  onToggleReviewed,
  onSwitchToClassic,
}: GuidedStopHeaderProps) {
  const isReviewed =
    stop.reviewStatus === 'confirmed' || stop.reviewStatus === 'batch_cleared';

  return (
    <div className="guided-stop-header">
      <div className="guided-stop-header-row">
        <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0, flex: 1 }}>
          <span className="pill pill-neutral mono" style={{ fontSize: 11, flexShrink: 0 }}>
            Stop {stopIndex + 1}/{totalStops}
          </span>
          <span className={`pill ${TIER_PILL_CLASS[stop.attentionTier]}`} style={{ fontSize: 11, flexShrink: 0 }}>
            {TIER_LABEL[stop.attentionTier]}
          </span>
          <strong
            style={{
              fontSize: 13,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
            title={stop.title}
          >
            {stop.title}
          </strong>
          <span className="muted mono" style={{ fontSize: 11, flexShrink: 0 }}>
            Safety {stop.safety.score === 'unknown' ? '?' : stop.safety.score}/5 · Quality{' '}
            {stop.quality.score === 'unknown' ? '?' : stop.quality.score}/5
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
          <button
            type="button"
            className="btn btn-sm"
            disabled={stopIndex <= 0}
            onClick={onPrevStop}
            title="Previous stop ([)"
          >
            <ArrowLeft size={13} /> Prev
          </button>
          <button
            type="button"
            className="btn btn-sm"
            disabled={stopIndex >= totalStops - 1}
            onClick={onNextStop}
            title="Next stop (])"
          >
            Next <ArrowRight size={13} />
          </button>
          <button
            type="button"
            className={`btn btn-sm ${isReviewed ? 'btn-primary' : ''}`}
            onClick={onToggleReviewed}
            title="Mark stop reviewed (a)"
          >
            <Check size={13} /> {isReviewed ? 'Reviewed' : 'Mark reviewed'}
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={onSwitchToClassic}
            title="Switch to Classic Files view (g)"
          >
            <FileCode2 size={13} />
          </button>
        </div>
      </div>

      {stop.waypoints.length > 0 && (
        <div className="guided-waypoint-strip">
          <span className="muted" style={{ fontSize: 11, display: 'inline-flex', alignItems: 'center', gap: 3, flexShrink: 0 }}>
            <MapPin size={11} /> Waypoints:
          </span>
          {stop.waypoints.map((wp, idx) => {
            const active = wp.id === activeWaypointId;
            return (
              <button
                key={wp.id}
                type="button"
                className={`guided-waypoint-chip ${active ? 'active' : ''}`}
                onClick={() => onSelectWaypoint(wp)}
                title={`${wp.citation.path}:${wp.citation.startLine}-${wp.citation.endLine} — ${wp.note}`}
              >
                <span>{idx + 1}. {wp.label}</span>
                <span className="mono muted" style={{ fontSize: 10 }}>
                  :{wp.citation.startLine}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
