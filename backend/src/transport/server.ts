import Fastify from 'fastify';
import { pingDatabase } from '../persistence/db.js';

export function buildServer() {
  const app = Fastify({ logger: true });

  app.get('/api/health', async () => {
    const database = await pingDatabase();
    return { status: 'ok', database };
  });

  return app;
}
