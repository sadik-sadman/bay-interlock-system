import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { JunctionActor } from '../src/app/junction-actor.js';
import { ConcurrencyConflictError } from '../src/app/ports.js';
import { createSystem } from '../src/app/system.js';
import { config } from '../src/config.js';
import { createPool } from '../src/persistence/db.js';
import { migrate } from '../src/persistence/migrate.js';
import { PgRepository } from '../src/persistence/pg-repository.js';
import { wait, waitFor } from './helpers.js';

const enabled = Boolean(config.testDatabaseUrl);
const FAST = { yellowMs: 400, allRedMs: 100, minGreenMs: 50, maxGreenMs: 2_000, ackTimeoutMs: 300 };

describe.skipIf(!enabled)('crash recovery and concurrency on PostgreSQL', () => {
  const pool = enabled ? createPool(config.testDatabaseUrl) : (null as never);
  const repo = enabled ? new PgRepository(pool) : (null as never);

  beforeAll(async () => {
    await migrate(pool);
  });
  beforeEach(async () => {
    await pool.query('TRUNCATE telemetry_events, audit_log, junctions');
  });
  afterAll(async () => {
    await pool.end();
  });

  it('resumes a transition interrupted mid-YELLOW without shortening the clearance', async () => {
    const first = createSystem(repo);
    first.controller.updateSettings('A', { ackDelayMs: 5 });
    const actor = await first.registry.create({ id: 'A', name: 'Junction A', timing: FAST });
    await waitFor(() => actor.snapshot().state.stage === 'GREEN' && actor.snapshot().state.phase === 'NS');
    await actor.dispatch({
      type: 'TELEMETRY',
      event: { eventId: 'r-1', type: 'VEHICLE_ARRIVED', direction: 'EAST', vehicleId: 'T1', vehicleType: 'TRUCK', sequenceNo: 1, timestamp: new Date().toISOString() },
    });
    await waitFor(() => actor.snapshot().state.stage === 'YELLOW');
    first.stop(); // "kill -9": timers gone, nothing else saved

    await wait(500); // longer than the yellow time: an unsafe recovery would skip straight on
    const restartedAt = Date.now();
    const second = createSystem(repo);
    second.controller.updateSettings('A', { ackDelayMs: 5 });
    await second.registry.start();
    const recovered = second.registry.get('A');
    const s = recovered.snapshot().state;
    expect(s.stage).toBe('YELLOW');
    expect(s.stageSince).toBeGreaterThanOrEqual(restartedAt);
    expect(s.queues.EAST).toHaveLength(1);

    await wait(300);
    expect(recovered.snapshot().state.stage).toBe('YELLOW'); // full yellow again after restart
    await waitFor(() => recovered.snapshot().state.phase === 'EW');
    const history = await repo.history('A', { eventTypes: ['RECOVERED'] });
    expect(history).toHaveLength(2); // once at creation, once after the restart
    second.stop();
  });

  it('commits 100 concurrent events with no lost update', async () => {
    const system = createSystem(repo);
    const actor = await system.registry.create({ id: 'A', name: 'Junction A', timing: FAST });
    await Promise.all(
      Array.from({ length: 100 }, (_, i) =>
        actor.dispatch({
          type: 'TELEMETRY',
          event: { eventId: `c-${i}`, type: 'VEHICLE_ARRIVED', direction: 'NORTH', vehicleId: `V${i}`, vehicleType: 'FORKLIFT', sequenceNo: 1, timestamp: new Date().toISOString() },
        }),
      ),
    );
    system.stop();
    const [stored] = await repo.loadAll();
    expect(stored.state.queues.NORTH).toHaveLength(100);
    const { rows } = await pool.query('SELECT count(*)::int AS n FROM telemetry_events');
    expect(rows[0].n).toBe(100);
  });

  it('detects a second writer through the version column', async () => {
    const system = createSystem(repo);
    system.controller.updateSettings('A', { autoAck: false });
    await system.registry.create({ id: 'A', name: 'Junction A', timing: FAST });
    const [stored] = await repo.loadAll();
    // A rogue second process holding the same row.
    const rogue = new JunctionActor(stored, { repo, controller: { send: () => undefined }, clock: Date.now });
    await system.registry.get('A').dispatch({ type: 'TICK' });
    await expect(rogue.dispatch({ type: 'TICK' })).rejects.toBeInstanceOf(ConcurrencyConflictError);
    // After the conflict the rogue reloaded and can continue safely.
    await expect(rogue.dispatch({ type: 'TICK' })).resolves.toBeTruthy();
    rogue.stop();
    system.stop();
  });
});
