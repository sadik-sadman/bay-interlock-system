import 'dotenv/config';

export const config = {
  databaseUrl: process.env.DATABASE_URL ?? '',
  testDatabaseUrl: process.env.TEST_DATABASE_URL ?? '',
  port: Number(process.env.PORT ?? 3000),
  /** Set DATABASE_SSL=true for hosted PostgreSQL that requires TLS. */
  databaseSsl: process.env.DATABASE_SSL === 'true',
};
