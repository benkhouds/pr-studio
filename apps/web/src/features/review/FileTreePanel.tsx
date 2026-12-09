import { useMemo, useState } from 'react';
import {
  CheckSquare,
  ChevronDown,
  ChevronRight,
  FileCode2,
  Folder,
  FolderOpen,
  List,
  MessageSquare,
  Search,
  Square,
  FolderTree,
} from 'lucide-react';
import type {
  DraftComment,
  FileListMode,
  GuidedAttentionTier,
  PullRequestFileSummary,
  PullRequestSnapshot,
  ReviewThread,
} from '@pr-studio/contracts';

interface FileTreePanelProps {
  snapshot: PullRequestSnapshot;
  selectedPath: string | null;
  onSelectFile: (path: string) => void;
  onToggleViewed: (file: PullRequestFileSummary) => void;
  fileListMode: FileListMode;
  onChangeFileListMode: (mode: FileListMode) => void;
  drafts: DraftComment[];
  threads: ReviewThread[];
  fileTierByPath?: Map<string, GuidedAttentionTier>;
}

interface TreeNode {
  name: string;
  fullPath: string;
  children: Map<string, TreeNode>;
  file?: PullRequestFileSummary;
}

export function FileTreePanel({
  snapshot,
  selectedPath,
  onSelectFile,
  onToggleViewed,
  fileListMode,
  onChangeFileListMode,
  drafts,
  threads,
  fileTierByPath,
}: FileTreePanelProps) {
  const [filter, setFilter] = useState('');
  const [collapsedDirs, setCollapsedDirs] = useState<Set<string>>(new Set());

  const draftCountsByPath = useMemo(() => {
    const map = new Map<string, number>();
    for (const d of drafts) {
      if (d.path) map.set(d.path, (map.get(d.path) ?? 0) + 1);
    }
    return map;
  }, [drafts]);

  const threadCountsByPath = useMemo(() => {
    const map = new Map<string, number>();
    for (const t of threads) {
      map.set(t.path, (map.get(t.path) ?? 0) + 1);
    }
    return map;
  }, [threads]);

  const filteredFiles = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return snapshot.files;
    return snapshot.files.filter(
      (f) =>
        f.path.toLowerCase().includes(q) ||
        (f.previousPath && f.previousPath.toLowerCase().includes(q)),
    );
  }, [snapshot.files, filter]);

  const viewedCount = useMemo(
    () => snapshot.files.filter((f) => f.viewed).length,
    [snapshot.files],
  );
  const progressPct =
    snapshot.files.length > 0 ? Math.round((viewedCount / snapshot.files.length) * 100) : 0;

  const treeRoot = useMemo(() => buildFileTree(filteredFiles), [filteredFiles]);

  const toggleDir = (dirPath: string) => {
    setCollapsedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(dirPath)) next.delete(dirPath);
      else next.add(dirPath);
      return next;
    });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
      {/* Progress & filter bar */}
      <div
        style={{
          padding: '10px 10px 8px',
          borderBottom: '1px solid var(--border-subtle)',
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <span style={{ fontSize: 12, fontWeight: 600 }}>
            Files ({snapshot.files.length})
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <span className="muted" style={{ fontSize: 11.5 }}>
              {viewedCount}/{snapshot.files.length} viewed
            </span>
            <button
              type="button"
              className="icon-btn"
              title={fileListMode === 'tree' ? 'Switch to flat list' : 'Switch to tree view'}
              aria-label={fileListMode === 'tree' ? 'Switch to flat file list' : 'Switch to file tree view'}
              onClick={() => onChangeFileListMode(fileListMode === 'tree' ? 'flat' : 'tree')}
            >
              {fileListMode === 'tree' ? <List size={14} /> : <FolderTree size={14} />}
            </button>
          </div>
        </div>

        <div
          style={{
            height: 4,
            borderRadius: 99,
            background: 'var(--border-subtle)',
            overflow: 'hidden',
          }}
          aria-label={`Review progress: ${progressPct}% viewed`}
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

        <div style={{ position: 'relative' }}>
          <Search
            size={13}
            style={{
              position: 'absolute',
              left: 8,
              top: '50%',
              transform: 'translateY(-50%)',
              color: 'var(--text-muted)',
              pointerEvents: 'none',
            }}
          />
          <input
            type="search"
            className="input"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter changed files..."
            aria-label="Filter changed files"
            style={{ paddingLeft: 26, height: 28, fontSize: 12 }}
          />
        </div>
      </div>

      {/* File entries */}
      <div style={{ flex: 1, overflowY: 'auto', padding: '6px 4px' }}>
        {filteredFiles.length === 0 ? (
          <div className="muted" style={{ padding: 14, fontSize: 12, textAlign: 'center' }}>
            No matching files.
          </div>
        ) : fileListMode === 'flat' ? (
          filteredFiles.map((file) => (
            <FileRowItem
              key={file.path}
              file={file}
              label={file.path}
              depth={0}
              selected={file.path === selectedPath}
              draftCount={draftCountsByPath.get(file.path) ?? 0}
              threadCount={threadCountsByPath.get(file.path) ?? 0}
              attentionTier={fileTierByPath?.get(file.path)}
              onSelect={() => onSelectFile(file.path)}
              onToggleViewed={() => onToggleViewed(file)}
            />
          ))
        ) : (
          <TreeNodeList
            node={treeRoot}
            depth={0}
            selectedPath={selectedPath}
            collapsedDirs={collapsedDirs}
            onToggleDir={toggleDir}
            draftCountsByPath={draftCountsByPath}
            threadCountsByPath={threadCountsByPath}
            fileTierByPath={fileTierByPath}
            onSelectFile={onSelectFile}
            onToggleViewed={onToggleViewed}
          />
        )}
      </div>
    </div>
  );
}

