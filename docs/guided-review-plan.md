# PR Studio — AI Guided Review: Functional & Technical Handoff Plan

> **Purpose:** Complete product, UX, AI-cost optimization, and phased technical blueprint to hand off to a fresh Copilot CLI session for implementation inside `/Users/work/Source/pr-studio`.

---

## 0. Current Project Baseline & Handoff Context

- **Repository:** `/Users/work/Source/pr-studio` (local-only TypeScript monorepo: `packages/contracts`, `apps/server`, `apps/web`)
- **Live Server:** `http://127.0.0.1:4318` (loopback-only Fastify serving built React/Vite UI + REST API). Start/restart via:
  ```bash
  zsh -lc 'cd /Users/work/Source/pr-studio && exec npm start'
  ```
  *(Using `zsh -lc` ensures `~/.zshrc` environment variables such as `AZURE_DEVOPS_EXT_PAT` are loaded.)*
- **Validation Gate (must stay green at every phase):**
  ```bash
  cd /Users/work/Source/pr-studio && npm run build --workspace=@pr-studio/contracts && npm run typecheck && npm run lint && npm test && npm run build
  ```
  - Current baseline: **0 type/lint errors, 57/57 Vitest tests passing across 14 suites**.
- **Persistence:** Local SQLite (`better-sqlite3`, WAL mode) in OS app-data dir (overridable via `PR_STUDIO_DATA_DIR` for isolated testing). Latest applied migration is **`003_cache_usage.ts`** (next migration is **`004_guided_review.ts`**).
- **Security Invariants:**
  - Loopback `Host`/`Origin` enforcement (`apps/server/src/app/security.ts`).
  - All mutating routes (`POST`/`PUT`/`PATCH`/`DELETE`) require `X-PR-Studio-Token` header fetched from `GET /api/session`.
  - All repository code/diffs/PR descriptions/specs sent to any LLM MUST be wrapped inside `<untrusted_pr_data>...</untrusted_pr_data>` with explicit prompt-injection guardrails.
  - **Never auto-publish** comments or reviews to GitHub — all review comments stay local drafts in `draft_comments` / `review_summary_drafts` until explicit confirmation in `PublishReviewModal`.
- **Existing Features Already Working (Preserve & Enhance, Never Break):**
  - `Files` + `FileTreePanel` + `DiffViewer` (split/inline, full/changes, pixel-resizable split, font size 11–20px, numbered short-file filler rows, container-only scrolling, always-visible file toolbar, clean code copy without gutters, line-selection `CodeExplainDrawer` + "Ask in Chat", `In Recap` jump, inline draft composer).
  - `Overview` (`PrOverviewView` + `DiscoveredStackPanel` + `ComplexityCard` + `LinkedSpecsCard`).
  - `Recap` (`RecapPanel` + `DiscoveredStackPanel` + layer-batched map-reduce + background disconnect-safe generation with status polling/cancellation + citation validation + editable revisions).
  - `Chat` (`PrChatPanel` + persistent threads + mid-thread Copilot/Claude switching + compiled `pr_context_packs` + grounded citations).
  - `Stacks` (read-only recursive discovery cached persistently in SQLite until explicit refresh/purge; no stack sidebar; `StackWorkspacePage` for combined stack recap).
  - `AI Usage & Cache` (`/usage` -> `UsageOverviewPage`, `ai_usage_ledger` with per-invocation tracking, failures, cache hits, UTC daily/monthly breakdowns, global single-counted stack costs, and non-destructive per-PR/all cache purge via `POST /api/cache/purge`).

---

## 1. Product Vision & Core UX Philosophy

### Goal
Deliver an **interactive, AI-guided code review experience** that does the routine investigation, explains **functional changes** and **structural/architectural changes**, scores **Safety** and **Quality** honestly, reduces human judgment overhead on routine code, and focuses the reviewer's attention **only where human decisions or risk verification genuinely matter** — while keeping every existing PR Studio feature intact and making each one better.

### Non-Negotiable Principles
1. **Dual-Mode Workspace (`Classic ↔ Guided`):** Guided Review is an interactive mode layered directly over the real `DiffViewer`, `Drafts`, and `Threads` — never a separate static report that forces tab-bouncing. Press `g` or click the tab to flip modes while keeping the exact same file and line open.
2. **Review by Decisions & Change Stops, Not Raw Files:** The primary unit is a **Review Stop** (a cohesive functional or structural change across 1+ files/PRs with ordered code waypoints), not an alphabetical file list.
3. **Honest Triage & Scoring:**
   - **Never fake confidence:** Missing critical context produces `Unknown`, never an optimistic `3/5` or `4/5`.
   - **Never hide critical risk in an average:** No single "94% safe" badge; headline shows attention counts + worst-case risk + coverage gaps.
   - **File type alone never auto-clears:** Config/CI/migration/doc changes can alter runtime behavior and escalate to 🔴.
   - **Separate progress from "File Viewed":** Opening a file does not confirm a stop; clearing a stop records an explicit reviewer outcome.
4. **Zero-Surprise AI Cost:**
   - Opening Guided Review shows a **0-token deterministic briefing** + credit estimate before calling any AI.
   - Browsing stops, stepping waypoints, and resuming sessions cost **0 AI credits**.
   - Reuse existing Recap, Context Pack, Linked Specs, and per-stop cached analyses aggressively.
   - All AI calls go through `runAiOperation` / `trackAiCompletion` so every token, credit, USD cost, cache hit, and failure appears in `/usage`.

---

## 2. Client-Side Interactive & Guiding UX Specification

### Workspace Layout in Guided Mode

