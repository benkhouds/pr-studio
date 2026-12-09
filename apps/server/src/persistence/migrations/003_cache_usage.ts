import type { SqlMigration } from './001_initial.js';

export const CACHE_USAGE_MIGRATION: SqlMigration = {
  version: 3,
  name: '003_cache_usage',
  sql: `
    CREATE TABLE cache_entries (
      namespace TEXT NOT NULL,
      cache_key TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      pr_keys_json TEXT NOT NULL DEFAULT '[]',
      expires_at INTEGER,
      PRIMARY KEY (namespace, cache_key)
    );
    CREATE TABLE cache_state (id INTEGER PRIMARY KEY CHECK(id = 1), epoch INTEGER NOT NULL);
    INSERT INTO cache_state VALUES (1, 0);
    CREATE TABLE snapshot_cache_invalidations (
      scope_key TEXT PRIMARY KEY COLLATE NOCASE,
      invalidated_at TEXT NOT NULL
    );
    ALTER TABLE ai_usage_ledger ADD COLUMN details_json TEXT NOT NULL DEFAULT '{}';
    CREATE INDEX idx_ai_usage_created ON ai_usage_ledger (created_at);
  `,
};
