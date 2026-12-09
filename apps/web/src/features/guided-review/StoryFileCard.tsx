import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ExternalLink } from 'lucide-react';
import type { FileContentPayload, GuidedStop, PullRequestFileSummary, PullRequestSnapshot } from '@pr-studio/contracts';
import { api } from '../../api/client';

export interface StoryFileContent {
  data: FileContentPayload | undefined;
  isLoading: boolean;
  error: Error | null;
}
export type StoryDiffRenderer = (file: PullRequestFileSummary, content: StoryFileContent, active: boolean) => ReactNode;
export const storyFileId = (path: string) => `story-file-${encodeURIComponent(path)}`;

export function StoryFileCard({
  snapshot, stop, file, active, scrollRoot, renderDiff, onSelect, onView,
}: {
  snapshot: PullRequestSnapshot;
  stop: GuidedStop;
  file: PullRequestFileSummary;
  active: boolean;
  scrollRoot: React.RefObject<HTMLDivElement>;
  renderDiff: StoryDiffRenderer;
  onSelect: () => void;
  onView: () => void;
}) {
  const card = useRef<HTMLElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!card.current || typeof IntersectionObserver === 'undefined') { setVisible(true); return; }
    const observer = new IntersectionObserver(([entry]) => setVisible(Boolean(entry?.isIntersecting)), {
      root: scrollRoot.current, rootMargin: '150px',
    });
    observer.observe(card.current);
    return () => observer.disconnect();
  }, [scrollRoot]);
  const content = useQuery({
    queryKey: ['file-content', snapshot.owner, snapshot.repo, snapshot.number, snapshot.snapshotId, file.path],
    queryFn: () => api.getFileContent(snapshot.owner, snapshot.repo, snapshot.number, snapshot.snapshotId, file.path),
    enabled: visible,
    staleTime: 5 * 60_000,
  });
  const notes = stop.waypoints.filter((waypoint) => waypoint.citation.path === file.path);
  return (
    <section ref={card} id={storyFileId(file.path)} className={`story-file-card${active ? ' active' : ''}`}
      aria-label={`Review ${file.path}`} onMouseDown={() => { if (!active) onSelect(); }}
      onFocus={() => { if (!active) onSelect(); }}>
      <header className="story-file-card-header">
        <div>
          <strong className="mono">{file.path}</strong>
          <p>{stop.fileDescriptions?.[file.path] ?? (notes.map((note) => note.note || note.label).join(' · ')
            || `${file.status} file in this step (+${file.additions}/-${file.deletions}). No file-specific explanation was supplied.`)}</p>
        </div>
        <button type="button" className="btn btn-sm" onClick={onView}>
          <ExternalLink size={12} /> View file in Review
        </button>
      </header>
      <div className="story-file-code">
        {visible ? renderDiff(file, {
          data: content.data, isLoading: content.isLoading,
          error: content.error instanceof Error ? content.error : null,
        }, active) : <div className="muted" style={{ padding: 24 }}>Code loads as you scroll to this file.</div>}
      </div>
    </section>
  );
}
