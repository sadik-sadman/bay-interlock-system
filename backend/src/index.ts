import { config } from './config.js';
import { createPool } from './persistence/db.js';
import { migrate } from './persistence/migrate.js';
import { buildServer } from './transport/server.js';

const pool = createPool(config.databaseUrl);
await migrate(pool);
const app = buildServer(pool);
app.listen({ port: config.port, host: '0.0.0.0' }).catch((err) => {
  app.log.error(err);
  process.exit(1);
});
