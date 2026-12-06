import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createSystem, type System } from '../src/app/system.js';
import { MemoryRepository } from '../src/persistence/memory-repository.js';
import { buildServer } from '../src/transport/server.js';

let system: System;
let app: ReturnType<typeof buildServer>;

beforeEach(async () => {
  const repo = new MemoryRepository();
  system = createSystem(repo);
  app = buildServer({ system, repo, logger: false });
  await system.registry.start({ seedDefault: true });
});
afterEach(async () => {
  system.stop();
  await app.close();
});

const telemetry = (overrides: Record<string, unknown> = {}) => ({
  event_id: 'e-1',
  event_type: 'VEHICLE_ARRIVED',
  junction_id: 'A',
  direction: 'NORTH',
  vehicle_id: 'T-1',
  vehicle_type: 'TRUCK',
  sequence_no: 1,
  timestamp: new Date().toISOString(),
  ...overrides,
});

describe('REST API', () => {
  it('seeds Junction A and lists it', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/junctions' });
    expect(res.statusCode).toBe(200);
    expect(res.json()[0]).toMatchObject({ id: 'A', mode: 'AUTOMATIC' });
  });

  it('rejects malformed telemetry with 400', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/telemetry/events', payload: telemetry({ vehicle_type: 'BICYCLE', sequence_no: -1 }) });
    expect(res.statusCode).toBe(400);
    expect(res.json().issues.map((i: { path: string }) => i.path)).toEqual(expect.arrayContaining(['vehicle_type', 'sequence_no']));
  });

  it('accepts an event once and reports the duplicate', async () => {
    const first = await app.inject({ method: 'POST', url: '/api/telemetry/events', payload: telemetry() });
    const again = await app.inject({ method: 'POST', url: '/api/telemetry/events', payload: telemetry() });
    expect(first.json().junction.queues.NORTH.count).toBe(1);
    expect(again.json().outcome.code).toBe('DUPLICATE_EVENT');
    expect(again.json().junction.queues.NORTH.count).toBe(1);
  });

  it('returns 404 for an unknown junction', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/telemetry/events', payload: telemetry({ junction_id: 'Z' }) });
    expect(res.statusCode).toBe(404);
  });

  it('creates a junction dynamically and refuses a duplicate id', async () => {
    const created = await app.inject({ method: 'POST', url: '/api/junctions', payload: { id: 'B', name: 'Junction B', min_green_s: 5 } });
    expect(created.statusCode).toBe(201);
    expect(created.json().timing.min_green_ms).toBe(5000);
    const dup = await app.inject({ method: 'POST', url: '/api/junctions', payload: { id: 'B', name: 'Again' } });
    expect(dup.statusCode).toBe(409);
  });

  it('returns 409 with a reason when a command is rejected', async () => {
    await app.inject({ method: 'POST', url: '/api/junctions/A/commands', payload: { command: 'MANUAL_GREEN_REQUEST', direction: 'NORTH', operator_id: 'op1' } });
    const res = await app.inject({ method: 'POST', url: '/api/junctions/A/commands', payload: { command: 'MANUAL_GREEN_REQUEST', direction: 'EAST', operator_id: 'op2' } });
    expect(res.statusCode).toBe(409);
    expect(res.json().outcome.code).toBe('CONFLICTING_OVERRIDE');
  });

  it('does not accept raw signal writes as commands', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/junctions/A/commands', payload: { command: 'SET_SIGNALS', signals: { NORTH: 'GREEN' } } });
    expect(res.statusCode).toBe(400);
  });

  it('serves filterable history', async () => {
    await app.inject({ method: 'POST', url: '/api/telemetry/events', payload: telemetry() });
    const res = await app.inject({ method: 'GET', url: '/api/junctions/A/history?event_type=VEHICLE_ARRIVED&direction=NORTH' });
    expect(res.json().items).toHaveLength(1);
    expect(res.json().items[0].event_type).toBe('VEHICLE_ARRIVED');
  });

  it('simulates a NACK that degrades the junction', async () => {
    await app.inject({ method: 'PUT', url: '/api/controller/A/settings', payload: { auto_ack: false } });
    await app.inject({ method: 'POST', url: '/api/junctions/A/commands', payload: { command: 'MANUAL_GREEN_REQUEST', direction: 'EAST', operator_id: 'op1' } });
    const ack = await app.inject({ method: 'POST', url: '/api/controller/ack', payload: { junction_id: 'A', response: 'NACK' } });
    expect(ack.statusCode).toBe(202);
    await new Promise((r) => setTimeout(r, 20));
    const junction = await app.inject({ method: 'GET', url: '/api/junctions/A' });
    expect(junction.json().mode).toBe('DEGRADED');
  });

  it('degrades on a divergent actual state reported by the controller', async () => {
    await app.inject({ method: 'PUT', url: '/api/controller/A/settings', payload: { auto_ack: false } });
    await app.inject({ method: 'POST', url: '/api/junctions/A/commands', payload: { command: 'MANUAL_GREEN_REQUEST', direction: 'EAST', operator_id: 'op1' } });
    const res = await app.inject({
      method: 'POST',
      url: '/api/controller/ack',
      payload: { junction_id: 'A', response: 'ACK', actual_signals: { NORTH: 'GREEN', SOUTH: 'GREEN', EAST: 'RED', WEST: 'RED' } },
    });
    expect(res.json().junction.mode).toBe('DEGRADED');
  });
});
