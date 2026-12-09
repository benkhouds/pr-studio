import { useId, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowUpRight, X } from 'lucide-react';
import type { ChatCodeAttachment, ChatMessage, ChatThread, CodeCitation, PrContextPackSummary, PullRequestFileSummary } from '@pr-studio/contracts';
import { api, type RepositoryWorkspaceState } from '../../api/client';

interface ChatContextPanelProps {
  owner: string;
  repo: string;
  files: PullRequestFileSummary[];
  contextPack: PrContextPackSummary | null | undefined;
  archive?: ChatThread;
  archives: ChatThread[];
  onSelectArchive: (id: string | null) => void;
  messages: ChatMessage[];
  selectedMessage?: ChatMessage;
  onClearMessage: () => void;
  pinnedPaths: string[];
  onTogglePin: (path: string) => void;
  pendingAttachment: ChatCodeAttachment | null;
  onClearAttachment: () => void;
  onClose: () => void;
  busy: boolean;
  onOpenRecap: () => void;
  onFollowCitation: (citation: CodeCitation) => void;
}

export function ChatContextPanel({
  owner, repo, files, contextPack, archive, archives, onSelectArchive, messages, selectedMessage, onClearMessage,
  pinnedPaths, onTogglePin, pendingAttachment, onClearAttachment, onClose, busy, onOpenRecap, onFollowCitation,
}: ChatContextPanelProps) {
  const heading = useId();
  const [fileFilter, setFileFilter] = useState('');
  const sourceMessages = selectedMessage ? [selectedMessage] : messages;
  const citations = [...new Map(sourceMessages.flatMap(message => message.citations)
    .map(citation => [JSON.stringify([citation.snapshotId, citation.path, citation.side, citation.startLine, citation.endLine]), citation])).values()];
  const prCitations = citations.filter(citation => !citation.outsidePr);
  const workspaceCitations = citations.filter(citation => citation.outsidePr);
  const paths = [...new Set(sourceMessages.filter(message => message.role === 'assistant').flatMap(message => message.attachedContextPaths))];
  const lastScout = [...sourceMessages].reverse().find(message => message.workspaceContext)?.workspaceContext;
  const attachments = sourceMessages.flatMap(message => message.attachment ? [{ id: message.id, value: message.attachment }] : []);
  const filteredFiles = files.filter(file => file.path.toLowerCase().includes(fileFilter.trim().toLowerCase())).slice(0, 40);

  return (
    <aside className="pr-chat-context" id="pr-chat-context" aria-labelledby={heading}
      onKeyDown={event => { if (event.key === 'Escape') onClose(); }}>
      <div className="pr-chat-context-header">
        <strong id={heading}>Context</strong>
        <button type="button" className="icon-btn" aria-label="Close context" onClick={onClose}><X size={16} /></button>
      </div>
      <div className="pr-chat-context-scroll">
        <section className="pr-chat-context-section" aria-label="Sources">
          <div className="pr-chat-context-section-header">
            <strong>{selectedMessage ? 'Selected message' : 'Conversation sources'}</strong>
            {selectedMessage && <button type="button" className="btn btn-sm" onClick={onClearMessage}>Show all</button>}
          </div>
          {lastScout && <CodeViewSummary context={lastScout} selected={Boolean(selectedMessage)} />}
          {prCitations.length > 0 && <details open={selectedMessage ? true : undefined}>
            <summary>Pull request citations ({prCitations.length})</summary>
            <ul className="pr-chat-context-list">
            {prCitations.map(citation => <li key={citation.id}>
              <button type="button" className="pr-chat-source-link mono" onClick={() => onFollowCitation(citation)}>
                <span>{citation.path}:{citation.startLine}{citation.endLine > citation.startLine ? `-${citation.endLine}` : ''}</span>
                <ArrowUpRight size={12} />
              </button>
            </li>)}
            </ul>
          </details>}
          {workspaceCitations.length > 0 && <details open>
            <summary>Workspace files mentioned ({workspaceCitations.length})</summary>
            <p className="muted">Outside this PR's changed files.</p>
            <ul className="pr-chat-context-list">
            {workspaceCitations.map(citation => <li key={citation.id}>
              <button type="button" className="pr-chat-source-link mono" onClick={() => onFollowCitation(citation)}>
                <span>{citation.path}:{citation.startLine}{citation.endLine > citation.startLine ? `-${citation.endLine}` : ''}</span>
                <ArrowUpRight size={12} />
              </button>
            </li>)}
            </ul>
          </details>}
          {paths.length > 0 && <details open={selectedMessage ? true : undefined}>
            <summary>Code files used ({paths.length})</summary>
            <ul className="pr-chat-context-list mono">
              {paths.map(path => <li key={path}>{path}{selectedMessage?.workspaceContext?.paths.includes(path) && ' (workspace)'}</li>)}
            </ul>
          </details>}
          {selectedMessage?.role === 'user' && selectedMessage.attachedContextPaths.length > 0 && (
            <ul className="pr-chat-context-list mono">{selectedMessage.attachedContextPaths.map(path => <li key={path}>{path}</li>)}</ul>
          )}
          {attachments.map(({ id, value }) => <details key={id}>
            <summary className="mono">{value.path}:{value.startLine}-{value.endLine}</summary>
            <pre>{value.selectedCode}</pre>
          </details>)}
          {paths.length === 0 && citations.length === 0 && attachments.length === 0 &&
            !lastScout && !selectedMessage?.attachedContextPaths.length && <p className="muted">No sources yet.</p>}
          {selectedMessage?.provider && <p className="muted">{selectedMessage.provider}{selectedMessage.model && ` · ${selectedMessage.model}`}</p>}
        </section>

        {!archive && <section className="pr-chat-context-section" aria-label="Next message context">
          <strong>Next message</strong>
          {pendingAttachment && <details>
            <summary className="mono">Code selection: {pendingAttachment.path}:{pendingAttachment.startLine}</summary>
            <pre>{pendingAttachment.selectedCode}</pre>
            <button type="button" className="btn btn-sm" disabled={busy} onClick={onClearAttachment}>Remove code selection</button>
          </details>}
          {pinnedPaths.length > 0 && <ul className="pr-chat-context-list">
            {pinnedPaths.map(path => <li key={path} className="pr-chat-pin">
              <span className="mono">{path}</span>
              <button type="button" className="icon-btn" disabled={busy} aria-label={`Unpin ${path}`} onClick={() => onTogglePin(path)}><X size={12} /></button>
            </li>)}
          </ul>}
          <details>
            <summary>Pin PR files</summary>
            <input className="input" aria-label="Filter files to pin" placeholder="Filter files..." value={fileFilter}
              onChange={event => setFileFilter(event.target.value)} />
            <div className="pr-chat-file-picker">
              {filteredFiles.length === 0 && <p className="muted">No matching PR files.</p>}
              {filteredFiles.map(file => <label key={file.path}>
                <input type="checkbox" checked={pinnedPaths.includes(file.path)}
                  disabled={busy || (pinnedPaths.length >= 12 && !pinnedPaths.includes(file.path))}
                  onChange={() => onTogglePin(file.path)} />
                <span className="mono">{file.path}</span>
              </label>)}
            </div>
          </details>
        </section>}

        <section className="pr-chat-context-section" aria-label="Pull request context">
          <strong>Pull request context</strong>
          {contextPack && <p className="muted">{contextPack.includedFileCount} files in the context pack{contextPack.hasSpecs ? ' · Linked specs' : ''}</p>}
          <button type="button" className="btn btn-sm" onClick={onOpenRecap}>Open Story</button>
          <WorkspaceLink owner={owner} repo={repo} />
        </section>

        {archives.length > 0 && <section className="pr-chat-context-section" aria-label="Archived conversations">
          <details>
            <summary>Archived conversations ({archives.length})</summary>
            <p className="muted">Read-only. These messages are not included in the current conversation.</p>
            <ul className="pr-chat-context-list">
              {archives.map(thread => <li key={thread.id}>
                <button type="button" className="pr-chat-source-link" aria-current={archive?.id === thread.id}
                  disabled={busy} onClick={() => onSelectArchive(thread.id)}>
                  {thread.title} <span className="muted">· {thread.messageCount} messages</span>
                </button>
              </li>)}
            </ul>
          </details>
        </section>}
      </div>
    </aside>
  );
}