```text
+---------------------------------------------------------------------------------------------------+
| Topbar: [Home] [Panel] repo#123 | Files(18) | Overview | Guided (3🔴 2🟡) | Recap | Chat | ...     |
+--------------------------+-----------------------------------------------+------------------------+
| LEFT: [Guided | Files]   | CENTER: Synchronized Guided Diff              | RIGHT: [Guide | Drafts |
|                          | ┌───────────────────────────────────────────┐ |        | Threads]      |
| Mission Bar:             | │ ⚡ Stop 2/7 · Functional · 🛡 2/5 · ✨ 4/5 │ |                        |
| ██████░░░░ 2/5 resolved  | │ Prevent duplicate imports on retry        | | [Intent: Stated ✓]     |
| [Needs You] [All] [Found]| │ Waypoints: [1.Handler]→[●2.Repo]→[3.Test] │ | Before → After (2 lines)
|                          | │ [✓ Clear & Next] [💬 Draft] [⚖️ Decide]   │ | Structural shift chip  |
| 🔴 NEEDS YOU (3)         | └───────────────────────────────────────────┘ |                        |
|  ✓ 1. Auth scope check   | Standard DiffViewer Toolbar (always visible)  | 🛡 Safety 2/5  [Why ▸]  |
|  ▶ 2. Duplicate import   | ───────────────────────────────────────────── | ✨ Quality 4/5 [Why ▸]  |
|  ● 3. Migration lock     | 40  async saveImport(tx, item) {              | Evidence: Strong       |
|                          |     ┌─ ⚡ Inline Callout (toggle: f) ───────┐ |                        |
| 🟡 SPOT-CHECK (2)        |     │ 🔴 Concurrency: check runs outside tx │ | FINDINGS (1 blocking)  |
|  ○ 4. Extract provider   |     │ [Failure scenario] [Draft comment]    │ | • Race on retry        |
|  ○ 5. Retry backoff      |     └───────────────────────────────────────┘ |   [💬 Draft] [🛡️ Accept]|
|                          | 42 +  const exists = await find(item.key);    |   [✕ Reject] [⏭ Defer] |
| 🟢 AI-CLEARED (6) [▸]    | 43 +  if (exists) return;                     |                        |
|  [✓ Approve & mark 9     | 44 +  await insert(item);                     | ⚖️ DECISION NEEDED     |
|     files viewed]        |   (Real DiffViewer: split/inline, full/diff,  | [Option A] [Option B]  |
|                          |    clean copy, line selection, explain drawer)|                        |
| ──────────────────────── |                                               | 🔍 QUICK PROBES        |
| Spend: 1.4 cr · 0 cr nav |                                               | • Failure scenarios    |
|                          |                                               | • Trace callers        |
|                          |                                               | • Audit tests          |
|                          |                                               | • Challenge AI         |
|                          |                                               | [Open in Chat →]       |
+--------------------------+-----------------------------------------------+------------------------+
```

### Interactive Client Journey

1. **Entry & 0-Token Preparation Briefing (`GuidedBriefingView`):**
   - Accessible via the **`Guided`** topbar tab, hotkey `g`, or launch cards in `Overview` and `Recap`.
   - Before any AI call, immediately renders deterministic analysis: file breakdown (`N` mechanical auto-groupable, `M` functional across `K` layers), flagged high-risk surfaces (Auth, DB Migrations, Payments, Concurrency, Public Contracts, CI), reusable Recap/Specs status, and estimated credits.
   - Reviewer picks a 1-click **Depth Preset** (`Quick Triage` / `Standard Guided` [default] / `Deep Safety Audit`), optionally overrides provider/model/effort or credit cap, and clicks **Prepare Guided Review**.
   - Live decoupled progress tracker (`1. Mechanical pre-triage ✓ → 2. Stop grouping & walkthrough… → 3. Dual scoring & verification…`) with **Cancel** support; reviewer can browse `Files` while preparing.
2. **Triaged Left Route Rail (`GuidedRouteRail`):**
   - Left pane offers a crisp 2-way toggle: **`[Guided Route | All Files]`** (never adds a stack sidebar).
   - Top mission bar shows resolved progress (`2/5 attention stops resolved · 6 AI-cleared`) and filter pills (`Needs You`, `All`, `Findings`, `Deferred`).
   - Stops are grouped into:
     - **🔴 Needs You (`needs_attention`):** Safety ≤ 2, suspected defect, critical boundary, ambiguous business rule, or `Unknown` score.
     - **🟡 Spot-Check (`spot_check`):** Safety 3, Quality ≤ 2, notable structural/architecture shift, or partial test evidence.
     - **🟢 AI-Cleared (`ai_cleared`):** Collapsed batch (`Safety ≥ 4`, `Quality ≥ 3`, low/medium impact, strong evidence, plus deterministic mechanical files) with **1-click “Approve batch & mark N files viewed”** (and an Undo toast!).
     - **⚪ Not Assessed (`unassessed`):** Explicitly listed if budget cap or partial failure stopped execution.
3. **Synchronized Code Canvas (`GuidedStopHeader` + Enhanced `DiffViewer`):**
   - Selecting any stop opens its primary file in `DiffViewer`, scrolls smoothly inside the diff container to the spotlighted range, and applies a subtle spotlight highlight.
   - **Waypoint Stepper** (`[1. Handler L18] → [● 2. Repo L42–68] → [3. Test L91]`) lets the reviewer step across files in execution order via click or `Alt+←/→`.
   - **Standard `DiffViewer` toolbar remains 100% visible** below the compact stop ribbon.
   - **Toggleable Inline AI Callouts (Phase 2, hotkey `f`):** Collapsible callout rows rendered inside the diff table directly above flagged hunks (marked `user-select: none` and outside `td[data-code-line]` so code selection & copy stay 100% pure). Includes `[Show scenario]`, `[Draft comment]`, `[Dismiss]`.
