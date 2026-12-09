import type { SqlMigration } from './001_initial.js';

export const CHAT_WORKSPACE_CONTEXT_MIGRATION: SqlMigration = {
  version: 7,
  name: '007_chat_workspace_context',
  sql: 'ALTER TABLE chat_messages ADD COLUMN workspace_context_json TEXT;',
};
