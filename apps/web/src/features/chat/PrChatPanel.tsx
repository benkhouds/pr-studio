import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight, BookOpen, Loader2, MessageSquarePlus, PanelRight, Plus, Send, X } from 'lucide-react';
import type {
  AiProviderKind,
  ChatCodeAttachment,
  ChatMessage,
  ChatThread,
  CodeCitation,
  PrContextPackSummary,
  ProposeChatReviewCommentsResult,
  ProposedReviewComment,
  PullRequestFileSummary,
  ReasoningEffort,
  SendChatMessageInput,
  SessionInfo,
} from '@pr-studio/contracts';
import { api } from '../../api/client';
import { formatModelOptionLabel, useAiModels } from '../../api/useAiModels';
import { MarkdownView } from '../../shared/ui/MarkdownView';
import { ChatContextPanel } from './ChatContextPanel';
import { ChatReviewComments } from './ChatReviewComments';
import type { OutgoingChatMessage } from './usePrChatSend';

interface PrChatPanelProps {
  owner: string;
  repo: string;
  prNumber: number;
  files: PullRequestFileSummary[];
  threads: ChatThread[];
  isLoadingThreads: boolean;
  threadError: Error | null;
  messages: ChatMessage[];
  isLoadingMessages: boolean;
  messageError: Error | null;
  contextPack: PrContextPackSummary | null | undefined;
  sessionInfo: SessionInfo | undefined;
  defaultProvider: AiProviderKind;
  defaultModel?: string;
  pendingAttachment: ChatCodeAttachment | null;
  onChangePendingAttachment: (attachment: ChatCodeAttachment | null) => void;
  pendingQuestion?: { text: string; pinnedFiles?: string[]; reviewLens?: SendChatMessageInput['reviewLens'] } | null;
  onClearPendingQuestion?: () => void;
  onUpdateThread: (
    threadId: string,
    patch: { activeProvider?: AiProviderKind; activeModel?: string | null },
  ) => Promise<ChatThread>;
  outgoing: OutgoingChatMessage | null;
  onSendMessage: (input: SendChatMessageInput) => boolean;
  onStopMessage: () => void;
  onDismissOutgoing: () => void;
  onFollowCitation: (citation: CodeCitation) => void;
  onOpenRecap: () => void;
  onNewChat: () => Promise<void>;
  onProposeReviewComments: (threadId: string, messageId: string, approveRemoteTransmission: boolean, signal: AbortSignal) => Promise<ProposeChatReviewCommentsResult>;
  onAddReviewComments: (result: ProposeChatReviewCommentsResult, comments: ProposedReviewComment[]) => Promise<void>;
  onOpenPublish: () => void;
}

const formatUsage = (usage: { aiCredits: number; costUsd: number }) => [
  usage.aiCredits > 0 && `${Number(usage.aiCredits.toFixed(2))} credits`,
  usage.costUsd > 0 && `$${usage.costUsd.toFixed(3)}`,
].filter(Boolean).join(' · ');

const defaultModelFor = (provider: AiProviderKind, options: Array<{ id: string; isDefault?: boolean }>) =>
  options.find(option => option.isDefault)?.id ?? (provider === 'claude-cli' ? 'sonnet' : provider === 'copilot-cli' ? 'claude-sonnet-5.5' : '');

const STARTER_PROMPTS = [
  'What are the riskiest changes in this PR?',
  'What edge cases or tests are missing?',
  'Does this change match the linked spec?',
];

const formatError = (error: unknown, fallback: string) => error instanceof Error ? error.message : fallback;

