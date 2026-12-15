import Database from 'better-sqlite3';
import { INITIAL_MIGRATION, type SqlMigration } from './migrations/001_initial.js';
import { AI_WORKSPACE_MIGRATION } from './migrations/002_ai_workspace.js';
import { CACHE_USAGE_MIGRATION } from './migrations/003_cache_usage.js';
import { GUIDED_REVIEW_MIGRATION } from './migrations/004_guided_review.js';
import { PERFORMANCE_MIGRATION } from './migrations/005_performance.js';
import { REVIEW_EVENTS_MIGRATION } from './migrations/006_review_events.js';
import { CHAT_WORKSPACE_CONTEXT_MIGRATION } from './migrations/007_chat_workspace_context.js';
import { REVIEW_AGENTS_MIGRATION } from './migrations/008_review_agents.js';

const MIGRATIONS: SqlMigration[] = [
  INITIAL_MIGRATION,
  AI_WORKSPACE_MIGRATION,
  CACHE_USAGE_MIGRATION,
  GUIDED_REVIEW_MIGRATION,
  PERFORMANCE_MIGRATION,
  REVIEW_EVENTS_MIGRATION,
  CHAT_WORKSPACE_CONTEXT_MIGRATION,
  REVIEW_AGENTS_MIGRATION,
];

export function openDatabase(dbPath: string): Database.Database {
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');

  runMigrations(db);
  return db;
}

export function runMigrations(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const appliedRows = db
    .prepare('SELECT version FROM schema_migrations')
    .all() as Array<{ version: number }>;
  const applied = new Set(appliedRows.map((row) => row.version));

  for (const migration of MIGRATIONS) {
    if (applied.has(migration.version)) {
      continue;
    }
    const apply = db.transaction(() => {
      db.exec(migration.sql);
      db.prepare(
        'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)',
      ).run(migration.version, migration.name, new Date().toISOString());
    });
    apply();
  }
}
