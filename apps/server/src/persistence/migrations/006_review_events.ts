import type { SqlMigration } from './001_initial.js';

export const REVIEW_EVENTS_MIGRATION: SqlMigration = {
  version: 6,
  name: '006_review_events',
  sql: `ALTER TABLE publish_attempts ADD COLUMN event TEXT NOT NULL DEFAULT 'COMMENT';`,
};
