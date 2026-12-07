import { config } from './config.js';
import { createSystem } from './app/system.js';
import { createPool, pingDatabase } from './persistence/db.js';
import { migrate } from './persistence/migrate.js';
import { PgRepository } from './persistence/pg-repository.js';
import { buildServer } from './transport/server.js';
import { serveConsole } from './transport/static.js';

const pool = createPool(config.databaseUrl, config.databaseSsl);
await migrate(pool);

const repo = new PgRepository(pool);
const system = createSystem(repo, { onError: (err) => app.log.error(err) });
const app = buildServer({ system, repo, ping: () => pingDatabase(pool) });
if (serveConsole(app)) app.log.info('serving the operator console from frontend/dist');

// Crash recovery: reload every junction and re-assert its last desired state.
await system.registry.start({ seedDefault: true });
await app.listen({ port: config.port, host: '0.0.0.0' });

const shutdown = async () => {
  system.stop();
  await app.close();
  await pool.end();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
