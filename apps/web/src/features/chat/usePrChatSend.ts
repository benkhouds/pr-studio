import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { ChatMessage, ChatThread, SendChatMessageInput } from '@pr-studio/contracts';
import { api } from '../../api/client';

export type OutgoingChatMessage = {
  message: ChatMessage;
  reviewLens: SendChatMessageInput['reviewLens'];
} & (
  | { status: 'pending' | 'complete' }
  | { status: 'failed'; error: string }
);

export function usePrChatSend({ owner, repo, number, snapshotId, activeThreadId }: {
  owner: string;
  repo: string;
  number: number;
  snapshotId?: string;
  activeThreadId: string | null;
}) {
  const queryClient = useQueryClient();
  const [outgoing, setOutgoing] = useState<OutgoingChatMessage | null>(null);
  const request = useRef<AbortController | null>(null);
  const threadKey = ['pr-chat-threads', owner, repo, number] as const;

  const send = (input: SendChatMessageInput): boolean => {
    if (request.current) return false;
    const controller = new AbortController();
    request.current = controller;
    const message: ChatMessage = {
      id: crypto.randomUUID(),
      threadId: activeThreadId ?? 'pending',
      role: 'user',
      content: input.content,
      attachment: input.attachment ?? null,
      attachedContextPaths: input.pinnedPaths ?? [],
      provider: null,
      model: null,
      citations: [],
      usage: null,
      createdAt: new Date().toISOString(),
    };
    const draft = { message, reviewLens: input.reviewLens };
    setOutgoing({ ...draft, status: 'pending' });

    void (async () => {
      let threadId = activeThreadId;
      try {
        if (!threadId) {
          const thread = await api.createChatThread(owner, repo, number, {
            provider: input.provider, model: input.model, reuseExisting: true,
          });
          threadId = thread.id;
          queryClient.setQueryData<ChatThread[]>(threadKey, previous =>
            [thread, ...(previous ?? []).filter(item => item.id !== thread.id)]);
        }
        const reply = await api.sendChatMessage(owner, repo, number, threadId,
          { ...input, snapshotId, messageId: message.id }, controller.signal);
        const messageKey = ['pr-chat-messages', threadId];
        await queryClient.cancelQueries({ queryKey: messageKey });
        queryClient.setQueryData<ChatMessage[]>(messageKey, previous => {
          const merged = new Map((previous ?? []).map(item => [item.id, item]));
          merged.set(reply.userMessage.id, reply.userMessage);
          merged.set(reply.assistantMessage.id, reply.assistantMessage);
          return [...merged.values()];
        });
        setOutgoing({ ...draft, status: 'complete', message: reply.userMessage });
        void queryClient.invalidateQueries({ queryKey: ['pr-usage', owner, repo, number] });
        void queryClient.invalidateQueries({ queryKey: ['pr-context-pack', owner, repo, number] });
      } catch (error) {
        setOutgoing({ ...draft, status: 'failed', error: controller.signal.aborted
          ? 'Reply stopped.'
          : error instanceof Error ? error.message : 'Could not send the message.' });
      } finally {
        request.current = null;
        if (threadId) {
          void queryClient.invalidateQueries({ queryKey: ['pr-chat-messages', threadId] });
          void queryClient.invalidateQueries({ queryKey: threadKey });
        }
      }
    })();

    return true;
  };

  return {
    outgoing,
    send,
    stop: () => request.current?.abort(),
    dismiss: () => setOutgoing(previous => previous?.status === 'failed' ? null : previous),
  };
}
