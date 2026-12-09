import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { chatMessageSchema, chatThreadSchema, type ChatMessage, type SendChatMessageResult } from '@pr-studio/contracts';
import { api } from '../../api/client';
import { PrChatPanel } from './PrChatPanel';
import { PartialReviewCommentsError } from './ChatReviewComments';
import { usePrChatSend } from './usePrChatSend';

vi.mock('../../api/useAiModels', () => ({
  useAiModels: () => ({ copilotModels: [], claudeModels: [] }),
  formatModelOptionLabel: () => '',
}));

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const thread = (id: string, title: string) => chatThreadSchema.parse({
  id, title, scopeKind: 'pr', scopeKey: 'acme/app#10', activeProvider: 'copilot-cli', createdAt: '', updatedAt: '',
});

const panelProps = {
  owner: 'acme', repo: 'app', prNumber: 10, files: [],
  isLoadingThreads: false, threadError: null, isLoadingMessages: false, messageError: null,
  defaultProvider: 'copilot-cli' as const, contextPack: null, sessionInfo: undefined, pendingAttachment: null,
  onChangePendingAttachment: vi.fn(), onUpdateThread: vi.fn(), onFollowCitation: vi.fn(), onOpenRecap: vi.fn(),
  onNewChat: vi.fn(), onProposeReviewComments: vi.fn(), onAddReviewComments: vi.fn(), onOpenPublish: vi.fn(),
};

