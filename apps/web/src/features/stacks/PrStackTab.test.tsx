import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PrStackTab } from './PrStackTab';

afterEach(cleanup);

describe('discovered stack display', () => {
  it('shows discovered PRs even before a saved stack exists', () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}>
      <PrStackTab owner="acme" repo="app" currentPrNumber={10} stackId={null}
        discoveredStack={{ owner: 'acme', repo: 'app', warnings: [], prs: [
          { number: 10, title: 'Core changes', state: 'OPEN', baseRef: 'main', headRef: 'feat/core', dependsOn: [] },
          { number: 11, title: 'UI changes', state: 'OPEN', baseRef: 'feat/core', headRef: 'feat/ui', dependsOn: [10] },
        ] }}
        isLoadingDiscovery={false} isRefreshingDiscovery={false}
        onRefreshDiscovery={async () => {}} onOpenPrTab={() => {}} onOpenSettings={() => {}} />
    </QueryClientProvider>);
    expect(screen.queryByText('Standalone Pull Request')).not.toBeInTheDocument();
    expect(screen.getByText('Core changes')).toBeInTheDocument();
    expect(screen.getByText('UI changes')).toBeInTheDocument();
  });
});
