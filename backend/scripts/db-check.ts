import { pingDatabase, pool } from '../src/persistence/db.js';

pingDatabase()
  .then((db) => console.log(`Connected to database: ${db}`))
  .catch((err) => {
    console.error('Database connection failed:', err.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
