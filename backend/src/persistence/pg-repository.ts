import type pg from 'pg';
import type { AuditDraft } from '../domain/context.js';
import type { JunctionState } from '../domain/state.js';
import {
  ConcurrencyConflictError,
  DuplicateEventError,
  JunctionExistsError,
  type AuditRecord,
  type CommitRequest,
  type HistoryFilter,
  type JunctionRepository,
  type StoredJunction,
} from '../app/ports.js';

export class PgRepository implements JunctionRepository {
  constructor(private readonly pool: pg.Pool) {}

  async loadAll(): Promise<StoredJunction[]> {
    const { rows } = await this.pool.query<{ state: JunctionState; version: number }>(
      'SELECT state, version FROM junctions ORDER BY created_at, id',
    );
    return rows.map((r) => ({ state: r.state, version: r.version }));
  }

  async create(state: JunctionState, audit: AuditDraft[]): Promise<void> {
    await this.transaction(async (client) => {
      const result = await client.query(
        'INSERT INTO junctions (id, name, state) VALUES ($1, $2, $3) ON CONFLICT (id) DO NOTHING',
        [state.id, state.name, state],
      );
      if (result.rowCount === 0) throw new JunctionExistsError(state.id);
      await insertAudit(client, state.id, audit);
    });
  }

  async hasTelemetryEvent(eventId: string): Promise<boolean> {
    const { rowCount } = await this.pool.query('SELECT 1 FROM telemetry_events WHERE event_id = $1', [eventId]);
    return (rowCount ?? 0) > 0;
  }

  async commit({ state, expectedVersion, audit, telemetry }: CommitRequest): Promise<number> {
    return this.transaction(async (client) => {
      if (telemetry) {
        const { event, outcome } = telemetry;
        const inserted = await client.query(
          `INSERT INTO telemetry_events (event_id, junction_id, vehicle_id, event_type, sequence_no, outcome, payload)
           VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (event_id) DO NOTHING`,
          [event.eventId, state.id, event.vehicleId, event.type, event.sequenceNo, outcome, event],
        );
        if (inserted.rowCount === 0) throw new DuplicateEventError(event.eventId);
      }
      // Optimistic lock: only succeeds if nobody else wrote since we read `expectedVersion`.
      const updated = await client.query<{ version: number }>(
        `UPDATE junctions SET state = $1, version = version + 1, updated_at = now()
         WHERE id = $2 AND version = $3 RETURNING version`,
        [state, state.id, expectedVersion],
      );
      if (updated.rowCount === 0) throw new ConcurrencyConflictError(state.id, expectedVersion);
      await insertAudit(client, state.id, audit);
      return updated.rows[0].version;
    });
  }

  async history(junctionId: string, filter: HistoryFilter): Promise<AuditRecord[]> {
    const where = ['junction_id = $1'];
    const params: unknown[] = [junctionId];
    const add = (sql: string, value: unknown) => {
      params.push(value);
      where.push(sql.replace('?', `$${params.length}`));
    };
    if (filter.eventTypes?.length) add('event_type = ANY(?)', filter.eventTypes);
    if (filter.direction) add('direction = ?', filter.direction);
    if (filter.mode) add('mode = ?', filter.mode);
    if (filter.beforeId) add('id < ?', filter.beforeId);
    params.push(Math.min(Math.max(filter.limit ?? 100, 1), 500));
    const { rows } = await this.pool.query(
      `SELECT id, junction_id, occurred_at, event_type, direction, mode, details
       FROM audit_log WHERE ${where.join(' AND ')} ORDER BY id DESC LIMIT $${params.length}`,
      params,
    );
    return rows.map((r) => ({
      id: Number(r.id),
      junctionId: r.junction_id,
      occurredAt: new Date(r.occurred_at).toISOString(),
      eventType: r.event_type,
      direction: r.direction,
      mode: r.mode,
      details: r.details,
    }));
  }

  private async transaction<T>(work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }
}

async function insertAudit(client: pg.PoolClient, junctionId: string, audit: AuditDraft[]): Promise<void> {
  if (audit.length === 0) return;
  const values: unknown[] = [];
  const tuples = audit.map((a, i) => {
    values.push(junctionId, new Date(a.at), a.eventType, a.direction, a.mode, a.details);
    const o = i * 6;
    return `($${o + 1}, $${o + 2}, $${o + 3}, $${o + 4}, $${o + 5}, $${o + 6})`;
  });
  await client.query(
    `INSERT INTO audit_log (junction_id, occurred_at, event_type, direction, mode, details) VALUES ${tuples.join(', ')}`,
    values,
  );
}