4. **Right-Rail Interactive Guide Companion (`GuidedInspectorPanel`):**
   - Shares the right sidebar via 3 tabs: **`[Guide | Drafts (N) | Threads (M)]`** (auto-selects `Guide` on entering Guided Mode).
   - Progressive-disclosure cards:
     1. **Story Card:** Kind badge (`Functional` / `Structural` / `Both`), `Intent` (`Stated` vs `Inferred`), concise `Before → After`, architectural impact notes, linked spec criteria status.
     2. **Dual Score Card:** `Safety 🛡 X/5 | Unknown` + `Quality ✨ X/5 | Unknown` + `Evidence: Strong | Partial | Insufficient`. Expanding either score shows exact criteria checked, cited lines, and explicit gaps (with **"Fetch missing repo file"** action when `Unknown`).
     3. **Actionable Findings (Phase 2):** `Claim → Trigger scenario → Expected vs Actual → Evidence → Suggested fix`, distinguishing `blocking` vs `suggestion` and `introduced` vs `pre-existing`. Actions: `💬 Draft Inline Comment` (pre-fills local `DiffViewer` composer), `🛡️ Accept Known Risk` (with note), `✕ Reject` (with reason), `⏭ Defer`.
     4. **Decision Prompt Card (Phase 2):** Shown only when genuine business ambiguity exists (after AI checks specs/callers). Offers clickable option chips + custom answer → saves as explicit `⚖️ Review Assumption` and unlocks **"Re-check dependent stops"**.
     5. **Interactive Quick-Probes (Phase 3):** One-click chips (`Show failure scenarios`, `Trace callers & impact`, `Audit test quality`, `Challenge AI`) displaying `Cached · 0 cr` or estimated credit cost, plus **`Open in Chat →`** (pre-seeds a Chat thread with this stop).
5. **Keyboard Tour Ergonomics:**
   - `g`: Toggle Guided ↔ Classic mode (same file & line)
   - `]` / `[`: Next / Previous Stop
   - `Shift+]`: Jump to next unresolved 🔴 stop
   - `Alt+→` / `Alt+←`: Next / Previous Waypoint within stop
   - `a`: Clear/Confirm stop & advance (optionally marks fully-covered files `Viewed`)
   - `c`: Open pre-filled inline draft comment on spotlighted lines
   - `f`: Toggle inline AI callouts inside `DiffViewer`
6. **End-of-Tour Wrap-Up & Publish Bridge (`GuidedWrapUpView`, Phase 2):**
   - Honest final scorecard: Confirmed stops · AI-cleared batch · Unresolved blocking findings · Accepted risks · Unassessed/`Unknown` gaps · Local inline drafts created.
   - 1-click **"Build Review Summary Draft"** populates `review_summary_drafts` in `ThreadsAndDraftsPanel` with structured editable Markdown → reviewer clicks existing **Publish Review** button (`PublishReviewModal`).

---

## 3. Existing-Feature Preservation & Enhancement Matrix

| Existing Feature | Stays 100% Intact | Enhanced by Guided Review |
|---|---|---|
| **`Files` & `FileTreePanel`** | Tree/flat list, filter, Viewed checkboxes, draft/thread badges unchanged. | Optional subtle risk dot (🔴/🟡/🟢) per file + “Mark AI-cleared files viewed” shortcut. |
| **`DiffViewer`** | Split/inline, full/changes, font size, pixel resize, short-file filler rows, clean copy, `j`/`k`, inline composer untouched. | Adds Waypoint Spotlight, toggleable non-selectable Inline AI Callouts (Phase 2), and pre-filled inline draft hook. |
| **`Overview` (`PrOverviewView`)** | Metadata, `DiscoveredStackPanel`, `ComplexityCard`, `LinkedSpecsCard`, description, conversation unchanged. | Adds compact **Guided Review status / launch card**. |
| **`Recap` (`RecapPanel`)** | Editable high-level Architecture & Functional report with citations & context budget unchanged. | Shared intelligence (Guided Review reuses Recap; Recap can reuse Guided overview) + `"Walk through in Guided Mode →"` buttons on change-map items. |
| **`Chat` (`PrChatPanel`)** | Persistent threads, provider/model switching, Context Pack, pinned files unchanged. | `"Open in Chat →"` from any stop creates a pre-seeded stop thread; `"Pin to Guided Review"` promotes Chat answers back to findings/drafts (Phase 3). |
| **`CodeExplainDrawer`** | Line-selection Explain & Usage unchanged. | Receives active stop context when in Guided Mode; adds `"Add to stop notes / Flag finding"` (Phase 3). |
| **`Threads & Drafts` + `PublishReviewModal`** | Local SQLite drafts + stale-head guard + explicit publish confirmation unchanged. | Guided findings create real rows in `draft_comments`; End-of-Tour Wrap-Up writes to `review_summary_drafts`. |
| **Discovered Stacks** | Cached discovery in `Overview` & `Recap`, no stack sidebar, explicit refresh only. | `StackWorkspacePage` gains **Guided Stack Review** (Phase 4): topological PR-by-PR introduced-only stops + Cross-PR Integration stage. |
| **`AI Usage & Cache` (`/usage`)** | Monthly/daily UTC ledger, per-PR/stack breakdown, non-destructive purge unchanged. | Tracks `'guided-review'` operations (prep, stage-2 audit, probes, delta re-analysis, cache hits, failures); single-counted stack costs. |

---

## 4. Core Use Cases (Acceptance Baseline)

| ID | Use Case | Required Functional Outcome | Target Phase |
|---|---|---|---|
| **UC-01** | Small/routine PR fast-track | 0-token pre-triage + 1–2 concise stops + collapsed AI-cleared batch; clear PR in < 60s. | Phase 1 |
| **UC-02** | Cross-layer feature walkthrough | Follow requirement via ordered cross-file waypoints inside `DiffViewer` with Before→After + spec coverage. | Phase 1 |
| **UC-03** | Structural refactor review | Structural stops explain responsibility shifts and verify preserved invariants/contracts with separate Safety & Quality scores. | Phase 1 |
| **UC-04** | Bulk-clear low-risk noise | 1-click approve 🟢 AI-Cleared batch (with Undo) and mark fully-covered mechanical/low-risk files `Viewed`. | Phase 1 |
| **UC-05** | Missing context honesty | Missing external caller/contract produces `Unknown` score + explicit reason (never fake `3/5` or `4/5`) and a fetch/inspect action. | Phase 1 / 3 |
| **UC-06** | Pause, reload & resume | Route, active stop, reviewer outcomes, findings, decisions, and drafts persist in SQLite and restore at 0 AI cost. | Phase 1 / 2 |
| **UC-07** | Act on suspected defect/risk | Inspect inline callout + concrete failure scenario → 1-click pre-filled local draft comment, or Accept Risk / Reject / Defer. | Phase 2 |
| **UC-08** | Resolve business ambiguity | Answer targeted decision card → persisted as explicit assumption badge; option to re-check dependent stops. | Phase 2 / 3 |
| **UC-09** | Finish & publish review | End-of-Tour Wrap-Up shows honest coverage & gaps → populates `review_summary_drafts` → explicit `PublishReviewModal`. | Phase 2 |
| **UC-10** | Interactive AI co-investigation | Run Quick-Probes (`Failure scenarios`, `Trace callers`, `Audit tests`, `Challenge AI`) or jump to pre-seeded `Chat` and pin conclusions back. | Phase 3 |
| **UC-11** | Incremental commit re-analysis | Refresh snapshot after new commits → unchanged stops retain scores & confirmations; only touched stops re-score on 1 click. | Phase 3 |
| **UC-12** | Guided Stack Review | Topological PR-by-PR tour skipping inherited noise + final Cross-PR Contract & Integration stage with deduplicated findings and single-counted stack spend. | Phase 4 |

