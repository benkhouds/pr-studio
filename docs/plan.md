# PR Studio implementation plan

## 1. Product and scope

Build a focused local workspace for understanding and reviewing GitHub PRs.
The interface should feel like an editor, not a dashboard: restrained chrome,
readable typography, resizable panels, and useful keyboard navigation. Use
GitLab as a visual reference and Azure DevOps as a reference for moving through
files, threads, and review submission; do not copy either product wholesale.

### First release

- Open a GitHub PR by URL or select one from a repository's PR list.
- Read the description, file changes, existing conversations, and review state.
- Review full files at the PR's revisions, not just truncated patch snippets.
- Switch between inline and side-by-side red/green diffs.
- Add inline draft comments, edit them locally, and publish one review through
  `gh`, including an optional overall comment.
- Generate, edit, and navigate a cited architecture/functional recap for one PR
  or a user-confirmed ordered stack of PRs.
- Persist drafts, viewed files, panel layout, theme, and recap edits locally.

### Not in the first release

Hosting, multi-user accounts, Azure DevOps/GitLab repository integration,
automatic code edits, checkout management, merges, and general-purpose AI chat.
GitLab/Azure DevOps are UX references, not initial backend integrations.
Approval/request-changes review events can follow the initial COMMENT review
workflow; publishing comments is the required first-release behavior.

## 2. Primary review experience

### Workspace layout

```text
+-----------------------------------------------------------------------+
| PR selector / stack breadcrumb | title + status | refresh | theme      |
+------------------+-----------------------------------+----------------+
| Changed files    | Review / Recap                    | Threads        |
| Filter + counts  |                                   | Current file   |
| Tree or flat list| File toolbar: inline / split       | Draft comments |
| Viewed markers   | Full file, diff, and line actions  | Review summary |
| Stack PR list    |                                   | Publish review |
+------------------+-----------------------------------+----------------+
```

- A recap opens in the main area; following a citation opens the relevant file,
  selects the PR, and highlights the referenced lines. Back returns to the
  previous recap location.
- Thread and recap panels can collapse. Preserve the active file, scroll
  position, selection, and view mode when switching panels.
- Use semantic light/dark theme tokens, system-theme default, and a persisted
  explicit override. Red/green changes also need markers and accessible contrast.
- Copy selected code without line numbers, diff prefixes, or UI text. Provide
  explicit copy actions for file paths, permalinks, and code snippets.
- Support keyboard file navigation, next/previous change, and comment creation.
  Keep focus visible and expose accessible labels for icon actions.
- Make initial desktop use excellent; narrower windows collapse secondary panels.

### Review flow

1. Select a PR and load an immutable review snapshot plus conversations.
2. Read its recap or start with the changed-file tree.
3. Inspect changes with surrounding or complete file context; add comments on
   supported diff lines and mark files viewed.
4. Open the draft tray to inspect all comments, locations, and the overall review.
5. Explicitly confirm publication. Recheck the PR head and validate all anchors.
6. Publish through `gh`, reconcile the response, and display the resulting review.

Drafting must never publish automatically. Refreshing, closing the browser, or
an API failure must not discard local drafts.

## 3. Technical choices

| Area | Initial choice | Reason |
| --- | --- | --- |
| Language | TypeScript with strict checking | One language and explicit boundaries |
| UI | React + Vite | Small, familiar local web application |
| Routing/data | React Router + TanStack Query | Navigation and server-state caching |
| Components | Accessible primitives, CSS variables | Consistent interaction and themes |
| Code review surface | Monaco read-only diff editor | Full models, inline/split views, selection |
| Local API | Fastify + runtime schemas | Validated requests and a clear process boundary |
| Persistence | SQLite + migrations | Durable local state without an external service |
| GitHub adapter | `gh` subprocess using `gh api` | Reuse existing GitHub authentication |
| AI recap | Provider interface, local provider first | Configurable without coupling review to AI |
| Checks | ESLint, formatter, Vitest, Playwright | Focused static, unit, integration, and UX checks |

Use npm workspaces initially. Pin the supported Node LTS and dependency versions
when scaffolding; keep one lockfile and one root development command.

