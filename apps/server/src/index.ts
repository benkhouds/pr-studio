import { createServerConfig } from './app/config.js';
import { createApp } from './app/server.js';
import { GhCliGateway } from './integrations/github/gh-cli-gateway.js';
import { openDatabase } from './persistence/db.js';
import { SqliteReviewStore } from './persistence/review-store.js';

async function main(): Promise<void> {
  const config = createServerConfig();
  const db = openDatabase(config.dbPath);
  const store = new SqliteReviewStore(db, config.maxFileCacheEntries);
  const github = new GhCliGateway({
    maxFileContentBytes: config.maxFileContentBytes,
  });

  const app = createApp({ config, store, github });

  const shutdown = async () => {
    await app.close();
    db.close();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  await app.listen({ host: config.host, port: config.port });
  app.log.info(`PR Studio running locally at http://${config.host}:${config.port}`);
  app.log.info(`Local data directory: ${config.dataDir}`);
}

main().catch((error) => {
  console.error('Failed to start PR Studio server:', error);
  process.exit(1);
});