---

## 5. AI Cost, Token & CLI Optimization Architecture

### Empirical Findings From Live PR Studio CLIs & Catalog
1. **Copilot CLI Multiplier Traps (from live `/api/ai/models`):**
   - `claude-opus-5.5` is **`15x`** and `gemini-3.8-flash` is **`14x`** (despite its "Low cost" label). **Hard rule:** Auto-routing MUST filter out any model where `usageMultiplier` > `1x`.
   - High-value **`1x`** Copilot models:
     - *Fast/low:* `claude-haiku-5.5`, `gpt-6.1-terra`, `mai-code-2-flash`, `mai-code-2`, `medius-ab/qwen38_v1/qwen--qwen38-27b`
     - *Balanced/medium:* `claude-sonnet-5.5` (default), `gpt-6.2-sol`, `gpt-6.1-sol`, `gpt-5.3-codex`, `gemini-4-neon`
     - *Reasoning/high (`1x`!):* `gpt-6.2-astra`, `gpt-5.6-sol`
2. **Claude CLI Structural Advantages (from live `claude --help` & catalog):**
   - `--json-schema <schema>` enforces strict structured JSON output (zero parse-retry waste!).
   - `--output-format stream-json` enables progressive UI streaming.
   - **`1M` context window** on `claude-haiku-5-5`, `claude-sonnet-5-5`, `claude-opus-5-5` eliminates unnecessary map-reduce passes on large PRs.
   - `--resume <sessionId> --fork-session` branches follow-up Quick-Probes off a single primed PR context for **warm prompt-cache reads** without inflating conversation history.
3. **Copilot CLI Prompt Hygiene (from live `copilot --help`):**
   - Keep `--no-custom-instructions --disable-builtin-mcps --available-tools ""` to avoid workspace/MCP system-prompt bloat.
   - Consolidate Stage 1 into **1 call** (minimizing per-invocation premium request overhead).
   - Support `--output-format json` (JSONL) and optional `--resume <sessionId>` for warm interactive probes in Phase 3.

### Six Concrete Cost-Saving Mechanisms
1. **0-Token Deterministic Pre-Triage (`pre-triage.ts`):**
   - Classify lockfiles (`package-lock.json`, `yarn.lock`, `pnpm-lock.yaml`, `*.lock`), snapshots (`*.snap`), generated files (`*.g.cs`, `*.generated.*`, `*.d.ts`), pure renames (`additions === 0 && deletions === 0`), and whitespace/import-only diffs locally into a deterministic **Mechanical Auto-Cleared Stop**.
   - Send only a 1-line manifest of mechanical files to the LLM — **never their diff bodies** (cuts 25–50% of input tokens).
   - Pre-pair source files with tests (`foo.ts` ↔ `foo.test.ts`), group by architectural layer, and pre-tag high-risk zones (`HIGH_RISK_PATH_RULES` from `complexity-scorer.ts`).
2. **Recap ↔ Guided Review Shared Intelligence:**
   - When a current-snapshot Recap exists, pass its compact JSON (`functionalIntent`, `architecture`, `changeMap`) + compact diff hunks so Stage 1 skips re-deriving high-level architecture (~35–50% token savings).
3. **Compact Hunk-Only Stage 1 + Lazy File Fetch:**
   - Stage 1 sends compact `[L#]/[R#]` diff hunks only (no full files).
   - Full file contents and caller files are fetched lazily via cached `GitHubGateway.getFileContent` only for 🔴 critical stops (Stage 2) or on explicit user probe (`Trace callers` / `Fetch missing file`).
4. **Two-Stage Tiered Routing (Never Run Frontier Reasoning Over the Whole PR):**
   - **Stage 1 (Plan + Stops + Initial Scores):** 1 consolidated call on a Fast/Balanced `1x` model (`Quick Triage` → Fast `low`; `Standard` / `Deep` → Balanced `medium`). Only uses map-reduce if compact functional hunks exceed provider context budget (with map batches on Fast `low` `1x`).
   - **Stage 2 (Selective Deep Safety Audit — optional / `Deep` preset or user-triggered):** Runs **only** on stops flagged as 🔴 critical (auth, payments, migrations, concurrency, or Safety ≤ 2), sending only those stops' diffs + fetched surrounding lines to a Reasoning `1x` model (`gpt-6.2-astra` or `opus` at `effort: high`).
5. **Prefix-Stable Prompt Ordering & Session Forking:**
   - Structure every prompt strictly as: `[Static Rubric & Schema]` → `[Stable PR Context Block (<untrusted_pr_data>)]` → `[Dynamic Stop / Probe Question LAST]` to maximize provider prompt-cache hits (`cacheReadTokens`).
   - On Claude CLI (Phase 3), prime 1 PR session and fork probes with `--resume <id> --fork-session`.
6. **Per-Stop Caching & Commit-Delta Re-Evaluation:**
   - Cache stop outputs & probes in `PersistentCache` (`cache_entries` namespace `'guided-review'` & `'guided-probe'`) keyed by `(stopFileBlobShas + specHash + decisionHash + provider + model + effort + rubricVersion)`.
   - On new commits, compute affected stops by comparing `blobSha` / `patch` per file: preserve untouched stops + reviewer decisions; re-analyze only changed stops.

