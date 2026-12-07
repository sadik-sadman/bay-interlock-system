import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import fastifyStatic from '@fastify/static';
import type { FastifyInstance } from 'fastify';

const CONSOLE_DIR = fileURLToPath(new URL('../../../frontend/dist/', import.meta.url));

/**
 * In production the backend also serves the built operator console, so the whole system
 * deploys as one service on one URL. In development Vite serves the console instead.
 */
export function serveConsole(app: FastifyInstance): boolean {
  if (!existsSync(CONSOLE_DIR + 'index.html')) return false;
  app.register(fastifyStatic, { root: CONSOLE_DIR });
  app.setNotFoundHandler((req, reply) => {
    if (req.method === 'GET' && !req.url.startsWith('/api/')) return reply.sendFile('index.html');
    return reply.status(404).send({ error: 'NOT_FOUND', message: `${req.method} ${req.url} not found` });
  });
  return true;
}