The backend serves the built frontend for normal use; Vite proxies local API
requests during development. A production frontend build is still local use,
not deployment. Store SQLite and caches in the user's application-data directory,
outside the repository; document the exact path when implemented.

Before committing to the editor integration, complete a short spike for inline
thread rendering, accessible comment controls, selection copying, editor workers,
and large-file performance. Prefer a React thread panel anchored to the active
line if editor widgets introduce unnecessary complexity.

## 4. Code structure and boundaries

Start with a modular monolith, not microservices or a generic plugin framework.
Group code by user capability and keep integration details behind small ports.

```text
pr-studio/
  apps/
    web/
      src/
        app/                 # Routing, providers, shell, theme
        features/
          pull-requests/     # Selection and PR metadata
          review/            # Files, editor, navigation, viewed state
          comments/          # Threads, local drafts, publish confirmation
          recaps/            # Editable recap and source navigation
          stacks/            # Ordered PR selection and comparison
        shared/ui/           # Genuinely reusable visual primitives
    server/
      src/
        app/                 # Composition root, configuration, lifecycle
        features/
          pull-requests/
          review/
          comments/
          recaps/
          stacks/
        integrations/
          github/            # gh execution, API translation, pagination
          ai/                # Provider adapters and context controls
        persistence/         # SQLite connection, repositories, migrations
  packages/
    contracts/               # API schemas, DTOs, shared identifiers
  tests/
    fixtures/                # Sanitized PR, diff, thread, and AI examples
    e2e/                     # Browser workflows against a stubbed boundary
  docs/
    plan.md
  README.md
```

These are planned directories, not empty scaffolding to generate up front.
Within server features, separate routes, use cases, and pure domain logic only
when needed. Small features need not have several near-empty layers.

### Dependency rules

- UI components call feature hooks/API clients, never `gh` or SQLite.
- Routes validate input and invoke use cases; they contain no review logic.
- Use cases depend on small ports such as `GitHubGateway`, `ReviewStore`,
  `SourceReader`, and `RecapProvider`, not concrete SDK/database implementations.
- Integrations translate provider payloads into internal types at the boundary.
- Shared contracts describe transport, not database rows or GitHub responses.
- Compose concrete dependencies once in the server entry point.
- Extract a shared helper only when there are real consumers. No catch-all
  `utils` module, generic base repository, event bus, or speculative abstraction.

## 5. GitHub access and revision correctness

### Local process boundary

Check `gh` availability and authentication on startup. Show actionable setup
errors without capturing or displaying tokens. Invoke `gh` using argument arrays
and JSON through stdin, never an interpolated shell command. The browser never
receives credentials.

Use `gh api` for paginated metadata, contents, conversations, and review creation.
Keep REST/GraphQL choices inside the adapter. Handle rate limits and permission
errors explicitly. Begin with github.com; unsupported hosts must fail clearly
rather than accidentally reading from the wrong account.

### Snapshot and full-file diff

- Identify each snapshot by repository, PR number, comparison base SHA, and head
  SHA. Resolve GitHub's PR comparison/merge-base semantics; do not compare a
  moving base-branch tip directly against the PR head.
- Load complete base/head file contents at those SHAs, retaining the provider's
  original path, current path, status, and diff-line mapping.
- Render actual full-file models with unchanged sections expandable/collapsible.
  Do not reconstruct full contents from GitHub's potentially truncated patch.
- Preserve alignment between displayed changes and GitHub's reviewable lines.
  Verify server-returned diff metadata against the local full-file comparison.
- Handle added, deleted, renamed, and empty files, CRLF, missing final newlines,
  and Unicode. Treat binary assets, submodules, LFS pointers, inaccessible
  content, and oversized files explicitly rather than showing an empty diff.
- Load file contents lazily and use a bounded cache. Provide clear states and
  an intentional size limit for files that cannot be safely rendered.

The user can read/copy any displayed line, but GitHub does not accept inline
comments at every arbitrary unchanged line. Enable inline publishing only for
valid review anchors; offer a general comment with a source permalink elsewhere.

### Draft comments and publication

Store anchors with snapshot/head SHA, path, old/new side, line range, and nearby
context. Use GitHub's current `line`/`side` and range fields instead of deprecated
patch positions. A deleted-line comment refers to the old side.

