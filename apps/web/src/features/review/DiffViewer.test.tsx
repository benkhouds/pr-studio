import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { FileContentPayload, PullRequestFileSummary } from '@pr-studio/contracts';
import { ToastProvider } from '../../shared/ui/ToastContext';
import { DiffViewer } from './DiffViewer';

afterEach(() => {
  cleanup();
});

const baseFile: PullRequestFileSummary = {
  path: 'src/math.ts',
  previousPath: null,
  status: 'modified',
  additions: 1,
  deletions: 1,
  changes: 2,
  blobSha: 'blob-1',
  patch: '@@ -1,4 +1,4 @@\n export function add(a: number, b: number) {\n-  return a - b;\n+  return a + b;\n }\n',
  hasPatch: true,
  isTruncatedPatch: false,
  reviewableLines: {
    left: [1, 2, 3, 4],
    right: [1, 2, 3, 4],
    hunks: [
      {
        index: 0,
        oldStart: 1,
        oldCount: 4,
        newStart: 1,
        newCount: 4,
        header: '@@ -1,4 +1,4 @@',
        leftLines: [1, 2, 3, 4],
        rightLines: [1, 2, 3, 4],
      },
    ],
  },
  viewed: false,
  viewedRevisionMatch: true,
};

const baseContent: FileContentPayload = {
  snapshotId: 'snap-1',
  path: 'src/math.ts',
  previousPath: null,
  status: 'modified',
  baseKind: 'text',
  headKind: 'text',
  baseContent: [
    'export function add(a: number, b: number) {',
    '  return a - b;',
    '}',
    '',
    '// trailing line 5',
    '// trailing line 6',
    '// trailing line 7',
    '// trailing line 8',
    '// trailing line 9',
    '// trailing line 10',
    '// trailing line 11',
  ].join('\n'),
  headContent: [
    'export function add(a: number, b: number) {',
    '  return a + b;',
    '}',
    '',
    '// trailing line 5',
    '// trailing line 6',
    '// trailing line 7',
    '// trailing line 8',
    '// trailing line 9',
    '// trailing line 10',
    '// trailing line 11',
  ].join('\n'),
  baseSize: 180,
  headSize: 180,
  lineEnding: 'LF',
  languageHint: 'typescript',
  patch: baseFile.patch,
  reviewableLines: baseFile.reviewableLines,
  permalinkUrl: 'https://github.com/acme/app/blob/head/src/math.ts',
};

