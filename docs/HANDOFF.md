# PR Studio handoff

**As of:** 2026-12-09  
**Repository:** `/Users/work/Source/pr-studio`  
**Live app:** `http://127.0.0.1:4318` (health checked; listener PID was `89267`)

## What the user wants next

The next requested item is **analyze performance problems on large PRs and include a plan**. The user had previously asked to finish items 1–6 first, then ask before starting item 7. Do not start a performance implementation without confirming that they want to proceed. Their more recent PR-chat question has been implemented and deployed.

The user is frustrated by unverified claims. Inspect current source, validate exact behavior, and distinguish implemented and tested behavior from proposals. No GitHub review was published during the work below.

## Recent work delivered

### Chat can search the exact PR head

- For Copilot CLI and Claude CLI, Chat runs read-only search tools (`grep`, `glob`, `view`) in a PR Studio-managed, code-only checkout at the PR head.
- The PR head is fetched into `refs/pr-studio/pull/N` if needed. A private Git index materializes eligible code/config files under PR Studio's data directory; this deliberately avoids `git worktree`, which would change shared Git config (`extensions.worktreeConfig`).
- User branches, working tree, index, config, and registered worktrees are not changed.
- Two checkouts per repository support concurrent PRs; a third request queues. Slots retain PR affinity and incrementally switch when that PR's head changes.
- On checkout failure/low disk, Chat falls back to temporary copies of PR-head files over the local checkout. Context records which view was used.
- If no local checkout is linked, users can opt in to a PR Studio-managed shallow, blobless clone. Changed blobs are prefetched in a batch.
- Real Expense measurement: first code-only checkout was ~282–286 MB and 2.6 s; reuse took 0 s; switching commits took ~0.38 s. A real Haiku question on PR #1278 (0.7955 credits, ~28 s) traced the km/miles validation to the PR-head source. The local Expense checkout's config and status remained unchanged.

Main files:
- `apps/server/src/features/chat/pr-checkouts.ts`, `pr-checkouts.test.ts`
- `apps/server/src/features/chat/managed-clones.ts`
- `apps/server/src/features/chat/pr-head-files.ts`
- `apps/server/src/features/chat/service.ts`, `routes.ts`, `workspace-routes.ts`
- `apps/server/src/integrations/ai/cli-runner.ts`, `transport.ts`
- `packages/contracts/src/system.ts`, `ai-workspace.ts`
- `apps/web/src/features/chat/ChatContextPanel.tsx`, `PrChatPanel.tsx`
- `apps/web/src/api/client.ts`, `apps/web/src/app/App.tsx`

### Chat replies can become review comments

- Every assistant reply offers **Draft review comments**.
- The model proposes concise comments from the selected reply and recent conversation; the user can edit/untick each proposal.
- Inline comments are anchored only to GitHub-reviewable changed lines. Invalid or unavailable anchors fall back to general comments with an explanation.
- **Add to review** creates local draft comments. **Publish review…** opens the existing publish dialog; Chat itself does not post to GitHub.
- The proposal endpoint is `POST /api/repos/:owner/:repo/pulls/:number/chat/threads/:threadId/review-comments`.

Main files:
- `apps/server/src/features/chat/service.ts`, `routes.ts`, `app/server.test.ts`
- `apps/web/src/features/chat/ChatReviewComments.tsx`, `PrChatPanel.tsx`, `PrChatPanel.test.tsx`
- `apps/web/src/app/WorkspacePage.tsx`, `apps/web/src/styles/global.css`
- `packages/contracts/src/ai-workspace.ts`

### Earlier Chat improvements in this working tree

Model settings persist and provider changes select a default model; **New chat** archives the old thread and clears working context; message and conversation credit usage is visible; tool-search narration is filtered so it does not appear as the answer. README documents these changes.

## Validation and deployment

- Latest full run: `npm run typecheck`, `npm run lint`, `npm test` (**23 test files, 101 tests passed**), and `npm run build`.
- Live server on port 4318 returned `{"status":"ok"}`; web bundle matched the build; Expense workspace link remained `/Users/work/Source/PepinoTech`.
- Read-only Chrome smoke test confirmed per-reply code-view context. An isolated DB/browser E2E tested review-comment proposals, saving drafts, and opening the Publish dialog, without publishing.
- Isolated databases and temporary checkouts created for testing were removed.

## Important repository state / next-step cautions

- This repository currently has **no Git commits** (`git log` reports no commits); `git status` shows the project files as untracked. Do not assume a normal branch diff can identify the work. Preserve all files.
- The live listener PID may have changed since this handoff. Re-check `lsof -tiTCP:4318 -sTCP:LISTEN` and `/api/health` before restarting anything; only stop the verified current PID.
- The Expense local checkout is `/Users/work/Source/PepinoTech`, origin `Medius-Engineering/Expense`, local HEAD `dcc98e56a90304d7862d4a25471fe42b710ca443`. PR #1278 head used for verification was `92adfee4ae6c17c6ef1a40770f255b6c64ee308d`.
- No PR was approved, requested changes, or otherwise published.

## Starting the next conversation

Read this file first. Then clarify whether the user authorizes starting item 7. If yes, analyze the large-PR performance path in the current code, reproduce/profile the expensive paths where practical, and present a bounded plan before changing performance-sensitive behavior. Don't mix that work into the Chat feature.
