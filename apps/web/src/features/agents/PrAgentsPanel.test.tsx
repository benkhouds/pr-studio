import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { agentReviewRunSchema, reviewAgentSchema, userPreferencesSchema } from '@pr-studio/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../api/client';
import { FALLBACK_CLAUDE_MODELS, FALLBACK_COPILOT_MODELS } from '../../api/useAiModels';
import { PrAgentsPanel } from './PrAgentsPanel';

afterEach(() => vi.restoreAllMocks());

describe('PrAgentsPanel', () => {
  it('sends independent launch options and labels a pending checkout accurately', async () => {
    const agent = reviewAgentSchema.parse({
      id: 'agent', name: 'Reviewer', role: 'Specialist', description: '',
      systemInstructions: 'Review', createdAt: '2026-01-01', updatedAt: '2026-01-01',
    });
    const run = agentReviewRunSchema.parse({
      id: 'run', owner: 'acme', repo: 'app', prNumber: 42, snapshotId: 'snapshot',
      headSha: 'abcdef123', agentId: agent.id, agentName: agent.name, agentRole: agent.role,
      status: 'running', codeAccessMode: 'pr-checkout', codeView: null,
      provider: 'copilot-cli', model: 'auto', createdAt: '2026-01-01', updatedAt: '2026-01-01',
    });
    const launch = vi.spyOn(api, 'launchAgentReviews').mockResolvedValue([run]);
    vi.spyOn(api, 'listReviewAgents').mockResolvedValue([agent]);
    vi.spyOn(api, 'listAgentReviewRuns').mockResolvedValue([run]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(['ai-models'], { copilot: FALLBACK_COPILOT_MODELS, claude: FALLBACK_CLAUDE_MODELS });
    client.setQueryData(['review-agents'], [agent]);
    client.setQueryData(['pr-agent-runs', 'acme', 'app', 42], [run]);

    render(
      <QueryClientProvider client={client}>
        <PrAgentsPanel owner="acme" repo="app" prNumber={42}
          snapshot={{
            snapshotId: 'snapshot', owner: 'acme', repo: 'app', number: 42, title: 'PR', body: '',
            state: 'OPEN', draft: false, author: 'alice', baseRef: 'main', baseSha: 'base',
            mergeBaseSha: 'base', headRef: 'feature', headSha: 'abcdef123', url: 'https://example.com',
            createdAt: '2026-01-01', updatedAt: '2026-01-01', fetchedAt: '2026-01-01',
            additions: 0, deletions: 0, changedFilesCount: 0, files: [],
          }}
          preferences={userPreferencesSchema.parse({})} draftCount={0}
          onFollowCitation={vi.fn()} onOpenPublish={vi.fn()} onOpenManageAgents={vi.fn()} />
      </QueryClientProvider>,
    );
    expect(screen.getByText('PR checkout requested')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Review model override'), { target: { value: 'claude-sonnet-5.5' } });
    fireEvent.change(screen.getByLabelText('Review reasoning effort'), { target: { value: 'high' } });
    fireEvent.click(screen.getByRole('button', { name: /Run 1 Agent/ }));
    await waitFor(() => expect(launch).toHaveBeenCalledWith('acme', 'app', 42, expect.objectContaining({
      agentIds: ['agent'], usePrCheckout: true,
      modelOverrides: { agent: 'claude-sonnet-5.5' }, effortOverride: 'high',
    })));
    fireEvent.click(screen.getByRole('checkbox', { name: /Search repository code/ }));
    fireEvent.click(screen.getByRole('button', { name: /Run 1 Agent/ }));
    await waitFor(() => expect(launch).toHaveBeenLastCalledWith('acme', 'app', 42, expect.objectContaining({
      usePrCheckout: false,
    })));
  });
});
