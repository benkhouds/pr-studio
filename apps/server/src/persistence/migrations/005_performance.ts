import type { SqlMigration } from './001_initial.js';

export const PERFORMANCE_MIGRATION: SqlMigration = {
  version: 5,
  name: '005_performance',
  sql: `
    CREATE TABLE IF NOT EXISTS pr_snapshot_file_patches (
      snapshot_id TEXT NOT NULL,
      path TEXT NOT NULL,
      patch TEXT,
      PRIMARY KEY (snapshot_id, path)
    );

    ALTER TABLE pr_snapshots ADD COLUMN additions INTEGER;
    ALTER TABLE pr_snapshots ADD COLUMN deletions INTEGER;
    ALTER TABLE pr_snapshots ADD COLUMN changed_files_count INTEGER;

    UPDATE pr_snapshots
    SET additions = json_extract(payload_json, '$.additions'),
        deletions = json_extract(payload_json, '$.deletions'),
        changed_files_count = json_extract(payload_json, '$.changedFilesCount');
  `,
};