### Optimal Model Routing Matrix

| Stage / Task | **Copilot CLI** (`1x` enforced) | **Claude CLI** | Effort |
|---|---|---|---|
| Deterministic mechanical grouping & risk tagging | Local TS (0 tokens) | Local TS (0 tokens) | — |
| `Quick Triage` preset (small/low-risk PR) | `claude-haiku-5.5` *(alt: `gpt-6.1-terra`, `mai-code-2`)* | `haiku` (`claude-haiku-5-5`) | `low` |
| Map batches (giant PR/stack overflow only) | `claude-haiku-5.5` *(alt: `mai-code-2-flash`)* | `haiku` *(rare w/ 1M ctx)* | `low` |
| `Standard Guided` Stage 1 (stops, explanations, dual scores, initial findings) | `claude-sonnet-5.5` *(alt: `gpt-6.2-sol`, `gpt-5.3-codex`)* | `sonnet` (`claude-sonnet-5-5`) | `medium` |
| Selective Stage 2 Deep Safety Audit (🔴 stops only) | `gpt-6.2-astra` *(alt: `gpt-5.6-sol`; **never 15x Opus**)* | `opus` (`claude-opus-5-5`) | `high` |
| Quick-Probes (`Explain`, `Draft comment`, `Audit tests`) | `claude-haiku-5.5` / `claude-sonnet-5.5` | `haiku` / `sonnet` *(forked)* | `low` / `medium` |
| `Challenge AI` / Cross-PR Stack Contract Check | `gpt-6.2-astra` / `claude-sonnet-5.5` | `opus` / `sonnet` | `high` |

---

## 6. Technical Architecture

### 6.1 Shared Contracts (`packages/contracts/`)

1. Update `packages/contracts/src/ai-workspace.ts`:
   - Extend `aiOperationKindSchema` from `z.enum(['recap', 'explain', 'chat'])` to:
     ```ts
     export const aiOperationKindSchema = z.enum(['recap', 'explain', 'chat', 'guided-review']);
     ```
2. Add `packages/contracts/src/guided-review.ts` and re-export from `packages/contracts/src/index.ts`:
   - `guidedReviewDepthSchema = z.enum(['quick', 'standard', 'deep'])`
   - `guidedStopKindSchema = z.enum(['functional', 'structural', 'both', 'mechanical'])`
   - `guidedAttentionTierSchema = z.enum(['needs_attention', 'spot_check', 'ai_cleared', 'unassessed'])`
   - `guidedEvidenceStrengthSchema = z.enum(['strong', 'partial', 'insufficient'])`
   - `guidedImpactLevelSchema = z.enum(['low', 'medium', 'high', 'critical'])`
   - `guidedScoreValueSchema = z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5), z.literal('unknown')])`
   - `guidedScoreDimensionSchema`:
     ```ts
     {
       score: GuidedScoreValue,
       summary: string,
       reasons: string[],
       gaps: string[],
       missingFiles?: string[],
     }
     ```
   - `guidedWaypointSchema`:
     ```ts
     {
       id: string,
       order: number,
       label: string, // e.g. "Handler validation", "Repository upsert", "Retry test"
       role: 'entry' | 'logic' | 'data' | 'contract' | 'ui' | 'test' | 'config' | 'other',
       citation: CodeCitation,
       note: string, // 1-sentence reason to look here
     }
     ```
   - `guidedFindingSchema` *(Phase 2-ready from Day 1, optional array in Phase 1)*:
     ```ts
     {
       id: string,
       severity: 'blocking' | 'suggestion',
       certainty: 'demonstrated' | 'hypothesis',
       origin: 'introduced' | 'pre_existing',
       title: string,
       claim: string,
       triggerScenario: string,
       expectedVsActual: string,
       consequence: string,
       suggestedResolution: string,
       suggestedCommentBody: string,
       citation: CodeCitation,
       status: 'open' | 'drafted' | 'accepted_risk' | 'rejected' | 'deferred',
       reviewerNote?: string | null,
       linkedDraftId?: string | null,
     }
     ```
   - `guidedDecisionPromptSchema` *(Phase 2)*:
     ```ts
     {
       id: string,
       question: string,
       consequences: string,
       options: string[],
       selectedAnswer?: string | null,
       status: 'open' | 'decided' | 'deferred',
       decidedAt?: string | null,
     }
     ```
   - `guidedStopSchema`:
     ```ts
     {
       id: string,
       order: number,
       kind: GuidedStopKind,
       title: string,
       layer: string,
       prNumber: number, // for stack attribution (Phase 4)
       attentionTier: GuidedAttentionTier,
       impact: GuidedImpactLevel,
       evidenceStrength: GuidedEvidenceStrength,
       intentSource: 'stated' | 'inferred' | 'mixed',
       whyItChanged: string,
       beforeBehavior: string,
       afterBehavior: string,
       structuralImpact?: string | null,
       whyAttentionNeeded?: string | null,
       safety: GuidedScoreDimension,
       quality: GuidedScoreDimension,
       waypoints: GuidedWaypoint[],
       coveredFiles: string[], // paths + blobSha fingerprint for commit-delta matching
       coveredFileShas: Record<string, string | null>,
       findings: GuidedFinding[],
       decisionPrompt?: GuidedDecisionPrompt | null,
       reviewStatus: 'pending' | 'confirmed' | 'deferred' | 'batch_cleared',
       reviewerNote?: string | null,
       isStaleSinceCommit?: boolean,
       staleReason?: string | null,
       deepAudited?: boolean,
       probeHistory?: GuidedProbeResult[],
     }
     ```
   - `guidedReviewPreviewSchema` (returned by 0-token preview endpoint):
     ```ts
     {
       scopeKind: 'pr' | 'stack',
       scopeKey: string,
       snapshotIds: string[],
       functionalFileCount: number,
       mechanicalFiles: Array<{ path: string; reason: string }>,
       excludedFiles: Array<{ path: string; reason: string }>,
       highRiskZones: string[],
       hasReusableRecap: boolean,
       linkedSpecsCount: number,
       estimatedInputTokens: number,
       estimatesByDepth: Record<GuidedReviewDepth, { model: string; effort: ReasoningEffort; estimatedCredits: number; willUseMapReduce: boolean }>,
     }
     ```
   - `guidedReviewSessionSchema` (persisted review record):
     ```ts
     {
       id: string,
       scopeKind: 'pr' | 'stack',
       scopeKey: string,
       revisionNumber: number,
       snapshotIds: string[],
       depth: GuidedReviewDepth,
       provider: string,
       model: string,
       executiveSummary: string,
       stops: GuidedStop[],
       excludedFiles: Array<{ path: string; reason: string }>,
       activeStopId: string | null,
       activeWaypointId: string | null,
       isStale: boolean,
       staleStopIds: string[],
       rejectedCitationsCount: number,
       budgetCapCredits?: number | null,
       budgetReached: boolean,
       usage?: AiUsageRecord | null,
       createdAt: string,
       updatedAt: string,
     }
     ```
   - Input schemas: `generateGuidedReviewInputSchema`, `updateGuidedStopStateInputSchema`, `updateGuidedFindingInputSchema`, `answerGuidedDecisionInputSchema`, `runGuidedProbeInputSchema`, `reanalyzeGuidedStopsInputSchema`.

