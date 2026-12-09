# ADR 001: Phase 0 Architecture & Integration Spikes

## 1. Diff Review Surface

**Decision:** Build a dedicated syntax-highlighted full-file diff viewer using
`diff` (Myers line + intra-line word diffs) and `highlight.js`, rather than
embedding Monaco DiffEditor.

**Rationale:**
- **Inline commenting on both sides in both modes:** GitLab and Azure DevOps
  reviewers comment on deleted (`LEFT`) lines in both inline and side-by-side
  views. Monaco renders deleted lines inside inline view zones without normal
  cursor anchors, making accessible inline `LEFT`-side commenting awkward.
- **Native inline thread cards:** Rendering existing conversations and draft
  comment composers directly beneath the anchored line (and synced with the
  right-hand Threads panel) matches GitLab's readability and Azure DevOps's
  review flow without fragile Monaco viewZone DOM overlays.
- **Clean code copy:** Putting line numbers, diff markers (`+`/`-`), and `+`
  comment buttons in `user-select: none` columns—and scoping text selection to
  the active column during side-by-side drag—ensures Cmd/Ctrl+C copies pure code
  only, plus explicit copy buttons for paths, permalinks, and snippets.
- **Full-file + collapsible unchanged blocks:** Computing full-file diffs from
  complete base/head contents and aligning them against GitHub's patch hunks
  lets users toggle between "Hunks + expandable context" and "Full file" while
  still knowing the exact set of GitHub-reviewable lines.
- **Zero worker/bundle fragility:** Runs instantaneously offline with full DOM
  accessibility and deterministic browser testing.

## 2. GitHub CLI (`gh`) Integration Contract

Verified on `gh 2.102.0` against `github.com`:
- `gh auth status --json hosts` reports host authentication state, active login,
  and scopes without exposing tokens.
- `gh api` is invoked strictly via `execFile('gh', args)` with JSON payloads on
  stdin—never shell interpolation.
- **Merge-base snapshot semantics:** For PR `{owner}/{repo}#{number}`, resolve
  the true comparison base using `GET /repos/{owner}/{repo}/compare/{base.sha}...{head.sha}`
  (`merge_base_commit.sha`) rather than comparing against a moving branch tip.
- **Full file retrieval:** Fetch complete base contents (`previous_filename ?? filename`
  at `mergeBaseSha`) and head contents (`filename` at `headSha`) lazily via
  `/repos/{owner}/{repo}/contents/{path}?ref={sha}` (falling back to git blobs
  up to the configured size limit), with explicit detection of binary files,
  Git LFS pointers, submodules, and oversized files.
- **Conversations:** Query GraphQL `reviewThreads` (for `isResolved`,
  `isOutdated`, `line`, `startLine`, `diffSide`, `comments`), general PR
  comments, and reviews.
- **Publication & reconciliation:** Submit batch reviews via
  `POST /repos/{owner}/{repo}/pulls/{number}/reviews` using `commit_id`, `event`,
  `body`, and `comments[]` with `line`/`side` (and `start_line`/`start_side` for
  same-hunk ranges). Record a local `publish_attempts` row before sending and
  reconcile against recent remote reviews if a timeout or uncertain error occurs.

## 3. Local Persistence & Security Boundary

- **SQLite (`better-sqlite3`):** Stored outside the repository in the OS user
  application-data directory (`~/Library/Application Support/pr-studio/pr-studio.db`
  on macOS, `$XDG_DATA_HOME/pr-studio/pr-studio.db` on Linux), overridable via
  `PR_STUDIO_DATA_DIR`. Versioned via forward SQL migrations.
- **Loopback security:** Server binds exclusively to `127.0.0.1`, validates
  `Host` and `Origin` headers, disables wildcard CORS, and requires a per-process
  session token (`X-PR-Studio-Token`) on all mutating endpoints.
- **Secrets:** AI provider API keys are read from environment variables only
  (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `PR_STUDIO_AI_API_KEY`), never stored
  in SQLite, browser storage, or logs.
