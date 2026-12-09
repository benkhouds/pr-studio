import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from './client';

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

describe('api client session token', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('refreshes a stale session token after a server restart and retries the mutation once', async () => {
    let currentToken = 'old';
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/session') return json(200, { token: currentToken });
      const token = (init?.headers as Record<string, string>)['X-PR-Studio-Token'];
      if (token !== currentToken) {
        return json(403, { error: 'Forbidden', code: 'INVALID_SESSION_TOKEN' });
      }
      return json(200, { defaultPrTab: 'review' });
    });
    vi.stubGlobal('fetch', fetchMock);

    await api.updatePreferences({ defaultPrTab: 'review' });
    currentToken = 'new';
    await expect(api.updatePreferences({ defaultPrTab: 'review' })).resolves.toEqual({ defaultPrTab: 'review' });

    const sessionCalls = fetchMock.mock.calls.filter(([url]) => url === '/api/session');
    expect(sessionCalls).toHaveLength(2);
  });
});
