import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface ServerConfig {
  host: '127.0.0.1';
  port: number;
  dataDir: string;
  dbPath: string;
  sessionToken: string;
  webDistDir: string;
  maxFileCacheEntries: number;
  maxFileContentBytes: number;
}

export function resolveDefaultDataDir(): string {
  if (process.env.PR_STUDIO_DATA_DIR && process.env.PR_STUDIO_DATA_DIR.trim() !== '') {
    return path.resolve(process.env.PR_STUDIO_DATA_DIR);
  }
  const home = os.homedir();
  switch (process.platform) {
    case 'darwin':
      return path.join(home, 'Library', 'Application Support', 'pr-studio');
    case 'win32':
      return path.join(process.env.APPDATA ?? path.join(home, 'AppData', 'Roaming'), 'pr-studio');
    default:
      return path.join(
        process.env.XDG_DATA_HOME ?? path.join(home, '.local', 'share'),
        'pr-studio',
      );
  }
}

export function createServerConfig(overrides?: Partial<ServerConfig>): ServerConfig {
  const dataDir = overrides?.dataDir ?? resolveDefaultDataDir();
  fs.mkdirSync(dataDir, { recursive: true });

  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const defaultWebDistDir = path.resolve(currentDir, '../../../web/dist');

  return {
    host: '127.0.0.1',
    port: overrides?.port ?? Number(process.env.PR_STUDIO_PORT ?? 4318),
    dataDir,
    dbPath: overrides?.dbPath ?? path.join(dataDir, 'pr-studio.db'),
    sessionToken: overrides?.sessionToken ?? crypto.randomBytes(24).toString('hex'),
    webDistDir: overrides?.webDistDir ?? defaultWebDistDir,
    maxFileCacheEntries: overrides?.maxFileCacheEntries ?? 250,
    maxFileContentBytes:
      overrides?.maxFileContentBytes ??
      (process.env.PR_STUDIO_MAX_FILE_BYTES ? Number(process.env.PR_STUDIO_MAX_FILE_BYTES) : 0),
  };
}
