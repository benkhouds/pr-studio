import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { CodeCitation, RecapRecord } from '@pr-studio/contracts';
import { FALLBACK_CLAUDE_MODELS, FALLBACK_COPILOT_MODELS } from '../../api/useAiModels';
import { ToastProvider } from '../../shared/ui/ToastContext';
import { RecapPanel } from './RecapPanel';

const sampleCitation: CodeCitation = {
  id: 'cit-1',
  owner: 'acme',
  repo: 'app',
  prNumber: 10,
  snapshotId: 'snap-1',
  path: 'src/service.ts',
  side: 'RIGHT',
  startLine: 2,
  endLine: 4,
  label: 'src/service.ts:2-4',
  verified: true,
};

const sampleRecap: RecapRecord = {
  id: 'recap-1',
  scopeKind: 'pr',
  scopeKey: 'acme/app#10',
  revisionNumber: 1,
  snapshotIds: ['snap-1'],
  provider: 'local-analyzer',
  model: 'structural-v1',
  generatedDocument: {
    functionalIntent: {
      summary: 'Updates core computation logic.',
      behavioralChanges: ['Doubles input before adding 1.'],
      uncertainties: [],
    },
    architecture: {
      overview: 'Changes are isolated to the service layer.',
      layers: [
        {
          name: 'Domain / Service',
          summary: 'Core business calculation module.',
          modules: ['src/service.ts'],
        },
      ],
      flowNotes: [],
    },
    changeMap: [
      {
        id: 'cm-1',
        functionalChange: 'Update compute() formula',
        layer: 'Domain / Service',
        explanation: 'Replaces identity return with doubled + 1.',
        citations: [sampleCitation],
      },
    ],
    reviewGuidance: {
      entryPoints: ['src/service.ts'],
      testCoverage: ['Add unit test for compute().'],
      crossLayerInteractions: [],
      risks: [],
    },
  },
  editedDocument: null,
  hasUserEdits: false,
  rejectedCitationsCount: 0,
  isStale: false,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

describe('RecapPanel', () => {
  it('jumps to verified citation and persists user edits cleanly', async () => {
    const onFollowCitation = vi.fn();
    const onSaveEdits = vi.fn().mockResolvedValue({
      ...sampleRecap,
      hasUserEdits: true,
    });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    queryClient.setQueryData(['ai-models'], {
      copilot: FALLBACK_COPILOT_MODELS,
      claude: FALLBACK_CLAUDE_MODELS,
      copilotSource: 'fallback',
      claudeSource: 'fallback',
      fetchedAt: '2026-01-01T00:00:00Z',
    });

    render(
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <RecapPanel
            title="Architecture Recap — PR #10"
            subtitle="Test subtitle"
            preview={undefined}
            recaps={[sampleRecap]}
            isLoading={false}
            onGenerate={vi.fn()}
            onSaveEdits={onSaveEdits}
            onFollowCitation={onFollowCitation}
            onOpenSettings={vi.fn()}
          />
        </ToastProvider>
      </QueryClientProvider>,
    );

    const citationBtn = screen.getByRole('button', { name: /#10 · src\/service\.ts:2-4/i });
    fireEvent.click(citationBtn);
    expect(onFollowCitation).toHaveBeenCalledWith(sampleCitation);

    fireEvent.click(screen.getByRole('button', { name: /Edit Recap/i }));
    const summaryInput = screen.getByDisplayValue('Updates core computation logic.');
    fireEvent.change(summaryInput, { target: { value: 'Verified team summary.' } });

    fireEvent.click(screen.getByRole('button', { name: /Save Edits/i }));
    expect(onSaveEdits).toHaveBeenCalledWith(
      'recap-1',
      expect.objectContaining({
        functionalIntent: expect.objectContaining({
          summary: 'Verified team summary.',
        }),
      }),
    );
  });
});
