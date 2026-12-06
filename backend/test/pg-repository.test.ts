import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ConcurrencyConflictError, DuplicateEventError, JunctionExistsError } from '../src/app/ports.js';
import { config } from '../src/config.js';
import { createJunctionState } from '../src/domain/state.js';
import { createPool } from '../src/persistence/db.js';
import { migrate } from '../src/persistence/migrate.js';
import { PgRepository } from '../src/persistence/pg-repository.js';

const enabled = Boolean(config.testDatabaseUrl);

describe.skipIf(!enabled)('PgRepository (needs TEST_DATABASE_URL)', () => {
  const pool = enabled ? createPool(config.testDatabaseUrl) : (null as never);
  const repo = enabled ? new PgRepository(pool) : (null as never);
  const audit = (eventType: string) => [{ at: Date.now(), eventType, direction: null, mode: 'AUTOMATIC' as const, details: {} }];

  beforeAll(async () => {
    await migrate(pool);
  });
  beforeEach(async () => {
    await pool.query('TRUNCATE telemetry_events, audit_log, junctions');
  });
  afterAll(async () => {
    await pool.end();
  });

  it('creates, loads and refuses duplicate junction ids', async () => {
    await repo.create(createJunctionState('A', 'Junction A', 0), audit('JUNCTION_CREATED'));
    await expect(repo.create(createJunctionState('A', 'again', 0), [])).rejects.toBeInstanceOf(JunctionExistsError);
    const all = await repo.loadAll();
    expect(all).toHaveLength(1);
    expect(all[0].state.name).toBe('Junction A');
  });

  it('rejects a write based on a stale version (optimistic lock)', async () => {
    const state = createJunctionState('A', 'Junction A', 0);
    await repo.create(state, []);
    expect(await repo.commit({ state, expectedVersion: 0, audit: [] })).toBe(1);
    await expect(repo.commit({ state, expectedVersion: 0, audit: [] })).rejects.toBeInstanceOf(ConcurrencyConflictError);
  });

  it('stores each telemetry event once and rolls back everything on a duplicate', async () => {
    const state = createJunctionState('A', 'Junction A', 0);
    await repo.create(state, []);
    const event = { eventId: 'evt-1', type: 'VEHICLE_ARRIVED' as const, direction: 'NORTH' as const, vehicleId: 'T1', vehicleType: 'TRUCK' as const, sequenceNo: 1, timestamp: new Date().toISOString() };
    await repo.commit({ state, expectedVersion: 0, audit: audit('VEHICLE_ARRIVED'), telemetry: { event, outcome: 'APPLIED' } });
    expect(await repo.hasTelemetryEvent('evt-1')).toBe(true);
    await expect(
      repo.commit({ state, expectedVersion: 1, audit: audit('SHOULD_NOT_EXIST'), telemetry: { event, outcome: 'APPLIED' } }),
    ).rejects.toBeInstanceOf(DuplicateEventError);
    const history = await repo.history('A', {});
    expect(history.map((h) => h.eventType)).toEqual(['VEHICLE_ARRIVED']);
  });

  it('keeps the audit log append-only', async () => {
    await repo.create(createJunctionState('A', 'Junction A', 0), audit('JUNCTION_CREATED'));
    await expect(pool.query('UPDATE audit_log SET event_type = $1', ['HACKED'])).rejects.toThrow(/append-only/);
    await expect(pool.query('DELETE FROM audit_log')).rejects.toThrow(/append-only/);
  });

  it('filters history by event type, direction and mode', async () => {
    await repo.create(createJunctionState('A', 'Junction A', 0), [
      { at: 1, eventType: 'VEHICLE_ARRIVED', direction: 'NORTH', mode: 'AUTOMATIC', details: {} },
      { at: 2, eventType: 'VEHICLE_ARRIVED', direction: 'EAST', mode: 'MANUAL', details: {} },
      { at: 3, eventType: 'STAGE_CHANGED', direction: null, mode: 'MANUAL', details: {} },
    ]);
    expect(await repo.history('A', { direction: 'EAST' })).toHaveLength(1);
    expect(await repo.history('A', { mode: 'MANUAL' })).toHaveLength(2);
    expect(await repo.history('A', { eventTypes: ['STAGE_CHANGED'] })).toHaveLength(1);
    const newestFirst = await repo.history('A', {});
    expect(newestFirst[0].eventType).toBe('STAGE_CHANGED');
  });
});
