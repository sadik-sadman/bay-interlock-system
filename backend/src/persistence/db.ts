import pg from 'pg';

// bigint columns (sequence_no, audit ids) fit safely in a JS number for this system.
pg.types.setTypeParser(pg.types.builtins.INT8, (value) => Number(value));

export function createPool(connectionString: string, ssl = false): pg.Pool {
  if (!connectionString) throw new Error('DATABASE_URL is not set (see backend/.env.example)');
  return new pg.Pool({ connectionString, max: 10, ...(ssl && { ssl: { rejectUnauthorized: false } }) });
}

export async function pingDatabase(pool: pg.Pool): Promise<string> {
  const { rows } = await pool.query<{ db: string }>('SELECT current_database() AS db');
  return rows[0].db;
}
