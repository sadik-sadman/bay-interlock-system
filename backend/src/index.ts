import { config } from './config.js';
import { buildServer } from './transport/server.js';

const app = buildServer();
app.listen({ port: config.port, host: '0.0.0.0' }).catch((err) => {
  app.log.error(err);
  process.exit(1);
});