### 6.2 SQLite Persistence (`apps/server/src/persistence/`)

Add **`004_guided_review.ts`** and register it in `apps/server/src/persistence/db.ts`:
```sql
CREATE TABLE IF NOT EXISTS guided_reviews (
  id TEXT PRIMARY KEY,
  scope_kind TEXT NOT NULL,
  scope_key TEXT NOT NULL,
  revision_number INTEGER NOT NULL,
  snapshot_ids_json TEXT NOT NULL,
  depth TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  document_json TEXT NOT NULL,
  state_json TEXT NOT NULL DEFAULT '{}',
  rejected_citations_count INTEGER NOT NULL DEFAULT 0,
  budget_reached INTEGER NOT NULL DEFAULT 0,
  usage_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (scope_kind, scope_key, revision_number)
);

CREATE INDEX IF NOT EXISTS idx_guided_reviews_scope
  ON guided_reviews (scope_kind, scope_key, revision_number DESC);
```
- **Why separate `document_json` and `state_json`:** AI-generated stops/scores live in `document_json`, while reviewer progress (`activeStopId`, per-stop `reviewStatus`, finding dispositions, linked `draftId`s, reviewer decisions, and `probeHistory`) lives in `state_json`. Updating reviewer state is fast, atomic, and never corrupts the AI output.
- **Cache Purge Invariant (`purgeCache` in `review-store.ts`):** Purging caches clears `'guided-review'` / `'guided-probe'` entries in `cache_entries` (allowing fresh AI re-generation), while **preserving** saved `guided_reviews` records and `ai_usage_ledger` history (same non-destructive contract as `recaps`, `drafts`, and `chats`).

### 6.3 Server Modules (`apps/server/src/features/guided-review/`)

- **`pre-triage.ts` (Pure deterministic engine — 0 tokens):**
  - Identifies mechanical/auto-clearable files (`isMechanicalPath`, pure renames, formatting/import-only patches).
  - Pairs source & test files, extracts layer clusters, computes high-risk zones, and builds the deterministic mechanical `GuidedStop` (if mechanical files exist).
  - Computes compact line-numbered hunk payloads (`annotatePatchWithLineNumbers`) and per-depth token/credit estimates.
- **`model-router.ts` (Multiplier-safe tier resolver):**
  - Selects provider/model/effort per depth preset & stage using live `/api/ai/models` metadata, **strictly rejecting `usageMultiplier > 1x`** during automatic selection.
- **`prompts.ts` (Prefix-stable structured prompt builder & Zod parser):**
  - Builds prefix-stable prompts for: Stage 1 (single-pass & map-reduce), Stage 2 (selective deep safety audit on 🔴 stops), Quick-Probes (Phase 3), and Delta Re-Analysis (Phase 3).
  - Validates & sanitizes every waypoint and finding citation using `validateAndSanitizeRecapCitations` (extract shared `validateSingleCitation` helper in `citation-validator.ts` so both Recap and Guided Review share one strict citation validator!).
  - Enforces honest scoring invariants server-side: if `evidenceStrength === 'insufficient'` or `score === 'unknown'`, forces `attentionTier` to at least `'needs_attention'` or `'spot_check'` — **never** `'ai_cleared'`; if `impact === 'critical'` or `safety.score <= 2`, forces `'needs_attention'`.
- **`service.ts` (`GuidedReviewService`):**
  - Background job status map + `AbortController` cancellation + duplicate-run `409` guard (exact same proven pattern as `RecapService`).
  - Wraps all LLM calls in `runAiOperation(store, { scopeKind, scopeKey, operation: 'guided-review', relatedPrKeys })`.
  - Phase 3: computes per-stop staleness when a newer snapshot exists by comparing `coveredFileShas` against current snapshot `blobSha`s, and selectively re-runs only changed stops.
  - Phase 3: adds `claude --json-schema` support & `--resume <id> --fork-session` in `cli-runner.ts` + `transport.ts` behind optional request fields (`jsonSchema`, `sessionId`, `forkSession`) while keeping full backwards compatibility for Recap/Chat/Explain.
