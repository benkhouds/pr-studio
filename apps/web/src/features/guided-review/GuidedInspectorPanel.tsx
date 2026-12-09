import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Bot,
  Check,
  FileCode2,
  Flag,
  MapPin,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import type {
  GuidedReviewSession,
  GuidedStop,
  GuidedStopReviewStatus,
  GuidedWaypoint,
} from '@pr-studio/contracts';

interface GuidedInspectorPanelProps {
  session: GuidedReviewSession;
  stop: GuidedStop | null;
  activeWaypointId: string | null;
  onSelectWaypoint: (waypoint: GuidedWaypoint) => void;
  onSelectFile: (path: string) => void;
  onUpdateStopStatus: (stopId: string, status: GuidedStopReviewStatus) => Promise<void>;
  onSaveReviewerNote: (stopId: string, note: string) => Promise<void>;
  onOpenRecap: () => void;
  onOpenChat: () => void;
}

export function GuidedInspectorPanel({
  session,
  stop,
  activeWaypointId,
  onSelectWaypoint,
  onSelectFile,
  onUpdateStopStatus,
  onSaveReviewerNote,
  onOpenRecap,
  onOpenChat,
}: GuidedInspectorPanelProps) {
  const [noteDraft, setNoteDraft] = useState(stop?.reviewerNote ?? '');
  const [savingNote, setSavingNote] = useState(false);

  useEffect(() => {
    setNoteDraft(stop?.reviewerNote ?? '');
  }, [stop?.id, stop?.reviewerNote]);

  if (!stop) {
    return (
      <div style={{ padding: 14 }} className="muted">
        Select a stop from the Guided Route to inspect its rationale and waypoints.
      </div>
    );
  }

  const handleSaveNote = async () => {
    setSavingNote(true);
    try {
      await onSaveReviewerNote(stop.id, noteDraft);
    } finally {
      setSavingNote(false);
    }
  };

  return (
    <div className="guided-inspector-scroll">
      <div className="guided-inspector-section">
        <div className="guided-section-eyebrow">PR Walkthrough Summary</div>
        <p style={{ margin: '4px 0 0', fontSize: 12.5, lineHeight: 1.5 }}>
          {session.executiveSummary}
        </p>
        <div className="muted mono" style={{ fontSize: 10.5, marginTop: 6 }}>
          {session.depth === 'deep'
            ? 'Deep Audit'
            : session.depth === 'standard'
              ? 'Standard'
              : 'Quick Scan'}{' '}
          · {session.model}
          {session.rejectedCitationsCount > 0
            ? ` · ${session.rejectedCitationsCount} unverified citation(s) filtered`
            : ''}
        </div>
      </div>

      <div className="guided-inspector-section">
        <div className="guided-section-eyebrow">Active Stop</div>
        <h3 style={{ margin: '4px 0 6px', fontSize: 14, fontWeight: 650 }}>{stop.title}</h3>
        <p style={{ margin: 0, fontSize: 12.5, lineHeight: 1.55 }}>{stop.whyItChanged}</p>
        <div
          style={{
            marginTop: 8,
            padding: '7px 9px',
            borderRadius: 'var(--radius-sm)',
            background: 'var(--bg-subtle)',
            border: '1px solid var(--border-subtle)',
            fontSize: 12,
            display: 'flex',
            flexDirection: 'column',
            gap: 4,
          }}
        >
          <div>
            <strong>Before:</strong> {stop.beforeBehavior}
          </div>
          <div>
            <strong>After:</strong> {stop.afterBehavior}
          </div>
          {stop.whyAttentionNeeded && (
            <div>
              <strong>Attention focus:</strong> {stop.whyAttentionNeeded}
            </div>
          )}
        </div>
        {stop.isStaleSinceCommit && stop.staleReason && (
          <div className="banner banner-warning" style={{ marginTop: 8, padding: '6px 8px', fontSize: 11.5 }}>
            <AlertTriangle size={13} />
            <span>{stop.staleReason}</span>
          </div>
        )}
      </div>

      <div className="guided-inspector-section">
        <div className="guided-section-eyebrow">Safety &amp; Quality Signals</div>
        <div className="guided-score-grid">
          <div className="guided-score-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: 11.5, fontWeight: 600 }}>Safety</span>
              <span className="mono" style={{ fontSize: 12, fontWeight: 650 }}>
                {stop.safety.score === 'unknown' ? 'Unknown' : `${stop.safety.score}/5`}
              </span>
            </div>
            <p className="muted" style={{ margin: '4px 0 0', fontSize: 11.5 }}>
              {stop.safety.summary}
            </p>
          </div>
          <div className="guided-score-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: 11.5, fontWeight: 600 }}>Quality</span>
              <span className="mono" style={{ fontSize: 12, fontWeight: 650 }}>
                {stop.quality.score === 'unknown' ? 'Unknown' : `${stop.quality.score}/5`}
              </span>
            </div>
            <p className="muted" style={{ margin: '4px 0 0', fontSize: 11.5 }}>
              {stop.quality.summary}
            </p>
          </div>
        </div>

        <div style={{ marginTop: 8, display: 'flex', gap: 6, flexWrap: 'wrap', fontSize: 11 }}>
          <span className="pill pill-neutral">Impact: {stop.impact}</span>
          <span className="pill pill-neutral">Evidence: {stop.evidenceStrength}</span>
          <span className="pill pill-neutral">Kind: {stop.kind}</span>
        </div>

        {(stop.safety.gaps.length > 0 || stop.quality.gaps.length > 0) && (
          <div style={{ marginTop: 8, fontSize: 11.5 }}>
            <div style={{ fontWeight: 600, color: 'var(--warning-fg)', marginBottom: 3, display: 'flex', alignItems: 'center', gap: 4 }}>
              <ShieldAlert size={12} /> Unknowns / gaps
            </div>
            <ul style={{ margin: 0, paddingLeft: 16 }}>
              {[...stop.safety.gaps, ...stop.quality.gaps].map((gap, idx) => (
                <li key={idx}>{gap}</li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {stop.waypoints.length > 0 && (
        <div className="guided-inspector-section">
          <div className="guided-section-eyebrow">
            <MapPin size={11} /> Verified Waypoints ({stop.waypoints.length})
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}>
            {stop.waypoints.map((wp, idx) => {
              const active = wp.id === activeWaypointId;
              return (
                <button
                  key={wp.id}
                  type="button"
                  className={`guided-waypoint-card ${active ? 'active' : ''}`}
                  onClick={() => onSelectWaypoint(wp)}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6, alignItems: 'center' }}>
                    <strong style={{ fontSize: 12 }}>
                      {idx + 1}. {wp.label}
                    </strong>
                    <span className="mono muted" style={{ fontSize: 10.5 }}>
                      {wp.citation.side} L{wp.citation.startLine}
                      {wp.citation.endLine > wp.citation.startLine ? `-${wp.citation.endLine}` : ''}
                    </span>
                  </div>
                  <div className="mono muted" style={{ fontSize: 10.5, marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {wp.citation.path}
                  </div>
                  <div style={{ fontSize: 11.5, marginTop: 4, lineHeight: 1.45 }}>
                    {wp.note}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {stop.findings.length > 0 && (
        <div className="guided-inspector-section">
          <div className="guided-section-eyebrow">
            <Sparkles size={11} /> Findings ({stop.findings.length})
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}>
            {stop.findings.map((finding) => (
              <div key={finding.id} className="guided-finding-card">
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6, alignItems: 'center' }}>
                  <strong style={{ fontSize: 12 }}>{finding.title}</strong>
                  <span
                    className={`pill ${
                      finding.severity === 'blocking'
                        ? 'guided-pill-danger'
                        : 'guided-pill-warning'
                    }`}
                    style={{ fontSize: 10 }}
                  >
                    {finding.severity}
                  </span>
                </div>
                <p style={{ margin: '4px 0 0', fontSize: 11.5 }}>{finding.claim}</p>
                {finding.suggestedResolution && (
                  <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>
                    Suggested: {finding.suggestedResolution}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="guided-inspector-section">
        <div className="guided-section-eyebrow">Covered Files ({stop.coveredFiles.length})</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 3, marginTop: 5 }}>
          {stop.coveredFiles.map((filePath) => (
            <button
              key={filePath}
              type="button"
              className="btn btn-ghost btn-sm"
              style={{ justifyContent: 'flex-start', fontSize: 11.5, padding: '2px 6px', height: 'auto' }}
              onClick={() => onSelectFile(filePath)}
            >
              <FileCode2 size={12} style={{ flexShrink: 0 }} />
              <span className="mono" style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {filePath}
              </span>
            </button>
          ))}
        </div>
      </div>

      <div className="guided-inspector-section">
        <div className="guided-section-eyebrow">Reviewer Decision &amp; Note</div>
        <div style={{ display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
          <button
            type="button"
            className={`btn btn-sm ${stop.reviewStatus === 'confirmed' ? 'btn-primary' : ''}`}
            onClick={() =>
              void onUpdateStopStatus(
                stop.id,
                stop.reviewStatus === 'confirmed' ? 'pending' : 'confirmed',
              )
            }
          >
            <Check size={12} /> Confirmed
          </button>
          <button
            type="button"
            className={`btn btn-sm ${stop.reviewStatus === 'deferred' ? 'btn-danger' : ''}`}
            onClick={() =>
              void onUpdateStopStatus(
                stop.id,
                stop.reviewStatus === 'deferred' ? 'pending' : 'deferred',
              )
            }
          >
            <Flag size={12} /> Deferred
          </button>
        </div>

        <textarea
          className="input"
          rows={2}
          value={noteDraft}
          onChange={(e) => setNoteDraft(e.target.value)}
          placeholder="Personal review note for this stop (saved locally)…"
          style={{ width: '100%', marginTop: 8, padding: '6px 8px', fontSize: 12, resize: 'vertical' }}
        />
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 6 }}>
          <div style={{ display: 'flex', gap: 4 }}>
            <button type="button" className="btn btn-ghost btn-sm" onClick={onOpenChat}>
              <Bot size={12} /> Chat
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={onOpenRecap}>
              <BookOpen size={12} /> Recap
            </button>
          </div>
          <button
            type="button"
            className="btn btn-sm"
            disabled={savingNote || noteDraft === (stop.reviewerNote ?? '')}
            onClick={() => void handleSaveNote()}
          >
            {savingNote ? 'Saving…' : 'Save note'}
          </button>
        </div>
      </div>
    </div>
  );
}