export function PrChatPanel({
  owner, repo, prNumber, files, threads, isLoadingThreads, threadError, messages, isLoadingMessages, messageError,
  contextPack, sessionInfo, defaultProvider, defaultModel, pendingAttachment, onChangePendingAttachment,
  pendingQuestion, onClearPendingQuestion, onUpdateThread, outgoing, onSendMessage, onStopMessage, onDismissOutgoing, onFollowCitation,
  onOpenRecap, onNewChat, onProposeReviewComments, onAddReviewComments, onOpenPublish,
}: PrChatPanelProps) {
  const { copilotModels, claudeModels } = useAiModels();
  const activeThread = threads[0];
  const [archiveId, setArchiveId] = useState<string | null>(null);
  const archive = threads.slice(1).find(thread => thread.id === archiveId);
  const archiveMessages = useQuery({
    queryKey: ['pr-chat-messages', archive?.id],
    queryFn: () => api.listChatMessages(archive!.id),
    enabled: Boolean(archive),
  });
  const currentMessages = outgoing && !messages.some(message => message.id === outgoing.message.id)
    ? [...messages, outgoing.message] : messages;
  const displayedMessages = archive ? archiveMessages.data ?? [] : currentMessages;
  const [contextOpen, setContextOpen] = useState(false);
  const [selectedMessageId, setSelectedMessageId] = useState<string | null>(null);
  const selectedMessage = displayedMessages.find(message => message.id === selectedMessageId);
  const [input, setInput] = useState('');
  const [pinnedPaths, setPinnedPaths] = useState<string[]>([]);
  const [reviewLens, setReviewLens] = useState<SendChatMessageInput['reviewLens']>();
  const [effort, setEffort] = useState<ReasoningEffort>('medium');
  const [approveRemoteContext, setApproveRemoteContext] = useState(false);
  const [draftProvider, setDraftProvider] = useState<AiProviderKind>();
  const [draftModel, setDraftModel] = useState<string>();
  const [pendingSettings, setPendingSettings] = useState<{ provider: AiProviderKind; model: string }>();
  const sending = outgoing?.status === 'pending';
  const [updating, setUpdating] = useState(false);
  const [startingNew, setStartingNew] = useState(false);
  const [reviewMessageId, setReviewMessageId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const streamRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const contextButtonRef = useRef<HTMLButtonElement | null>(null);

  const configuredProvider = defaultProvider === 'local-analyzer'
    ? sessionInfo?.localClis?.claude.installed && !sessionInfo.localClis.copilot.installed ? 'claude-cli' : 'copilot-cli'
    : defaultProvider;
  const provider = pendingSettings?.provider ?? activeThread?.activeProvider ?? draftProvider ?? configuredProvider;
  const model = pendingSettings?.model ?? (activeThread ? activeThread.activeModel ?? '' : draftModel ?? (draftProvider ? '' : defaultModel ?? ''));
  const remote = !['copilot-cli', 'claude-cli', 'local-analyzer'].includes(provider);
  const disabled = isLoadingThreads || Boolean(threadError || messageError) || isLoadingMessages || updating || startingNew;
  const conversationUsage = formatUsage(messages.reduce((total, message) => ({
    aiCredits: total.aiCredits + (message.usage?.aiCredits ?? 0),
    costUsd: total.costUsd + (message.usage?.costUsd ?? 0),
  }), { aiCredits: 0, costUsd: 0 }));
  const draftContextCount = pinnedPaths.length + Number(Boolean(pendingAttachment));
  const modelOptions = useMemo(() => (
    (provider === 'copilot-cli' ? copilotModels : provider === 'claude-cli' ? claudeModels : [])
      .filter(option => option.id !== 'auto')
  ), [provider, copilotModels, claudeModels]);

  useEffect(() => {
    const stream = streamRef.current;
    if (stream) stream.scrollTop = archive ? 0 : stream.scrollHeight;
  }, [archive, displayedMessages.length, sending]);

  useEffect(() => {
    if (!pendingAttachment) return;
    setArchiveId(null);
    setSelectedMessageId(null);
  }, [pendingAttachment]);

  useEffect(() => {
    if (!pendingQuestion) return;
    setArchiveId(null);
    setSelectedMessageId(null);
    setInput(pendingQuestion.text);
    setReviewLens(pendingQuestion.reviewLens);
    if (pendingQuestion.pinnedFiles) setPinnedPaths([...new Set(pendingQuestion.pinnedFiles)].slice(0, 12));
    onClearPendingQuestion?.();
  }, [pendingQuestion, onClearPendingQuestion]);

  const closeContext = () => {
    setContextOpen(false);
    contextButtonRef.current?.focus();
  };

  const updateModel = async (nextProvider: AiProviderKind, nextModel: string) => {
    if (nextProvider !== provider) setApproveRemoteContext(false);
    if (!activeThread) {
      setDraftProvider(nextProvider);
      setDraftModel(nextModel);
      return;
    }
    setError(null);
    setUpdating(true);
    setPendingSettings({ provider: nextProvider, model: nextModel });
    try {
      await onUpdateThread(activeThread.id, { activeProvider: nextProvider, activeModel: nextModel || null });
    } catch (err) {
      setError(formatError(err, 'Could not update the chat model.'));
    } finally {
      setPendingSettings(undefined);
      setUpdating(false);
    }
  };

  const changeProvider = (nextProvider: AiProviderKind) => void updateModel(nextProvider, defaultModelFor(
    nextProvider, nextProvider === 'copilot-cli' ? copilotModels : nextProvider === 'claude-cli' ? claudeModels : [],
  ));

  const startNewChat = async () => {
    if (sending || startingNew) return;
    setError(null);
    setStartingNew(true);
    try {
      await onNewChat();
      onDismissOutgoing();
      setInput('');
      setPinnedPaths([]);
      setReviewLens(undefined);
      setSelectedMessageId(null);
      setArchiveId(null);
      setReviewMessageId(null);
      if (pendingAttachment) onChangePendingAttachment(null);
      inputRef.current?.focus();
    } catch (err) {
      setError(formatError(err, 'Could not start a new chat.'));
    } finally {
      setStartingNew(false);
    }
  };

  const submit = () => {
    const content = input.trim();
    if (!content || disabled || archive || sending || (remote && !approveRemoteContext)) return;
    if (!onSendMessage({
      content, provider, model: model || undefined, effort, pinnedPaths,
      attachment: pendingAttachment ?? undefined, reviewLens,
      approveRemoteTransmission: approveRemoteContext,
    })) return;
    setError(null);
    setInput('');
    if (pendingAttachment) onChangePendingAttachment(null);
    inputRef.current?.focus();
  };

  const recoverDraft = () => {
    if (outgoing?.status !== 'failed' || input.trim() || pendingAttachment) return;
    setInput(outgoing.message.content);
    setPinnedPaths(outgoing.message.attachedContextPaths);
    setReviewLens(outgoing.reviewLens);
    onChangePendingAttachment(outgoing.message.attachment);
    onDismissOutgoing();
    inputRef.current?.focus();
  };

  const selectArchive = (id: string | null) => {
    setArchiveId(id);
    setSelectedMessageId(null);
  };
  const openSources = (id: string) => {
    setSelectedMessageId(id);
    setContextOpen(true);
  };
  const togglePin = (path: string) => setPinnedPaths(previous =>
    previous.includes(path) ? previous.filter(value => value !== path) : previous.length < 12 ? [...previous, path] : previous);
  const conversationError = threadError ?? (archive ? archiveMessages.error : messageError);

  return (
    <div className="pr-chat">
      <div className="pr-chat-main">
        <header className="pr-chat-toolbar">
          <strong>{archive ? 'Archived conversation' : `PR #${prNumber} Chat`}</strong>
          {archive ? (
            <button type="button" className="btn btn-sm" onClick={() => selectArchive(null)}>Back to current chat</button>
          ) : (
            <details className="pr-chat-settings">
              <summary>Model settings</summary>
              <div>
                <label>Provider
                  <select className="select" value={provider} disabled={disabled || sending}
                    onChange={event => changeProvider(event.target.value as AiProviderKind)}>
                    <option value="copilot-cli">Copilot CLI</option>
                    <option value="claude-cli">Claude CLI</option>
                    {!['copilot-cli', 'claude-cli'].includes(provider) && <option value={provider}>{provider}</option>}
                  </select>
                </label>
                <label>Model
                  <select className="select" value={model} disabled={disabled || sending}
                    onChange={event => void updateModel(provider, event.target.value)}>
                    <option value="">Automatic</option>
                    {model && !modelOptions.some(option => option.id === model) && <option value={model}>{model}</option>}
                    {modelOptions.map(option => <option key={option.id} value={option.id}>{formatModelOptionLabel(option)}</option>)}
                  </select>
                </label>
                <label>Reasoning effort
                  <select className="select" value={effort} disabled={sending}
                    onChange={event => setEffort(event.target.value as ReasoningEffort)}>
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                    <option value="xhigh">Extra high</option>
                  </select>
                </label>
              </div>
            </details>
          )}
          <div className="pr-chat-toolbar-actions">
          {!archive && conversationUsage && (
            <span className="pr-chat-usage muted" title="AI usage recorded for this conversation">{conversationUsage}</span>
          )}
          {!archive && activeThread && (
            <button type="button" className="btn btn-sm" disabled={sending || startingNew || isLoadingThreads}
              title="Archive this conversation and start with a clean context" onClick={() => void startNewChat()}>
              <Plus size={14} /> New chat
            </button>
          )}
          <button ref={contextButtonRef} type="button" className="btn btn-sm pr-chat-context-toggle"
            aria-expanded={contextOpen} aria-controls="pr-chat-context"
            onClick={() => contextOpen ? closeContext() : setContextOpen(true)}>
            <PanelRight size={14} /> Context{!archive && draftContextCount > 0 ? ` (${draftContextCount})` : ''}
          </button>
          </div>
        </header>
        <div className="pr-chat-stream" ref={streamRef} aria-label="Conversation">
          {conversationError && <p role="alert">{conversationError.message}</p>}
          {displayedMessages.length === 0 && (archive ? archiveMessages.isPending : isLoadingThreads || isLoadingMessages) ? (
            <p className="muted">Loading conversation...</p>
          ) : displayedMessages.length === 0 ? (
            <div className="pr-chat-empty">
              <h3>{archive ? 'This conversation has no messages.' : 'What would you like to review?'}</h3>
              {!archive && STARTER_PROMPTS.map(prompt => (
                <button key={prompt} type="button" className="btn" disabled={sending || disabled}
                  onClick={() => setInput(prompt)}>{prompt}</button>
              ))}
            </div>
          ) : displayedMessages.map(message => (
            <article key={message.id} className={`pr-chat-message ${message.role}`}>
              <strong>{message.role === 'user' ? 'You' : 'AI reviewer'}</strong>
              <MarkdownView content={message.content} />
              {message.role === 'assistant' && message.citations.length > 0 && (
                <div className="pr-chat-inline-citations" aria-label="Code citations">
                  {message.citations.map(citation => (
                    <button
                      key={citation.id}
                      type="button"
                      className="pr-chat-source-link mono"
                      title={citation.outsidePr ? 'Open workspace file outside this PR' : 'Open pull request file'}
                      onClick={() => onFollowCitation(citation)}
                    >
                      <BookOpen size={12} />
                      <span>
                        {citation.outsidePr ? 'Workspace: ' : 'PR: '}
                        {citation.path}:{citation.startLine}
                        {citation.endLine > citation.startLine ? `-${citation.endLine}` : ''}
                      </span>
                      <ArrowUpRight size={12} />
                    </button>
                  ))}
                </div>
              )}
              {message.role === 'assistant' && message.usage && formatUsage(message.usage) && (
                <small className="pr-chat-message-usage muted">
                  {[formatUsage(message.usage), message.usage.model || message.model].filter(Boolean).join(' · ')}
                </small>
              )}
              <div className="pr-chat-message-actions">
                {(message.attachedContextPaths.length > 0 || message.attachment || message.citations.length > 0 || message.workspaceContext) && (
                  <button type="button" className="pr-chat-source-link" onClick={() => openSources(message.id)}>
                    <BookOpen size={12} /> {message.role === 'assistant' ? 'Sources' : 'Attachments'}
                  </button>
                )}
                {!archive && activeThread && message.role === 'assistant' && reviewMessageId !== message.id && (
                  <button type="button" className="pr-chat-source-link" disabled={sending || (remote && !approveRemoteContext)}
                    title={remote && !approveRemoteContext ? 'Allow this provider to receive PR context first' : 'Turn the points agreed in this reply into review comments you can edit before publishing'}
                    onClick={() => setReviewMessageId(message.id)}>
                    <MessageSquarePlus size={12} /> Draft review comments
                  </button>
                )}
              </div>
              {!archive && activeThread && reviewMessageId === message.id && (
                <ChatReviewComments key={message.id}
                  load={signal => onProposeReviewComments(activeThread.id, message.id, approveRemoteContext, signal)}
                  onAdd={onAddReviewComments} onOpenPublish={onOpenPublish} onClose={() => setReviewMessageId(null)} />
              )}
              {!archive && outgoing?.status === 'failed' && message.id === outgoing.message.id && (
                <div className="banner banner-danger">
                  <span role="alert">{outgoing.error}</span>
                  <button type="button" className="btn btn-sm" disabled={Boolean(input.trim() || pendingAttachment)}
                    onClick={recoverDraft}>Use as draft</button>
                </div>
              )}
            </article>
          ))}
          {sending && !archive && <p className="pr-chat-loading muted" role="status"><Loader2 className="spin" size={14} /> Waiting for reply...</p>}
        </div>
        {!archive && <form className="pr-chat-composer" onSubmit={event => { event.preventDefault(); void submit(); }}>
          {error && <p className="banner banner-danger" role="alert">{error}</p>}
          {reviewLens && <button type="button" className="btn btn-sm" disabled={sending}
            onClick={() => setReviewLens(undefined)}>
            {reviewLens === 'functional' ? 'Functional reviewer' : 'Technical reviewer'} <X size={12} />
            <span className="sr-only"> (switch to general chat)</span>
          </button>}
          {remote && <label className="pr-chat-consent">
            <input type="checkbox" checked={approveRemoteContext} disabled={sending}
              onChange={event => setApproveRemoteContext(event.target.checked)} />
            Allow this provider to receive PR and linked workspace context
          </label>}
          <div className="pr-chat-input">
            <textarea ref={inputRef} className="textarea" aria-label="Message" placeholder={`Ask about PR #${prNumber}...`}
              value={input} disabled={disabled && !sending} onChange={event => setInput(event.target.value)}
              onKeyDown={event => {
                if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                  event.preventDefault();
                  if (!remote || approveRemoteContext) void submit();
                }
              }} />
            {sending ? (
              <button type="button" className="btn btn-sm" onClick={onStopMessage}><X size={14} /> Stop</button>
            ) : (
              <button type="submit" className="btn btn-sm btn-primary"
                disabled={!input.trim() || disabled || (remote && !approveRemoteContext)}><Send size={14} /> Send</button>
            )}
          </div>
        </form>}
      </div>
      {contextOpen && (
        <ChatContextPanel owner={owner} repo={repo} files={files} contextPack={contextPack}
          archive={archive} archives={threads.slice(1)} onSelectArchive={selectArchive}
          messages={displayedMessages} selectedMessage={selectedMessage} onClearMessage={() => setSelectedMessageId(null)}
          pinnedPaths={pinnedPaths} onTogglePin={togglePin} pendingAttachment={pendingAttachment}
          onClearAttachment={() => onChangePendingAttachment(null)} onClose={closeContext} busy={sending}
          onOpenRecap={onOpenRecap} onFollowCitation={onFollowCitation} />
      )}
    </div>
  );
}