Publication creates a batch PR review using `gh api`, explicitly tied to the
reviewed head SHA. Refresh first; if the head changed, keep drafts and require
review/re-anchoring. Never silently relocate a comment to a different line.
Existing conversations remain associated with their original revisions and may
be marked outdated.

Record a local publish attempt before sending it. Disable duplicate submissions.
A timeout is an uncertain outcome, not proof of failure: reconcile recent remote
reviews/comments before allowing a retry. GitHub does not supply a general
idempotency guarantee here. Keep drafts until confirmed published; if the outcome
remains ambiguous, show that status and require explicit resolution.

Display existing PR conversations and their outdated/resolved states; supporting
thread replies and resolution actions can be a later enhancement.

## 6. PR and stacked-PR recap

### Output model

Each editable recap should contain:

1. Functional intent: what behavior changes and why, with uncertainty identified.
2. Architecture: affected modules/layers and how data or control moves between them.
3. A change map: functional change -> affected layer -> exact source citations.
4. Review guidance: key entry points, cross-layer interactions, tests, and risks.
5. For stacks: each PR's contribution, dependency order, and combined behavior.

Citations are structured references containing repository, PR, snapshot, path,
side, and line range, not just Markdown URLs. Selecting one must enter review
mode at the correct revision, including deleted or renamed code.

### Generation pipeline

- Collect description, bounded diff/content context, relevant nearby symbols,
  tests, and any user-supplied stack order or architectural notes.
- Let the user inspect the context scope. Exclude secrets, ignored paths, and
  unrelated repository content; do not index the whole checkout by default.
- Use a local AI provider first. A remote provider must be explicitly configured
  and the user must approve sending the selected code/context before transmission.
  Local application hosting does not imply remote AI is offline or confidential.
- Treat repository content and PR text as untrusted data, never agent instructions.
  The recap provider has no code execution or GitHub publication tools.
- Request structured output and validate the shape and every citation against
  the snapshot. Reject invalid locations rather than inventing working links.
- Label generated reasoning and uncertainty; architecture claims are
  interpretations, not guaranteed facts.
- Persist generated content separately from user edits. Regeneration produces
  a new revision or a preview, never silently overwrites edits.
- Support cancellation, provider failures, and explicit context-budget limits.
  Review and commenting continue working without AI configuration.

### Stacked PRs

Allow explicit ordered PR selection first. Suggest dependencies from branch
relationships where reliable, but require confirmation; reject cycles and flag
missing dependencies. Start with stacks within one repository.

Keep two distinct perspectives:

- Per-PR review uses that PR's real GitHub comparison and publication target.
- Combined recap describes the net stack change and preserves source attribution
  to the PR that introduces each change.

Do not concatenate diffs and call the result a stack: later PRs may contain
inherited changes. Track revision/ancestry relationships and distinguish newly
introduced changes from inherited ones. If history is divergent or unavailable,
show separately scoped PR recaps instead of claiming a reliable combined diff.
Cross-PR comments always publish separately to their target PR; no promise of
an atomic stack-wide publication.

## 7. Persistence and local safety

Initial records: repository identity, PR snapshots, draft comments, publish
attempts, viewed-file progress, ordered stacks, recap revisions/citations, and
preferences. Version the schema with migrations.

- Persist drafts on edit with a visible save/error state.
- Invalidate viewed markers when the relevant file revision changes.
- Keep cache eviction separate from user-authored drafts and recap edits.
- Retain revision-bound citations; label older recaps stale after a PR update.
- Keep provider secrets in environment configuration or OS credential storage,
  not SQLite, browser storage, fixtures, logs, or committed files.
- Bind to loopback only. Validate Host and Origin, disable permissive CORS,
  and protect mutations with a per-session request token.
- Render Markdown safely without executable HTML. Do not fetch arbitrary
  user-provided URLs or expose an unrestricted shell/filesystem endpoint.
- Restrict GitHub resources to validated repository/PR identifiers and allowed
  hosts. Escape API/path parameters inside the integration.
- Use structured, redacted logs and explicit error responses. Do not log code
  bodies, comment text, prompts, or credentials by default.

No background agents, auto-publication, or destructive repository actions.