function TreeNodeList({
  node,
  depth,
  selectedPath,
  collapsedDirs,
  onToggleDir,
  draftCountsByPath,
  threadCountsByPath,
  fileTierByPath,
  onSelectFile,
  onToggleViewed,
}: {
  node: TreeNode;
  depth: number;
  selectedPath: string | null;
  collapsedDirs: Set<string>;
  onToggleDir: (dirPath: string) => void;
  draftCountsByPath: Map<string, number>;
  threadCountsByPath: Map<string, number>;
  fileTierByPath?: Map<string, GuidedAttentionTier>;
  onSelectFile: (path: string) => void;
  onToggleViewed: (file: PullRequestFileSummary) => void;
}) {
  const entries = Array.from(node.children.values()).sort((a, b) => {
    const aIsDir = !a.file;
    const bIsDir = !b.file;
    if (aIsDir !== bIsDir) return aIsDir ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  return (
    <>
      {entries.map((child) => {
        if (child.file) {
          return (
            <FileRowItem
              key={child.file.path}
              file={child.file}
              label={child.name}
              depth={depth}
              selected={child.file.path === selectedPath}
              draftCount={draftCountsByPath.get(child.file.path) ?? 0}
              threadCount={threadCountsByPath.get(child.file.path) ?? 0}
              attentionTier={fileTierByPath?.get(child.file.path)}
              onSelect={() => onSelectFile(child.file!.path)}
              onToggleViewed={() => onToggleViewed(child.file!)}
            />
          );
        }

        // Collapse single-child directory chains like GitLab/VSCode (e.g. src/features/review)
        let compact = child;
        let displayName = child.name;
        while (!compact.file && compact.children.size === 1) {
          const onlyChild = Array.from(compact.children.values())[0]!;
          if (onlyChild.file) break;
          compact = onlyChild;
          displayName = `${displayName}/${onlyChild.name}`;
        }

        const isCollapsed = collapsedDirs.has(compact.fullPath);
        return (
          <div key={compact.fullPath}>
            <button
              type="button"
              onClick={() => onToggleDir(compact.fullPath)}
              style={{
                width: '100%',
                display: 'flex',
                alignItems: 'center',
                gap: 5,
                padding: '4px 6px',
                paddingLeft: 8 + depth * 12,
                border: 'none',
                borderRadius: 'var(--radius-sm)',
                background: 'transparent',
                color: 'var(--text-secondary)',
                fontSize: 12,
                cursor: 'pointer',
                textAlign: 'left',
              }}
            >
              {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
              {isCollapsed ? <Folder size={13} /> : <FolderOpen size={13} />}
              <span
                style={{
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  fontWeight: 500,
                }}
              >
                {displayName}
              </span>
            </button>
            {!isCollapsed && (
              <TreeNodeList
                node={compact}
                depth={depth + 1}
                selectedPath={selectedPath}
                collapsedDirs={collapsedDirs}
                onToggleDir={onToggleDir}
                draftCountsByPath={draftCountsByPath}
                threadCountsByPath={threadCountsByPath}
                fileTierByPath={fileTierByPath}
                onSelectFile={onSelectFile}
                onToggleViewed={onToggleViewed}
              />
            )}
          </div>
        );
      })}
    </>
  );
}

function FileRowItem({
  file,
  label,
  depth,
  selected,
  draftCount,
  threadCount,
  attentionTier,
  onSelect,
  onToggleViewed,
}: {
  file: PullRequestFileSummary;
  label: string;
  depth: number;
  selected: boolean;
  draftCount: number;
  threadCount: number;
  attentionTier?: GuidedAttentionTier;
  onSelect: () => void;
  onToggleViewed: () => void;
}) {
  const statusBadge = getStatusBadge(file.status);
  const tierDotClass =
    attentionTier === 'needs_attention'
      ? 'guided-tier-danger'
      : attentionTier === 'spot_check' || attentionTier === 'unassessed'
        ? 'guided-tier-warning'
        : attentionTier === 'ai_cleared'
          ? 'guided-tier-success'
          : null;

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 5,
        padding: '4px 6px',
        paddingLeft: 8 + depth * 12,
        borderRadius: 'var(--radius-sm)',
        background: selected ? 'var(--bg-active)' : 'transparent',
        opacity: file.viewed && !selected ? 0.72 : 1,
      }}
    >
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onToggleViewed();
        }}
        title={file.viewed ? 'Mark file unviewed' : 'Mark file viewed'}
        aria-label={`Mark ${file.path} as ${file.viewed ? 'unviewed' : 'viewed'}`}
        style={{
          border: 'none',
          background: 'transparent',
          padding: 0,
          display: 'inline-flex',
          color: file.viewed ? 'var(--accent)' : 'var(--text-muted)',
          cursor: 'pointer',
          flexShrink: 0,
        }}
      >
        {file.viewed ? <CheckSquare size={14} /> : <Square size={14} />}
      </button>

      <button
        type="button"
        onClick={onSelect}
        title={file.previousPath ? `${file.previousPath} → ${file.path}` : file.path}
        style={{
          flex: 1,
          minWidth: 0,
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          border: 'none',
          background: 'transparent',
          padding: 0,
          textAlign: 'left',
          cursor: 'pointer',
          color: selected ? 'var(--accent)' : 'var(--text-primary)',
          fontWeight: selected ? 600 : 400,
          fontSize: 12.5,
        }}
      >
        <FileCode2 size={13} style={{ flexShrink: 0, opacity: 0.7 }} />
        {tierDotClass && (
          <span
            className={`guided-tier-dot ${tierDotClass}`}
            title={`Guided review tier: ${attentionTier}`}
          />
        )}
        <span
          className="mono"
          style={{
            flex: 1,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            fontSize: 12,
          }}
        >
          {label}
        </span>

        {draftCount > 0 && (
          <span
            title={`${draftCount} local draft(s)`}
            style={{
              fontSize: 10.5,
              padding: '0 5px',
              borderRadius: 99,
              background: 'var(--accent)',
              color: 'var(--text-inverse)',
              fontWeight: 600,
            }}
          >
            {draftCount}
          </span>
        )}

        {threadCount > 0 && (
          <span
            title={`${threadCount} conversation thread(s)`}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 2,
              fontSize: 10.5,
              color: 'var(--text-muted)',
            }}
          >
            <MessageSquare size={10} />
            {threadCount}
          </span>
        )}

        <span
          className="mono"
          style={{
            fontSize: 10.5,
            fontWeight: 700,
            color: statusBadge.color,
            flexShrink: 0,
          }}
          title={file.status}
        >
          {statusBadge.letter}
        </span>
      </button>
    </div>
  );
}

function buildFileTree(files: PullRequestFileSummary[]): TreeNode {
  const root: TreeNode = { name: '', fullPath: '', children: new Map() };
  for (const file of files) {
    const parts = file.path.split('/');
    let current = root;
    let accum = '';
    for (let i = 0; i < parts.length; i += 1) {
      const part = parts[i]!;
      accum = accum ? `${accum}/${part}` : part;
      const isLeaf = i === parts.length - 1;
      if (!current.children.has(part)) {
        current.children.set(part, {
          name: part,
          fullPath: accum,
          children: new Map(),
          file: isLeaf ? file : undefined,
        });
      } else if (isLeaf) {
        current.children.get(part)!.file = file;
      }
      current = current.children.get(part)!;
    }
  }
  return root;
}

function getStatusBadge(status: PullRequestFileSummary['status']): { letter: string; color: string } {
  switch (status) {
    case 'added':
      return { letter: 'A', color: 'var(--diff-add-fg)' };
    case 'removed':
      return { letter: 'D', color: 'var(--diff-del-fg)' };
    case 'renamed':
      return { letter: 'R', color: 'var(--accent)' };
    default:
      return { letter: 'M', color: 'var(--warning-fg)' };
  }
}
