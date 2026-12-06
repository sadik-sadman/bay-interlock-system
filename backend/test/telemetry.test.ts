import { describe, expect, it } from 'vitest';
import { StepContext } from '../src/domain/context.js';
import { createJunctionState } from '../src/domain/state.js';
import { applyTelemetry, type TelemetryEvent } from '../src/domain/telemetry.js';

let n = 0;
function ev(partial: Partial<TelemetryEvent>): TelemetryEvent {
  return {
    eventId: `e${++n}`,
    type: 'VEHICLE_ARRIVED',
    direction: 'NORTH',
    vehicleId: 'F-1',
    vehicleType: 'FORKLIFT',
    sequenceNo: 1,
    timestamp: new Date(0).toISOString(),
    ...partial,
  };
}

function fresh() {
  return new StepContext(createJunctionState('A', 'Junction A', 0), 1_000);
}

describe('telemetry ingestion', () => {
  it('queues arrivals and removes cleared vehicles', () => {
    const ctx = fresh();
    expect(applyTelemetry(ctx, ev({ sequenceNo: 1 }))).toBe('APPLIED');
    expect(ctx.s.queues.NORTH).toHaveLength(1);
    expect(applyTelemetry(ctx, ev({ type: 'VEHICLE_CLEARED', sequenceNo: 2 }))).toBe('APPLIED');
    expect(ctx.s.queues.NORTH).toHaveLength(0);
  });

  it('ignores events older than the last applied sequence number', () => {
    const ctx = fresh();
    applyTelemetry(ctx, ev({ sequenceNo: 5 }));
    expect(applyTelemetry(ctx, ev({ type: 'VEHICLE_CLEARED', sequenceNo: 4 }))).toBe('STALE');
    expect(ctx.s.queues.NORTH).toHaveLength(1);
    expect(ctx.audit.at(-1)?.eventType).toBe('TELEMETRY_STALE');
  });

  it('handles CLEARED arriving before ARRIVED without a ghost vehicle', () => {
    const ctx = fresh();
    expect(applyTelemetry(ctx, ev({ type: 'VEHICLE_CLEARED', sequenceNo: 2 }))).toBe('CLEARED_BEFORE_ARRIVAL');
    expect(applyTelemetry(ctx, ev({ type: 'VEHICLE_ARRIVED', sequenceNo: 1 }))).toBe('STALE');
    expect(ctx.s.queues.NORTH).toHaveLength(0);
  });

  it('never lets a queue go below zero', () => {
    const ctx = fresh();
    for (let i = 1; i <= 5; i++) applyTelemetry(ctx, ev({ vehicleId: `X-${i}`, type: 'VEHICLE_CLEARED', sequenceNo: i }));
    expect(ctx.s.queues.NORTH.length).toBe(0);
  });

  it('never queues the same vehicle twice', () => {
    const ctx = fresh();
    applyTelemetry(ctx, ev({ sequenceNo: 1, direction: 'NORTH' }));
    applyTelemetry(ctx, ev({ sequenceNo: 2, direction: 'EAST' }));
    expect(ctx.s.queues.NORTH).toHaveLength(0);
    expect(ctx.s.queues.EAST).toHaveLength(1);
  });

  it('lets a vehicle come back for a new trip after clearing', () => {
    const ctx = fresh();
    applyTelemetry(ctx, ev({ sequenceNo: 1 }));
    applyTelemetry(ctx, ev({ type: 'VEHICLE_CLEARED', sequenceNo: 2 }));
    expect(applyTelemetry(ctx, ev({ sequenceNo: 3 }))).toBe('APPLIED');
    expect(ctx.s.queues.NORTH).toHaveLength(1);
  });
});