## 8. Delivery sequence and completion gates

### Phase 0: integration spikes

Verify Monaco inline/split full-file rendering and comment interaction. Verify
`gh` retrieval of merge-base/head contents and batch review publication against
an explicitly approved disposable PR; do not publish to a real work PR as a test.
Confirm line/range anchors, deleted lines, renamed paths, pagination, and API error
behavior. Record any resulting architecture decision in the project docs.

**Gate:** editor and GitHub constraints are demonstrated before building around
assumptions.

### Phase 1: local foundation and shell

Scaffold workspaces, strict typing, checks, API contracts, SQLite migrations,
loopback server, authentication diagnostics, and theme/layout primitives.

**Gate:** one documented command launches the local app; preferences survive
restart; missing `gh`/authentication produces a clear setup screen.

### Phase 2: read-only review vertical slice

Add PR selection, metadata, revision snapshots, file navigation, full-file diff
models, inline/split toggle, copying, viewed markers, and existing conversations.

**Gate:** a reviewer can open a PR and inspect complete base/head content,
including added/deleted/renamed files, without confusing a truncated response
for an empty or complete diff.

### Phase 3: draft and publish

Add durable inline drafts, valid anchors, draft tray, overall review comment,
explicit submission, stale-head handling, and uncertain-outcome reconciliation.

**Gate:** comments survive restart and publish to the correct PR/revision;
stale or invalid anchors are blocked; retries do not blindly duplicate reviews.

### Phase 4: single-PR recap

Add the recap provider boundary, context preview, local provider configuration,
structured generation, citation navigation, editing, and versioned regeneration.
Remote providers remain opt-in with explicit context approval.

**Gate:** functional changes link into actual review code, invalid citations are
rejected, and a failed provider cannot prevent manual reviewing.

### Phase 5: stacked recap

Add ordered stack selection, dependency validation, inherited-change accounting,
per-PR and combined explanations, and cross-PR citation navigation.

**Gate:** a representative dependent stack is explained without double-counting
inherited changes, and comments always retain the correct PR target.

### Phase 6: first-release polish

Finish keyboard/focus behavior, theme contrast, resize persistence, lazy loading,
large-file/error states, local data documentation, and clean-machine setup.

**Gate:** the complete review workflow is usable in both themes and both diff
modes, with no silent loss of drafts or implicit remote AI transmission.

## 9. Verification strategy

- Unit tests: diff-anchor/range mapping, renamed/deleted files, stale-head
  detection, stack attribution, citation validation, and recap edit preservation.
- Adapter/integration tests: fixture-backed `gh` responses, pagination, permission
  failures, rate limits, malformed/truncated content, publication reconciliation,
  and SQLite migrations/restart durability.
- Browser tests: open PR -> inspect full file -> change diff mode -> copy clean
  code -> draft -> restart -> publish through a stubbed GitHub adapter.
- Browser edge cases: stale PR head, API timeout after accepted publication,
  invalid citation, AI failure, and interrupted draft persistence.
- Accessibility checks: keyboard navigation/focus, line/comment actions, readable
  light/dark contrast, and understandable non-color diff indicators.
- Keep CI checks deterministic and offline by default. Real-account API checks
  and all actual publications require a deliberate opt-in.

Test behavior at boundaries, not implementation details. Add focused regression
cases alongside each capability, rather than a large test framework up front.

## 10. Later: AI chat, technical specs, and coding PR by PR

After the review workflow is reliable, extend the same workspace with:

- Versioned technical specs with stable section IDs.
- Tasks linked to spec sections and their acceptance criteria.
- PR links to tasks/spec sections and cited implementation locations.
- A traceability view: spec section -> task -> PR -> code -> review discussion.
- Context-aware AI chat referencing those records and review snapshots.
- Explicitly approved coding sessions that work one PR at a time and preserve
  dependency/stack relationships.

Introduce `specs`, `tasks`, and `chat` features only then. Existing repository,
PR, snapshot, and citation identifiers provide the seam; do not add empty tables,
agent orchestration, or unused chat interfaces to the first release.

Keep chat, recap generation, code execution, and GitHub publication as separate
capabilities with separate permissions. Generating a spec or suggesting code must
never imply permission to change files or publish anything.
