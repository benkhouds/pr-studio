import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userPreferencesSchema, type AiUsageOverview, type UsageTotals } from '@pr-studio/contracts';
import { api } from '../../api/client';
import { ToastProvider } from '../../shared/ui/ToastContext';
import { UsageOverviewPage } from './UsageOverviewPage';

describe('UsageOverviewPage', () => {
  afterEach(() => vi.restoreAllMocks());

  it('switches calendar months and requires confirmation for a non-destructive cache purge', async () => {
    const totals: UsageTotals = {
      calls: 3, cacheHits: 2, failedCalls: 1, unknownUsageCalls: 1, inputTokens: 100, outputTokens: 20,
      cacheReadTokens: 10, cacheWriteTokens: 0, reasoningTokens: 5, aiCredits: 1.5, premiumRequests: 1, costUsd: 0.1, durationMs: 200,
    };
    const usage = vi.spyOn(api, 'getUsageOverview').mockImplementation(async (month): Promise<AiUsageOverview> => ({
      month, timezone: 'UTC', totals, days: [{ key: `${month}-01`, totals }],
      scopes: [{ key: 'stack:stack-id', totals }], operations: [], providers: [], models: [], records: [],
    }));
    vi.spyOn(api, 'getCacheOverview').mockResolvedValue({ entries: 4, fileContents: 2, contextPacks: 1, categories: [] });
    const purge = vi.spyOn(api, 'purgeCache').mockResolvedValue({ status: 'purged' });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}><MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><ToastProvider>
        <UsageOverviewPage preferences={userPreferencesSchema.parse({})} />
      </ToastProvider></MemoryRouter></QueryClientProvider>,
    );
    expect((await screen.findAllByText('1.5')).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/not a complete bill/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'stack:stack-id' }).getAttribute('href')).toBe('/stacks/stack-id?tab=recap');
    fireEvent.change(screen.getByLabelText('Usage month'), { target: { value: '2026-11' } });
    await waitFor(() => expect(usage).toHaveBeenLastCalledWith('2026-11'));
    fireEvent.click(screen.getByRole('button', { name: /Cache/i }));
    fireEvent.click(await screen.findByRole('button', { name: 'Purge all caches' }));
    expect(purge).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Purge all caches' }));
    await waitFor(() => expect(purge).toHaveBeenCalledWith({ all: true }));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('usage history are kept'));
  });
});