describe('DiffViewer', () => {
  it.each(['split', 'inline'] as const)('does not let the initial %s scroll override a quick next-change click', (mode) => {
    const frames = new Map<number, FrameRequestCallback>();
    let frameId = 0;
    const request = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => {
      frames.set(++frameId, callback);
      return frameId;
    });
    const cancel = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(id => { frames.delete(id); });
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const top = Number(this.dataset.rowIndex ?? 0) * 20;
      return { top, bottom: top + 20, left: 0, right: 100, width: 100, height: 20, x: 0, y: top, toJSON: () => ({}) };
    });
    const height = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(100);
    try {
      const { container } = render(
        <ToastProvider>
          <DiffViewer
            fileSummary={baseFile}
            fileContent={{ ...baseContent, headContent: `${baseContent.headContent}\n// another change` }}
            isLoading={false} error={null} diffViewMode={mode}
            onChangeDiffViewMode={vi.fn()} fileScopeMode="full"
            onChangeFileScopeMode={vi.fn()} onToggleViewed={vi.fn()}
            threads={[]} drafts={[]} activeCitation={null}
            onCreateInlineDraft={vi.fn()} onCreateGeneralDraft={vi.fn()}
            onUpdateDraft={vi.fn()} onDeleteDraft={vi.fn()}
          />
        </ToastProvider>,
      );
      const scroll = container.querySelector<HTMLElement>('.diff-scroll')!;
      Object.defineProperty(scroll, 'scrollTo', {
        value: ({ top }: ScrollToOptions) => { scroll.scrollTop = top ?? 0; },
      });
      fireEvent.click(screen.getByLabelText('Next change'));
      while (frames.size) {
        const pending = [...frames.values()];
        frames.clear();
        for (const callback of pending) callback(0);
      }
      expect(scroll.scrollTop).toBeGreaterThan(100);
    } finally {
      request.mockRestore();
      cancel.mockRestore();
      rect.mockRestore();
      height.mockRestore();
    }
  });

  it('keeps large full-file diffs windowed', () => {
    const lines = Array.from({ length: 900 }, (_, index) => `const value${index} = ${index};`);
    const changed = [...lines];
    changed[899] = 'const value899 = 900;';
    const content = {
      ...baseContent,
      baseContent: lines.join('\n'),
      headContent: changed.join('\n'),
    };
    const { container } = render(
      <ToastProvider>
        <DiffViewer
          fileSummary={baseFile}
          fileContent={content}
          isLoading={false}
          error={null}
          diffViewMode="split"
          onChangeDiffViewMode={vi.fn()}
          fileScopeMode="full"
          onChangeFileScopeMode={vi.fn()}
          onToggleViewed={vi.fn()}
          threads={[]}
          drafts={[]}
          onCreateInlineDraft={vi.fn()}
          onCreateGeneralDraft={vi.fn()}
          onUpdateDraft={vi.fn()}
          onDeleteDraft={vi.fn()}
          activeCitation={null}
        />
      </ToastProvider>,
    );
    expect(container.querySelectorAll('.diff-code').length).toBeLessThan(400);
  });

  it.each(['split', 'inline'] as const)('adds inert numbered filler rows in %s mode only when the file is short', (mode) => {
    let viewportHeight = 200;
    const clientHeight = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('diff-scroll') ? viewportHeight : 0;
    });
    const offsetHeight = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.tagName === 'TBODY' && !this.hasAttribute('aria-hidden') ? 100 : 0;
    });
    try {
      const { container } = render(
        <ToastProvider>
          <DiffViewer
            fileSummary={{ ...baseFile, status: 'added' }}
            fileContent={baseContent}
            isLoading={false}
            error={null}
            diffViewMode={mode}
            onChangeDiffViewMode={vi.fn()}
            fileScopeMode="changes"
            onChangeFileScopeMode={vi.fn()}
            onToggleViewed={vi.fn()}
            threads={[]}
            drafts={[]}
            onCreateInlineDraft={vi.fn()}
            onCreateGeneralDraft={vi.fn()}
            onUpdateDraft={vi.fn()}
            onDeleteDraft={vi.fn()}
            activeCitation={null}
          />
        </ToastProvider>,
      );
      const filler = container.querySelectorAll('.diff-padding-row');
      expect(filler).toHaveLength(5);
      expect(filler[0]).toHaveTextContent('12');
      expect(filler[0]?.querySelector('[data-code-line], button')).toBeNull();
      expect(filler[0]?.closest('tbody')).toHaveAttribute('aria-hidden', 'true');
      expect(filler[0]?.querySelector(mode === 'split' ? '.diff-cell-added' : '.diff-code')).not.toBeNull();

      viewportHeight = 80;
      fireEvent(window, new Event('resize'));
      expect(container.querySelectorAll('.diff-padding-row')).toHaveLength(0);
    } finally {
      clientHeight.mockRestore();
      offsetHeight.mockRestore();
    }
  });

  it('supports drafting an inline comment on a deleted LEFT line in split mode', async () => {
    const onCreateInlineDraft = vi.fn().mockResolvedValue(undefined);

    render(
      <ToastProvider>
        <DiffViewer
          fileSummary={baseFile}
          fileContent={baseContent}
          isLoading={false}
          error={null}
          diffViewMode="split"
          onChangeDiffViewMode={vi.fn()}
          fileScopeMode="full"
          onChangeFileScopeMode={vi.fn()}
          onToggleViewed={vi.fn()}
          threads={[]}
          drafts={[]}
          onCreateInlineDraft={onCreateInlineDraft}
          onCreateGeneralDraft={vi.fn()}
          onUpdateDraft={vi.fn()}
          onDeleteDraft={vi.fn()}
          activeCitation={null}
        />
      </ToastProvider>,
    );

    const leftCommentBtn = screen.getByLabelText('Comment on left line 2');
    fireEvent.click(leftCommentBtn);

    const textarea = screen.getByPlaceholderText(/Write your review comment/i);
    fireEvent.change(textarea, { target: { value: 'Good catch fixing subtraction bug!' } });

    const submitBtn = screen.getByRole('button', { name: /Add draft comment/i });
    fireEvent.click(submitBtn);

    expect(onCreateInlineDraft).toHaveBeenCalledWith(
      expect.objectContaining({
        path: 'src/math.ts',
        side: 'LEFT',
        startLine: 2,
        endLine: 2,
        body: 'Good catch fixing subtraction bug!',
      }),
    );
  });

  it('shows citation banner with Back to Recap button when navigating from a recap', () => {
    const onBackToRecap = vi.fn();

    render(
      <ToastProvider>
        <DiffViewer
          fileSummary={baseFile}
          fileContent={baseContent}
          isLoading={false}
          error={null}
          diffViewMode="inline"
          onChangeDiffViewMode={vi.fn()}
          fileScopeMode="changes"
          onChangeFileScopeMode={vi.fn()}
          onToggleViewed={vi.fn()}
          threads={[]}
          drafts={[]}
          onCreateInlineDraft={vi.fn()}
          onCreateGeneralDraft={vi.fn()}
          onUpdateDraft={vi.fn()}
          onDeleteDraft={vi.fn()}
          activeCitation={{
            citation: {
              id: 'cit-1',
              owner: 'acme',
              repo: 'app',
              prNumber: 10,
              snapshotId: 'snap-1',
              path: 'src/math.ts',
              side: 'RIGHT',
              startLine: 2,
              endLine: 2,
              verified: true,
              label: 'src/math.ts:2',
            },
            returnLabel: 'Back to PR Recap',
          }}
          onBackToRecap={onBackToRecap}
        />
      </ToastProvider>,
    );

    expect(screen.getByText(/Recap citation:/i)).toBeInTheDocument();
    const backBtn = screen.getByRole('button', { name: /Back to PR Recap/i });
    fireEvent.click(backBtn);
    expect(onBackToRecap).toHaveBeenCalledTimes(1);
  });

  it('auto-scrolls to the first changed line in Full file mode and renders a resizable split handle', () => {
    const scrollToMock = vi.fn();
    const origScrollTo = HTMLElement.prototype.scrollTo;
    const origRaf = window.requestAnimationFrame;
    HTMLElement.prototype.scrollTo = scrollToMock;
    window.requestAnimationFrame = (cb) => {
      cb(0);
      return 1;
    };

    try {
      render(
        <ToastProvider>
          <DiffViewer
            fileSummary={baseFile}
            fileContent={baseContent}
            isLoading={false}
            error={null}
            diffViewMode="split"
            onChangeDiffViewMode={vi.fn()}
            fileScopeMode="full"
            onChangeFileScopeMode={vi.fn()}
            onToggleViewed={vi.fn()}
            threads={[]}
            drafts={[]}
            onCreateInlineDraft={vi.fn()}
            onCreateGeneralDraft={vi.fn()}
            onUpdateDraft={vi.fn()}
            onDeleteDraft={vi.fn()}
            activeCitation={null}
          />
        </ToastProvider>,
      );

      expect(scrollToMock).toHaveBeenCalled();
      const splitHandles = screen.getAllByRole('separator', { name: /Resize split diff panes/i });
      expect(splitHandles.length).toBeGreaterThan(0);
    } finally {
      HTMLElement.prototype.scrollTo = origScrollTo;
      window.requestAnimationFrame = origRaf;
    }
  });

  it('explains selected lines and jumps to clickable usage references', async () => {
    const onExplainSelection = vi.fn().mockResolvedValue({
      path: 'src/math.ts',
      side: 'RIGHT',
      startLine: 2,
      endLine: 2,
      provider: 'local-analyzer',
      model: 'structural-v1',
      summary: 'Returns the sum of a and b.',
      detailedExplanation: ['Replaces subtraction with addition.'],
      keySymbols: [{ name: 'add', role: 'Exported helper function' }],
      usageSummary: 'Found 1 reference across PR files.',
      usages: [
        {
          path: 'src/calc.ts',
          side: 'RIGHT',
          line: 14,
          symbol: 'add',
          kind: 'call',
          preview: 'const total = add(x, y);',
          inCurrentFile: false,
        },
      ],
      potentialGotchas: [],
    });
    const onJumpToUsage = vi.fn();

    render(
      <ToastProvider>
        <DiffViewer
          fileSummary={baseFile}
          fileContent={baseContent}
          isLoading={false}
          error={null}
          diffViewMode="split"
          onChangeDiffViewMode={vi.fn()}
          fileScopeMode="full"
          onChangeFileScopeMode={vi.fn()}
          onToggleViewed={vi.fn()}
          threads={[]}
          drafts={[]}
          onCreateInlineDraft={vi.fn()}
          onCreateGeneralDraft={vi.fn()}
          onUpdateDraft={vi.fn()}
          onDeleteDraft={vi.fn()}
          activeCitation={null}
          onExplainSelection={onExplainSelection}
          onJumpToUsage={onJumpToUsage}
        />
      </ToastProvider>,
    );

    fireEvent.click(screen.getByLabelText('Comment on right line 2'));
    fireEvent.click(screen.getByRole('button', { name: /Explain lines/i }));

    expect(await screen.findByText(/Returns the sum of a and b\./i)).toBeInTheDocument();
    expect(onExplainSelection).toHaveBeenCalledWith(
      expect.objectContaining({
        path: 'src/math.ts',
        side: 'RIGHT',
        startLine: 2,
        endLine: 2,
      }),
    );

    const usageBtn = screen.getByRole('button', { name: /src\/calc\.ts:L14/i });
    fireEvent.click(usageBtn);
    expect(onJumpToUsage).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'src/calc.ts', line: 14 }),
    );
  });

  it('adjusts code font size, resizes split diff panes in exact px, and jumps to Recap', () => {
    const onChangeCodeFontSize = vi.fn();
    const onJumpToRecapForFile = vi.fn();
    window.localStorage.removeItem('pr-studio.split-left-pct');

    const { container } = render(
      <ToastProvider>
        <DiffViewer
          fileSummary={baseFile}
          fileContent={baseContent}
          isLoading={false}
          error={null}
          diffViewMode="split"
          onChangeDiffViewMode={vi.fn()}
          fileScopeMode="full"
          onChangeFileScopeMode={vi.fn()}
          onToggleViewed={vi.fn()}
          threads={[]}
          drafts={[]}
          onCreateInlineDraft={vi.fn()}
          onCreateGeneralDraft={vi.fn()}
          onUpdateDraft={vi.fn()}
          onDeleteDraft={vi.fn()}
          activeCitation={null}
          codeFontSize={13}
          onChangeCodeFontSize={onChangeCodeFontSize}
          recapMatchCount={2}
          onJumpToRecapForFile={onJumpToRecapForFile}
        />
      </ToastProvider>,
    );

    // Code font size controls + CSS variable
    const scrollEl = container.querySelector('.diff-scroll') as HTMLElement;
    expect(scrollEl.style.getPropertyValue('--diff-font-size')).toBe('13px');
    fireEvent.click(screen.getByTitle(/Increase code font size/i));
    expect(onChangeCodeFontSize).toHaveBeenCalledWith(14);
    fireEvent.click(screen.getByTitle(/Decrease code font size/i));
    expect(onChangeCodeFontSize).toHaveBeenCalledWith(12);

    // In Recap (N) navigation link
    const inRecapBtn = screen.getByRole('button', { name: /In Recap \(2\)/i });
    fireEvent.click(inRecapBtn);
    expect(onJumpToRecapForFile).toHaveBeenCalledWith('src/math.ts');

    // Split-view exact integer px <col> widths + drag resize + double-click reset
    scrollEl.getBoundingClientRect = () =>
      ({
        left: 0,
        right: 1188,
        width: 1188,
        top: 0,
        bottom: 600,
        height: 600,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect;

    const handle = screen.getAllByRole('separator', { name: /Resize split diff panes/i })[0]!;
    fireEvent.pointerDown(handle, { clientX: 594, pointerId: 1 });
    fireEvent.mouseMove(window, { clientX: 794 });
    fireEvent.mouseUp(window);

    const splitTable = container.querySelector('table.diff-table[data-split-left-pct]') as HTMLElement;
    expect(splitTable).not.toBeNull();
    const cols = splitTable.querySelectorAll('col');
    expect(cols.length).toBe(9);
    const leftWidth = Number.parseInt((cols[3] as HTMLElement).style.width, 10);
    const rightWidth = Number.parseInt((cols[8] as HTMLElement).style.width, 10);
    expect(leftWidth).toBeGreaterThan(rightWidth);

    // Double-click resets back to 50/50
    fireEvent.doubleClick(handle);
    const resetLeft = Number.parseInt((cols[3] as HTMLElement).style.width, 10);
    const resetRight = Number.parseInt((cols[8] as HTMLElement).style.width, 10);
    expect(Math.abs(resetLeft - resetRight)).toBeLessThanOrEqual(1);
  });

  it('keeps large full-file diffs virtualized even with threads, drafts, and an active composer', () => {
    const lines = Array.from({ length: 900 }, (_, index) => `const value${index} = ${index};`);
    const changed = [...lines];
    changed[1] = 'const value1 = 999;';
    const content = {
      ...baseContent,
      baseContent: lines.join('\n'),
      headContent: changed.join('\n'),
    };
    const clientHeightSpy = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('diff-scroll') ? 600 : 0;
    });
    const clientWidthSpy = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('diff-scroll') ? 1000 : 0;
    });
    try {
      const { container } = render(
        <ToastProvider>
          <DiffViewer
            fileSummary={baseFile}
            fileContent={content}
            isLoading={false}
            error={null}
            diffViewMode="split"
            onChangeDiffViewMode={vi.fn()}
            fileScopeMode="full"
            onChangeFileScopeMode={vi.fn()}
            onToggleViewed={vi.fn()}
            threads={[
              {
                id: 't-1',
                path: 'src/math.ts',
                side: 'RIGHT',
                startSide: null,
                line: 2,
                originalLine: 2,
                startLine: null,
                isResolved: false,
                isOutdated: false,
                comments: [
                  {
                    id: 'c-1',
                    databaseId: 101,
                    author: 'alice',
                    body: 'Check this line',
                    url: 'https://github.com/acme/app/pull/1#discussion_r101',
                    createdAt: '2026-04-01T00:00:00Z',
                    updatedAt: '2026-04-01T00:00:00Z',
                  },
                ],
              },
            ]}
            drafts={[
              {
                id: 'd-1',
                owner: 'acme',
                repo: 'app',
                prNumber: 1,
                snapshotId: 'snap-1',
                headSha: 'head',
                kind: 'inline',
                path: 'src/math.ts',
                side: 'RIGHT',
                startLine: 2,
                endLine: 2,
                anchorContext: 'const value1 = 999;',
                body: 'Local draft note',
                createdAt: '2026-04-01T00:00:00Z',
                updatedAt: '2026-04-01T00:00:00Z',
              },
            ]}
            onCreateInlineDraft={vi.fn()}
            onCreateGeneralDraft={vi.fn()}
            onUpdateDraft={vi.fn()}
            onDeleteDraft={vi.fn()}
            activeCitation={null}
          />
        </ToastProvider>,
      );

      // Still windowed despite existing threads & drafts, and actually renders visible rows
      const renderedCells = container.querySelectorAll('.diff-code').length;
      expect(renderedCells).toBeGreaterThan(0);
      expect(renderedCells).toBeLessThan(400);
      expect(screen.getByText('Check this line')).toBeInTheDocument();
      expect(screen.getByText('Local draft note')).toBeInTheDocument();

      // Opening the inline composer also keeps virtualization active
      fireEvent.click(screen.getByLabelText('Comment on right line 2'));
      expect(screen.getByPlaceholderText(/Write your review comment/i)).toBeInTheDocument();
      expect(container.querySelectorAll('.diff-code').length).toBeLessThan(400);
    } finally {
      clientHeightSpy.mockRestore();
      clientWidthSpy.mockRestore();
    }
  });

  it('falls back to patch-only diff instead of blocking when full file content is oversized', () => {
    const oversizedContent: FileContentPayload = {
      ...baseContent,
      baseKind: 'oversized',
      headKind: 'oversized',
      baseContent: null,
      headContent: null,
      baseNote: 'Blob too large',
      headNote: 'Blob too large',
    };

    render(
      <ToastProvider>
        <DiffViewer
          fileSummary={baseFile}
          fileContent={oversizedContent}
          isLoading={false}
          error={null}
          diffViewMode="split"
          onChangeDiffViewMode={vi.fn()}
          fileScopeMode="changes"
          onChangeFileScopeMode={vi.fn()}
          onToggleViewed={vi.fn()}
          threads={[]}
          drafts={[]}
          onCreateInlineDraft={vi.fn()}
          onCreateGeneralDraft={vi.fn()}
          onUpdateDraft={vi.fn()}
          onDeleteDraft={vi.fn()}
          activeCitation={null}
        />
      </ToastProvider>,
    );

    expect(screen.getByText(/Showing unified patch hunks only/i)).toBeInTheDocument();
    expect(screen.queryByText(/File exceeds safe rendering limit/i)).not.toBeInTheDocument();
    expect(screen.getByLabelText('Comment on right line 2')).toBeInTheDocument();
  });
});
