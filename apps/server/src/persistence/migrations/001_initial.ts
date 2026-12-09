export interface SqlMigration {
  version: number;
  name: string;
  sql: string;
}

export const INITIAL_MIGRATION: SqlMigration = {
  version: 1,
  name: '001_initial',
  sql: `
    CREATE TABLE IF NOT EXISTS preferences (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS pr_snapshots (
      snapshot_id TEXT PRIMARY KEY,
      owner TEXT NOT NULL,
      repo TEXT NOT NULL,
      pr_number INTEGER NOT NULL,
      base_sha TEXT NOT NULL,
      merge_base_sha TEXT NOT NULL,
      head_sha TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      fetched_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_pr_snapshots_lookup
      ON pr_snapshots (owner, repo, pr_number, fetched_at DESC);

    CREATE TABLE IF NOT EXISTS file_content_cache (
      cache_key TEXT PRIMARY KEY,
      snapshot_id TEXT NOT NULL,
      path TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      last_accessed_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_file_content_cache_lru
      ON file_content_cache (last_accessed_at ASC);

    CREATE TABLE IF NOT EXISTS viewed_files (
      owner TEXT NOT NULL,
      repo TEXT NOT NULL,
      pr_number INTEGER NOT NULL,
      path TEXT NOT NULL,
      snapshot_id TEXT NOT NULL,
      blob_sha TEXT,
      viewed INTEGER NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (owner, repo, pr_number, path)
    );

    CREATE TABLE IF NOT EXISTS draft_comments (
      id TEXT PRIMARY KEY,
      owner TEXT NOT NULL,
      repo TEXT NOT NULL,
      pr_number INTEGER NOT NULL,
      snapshot_id TEXT NOT NULL,
      head_sha TEXT NOT NULL,
      kind TEXT NOT NULL,
      path TEXT,
      side TEXT,
      start_line INTEGER,
      end_line INTEGER,
      anchor_context TEXT,
      body TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_draft_comments_pr
      ON draft_comments (owner, repo, pr_number, created_at ASC);

    CREATE TABLE IF NOT EXISTS review_summary_drafts (
      owner TEXT NOT NULL,
      repo TEXT NOT NULL,
      pr_number INTEGER NOT NULL,
      snapshot_id TEXT NOT NULL,
      head_sha TEXT NOT NULL,
      body TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (owner, repo, pr_number)
    );

    CREATE TABLE IF NOT EXISTS publish_attempts (
      id TEXT PRIMARY KEY,
      owner TEXT NOT NULL,
      repo TEXT NOT NULL,
      pr_number INTEGER NOT NULL,
      snapshot_id TEXT NOT NULL,
      head_sha TEXT NOT NULL,
      status TEXT NOT NULL,
      remote_review_id TEXT,
      remote_review_url TEXT,
      error_message TEXT,
      draft_ids_json TEXT NOT NULL,
      overall_body TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_publish_attempts_pr
      ON publish_attempts (owner, repo, pr_number, created_at DESC);

    CREATE TABLE IF NOT EXISTS pr_stacks (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      owner TEXT NOT NULL,
      repo TEXT NOT NULL,
      ordered_pr_numbers_json TEXT NOT NULL,
      notes TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS recaps (
      id TEXT PRIMARY KEY,
      scope_kind TEXT NOT NULL,
      scope_key TEXT NOT NULL,
      revision_number INTEGER NOT NULL,
      snapshot_ids_json TEXT NOT NULL,
      provider TEXT NOT NULL,
      model TEXT NOT NULL,
      generated_json TEXT NOT NULL,
      edited_json TEXT,
      rejected_citations_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (scope_kind, scope_key, revision_number)
    );

    CREATE INDEX IF NOT EXISTS idx_recaps_scope
      ON recaps (scope_kind, scope_key, revision_number DESC);
  `,
};
