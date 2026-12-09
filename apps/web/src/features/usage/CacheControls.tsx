import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { PurgeCacheInput } from '@pr-studio/contracts';
import { api } from '../../api/client';
import { useToast } from '../../shared/ui/ToastContext';

export function CachePurgeButton({ target, label }: { target: PurgeCacheInput; label: string }) {
  const [busy, setBusy] = useState(false);
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const purge = async () => {
    if (!window.confirm(`${label}? Cached API/AI results will be cleared. Drafts, recaps, chats, manual specs and usage history are kept.`)) return;
    setBusy(true);
    try {
      await api.purgeCache(target);
      await queryClient.invalidateQueries();
      notify('Cache purged. Your saved work and usage history were preserved.', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Cache purge failed.', 'error');
    } finally {
      setBusy(false);
    }
  };
  return <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void purge()}>{busy ? 'Purging…' : label}</button>;
}
