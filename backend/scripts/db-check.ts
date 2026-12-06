import { config } from '../src/config.js';
import { createPool, pingDatabase } from '../src/persistence/db.js';
import { migrate } from '../src/persistence/migrate.js';

const pool = createPool(config.databaseUrl);
try {
  console.log(`Connected to database: ${await pingDatabase(pool)}`);
  const applied = await migrate(pool);
  console.log(applied.length ? `Applied migrations: ${applied.join(', ')}` : 'Schema is up to date');
} catch (err) {
  console.error('Database check failed:', (err as Error).message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
