import type { SqlMigration } from './001_initial.js';

export const AI_WORKSPACE_MIGRATION: SqlMigration = {
  version: 2,
  name: '002_ai_workspace',
  sql: `
    CREATE TABLE IF NOT EXISTS ai_usage_ledger (
      id TEXT PRIMARY KEY,
      scope_kind TEXT NOT NULL,
      scope_key TEXT NOT NULL,
      operation TEXT NOT NULL,
      provider TEXT NOT NULL,
      model TEXT NOT NULL,
      input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      cache_read_tokens INTEGER NOT NULL DEFAULT 0,
      cache_write_tokens INTEGER NOT NULL DEFAULT 0,
      reasoning_tokens INTEGER NOT NULL DEFAULT 0,
      premium_requests REAL NOT NULL DEFAULT 0,
      ai_credits REAL NOT NULL DEFAULT 0,
      cost_usd REAL NOT NULL DEFAULT 0,
      duration_ms INTEGER NOT NULL DEFAULT 0,
      complexity_score INTEGER,
      recommended_tier TEXT,
      used_tier TEXT,
      model_breakdown_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_ai_usage_scope
      ON ai_usage_ledger (scope_kind, scope_key, created_at DESC);

    CREATE TABLE IF NOT EXISTS pr_context_packs (
      scope_kind TEXT NOT NULL,
      scope_key TEXT NOT NULL,
      snapshot_id TEXT NOT NULL,
      pack_json TEXT NOT NULL,
      char_count INTEGER NOT NULL DEFAULT 0,
      included_file_count INTEGER NOT NULL DEFAULT 0,
      has_recap INTEGER NOT NULL DEFAULT 0,
      has_specs INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (scope_kind, scope_key)
    );

    CREATE TABLE IF NOT EXISTS chat_threads (
      id TEXT PRIMARY KEY,
      scope_kind TEXT NOT NULL,
      scope_key TEXT NOT NULL,
      title TEXT NOT NULL,
      active_provider TEXT NOT NULL,
      active_model TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_chat_threads_scope
      ON chat_threads (scope_kind, scope_key, updated_at DESC);

    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      provider TEXT,
      model TEXT,
      citations_json TEXT NOT NULL DEFAULT '[]',
      attached_context_paths_json TEXT NOT NULL DEFAULT '[]',
      attachment_json TEXT,
      usage_json TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (thread_id) REFERENCES chat_threads (id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_chat_messages_thread
      ON chat_messages (thread_id, created_at ASC);

    CREATE TABLE IF NOT EXISTS pr_linked_specs (
      id TEXT PRIMARY KEY,
      scope_kind TEXT NOT NULL,
      scope_key TEXT NOT NULL,
      source TEXT NOT NULL,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      url TEXT,
      repo_path TEXT,
      external_id TEXT,
      discovered_from TEXT NOT NULL,
      content_status TEXT NOT NULL,
      summary TEXT,
      content TEXT,
      acceptance_criteria_json TEXT NOT NULL DEFAULT '[]',
      fetched_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_pr_linked_specs_scope
      ON pr_linked_specs (scope_kind, scope_key, updated_at DESC);

    ALTER TABLE recaps ADD COLUMN usage_json TEXT;
    ALTER TABLE recaps ADD COLUMN complexity_json TEXT;
    ALTER TABLE recaps ADD COLUMN optimization_hint TEXT;
  `,
};
