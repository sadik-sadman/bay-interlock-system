import { afterEach, describe, expect, it } from 'vitest';
import { createSystem, type System } from '../src/app/system.js';
import { MemoryRepository } from '../src/persistence/memory-repository.js';
import type { TelemetryEvent } from '../src/domain/telemetry.js';
import { wait, waitFor } from './helpers.js';

const FAST = { yellowMs: 50, allRedMs: 20, minGreenMs: 60, maxGreenMs: 1_000, ackTimeoutMs: 150, starvationMs: 2_000 };

let system: System | null = null;
afterEach(() => {
  system?.stop();
  system = null;
});

function event(i: number, partial: Partial<TelemetryEvent> = {}): TelemetryEvent {
  return {
    eventId: `evt-${i}`,
    type: 'VEHICLE_ARRIVED',
    direction: (['NORTH', 'SOUTH', 'EAST', 'WEST'] as const)[i % 4],
    vehicleId: `V-${i}`,
    vehicleType: 'FORKLIFT',
    sequenceNo: 1,
    timestamp: new Date().toISOString(),
    ...partial,
  };
}

async function setup() {
  const repo = new MemoryRepository();
  system = createSystem(repo, { onError: (e) => { throw e; } });
  system.controller.updateSettings('A', { ackDelayMs: 5 });
  const actor = await system.registry.create({ id: 'A', name: 'Junction A', timing: FAST });
  return { repo, actor, system };
}

describe('junction actor', () => {
  it('serializes 200 concurrent events without losing or double-counting any', async () => {
    const { actor } = await setup();
    const results = await Promise.all(Array.from({ length: 200 }, (_, i) => actor.dispatch({ type: 'TELEMETRY', event: event(i) })));
    const versions = results.map((r) => r.version);
    expect(new Set(versions).size).toBe(200); // every input got its own committed version
    const total = Object.values(actor.snapshot().state.queues).reduce((n, q) => n + q.length, 0);
    expect(total).toBe(200);
  });

  it('applies a duplicated event exactly once even when sent concurrently', async () => {
    const { actor } = await setup();
    const results = await Promise.all(Array.from({ length: 10 }, () => actor.dispatch({ type: 'TELEMETRY', event: event(1) })));
    expect(results.filter((r) => r.outcome.code === 'DUPLICATE_EVENT')).toHaveLength(9);
    expect(actor.snapshot().state.queues.SOUTH).toHaveLength(1);
  });

  it('runs the clearance cycle on real non-blocking timers', async () => {
    const { actor } = await setup();
    await waitFor(() => actor.snapshot().state.stage === 'GREEN' && actor.snapshot().state.phase === 'NS');
    await actor.dispatch({ type: 'TELEMETRY', event: event(3, { direction: 'EAST' }) });
    await waitFor(() => actor.snapshot().state.stage === 'YELLOW');
    await waitFor(() => actor.snapshot().state.stage === 'GREEN');
    expect(actor.snapshot().state.phase).toBe('EW');
  });

  it('goes DEGRADED when the simulated controller goes offline', async () => {
    const { actor, system } = await setup();
    await wait(60);
    system.controller.simulate('A', null, 'OFFLINE');
    await actor.dispatch({ type: 'MANUAL_GREEN_REQUEST', direction: 'EAST', operatorId: 'op' });
    await wait(250);
    expect(actor.snapshot().state.mode).toBe('DEGRADED');
  });

  it('keeps an emergency, a manual override and arrivals fired together consistent', async () => {
    const { actor } = await setup();
    await wait(60);
    const outcomes = await Promise.all([
      actor.dispatch({ type: 'TELEMETRY', event: event(10, { direction: 'NORTH', vehicleType: 'TRUCK' }) }),
      actor.dispatch({ type: 'TELEMETRY', event: event(11, { direction: 'EAST', vehicleType: 'EMERGENCY' }) }),
      actor.dispatch({ type: 'MANUAL_GREEN_REQUEST', direction: 'SOUTH', operatorId: 'op1' }),
      actor.dispatch({ type: 'TELEMETRY', event: event(12, { direction: 'WEST' }) }),
      actor.dispatch({ type: 'TELEMETRY', event: event(11, { direction: 'EAST', vehicleType: 'EMERGENCY' }) }),
    ]);
    expect(outcomes[2].outcome.code).toBe('EMERGENCY_ACTIVE');
    expect(outcomes[4].outcome.code).toBe('DUPLICATE_EVENT');
    await wait(200);
    const s = actor.snapshot().state;
    expect(s.mode).toBe('EMERGENCY');
    expect(s.phase).toBe('EW');
  });
});
