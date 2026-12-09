# PR Studio

A local-only, browser-based GitHub pull request review workspace combining a multi-PR tabbed workflow, AI-guided Story reviews, classic full-file/diff code review, PR chat, and inline stack reporting.

> **Live local server default:** `http://127.0.0.1:4318` (loopback-only, token-authenticated, SQLite-backed).

## Download and Run

### macOS, Linux, or Windows with WSL

1. Install [Node.js 20.19+](https://nodejs.org/) and [GitHub CLI](https://cli.github.com/).
2. Download or clone the repository:

```bash
git clone https://github.com/benkhouds/pr-studio.git
cd pr-studio
```

3. Authenticate GitHub CLI and install/start PR Studio:

```bash
gh auth login
npm install
npm run dev
```

Open <http://127.0.0.1:4318>. For a production build instead, run `npm run build && npm start`.

The app stores its SQLite data outside the repository. PR Studio binds only to `127.0.0.1`; keep GitHub CLI authenticated for PR access.

---

## 1. UI Structure & Information Architecture

```text
+---------------------------------------------------------------------------------------------------+
| Top Multi-PR Tab Bar: [ PR #1276 · Expense × ] [ PR #1280 · Expense × ] [ + Open PR ]   [ Theme ] |
+-------------------+-------------------------------------------------------------------------------+
| Left Nav Rail     | Active View                                                                   |
| (collapsible)     |                                                                               |
|                   |  • Home       → PR Inbox (Presets, Team PRs, Owner search, Save Query,          |
|  [ Home ]         |                 Complexity tier + Est. review time per PR)                    |
|  [ AI Usage ]     |  • AI Usage   → KPIs, provider/model/cost/duration breakdown, Cache purge     |
|  [ Agents ]       |  • Agents     → Specialist Review Agents blueprint studio & overlay preview   |
|  [ Settings ]     |  • Settings   → Editor defaults, default PR tab, AI models & budgets          |
|                   |                                                                               |
|                   |  • PR Tab (/pr/:owner/:repo/:number) — 5 Workspace Tabs:                      |
|                   |    ┌──────────┬───────────────┬──────────────┬──────────┬──────────────────┐  |
|                   |    │ Overview │ Story (Guide) │ Review (Diff)│   Chat   │ Stack (Inline)   │  |
|                   |    └──────────┴───────────────┴──────────────┴──────────┴──────────────────┘  |
+-------------------+-------------------------------------------------------------------------------+
```

### Inside the **Story (Guided Review)** Tab

```text
+-------------------------------+-------------------------------------------------------------------+
| Left Step Rail                | Active Step Workspace                                             |
|                               |                                                                   |
|  Narrative step order         |  [Compact step purpose] [Details / evidence on demand]             |
|   1. Auth guard bypass  [✓]   |  [PR overview collapsed by default]                                |
|   2. Migration lock     [ ]   |                                                                   |
|                               |                                                                   |
|  Risk highlighted per step    |  [fileA.ts + brief explanation] [View file in Review]               |
|   3. API DTO mapping    [ ]   |  [Large diff pane — loads near viewport]                            |
|                               |                                                                   |
|   4. Translations (0 tok)     |  [fileB.ts + brief explanation] [View file in Review]               |
|   [Batch-clear routine]       |  [Large diff pane]                                                  |
|                               |  [Previous step] [Mark reviewed and next]                          |
+-------------------------------+-------------------------------------------------------------------+
```

---

## 2. What’s Done (Implemented & Verified)

### Workspace Shell & Multi-PR Navigation
- **Persistent Multi-PR Top Tab Bar** (`apps/web/src/app/App.tsx`): open multiple PRs concurrently, switch between them without losing your inbox, add PRs quickly via URL/`owner/repo#number`, close tabs, and persist `openPrTabs` (up to 12) in SQLite preferences.
- **Collapsible Left Navigation Rail**: collapses automatically when opening a PR and can be reopened on demand. Top-level navigation to **Home**, **AI Usage**, **Agents**, and **Settings**, plus light/dark/system theme cycling.
- **Full Light & Dark Design System** (`apps/web/src/styles/tokens.css`, `apps/web/src/styles/global.css`): semantic severity/status tokens (`--danger`, `--warning`, `--success`, `.pill-accent`, `.pill-warning`, `.pill-danger`) and responsive layout styling for all v2 views.

### Home PR Inbox (`apps/web/src/features/pull-requests/HomeView.tsx`)
- **Search & Filter Presets**: all presets use the same repository dropdown, defaulting to `Medius-Engineering/Expense`.
- **Query Builder**: combine status, any of up to five authors, a team requested for review, and search text. Inspect the applied GitHub query below the builder.
- **Save Query**: save and restore the complete filter, including the repository, using SQLite preferences (`savedQueries`).
- **Triage Signals on Every Row**: mechanical **Complexity Tier** (`low` / `medium` / `high` / `critical`) and **Estimated Review Time** (`estimatePrSummaryMetrics` in `apps/server/src/features/review/complexity-scorer.ts`).

### 5-Tab PR Workspace (`apps/web/src/app/WorkspacePage.tsx`)
1. **Overview (`PrOverviewView.tsx`)**
   - Complexity score/tier breakdown, estimated review time, diff stats, PR description, tech specs, and linked user stories (`spec-linker.ts`).
2. **Story — Guided Review (`StoryView.tsx`, `GuidedBriefingView.tsx`, `apps/server/src/features/guided-review/`)**
   - **0-token Mechanical Pre-Triage** (`pre-triage.ts`): automatically buckets lockfiles, generated artifacts, snapshots, and localization/translation files (including `Localization-medius/*.ts`) so 0 tokens are wasted on boilerplate.
   - **Narrative Steps**: follows functional and technical review order; attention is highlighted on each step without rearranging it.
   - **Focused Reading Experience**: scroll through ordered file cards for each step, with a brief explanation, large lazily mounted diff, and **View file in Review** handoff. PR overview, evidence, focus points, and questions expand on demand. Finish with **Mark reviewed and next**. Existing stories use their waypoint notes; newly generated stories include per-file descriptions.
   - **Live Reviewers**: draft a Functional or Technical reviewer request for the current step in Chat. Technical review searches bounded, revision-specific source evidence before prompting; the shared knowledge graph is [design only](docs/guided-review-plan.md#8-shared-review-knowledge-graph-design-only).
   - **Interactive Guidance**: inline **Ask extra question** bar (routes step context + pinned files into `Chat`), findings-to-draft conversion, **Batch-clear routine** with one-click Undo, model override with recommended Story model (`model-router.ts`), and staleness detection when the PR head SHA changes.
3. **Review — Classic Code Review (`DiffViewer.tsx`, `FileTreePanel.tsx`, `ThreadsAndDraftsPanel.tsx`, `CodeExplainDrawer.tsx`)**
   - Full-file & changes-focused diffs with Side-by-side / Inline toggles, collapsible unchanged sections, and clean code copy (non-selectable gutters).
   - Inline single-line and Shift+Click multi-line draft comments, general comments, durable SQLite storage, stale-head guards, and **Comment / Approve / Request changes** publishing via `gh` (`PublishReviewModal.tsx`). Approvals do not require a draft; request changes requires an explanation.
   - Previous/next-file controls remain available with the file tree closed. Change navigation mounts off-screen rows before centering them in full-file mode.
   - **Explain Code** drawer for selected diff lines, file **Viewed** toggles, and breadcrumb return buttons back to Story/Stack/Chat.
4. **Chat (`PrChatPanel.tsx`, `apps/server/src/features/chat/`)**
   - One ongoing conversation per PR. Sent messages appear immediately while the reply is pending. The most recently used conversation stays active; **New chat** archives it and starts with a clean context. Older conversations are read-only under **Context**. Model settings (provider, model, effort) apply immediately and preserve history, and short follow-ups can reuse earlier source focus and code context. Each reply shows its recorded AI credits (or USD cost) and model, and the toolbar shows the conversation total.
   - **Context panel**: inspect sources and clickable citations, pin files, manage code attachments, and link a local Git checkout with a matching origin. PR Studio seeds each turn with a bounded search of the PR head when available, including SQL schema evidence on storage questions. With Copilot CLI or Claude CLI, the model can also search code itself using read-only grep/glob/view tools (no shell, no writes, secret-like files denied), which answers questions about related code outside the PR. It searches a **PR Studio checkout of the PR head** (code and config files only, ~280 MB for Expense) under the app data folder: the PR head is fetched into a hidden ref (`refs/pr-studio/pull/N`) and written with a private Git index, so your branches, working tree, index, worktree list and Git config are never modified. Up to two checkouts per repository serve different PRs at once (a third waits); a new PR commit updates the checkout incrementally. Repositories without a linked checkout can opt in to a PR Studio-managed shallow, blobless copy under **Context → Pull request context**. If disk space is short or the PR head cannot be fetched, Chat falls back to PR-head copies of changed files over your checkout, and the Context panel shows which code each reply searched. Remote providers stay limited to the seeded search.
   - **Draft review comments**: on any AI reply, turn the points you agreed on into proposed review comments. Each comment is anchored to a changed line, or kept as a general comment when the line is outside the diff. Edit or untick them, then add them to your pending review drafts. Publishing still goes through **Publish Review** (Comment / Approve / Request changes); Chat never posts to GitHub by itself.
5. **Stack — Inline (`PrStackTab.tsx`, `apps/server/src/features/stacks/`)**
   - Embedded directly inside the PR workspace (no forced navigation to a separate page).
   - Auto-discovers parent/child PR chains, displays stack-level **Complexity Score**, and generates a **Stack Report** (combined cross-PR recap with versioned human edits).
   - Opens sibling PRs either in a **new PR tab inside the workspace** or a **new browser window**.

### Top-Level Utility Pages
- **Settings (`SettingsPage.tsx`)**: default PR tab (`story` / `overview` / `review` / `chat` / `stack`), theme, diff layout, file scope, file list mode, code font size, AI provider (`copilot-cli`, `claude-cli`, `local-analyzer`, `ollama`, `openai-compatible`, `openai`, `anthropic`), recommended models per complexity tier (`low` / `medium` / `high`), max context chars, and credit/USD budget guardrails.
- **AI Usage (`UsageOverviewPage.tsx`, `CacheControls.tsx`)**: redesigned KPI cards (total calls, tokens, credits/cost, cache hits, avg latency), provider/model breakdown bars, recent operations log, and cache inspection/purge controls.
- **Agents Blueprint Studio (`AgentsPage.tsx`)**: starter specialist templates (*Security & Auth Auditor*, *Performance & Query Reviewer*, *API & Breaking-Change Guard*, *Test & Edge-Case Auditor*), custom agent creation form, per-agent recommended model selector, trigger tags, and an interactive preview of toggleable inline agent comment overlays.

### Persistence, Contracts & Quality Baseline
- **Shared Contracts**: `packages/contracts/` (Zod schemas & TypeScript DTOs covering v2 preferences, saved queries, open tabs, PR search, guided review sessions, recaps, stacks, chat, and usage).
- **SQLite Migrations**: initial storage, AI workspace, cache/usage, guided review, compact performance storage, review decisions, and Chat workspace evidence (`001`–`007`).
- **Validation Gate**: `typecheck`, `eslint`, `vitest`, and production builds (`contracts` + `web` + `server`).

---

## 3. What’s Still Not Done (Remaining Work)

### A. Specialist Review Agents — Backend & Live Review Integration *(High Priority)*
- Currently `AgentsPage.tsx` is a **UI blueprint** backed by browser `localStorage` (`pr-studio.agent-templates.v1`).
- **Not yet built:**
  - SQLite migration + CRUD API for specialist agent definitions (moving out of `localStorage`).
  - **PR-context recommendation engine**: automatically score and suggest relevant agents for a PR based on changed file paths, layers, migrations, auth touchpoints, and diff size.
  - **Agent runner & prompt orchestration**: execute selected agents on-demand from `Story` / `Review` using each agent's recommended model (and honoring per-call budget limits).
  - **Toggleable inline comment overlay**: render agent findings directly on diff lines with easy show/hide per agent, one-click **Promote to Draft Comment**, **Dismiss**, and **Ask Follow-up**.

### B. Guided Review Phases 2–4 (see `docs/guided-review-plan.md`)
- **Phase 2 — Inline Callouts & Structured Review Wrap-up:**
  - Toggleable inline finding callout cards inside `DiffViewer` (beyond waypoint highlighting).
  - Per-stop reviewer decision states (Approve / Question / Request Change) feeding a final **Review Wrap-up** summary before publishing via `gh`.
- **Phase 3 — Live Co-Investigation, CLI Session Forking & Incremental Commit Deltas:**
  - In-place step Q&A drawer directly inside `Story` (today "Ask about this step" hands off to the `Chat` tab).
  - Claude `--json-schema` / `--fork-session` reuse and prefix-stable caching to cut repeat-call latency and credits.
  - **Per-stop SHA delta invalidation**: when a new commit is pushed, re-analyze only stops whose files changed instead of regenerating the entire Story.
- **Phase 4 — Guided Stack Review:**
  - A unified multi-PR Story walkthrough across an entire stack (today Stack has a Complexity Score + Stack Report recap, while Story is single-PR).

### C. Polish, Cleanup & Test Coverage
- **In-app Tech Spec / User Story enrichment**: `spec-linker.ts` extracts links/sections from PR descriptions; fetching live work-item details (e.g., ADO `AB#<id>` or GitHub Issues) is not yet wired.
- **Legacy component cleanup**: older pre-v2 components (`GuidedRouteRail.tsx`, `GuidedStopHeader.tsx`, `GuidedInspectorPanel.tsx`, `SettingsModal.tsx`, `StackWorkspacePage.tsx`) remain in the tree for compatibility/reference and can be consolidated or removed once Phase 2+ settles.
- **Browser E2E tests**: currently covered by Vitest unit/component/integration tests and curl smoke checks; no Playwright end-to-end UI test suite yet.

---

## 4. Open Questions & Uncertainties

1. **Agent Execution Trigger & Cost Policy**
   - Should recommended specialist agents run **only when clicked** inside a PR, or offer an opt-in auto-run for `high`/`critical` PRs?
   - Should agent runs share the PR's credit warning threshold (`prCreditWarningThreshold`) or have a dedicated agent budget cap?
2. **Inline Agent Comment UX**
   - When multiple agents comment on the same file/line, should they appear as collapsible inline banners in the diff (toggleable globally + per agent), or start collapsed as gutter badges to avoid visual noise?
   - Should "Apply" turn an agent comment into a **local editable draft** first (safest), or support direct publish?
3. **Story ↔ Review State Coupling**
   - When a reviewer marks a Story step as **Reviewed**, should all chosen files in that step automatically toggle **Viewed** in the `Review` tab, or remain independent?
   - Should reviewers be able to write inline draft comments directly inside the Story tab's embedded `DiffViewer`, or intentionally keep deep commenting inside the `Review` tab via **View in Detail**?
4. **Multi-PR Tab State Preservation**
   - Switching PR tabs currently routes to `/pr/:owner/:repo/:number` and remounts `WorkspacePageInner` (API data is cached by TanStack Query, so switching is fast, but active step index, scroll position, and unsent chat input reset). Should we keep per-tab ephemeral UI state in a client store?
5. **Team PRs & Saved Queries Ergonomics**
   - GitHub's `team-review-requested:<org/team>` search syntax requires exact team slugs and org SSO access. Should we auto-discover the user's GitHub teams via `gh api /user/teams` for a dropdown picker instead of free-text input?
6. **Model Catalog Drift & Defaults**
   - Copilot CLI and Claude CLI model IDs and credit multipliers change over time. How aggressively should Settings auto-migrate deprecated recommended models vs. warning the user?
7. **Local-Only vs. Team-Shareable Configuration**
   - Should Specialist Agent definitions and Saved Queries stay strictly local in SQLite, or also support JSON export/import / repo-level `.pr-studio/agents.json` templates?

---

## 5. Known Bottlenecks & Technical Constraints

| Bottleneck | Why It Happens | Current Mitigation / Next Fix |
|---|---|---|
| **GitHub CLI (`gh`) subprocess latency & rate limits** | Each GitHub read spawns a `gh` process; fetching full file lists for every PR in Home inbox would cause N+1 requests. | Home uses `gh search prs` + `estimatePrSummaryMetrics` heuristics from summary fields, plus SQLite caching (`cached-gateway.ts`). |
| **LLM wall-clock latency on `high`/`critical` PRs** | Large PRs trigger map-reduce batching + Stage 1 synthesis + Stage 2 deep audit; each CLI spawn (`copilot`/`claude`) incurs cold-start overhead. | 0-token mechanical pre-triage drops lockfiles/translations first; live polling shows step progress + Cancel button. Next: CLI session forking & parallel batch workers. |
| **Full Story regeneration on new commits** | Any head SHA change marks the entire Guided Review `isStale = true`. | Next (Phase 3): compute commit diff between old/new SHA and re-analyze only touched stops. |
| **In-memory generation job tracking** | `generationJobs` and `AbortController` maps live in Fastify process memory (`guided-review/service.ts`). | Completed results persist in SQLite, but restarting the server mid-run loses active progress tracking. |
| **Tab switch resets ephemeral UI state** | `WorkspacePage` keys by `${owner}/${repo}#${numParam}` to guarantee clean PR isolation. | TanStack Query caches server responses; lifting active step/file/draft-input per tab key into React context or `sessionStorage` will preserve exact position. |
| **Agent templates live in `localStorage`** | Blueprint UI persists templates client-side only (`pr-studio.agent-templates.v1`). | Server cannot yet read or run them; migrate to SQLite (`005_agents.ts`) before implementing agent execution. |
| **Local-only heuristic complexity scoring** | Inbox complexity/review-time estimates use LOC/file counts without AST/semantic analysis until a PR is opened. | Calibrated thresholds (`low <= 25`, `medium <= 55`, `high <= 80`, `critical > 80`); refined once full snapshot loads in `Overview`. |

---

## 6. Quick Start & Development

### Prerequisites
- **Node.js** `>=20.19.0 <23.0.0`
- **GitHub CLI (`gh`)** installed and authenticated (`gh auth login`)
- Optional for AI features: **GitHub Copilot CLI** (`copilot`), **Claude Code CLI** (`claude`), local **Ollama**, or remote API keys via env vars (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `PR_STUDIO_AI_API_KEY`).

### Commands

```bash
# Install dependencies
npm install

# Development (Fastify API on 127.0.0.1:4318 + Vite UI on 127.0.0.1:5173)
npm run dev

# Production build & single-server start (serves API + UI on http://127.0.0.1:4318)
npm run build
npm start

# Validation gate
npm --workspace @pr-studio/contracts run build && npm run typecheck && npm run lint && npm test
```

### Local Storage & Security
- **Loopback-only**: binds strictly to `127.0.0.1` (`PR_STUDIO_PORT`, default `4318`), enforces loopback `Host`/`Origin`, and requires per-process `X-PR-Studio-Token` on API calls.
- **SQLite database** (stored outside this repo):
  - macOS: `~/Library/Application Support/pr-studio/pr-studio.db`
  - Linux: `~/.local/share/pr-studio/pr-studio.db`
  - Override: `PR_STUDIO_DATA_DIR=/custom/path`
- **Privacy**: remote API keys are read only from environment variables (never stored in SQLite); secret-like files (`.env*`, `*.pem`, `*.key`, credentials) are excluded from AI context automatically.

### Keyboard Shortcuts
- `j` / `k` — Next / previous changed file
- `v` — Toggle **Viewed** on current file
- `Shift+Click` on a line `+` gutter button — Extend inline comment range
- `Cmd/Ctrl+Enter` — Save draft comment

---

## 7. Repository Structure

```text
pr-studio/
├── packages/contracts/   # Shared Zod schemas & TypeScript DTOs
├── apps/server/          # Fastify loopback API, SQLite migrations (001–004), gh adapter,
│                         # Guided Review engine, recaps, stacks, chat, complexity & usage
├── apps/web/             # React + Vite v2 workspace (Multi-PR tabs, Story, Review,
│                         # Overview, Chat, inline Stack, Home, AI Usage, Agents, Settings)
└── docs/                 # Architecture spikes (ADR-001), master plan, Guided Review plan
```

See [docs/plan.md](docs/plan.md), [docs/guided-review-plan.md](docs/guided-review-plan.md), and [docs/adr-001-architecture-spikes.md](docs/adr-001-architecture-spikes.md) for detailed design rationale and phased plans.
