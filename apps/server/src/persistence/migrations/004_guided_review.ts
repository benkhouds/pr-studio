import type { SqlMigration } from './001_initial.js';

export const GUIDED_REVIEW_MIGRATION: SqlMigration = {
  version: 4,
  name: '004_guided_review',
  sql: `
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
  `,
};
