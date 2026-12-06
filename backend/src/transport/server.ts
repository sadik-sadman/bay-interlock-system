import Fastify from 'fastify';
import type pg from 'pg';
import { pingDatabase } from '../persistence/db.js';

export function buildServer(pool: pg.Pool) {
  const app = Fastify({ logger: true });

  app.get('/api/health', async () => {
    const database = await pingDatabase(pool);
    return { status: 'ok', database };
  });

  return app;
}