- **`routes.ts` (`registerGuidedReviewRoutes`, wired in `app/server.ts`):**
  - **PR scope:**
    - `GET  /api/repos/:owner/:repo/pulls/:number/guided-review/preview?snapshotId=...`
    - `GET  /api/repos/:owner/:repo/pulls/:number/guided-review?snapshotId=...`
    - `GET  /api/repos/:owner/:repo/pulls/:number/guided-review/generation-status`
    - `POST /api/repos/:owner/:repo/pulls/:number/guided-review/generate` *(requires `X-PR-Studio-Token`)*
    - `POST /api/repos/:owner/:repo/pulls/:number/guided-review/cancel` *(requires `X-PR-Studio-Token`)*
  - **Interactive state & actions (all mutating routes require `X-PR-Studio-Token`):**
    - `PATCH /api/guided-reviews/:reviewId/state` *(active stop/waypoint, single stop status, or batch-clear AI-cleared stops)*
    - `PATCH /api/guided-reviews/:reviewId/findings/:findingId` *(Phase 2: draft/accept_risk/reject/defer + note + linkedDraftId)*
    - `POST  /api/guided-reviews/:reviewId/stops/:stopId/decision` *(Phase 2: record business decision)*
    - `POST  /api/guided-reviews/:reviewId/summary-draft` *(Phase 2: build editable markdown summary into `review_summary_drafts`)*
    - `POST  /api/guided-reviews/:reviewId/stops/:stopId/probe` *(Phase 3: run cached Quick-Probe / fetch missing repo file)*
    - `POST  /api/guided-reviews/:reviewId/reanalyze-stale` *(Phase 3: incremental delta re-analysis of changed stops only)*
  - **Stack scope (Phase 4):**
    - `GET  /api/stacks/:stackId/guided-review/preview`
    - `GET  /api/stacks/:stackId/guided-review`
    - `GET  /api/stacks/:stackId/guided-review/generation-status`
    - `POST /api/stacks/:stackId/guided-review/generate`
    - `POST /api/stacks/:stackId/guided-review/cancel`

---

## 7. Phased Implementation Plan & Verification Checklists

### Phase 1 — Interactive Guided Walkthrough MVP (Single PR)
**Deliverables:**
1. Contracts (`ai-workspace.ts`, `guided-review.ts`, `index.ts`) + rebuild `@pr-studio/contracts`.
2. SQLite migration `004_guided_review.ts` + `ReviewStore` guided-review methods + cache-purge test verifying guided reviews & usage survive purge.
3. Shared citation validator helper in `citation-validator.ts`.
4. `apps/server/src/features/guided-review/{pre-triage,model-router,prompts,service,routes}.ts` + wire in `server.ts`.
   - Deterministic mechanical pre-triage & 0-token preview.
   - Multiplier-safe `1x` auto-routing (`Quick`, `Standard`, `Deep` presets — Phase 1 runs Stage 1 + optional Stage 2 hook).
   - Reuse existing Recap/Specs when present; enforce server-side honesty invariants (`Unknown` never auto-cleared; Safety ≤ 2 or critical impact always `needs_attention`).
   - Full `ai_usage_ledger` & `PersistentCache` integration under `operation: 'guided-review'`.
5. Client UI:
   - `apps/web/src/api/client.ts` methods.
   - `GuidedBriefingView.tsx`, `GuidedRouteRail.tsx`, `GuidedStopHeader.tsx`, `GuidedInspectorPanel.tsx`.
   - Surgical wiring in `WorkspacePage.tsx` (`Guided` tab, `g` toggle, `[Guided | Files]` left switcher, `[Guide | Drafts | Threads]` right tabs, stop/waypoint sync with `DiffViewer`), `DiffViewer.tsx` (waypoint spotlight), `FileTreePanel.tsx` (attention dots + batch-viewed), `PrOverviewView.tsx` & `RecapPanel.tsx` (launch/walkthrough buttons).

**Phase 1 Verification:**
- Unit tests: `pre-triage.test.ts` (mechanical exclusion, risk zones, test pairing), `model-router.test.ts` (rejects `14x`/`15x` multipliers), `guided-review.test.ts` (honesty invariants, citation rejection, caching, usage recording, non-destructive purge).
- Server integration tests (`server.test.ts`): preview → generate → status polling → stop state patch → batch clear → reload persistence → `/api/usage` includes `'guided-review'`.
- UI tests (`GuidedReview.test.tsx`): briefing render, stop navigation updates `DiffViewer` target, batch approve + Undo, file toolbar remains visible.
- Live E2E smoke test on an isolated server (`PR_STUDIO_PORT=4328` + temp `PR_STUDIO_DATA_DIR`) against a real PR (e.g. `Medius-Engineering/Expense#1165`) confirming real Copilot/Claude CLI generation, valid citations, 0-credit navigation, and browser verification with 0 console errors.

---

### Phase 2 — Actionable Findings, Inline Diff Callouts, Decisions & Wrap-Up
**Deliverables:**
1. Server: `PATCH /findings/:findingId`, `POST /stops/:stopId/decision`, `POST /summary-draft` (generates honest structured markdown into `review_summary_drafts` covering confirmed stops, blocking findings, accepted risks, open questions, and unassessed gaps).
2. Client:
   - `FindingCard.tsx` + 1-click **Draft Inline Comment** bridge into `DiffViewer`'s inline composer (pre-filled & editable, saves to `draft_comments`, sets finding `status: 'drafted'` & `linkedDraftId`).
   - Toggleable collapsible **Inline AI Callouts** inside `DiffViewer.tsx` (`f` hotkey, non-selectable DOM, zero interference with copy/selection or split-table alignment).
   - `DecisionPromptCard.tsx` (selectable options + custom answer + persisted `⚖️ Assumption` badge).
   - Full keyboard tour shortcuts in `WorkspacePage.tsx` (`]`, `[`, `Shift+]`, `Alt+←/→`, `a`, `c`, `f`, `g`).
   - `GuidedWrapUpView.tsx` + smooth handoff to `ThreadsAndDraftsPanel` → `PublishReviewModal`.

**Phase 2 Verification:**
- Unit & integration tests: finding disposition persistence, draft creation linking, summary-draft generation reflects accepted risks & unassessed gaps honestly, never auto-publishes.
- UI & headless Chrome check: inline callouts render cleanly in both split & inline diff modes without breaking text copy (`window.getSelection()` excludes callouts), keyboard navigation works and ignores focused inputs, file toolbar stays visible.

---