function CodeViewSummary({ context, selected }: { context: NonNullable<ChatMessage['workspaceContext']>; selected: boolean }) {
  const revision = <code title={context.revision}>{context.revision.slice(0, 10)}</code>;
  const prefix = selected ? 'Code searched:' : 'Latest code searched:';
  if (context.codeView === 'pr-checkout') {
    return <p className="muted">{prefix} PR head {revision} (PR Studio checkout, code files only).</p>;
  }
  if (context.codeView === 'pr-head-copies' || context.codeView === 'working-tree') {
    return <p className="banner banner-warning">
      {prefix} {context.codeView === 'pr-head-copies' ? 'your checkout plus PR-head copies of changed files' : 'your local checkout only (may be older than the PR)'}.
      {context.codeViewNote && ` ${context.codeViewNote}`}
    </p>;
  }
  return <p className="muted">
    {selected ? 'Local checkout read at' : 'Latest local checkout read at'} {revision}{' '}
    ({context.matchesPrHead ? 'PR head' : 'local HEAD, not PR head'}).
    {context.paths.length === 0 && ' No matching source excerpts.'}
  </p>;
}

function WorkspaceLink({ owner, repo }: { owner: string; repo: string }) {
  const queryClient = useQueryClient();
  const key = ['repository-workspace', owner, repo];
  const workspace = useQuery({
    queryKey: key,
    queryFn: () => api.getRepositoryWorkspace(owner, repo),
    staleTime: 5 * 60_000,
  });
  const [editedPath, setEditedPath] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const path = editedPath ?? workspace.data?.path ?? '';
  const link = async (value: string | null) => {
    setBusy(true);
    setError(null);
    try {
      const result = await api.linkRepositoryWorkspace(owner, repo, value);
      queryClient.setQueryData(key, result);
      setEditedPath(null);
      await queryClient.invalidateQueries({ queryKey: ['preferences'] });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update the workspace link.');
    } finally {
      setBusy(false);
    }
  };
  const setManaged = async (enabled: boolean) => {
    setBusy(true);
    setError(null);
    try {
      const managedClone = await api.setManagedClone(owner, repo, enabled);
      queryClient.setQueryData<RepositoryWorkspaceState>(key, previous => previous ? { ...previous, managedClone } : previous);
      await queryClient.invalidateQueries({ queryKey: ['preferences'] });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update the PR Studio copy.');
    } finally {
      setBusy(false);
    }
  };
  const summary = workspace.isPending ? 'Checking workspace…'
    : workspace.data?.path ? `Workspace linked · ${repo}`
    : workspace.data?.managedClone?.enabled ? `PR Studio copy · ${repo}` : `Link local workspace · ${repo}`;
  return (
    <details>
      <summary>{summary}</summary>
      <form className="pr-chat-link-workspace" onSubmit={event => { event.preventDefault(); void link(path.trim()); }}>
        <label>Repository checkout path
          <input className="input" value={path} placeholder="/absolute/path/to/repository"
            onChange={event => setEditedPath(event.target.value)} />
        </label>
        <div>
          <button type="submit" className="btn btn-sm" disabled={busy || !path.trim()}>Link workspace</button>
          {workspace.data?.path && <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void link(null)}>Unlink</button>}
        </div>
      </form>
      <p className="muted">
        With Copilot or Claude CLI, Chat searches a read-only PR Studio checkout of the PR head (code files only), fetched into
        a hidden ref. Your branches, files and Git config are not modified.
      </p>
      {!workspace.data?.path && workspace.data?.managedClone && (
        <div className="pr-chat-managed-clone">
          <p className="muted">
            {workspace.data.managedClone.enabled
              ? 'Using a PR Studio copy of this repository (no local checkout needed).'
              : 'No local checkout? Let PR Studio keep its own lightweight copy instead.'}
          </p>
          <button type="button" className="btn btn-sm" disabled={busy}
            onClick={() => void setManaged(!workspace.data?.managedClone?.enabled)}>
            {busy && !editedPath ? 'Working…' : workspace.data.managedClone.enabled ? 'Remove PR Studio copy' : 'Use a PR Studio copy'}
          </button>
        </div>
      )}
      {(error || workspace.error) && <p role="alert">{error ?? workspace.error?.message}</p>}
    </details>
  );
}
