import type { SqlMigration } from './001_initial.js';

export const REVIEW_AGENTS_MIGRATION: SqlMigration = {
  version: 8,
  name: '008_review_agents',
  sql: `
    CREATE TABLE IF NOT EXISTS review_agents (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      role TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      system_instructions TEXT NOT NULL,
      recommended_triggers_json TEXT NOT NULL DEFAULT '[]',
      recommended_model TEXT,
      default_enabled INTEGER NOT NULL DEFAULT 1,
      icon TEXT NOT NULL DEFAULT 'custom',
      is_built_in INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS agent_review_runs (
      id TEXT PRIMARY KEY,
      owner TEXT NOT NULL,
      repo TEXT NOT NULL,
      pr_number INTEGER NOT NULL,
      snapshot_id TEXT NOT NULL,
      head_sha TEXT NOT NULL,
      agent_id TEXT NOT NULL,
      agent_name TEXT NOT NULL,
      agent_role TEXT NOT NULL,
      agent_icon TEXT NOT NULL DEFAULT 'custom',
      status TEXT NOT NULL,
      code_access_mode TEXT NOT NULL DEFAULT 'pr-checkout',
      code_view TEXT,
      provider TEXT NOT NULL,
      model TEXT NOT NULL,
      summary TEXT,
      error TEXT,
      ai_credits REAL NOT NULL DEFAULT 0,
      cost_usd REAL NOT NULL DEFAULT 0,
      duration_ms INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      completed_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_agent_review_runs_pr
      ON agent_review_runs (owner, repo, pr_number, created_at DESC);

    CREATE TABLE IF NOT EXISTS agent_review_findings (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL REFERENCES agent_review_runs(id) ON DELETE CASCADE,
      sort_order INTEGER NOT NULL DEFAULT 0,
      severity TEXT NOT NULL,
      title TEXT NOT NULL,
      explanation TEXT NOT NULL DEFAULT '',
      comment_body TEXT NOT NULL,
      path TEXT,
      side TEXT,
      start_line INTEGER,
      end_line INTEGER,
      outside_pr INTEGER NOT NULL DEFAULT 0,
      anchor_note TEXT,
      draft_id TEXT,
      status TEXT NOT NULL DEFAULT 'active'
    );

    CREATE INDEX IF NOT EXISTS idx_agent_review_findings_run
      ON agent_review_findings (run_id, sort_order ASC);
  `,
};