### Phase 3 — Live AI Co-Investigation, CLI Session Optimization & Incremental Commit Deltas
**Deliverables:**
1. CLI & Transport Optimization (`cli-runner.ts`, `transport.ts`):
   - Add optional `jsonSchema` support (`claude --json-schema`) to eliminate JSON parse retries.
   - Add optional `sessionId` + `forkSession` support (`claude --resume <id> --fork-session`) and Copilot prefix-stable session priming for warm prompt-cache reads (`cacheReadTokens`).
   - Implement **Selective Stage-2 Deep Safety Audit** on 🔴 critical stops (fetches full file/caller slices lazily via cached `GitHubGateway.getFileContent` and escalates only those slices to `gpt-6.2-astra` / `opus`).
   - Enforce per-review `budgetCapCredits` (stops gracefully, persists completed stops, marks remaining stops `unassessed` with `budgetReached: true`).
2. Interactive Probes & Chat Synergy:
   - `POST /stops/:stopId/probe` supporting: `failure_scenarios`, `trace_callers`, `audit_tests`, `challenge_ai`, and `fetch_missing_file` (re-scores `Unknown` stop once file is fetched). Cached per `(stop + probe + sha)`.
   - `QuickProbeBar.tsx` with cached/estimated cost badges.
   - Pre-seeded `"Open in Chat →"` thread handoff in `PrChatPanel.tsx` + `"Pin to Guided Review"` on Chat answers + stop-aware `CodeExplainDrawer.tsx`.
3. Incremental Re-Analysis on New Commits:
   - Detect per-stop staleness via `coveredFileShas` diff when PR head SHA changes.
   - `POST /reanalyze-stale` re-evaluates only impacted stops (or stops dependent on a newly recorded reviewer decision), preserving untouched stops & confirmations.

**Phase 3 Verification:**
- Integration tests: mock new PR head SHA modifying 1 of 4 files → verify 3 stops keep `confirmed` status & 0 AI calls while only 1 stop re-runs; verify budget cap stops cleanly and marks remainder `unassessed`; verify probe cache hits record `status: 'cache-hit'` with `0` credits.
- Real CLI telemetry verification: confirm Claude `--json-schema` succeeds on first pass and prompt-cache reads (`cacheReadTokens`) increase on follow-up probes.

---

### Phase 4 — Guided Stack Review & Cross-PR Integration
**Deliverables:**
1. Server: Stack endpoints (`/api/stacks/:stackId/guided-review/*`), reusing `StackService.analyzeStack` (never re-triggering discovery unless user explicitly refreshes).
   - Generates per-PR stops from **introduced files only** (skipping inherited diffs) in topological order.
   - Generates a dedicated final **Cross-PR Integration & Contracts** stop group targeting cross-PR hotspot files (`crossPrHotspotFiles`) and inter-PR contract boundaries, deduplicating findings across member PRs.
   - Records stack usage with `scopeKind: 'stack'` and `relatedPrKeys` (single-counted globally in `/usage`).
2. Client:
   - `Guided Stack Review` tab in `StackWorkspacePage.tsx`.
   - PR-grouped `GuidedRouteRail` + final Integration stage.
   - Cross-PR waypoint jumping into the introducing PR's `DiffViewer` while keeping the Stack Guided Route active and anchoring inline drafts to the exact introducing PR.

**Phase 4 Verification:**
- Integration tests: 3-PR stack skips inherited files in child PR stops, creates Cross-PR Integration stop on shared hotspot file, records stack guided-review spend once globally in `/api/usage` while showing under member PR summaries.
- Real isolated-server test against a discovered multi-PR stack.

---

### Phase 5 — Personalization & Spec Workspace Bridge *(Optional Future)*
- Per-repo review profiles (custom high-risk path patterns, default depth preset, auto-clear preferences).
- Revision-to-revision guided review diff history.
- Direct linking to the planned **AI Tech Spec Authoring Workspace** (evaluating guided stops directly against authored spec tasks).

---

## 8. Shared review knowledge graph (design only)

Start with a local, repository-scoped graph over existing SQLite review records. Nodes represent PR revisions, symbols, workflows, requirements, tests and reviewer decisions. Typed edges such as `changes`, `implements`, `calls`, `covered_by` and `confirmed_by` carry the source PR, immutable revision, exact source locator and evidence status. A newer revision can supersede an edge without erasing its history.

Ingest only reviewed or explicitly accepted facts. Model suggestions stay provisional until a reviewer confirms them; importing old PRs does not turn their descriptions into confirmed behavior. Apply the existing repository scope and remote-context approval rules to retrieval, exclude secrets, and support inspection, correction, and deletion by source. A shared read-only lookup can expose bounded neighbors by workflow or symbol, with provenance attached to every result.

The Functional reviewer would start from the workflow or linked spec, then look up the most recent confirmed expected behavior and regression tests before reading the current diff. The Technical reviewer would query changed symbols and known callers, fall back to a bounded, revision-specific source search, and report unresolved references rather than infer them. Evaluate on historical PRs with known regressions or deliberate breaking changes, tracking evidence accuracy and tokens before adding cross-PR suggestions. No graph storage, ingestion or learning is implemented.

## 9. Guardrails for the Implementing Copilot Session

1. **Always rebuild `@pr-studio/contracts` first** (`npm run build --workspace=@pr-studio/contracts`) before typechecking `server` or `web` after any contract change.
2. **Work incrementally phase-by-phase:** Finish, test, build, and verify **Phase 1 completely** (including isolated server + real browser check) before moving to Phase 2.
3. **Never test against the user's live SQLite DB:** Always spin up an isolated instance with `PR_STUDIO_PORT=4328` and a temp `PR_STUDIO_DATA_DIR`, verify there, then stop the isolated server and restart the live server (`127.0.0.1:4318`) with `zsh -lc 'cd /Users/work/Source/pr-studio && exec npm start'` only after confirming no child AI process is active.
4. **Never drop functional code silently** in prompts; only filter mechanical/translation/binary/secret diff bodies while preserving their manifest entry.
5. **Never hardcode high-multiplier Copilot models** (`claude-opus-5.5` 15x, `gemini-3.8-flash` 14x) in auto-routing defaults.
6. **Keep UI surgical and editor-like:** Reuse PR Studio CSS variables (`tokens.css`, `global.css`, `diff.css`) so both light & dark themes look native, and never regress `DiffViewer` toolbar visibility, short-file filler rows, or clean copy/selection.