describe('PR Chat', () => {
  it('keeps sources out of the transcript and archived conversations read-only', async () => {
    const current = thread('current', 'Latest');
    const archive = thread('archive', 'Earlier review');
    const message = chatMessageSchema.parse({
      id: 'answer', threadId: current.id, role: 'assistant', content: 'See the schema.',
      attachedContextPaths: ['db/schema.sql'],
      workspaceContext: { revision: 'a'.repeat(40), matchesPrHead: true, paths: ['db/schema.sql'] }, createdAt: '',
    });
    vi.spyOn(api, 'getRepositoryWorkspace').mockResolvedValue({ path: '/repo', revision: 'a'.repeat(40) });
    vi.spyOn(api, 'listChatMessages').mockResolvedValue([chatMessageSchema.parse({
      id: 'older-answer', threadId: archive.id, role: 'assistant', content: 'An older answer.', createdAt: '',
    })]);
    const onSendMessage = vi.fn().mockReturnValue(true);
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <PrChatPanel {...panelProps} threads={[current, archive]} messages={[message]}
          outgoing={null} onSendMessage={onSendMessage} onStopMessage={vi.fn()} onDismissOutgoing={vi.fn()} />
      </QueryClientProvider>,
    );
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
    expect(screen.queryByText(/db\/schema.sql/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sources' }));
    const panel = within(screen.getByRole('complementary', { name: 'Context' }));
    expect(panel.getByText(/db\/schema.sql \(workspace\)/)).toBeInTheDocument();
    expect(panel.getByText(/\(PR head\)/)).toBeInTheDocument();

    fireEvent.click(panel.getByText('Archived conversations (1)'));
    fireEvent.click(panel.getByRole('button', { name: /Earlier review/ }));
    expect(await screen.findByText('An older answer.')).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Message' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back to current chat' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Message' }), { target: { value: 'Does that persist?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(onSendMessage).toHaveBeenCalledWith(expect.objectContaining({ content: 'Does that persist?' }));
  });

  it('shows a new conversation message immediately and does not duplicate it when the server saves it', async () => {
    const current = thread('new', 'Latest');
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    let createThread!: (value: typeof current) => void;
    let reply!: (value: SendChatMessageResult) => void;
    const create = vi.spyOn(api, 'createChatThread').mockImplementation(() => new Promise(resolve => { createThread = resolve; }));
    const send = vi.spyOn(api, 'sendChatMessage').mockImplementation(() => new Promise(resolve => { reply = resolve; }));
    let saved: ChatMessage[] = [];
    let serverThreads: typeof current[] = [];
    vi.spyOn(api, 'listChatMessages').mockImplementation(async () => saved);
    vi.spyOn(api, 'listChatThreads').mockImplementation(async () => serverThreads);
    function Harness() {
      const threads = useQuery({
        queryKey: ['pr-chat-threads', 'acme', 'app', 10], queryFn: () => api.listChatThreads('acme', 'app', 10), initialData: [],
      });
      const activeThreadId = threads.data[0]?.id ?? null;
      const messages = useQuery({
        queryKey: ['pr-chat-messages', activeThreadId],
        queryFn: () => api.listChatMessages(activeThreadId!), enabled: Boolean(activeThreadId),
      });
      const state = usePrChatSend({ owner: 'acme', repo: 'app', number: 10, activeThreadId });
      return <PrChatPanel {...panelProps} threads={threads.data} messages={messages.data ?? []}
        isLoadingMessages={messages.isLoading} outgoing={state.outgoing} onSendMessage={state.send}
        onStopMessage={state.stop} onDismissOutgoing={state.dismiss} />;
    }
    render(<QueryClientProvider client={client}><Harness /></QueryClientProvider>);
    const composer = screen.getByRole('textbox', { name: 'Message' });
    fireEvent.change(composer, { target: { value: 'Check what the DB stores' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(create).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();
    expect(composer).toHaveValue('');
    expect(screen.getByText('Check what the DB stores')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Waiting for reply');
    serverThreads = [current];
    await act(async () => { createThread(current); });
    expect(send).toHaveBeenCalledTimes(1);
    const pendingId = send.mock.calls[0]![4].messageId;
    const userMessage = chatMessageSchema.parse({
      id: pendingId, threadId: current.id, role: 'user', content: 'Check what the DB stores', createdAt: '',
    });
    saved = [userMessage];
    await act(async () => { await client.invalidateQueries({ queryKey: ['pr-chat-messages', current.id] }); });
    expect(screen.getAllByText('Check what the DB stores')).toHaveLength(1);
    fireEvent.change(composer, { target: { value: 'Draft a follow-up' } });
    const assistantMessage = chatMessageSchema.parse({
      id: 'reply', threadId: current.id, role: 'assistant', content: 'Here is the schema.', createdAt: '',
    });
    saved = [userMessage, assistantMessage];
    await act(async () => {
      reply({ thread: current, userMessage, assistantMessage, contextPack: {
        scopeKind: 'pr', scopeKey: current.scopeKey, snapshotId: 'snap', updatedAt: '', charCount: 0,
        includedFileCount: 0, hasRecap: false, hasSpecs: false, summaryPreview: '',
      } });
    });
    expect(await screen.findByText('Here is the schema.')).toBeInTheDocument();
    expect(screen.getAllByText('Check what the DB stores')).toHaveLength(1);
    expect(composer).toHaveValue('Draft a follow-up');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('keeps a stopped message recoverable without reporting a reply', async () => {
    const current = thread('active', 'Latest');
    vi.spyOn(api, 'sendChatMessage').mockImplementation((...args) => new Promise((_, reject) => {
      args[5]?.addEventListener('abort', () => reject(args[5]?.reason), { once: true });
    }));
    function Harness() {
      const state = usePrChatSend({ owner: 'acme', repo: 'app', number: 10, activeThreadId: current.id });
      return <PrChatPanel {...panelProps} threads={[current]} messages={[]}
        outgoing={state.outgoing} onSendMessage={state.send}
        onStopMessage={state.stop} onDismissOutgoing={state.dismiss} />;
    }
    render(<QueryClientProvider client={new QueryClient()}><Harness /></QueryClientProvider>);
    const composer = screen.getByRole('textbox', { name: 'Message' });
    fireEvent.change(composer, { target: { value: 'Keep this draft' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Reply stopped');
    fireEvent.click(screen.getByRole('button', { name: 'Use as draft' }));
    await waitFor(() => expect(composer).toHaveValue('Keep this draft'));
    expect(screen.queryByText('Reply stopped.')).not.toBeInTheDocument();
  });
  it('keeps chosen model settings, shows usage and starts a clean conversation', async () => {
    const current = chatThreadSchema.parse({ ...thread('active', 'Latest'), activeModel: 'claude-sonnet-5.5' });
    const answer = chatMessageSchema.parse({
      id: 'answer', threadId: current.id, role: 'assistant', content: 'Done.', createdAt: '',
      usage: { id: 'u', scopeKind: 'pr', scopeKey: 'acme/app#10', operation: 'chat', provider: 'copilot-cli',
        model: 'claude-sonnet-5.5', aiCredits: 3.97, premiumRequests: 1, createdAt: '' },
    });
    let finishUpdate!: () => void;
    const onUpdateThread = vi.fn((_id: string, patch: { activeProvider?: string; activeModel?: string | null }) =>
      new Promise(resolve => { finishUpdate = () => resolve({ ...current, ...patch }); }));
    const onNewChat = vi.fn().mockResolvedValue(undefined);
    function Harness() {
      const [threads, setThreads] = useState([current]);
      return <PrChatPanel {...panelProps} threads={threads} messages={threads[0] === current ? [answer] : []}
        outgoing={null} onSendMessage={vi.fn()} onStopMessage={vi.fn()} onDismissOutgoing={vi.fn()}
        onNewChat={onNewChat}
        onUpdateThread={async (id, patch) => {
          const updated = await onUpdateThread(id, patch) as typeof current;
          setThreads([updated]);
          return updated;
        }} />;
    }
    render(<QueryClientProvider client={new QueryClient()}><Harness /></QueryClientProvider>);
    expect(screen.getByText('3.97 credits')).toBeInTheDocument();
    expect(screen.getByText('3.97 credits · claude-sonnet-5.5')).toBeInTheDocument();

    const model = screen.getByRole('combobox', { name: 'Model' });
    fireEvent.change(model, { target: { value: '' } });
    expect(model).toHaveValue('');
    await act(async () => { finishUpdate(); });
    expect(model).toHaveValue('');
    fireEvent.change(screen.getByRole('combobox', { name: 'Provider' }), { target: { value: 'claude-cli' } });
    expect(onUpdateThread).toHaveBeenLastCalledWith('active', { activeProvider: 'claude-cli', activeModel: 'sonnet' });
    await act(async () => { finishUpdate(); });
    expect(screen.getByRole('combobox', { name: 'Model' })).toHaveValue('sonnet');

    fireEvent.change(screen.getByRole('textbox', { name: 'Message' }), { target: { value: 'unsent' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /New chat/ })); });
    expect(onNewChat).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('');
  });
  it('turns an agreed reply into editable review comments without duplicating saved ones', async () => {
    const current = thread('active', 'Latest');
    const answer = chatMessageSchema.parse({ id: 'answer', threadId: current.id, role: 'assistant', content: 'Agreed: guard null.', createdAt: '' });
    const proposal = {
      snapshotId: 'snap', headSha: 'head', usage: null,
      comments: [
        { path: 'src/a.ts', side: 'RIGHT' as const, startLine: 4, endLine: 6, body: 'Guard against null.', anchorNote: null },
        { path: null, side: null, startLine: null, endLine: null, body: '`src/b.ts:90`\n\nAdd a test.', anchorNote: 'Lines are outside the diff; kept as a general comment.' },
        { path: null, side: null, startLine: null, endLine: null, body: 'Nit: rename.', anchorNote: null },
      ],
    };
    const onProposeReviewComments = vi.fn().mockResolvedValue(proposal);
    const onAddReviewComments = vi.fn()
      .mockRejectedValueOnce(new PartialReviewCommentsError('Added 1 of 2 comments; the rest were kept here. Network', 1))
      .mockResolvedValueOnce(undefined);
    const onOpenPublish = vi.fn();
    render(<QueryClientProvider client={new QueryClient()}>
      <PrChatPanel {...panelProps} threads={[current]} messages={[answer]} outgoing={null} onSendMessage={vi.fn()}
        onStopMessage={vi.fn()} onDismissOutgoing={vi.fn()} onProposeReviewComments={onProposeReviewComments}
        onAddReviewComments={onAddReviewComments} onOpenPublish={onOpenPublish} />
    </QueryClientProvider>);
    fireEvent.click(screen.getByRole('button', { name: /Draft review comments/ }));
    expect(onProposeReviewComments).toHaveBeenCalledWith('active', 'answer', false, expect.any(AbortSignal));
    const inline = await screen.findByRole('textbox', { name: 'Comment for src/a.ts:4-6' });
    expect(screen.getByText('Lines are outside the diff; kept as a general comment.')).toBeInTheDocument();
    fireEvent.change(inline, { target: { value: 'Please guard against null here.' } });
    fireEvent.click(screen.getAllByRole('checkbox')[2]!);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Add 2 to review' })); });
    expect(onAddReviewComments).toHaveBeenLastCalledWith(proposal, [
      { ...proposal.comments[0], body: 'Please guard against null here.' }, proposal.comments[1],
    ]);
    expect(screen.getByRole('alert')).toHaveTextContent('Added 1 of 2');
    expect(screen.queryByRole('textbox', { name: 'Comment for src/a.ts:4-6' })).not.toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Add 1 to review' })); });
    expect(onAddReviewComments).toHaveBeenLastCalledWith(proposal, [proposal.comments[1]]);
    expect(screen.getByRole('status')).toHaveTextContent('Added 2 comments to your pending review.');
    fireEvent.click(screen.getByRole('button', { name: 'Publish review…' }));
    expect(onOpenPublish).toHaveBeenCalled();
  });

  it('shows outside-PR citations as clickable exact source links', () => {
    const current = thread('active', 'Latest');
    const outsideCitation = {
      id: 'outside', owner: 'acme', repo: 'app', prNumber: 10, snapshotId: 'snap',
      path: 'src/validation.ts', side: 'RIGHT' as const, startLine: 42, endLine: 48,
      label: 'validation.ts:42-48', verified: true, outsidePr: true,
    };
    const answer = chatMessageSchema.parse({
      id: 'answer', threadId: current.id, role: 'assistant', content: 'The issue is outside this PR.',
      citations: [outsideCitation], createdAt: '',
    });
    const onFollowCitation = vi.fn();
    render(<QueryClientProvider client={new QueryClient()}>
      <PrChatPanel {...panelProps} threads={[current]} messages={[answer]} outgoing={null}
        onSendMessage={vi.fn()} onStopMessage={vi.fn()} onDismissOutgoing={vi.fn()}
        onFollowCitation={onFollowCitation} />
    </QueryClientProvider>);
    fireEvent.click(screen.getByRole('button', { name: /Workspace: src\/validation\.ts:42-48/i }));
    expect(onFollowCitation).toHaveBeenCalledWith(outsideCitation);
    fireEvent.click(screen.getByRole('button', { name: 'Sources' }));
    const panel = within(screen.getByRole('complementary', { name: 'Context' }));
    expect(panel.getByText('Workspace files mentioned (1)')).toBeInTheDocument();
  });

  it('shows which code each reply could search', () => {
    const current = thread('active', 'Latest');
    const reply = (id: string, workspaceContext: object) => chatMessageSchema.parse({
      id, threadId: current.id, role: 'assistant', content: id, createdAt: '', workspaceContext,
    });
    vi.spyOn(api, 'getRepositoryWorkspace').mockResolvedValue({ path: '/repo', revision: 'a'.repeat(40) });
    render(<QueryClientProvider client={new QueryClient()}>
      <PrChatPanel {...panelProps} threads={[current]} outgoing={null} onSendMessage={vi.fn()} onStopMessage={vi.fn()}
        onDismissOutgoing={vi.fn()} messages={[
          reply('checkout', { revision: 'b'.repeat(40), matchesPrHead: true, paths: [], codeView: 'pr-checkout' }),
          reply('fallback', { revision: 'c'.repeat(40), matchesPrHead: false, paths: [], codeView: 'pr-head-copies', codeViewNote: 'Not enough free disk space.' }),
        ]} />
    </QueryClientProvider>);
    fireEvent.click(screen.getAllByRole('button', { name: 'Sources' })[0]!);
    const panel = within(screen.getByRole('complementary', { name: 'Context' }));
    expect(panel.getByText(/Code searched: PR head/).textContent).toContain('(PR Studio checkout, code files only)');
    fireEvent.click(screen.getAllByRole('button', { name: 'Sources' })[1]!);
    expect(panel.getByText(/PR-head copies of changed files/).textContent).toContain('Not enough free disk space.');
  });
});
