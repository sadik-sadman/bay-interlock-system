import type { StepContext } from './context.js';
import type { JunctionState } from './state.js';
import type { Direction, VehicleType } from './types.js';

export const TELEMETRY_EVENT_TYPES = ['VEHICLE_ARRIVED', 'VEHICLE_CLEARED'] as const;
export type TelemetryEventType = (typeof TELEMETRY_EVENT_TYPES)[number];

export interface TelemetryEvent {
  eventId: string;
  type: TelemetryEventType;
  direction: Direction;
  vehicleId: string;
  vehicleType: VehicleType;
  sequenceNo: number;
  timestamp: string;
}

export type TelemetryOutcome =
  | 'APPLIED'
  /** sequence_no not newer than one already applied for this vehicle */
  | 'STALE'
  /** CLEARED arrived before its ARRIVED: remembered, queue untouched */
  | 'CLEARED_BEFORE_ARRIVAL';

const MAX_VEHICLE_RECORDS = 2_000;

export function removeFromQueues(s: JunctionState, vehicleId: string): boolean {
  let removed = false;
  for (const queue of Object.values(s.queues)) {
    const index = queue.findIndex((v) => v.vehicleId === vehicleId);
    if (index >= 0) {
      queue.splice(index, 1);
      removed = true;
    }
  }
  return removed;
}

/**
 * Applies one (already de-duplicated) telemetry event to the queues.
 *
 * Out-of-order rule: per vehicle we keep the highest sequence_no seen. Any event
 * with a sequence_no at or below it is stale and ignored. A CLEARED that arrives
 * before its ARRIVED is remembered, so the late ARRIVED (lower sequence_no) is
 * dropped instead of leaving a ghost vehicle in the queue. Queues only lose
 * vehicles that are actually in them, so a count can never drop below zero.
 */
export function applyTelemetry(ctx: StepContext, event: TelemetryEvent): TelemetryOutcome {
  const s = ctx.s;
  const base = { eventId: event.eventId, vehicleId: event.vehicleId, vehicleType: event.vehicleType, sequenceNo: event.sequenceNo };
  const record = s.vehicles[event.vehicleId];

  if (record && event.sequenceNo <= record.lastSequenceNo) {
    ctx.log('TELEMETRY_STALE', { ...base, type: event.type, lastSequenceNo: record.lastSequenceNo }, event.direction);
    return 'STALE';
  }

  if (event.type === 'VEHICLE_ARRIVED') {
    // A newer ARRIVED supersedes any earlier one, so a vehicle is never queued twice.
    removeFromQueues(s, event.vehicleId);
    s.queues[event.direction].push({
      vehicleId: event.vehicleId,
      vehicleType: event.vehicleType,
      arrivedAt: ctx.now,
      sequenceNo: event.sequenceNo,
    });
    s.vehicles[event.vehicleId] = { lastSequenceNo: event.sequenceNo, status: 'QUEUED', direction: event.direction, updatedAt: ctx.now };
    ctx.log('VEHICLE_ARRIVED', { ...base, queueLength: s.queues[event.direction].length }, event.direction);
    return 'APPLIED';
  }

  const removed = removeFromQueues(s, event.vehicleId);
  s.vehicles[event.vehicleId] = { lastSequenceNo: event.sequenceNo, status: 'CLEARED', direction: event.direction, updatedAt: ctx.now };
  pruneVehicleRecords(s);
  if (!removed) {
    ctx.log('VEHICLE_CLEARED_BEFORE_ARRIVAL', base, event.direction);
    return 'CLEARED_BEFORE_ARRIVAL';
  }
  ctx.log('VEHICLE_CLEARED', { ...base, queueLength: s.queues[event.direction].length }, event.direction);
  return 'APPLIED';
}

/** Keeps the per-vehicle memory bounded by forgetting the oldest cleared vehicles. */
function pruneVehicleRecords(s: JunctionState): void {
  const ids = Object.keys(s.vehicles);
  if (ids.length <= MAX_VEHICLE_RECORDS) return;
  const cleared = ids
    .filter((id) => s.vehicles[id].status === 'CLEARED')
    .sort((a, b) => s.vehicles[a].updatedAt - s.vehicles[b].updatedAt);
  for (const id of cleared.slice(0, ids.length - MAX_VEHICLE_RECORDS)) delete s.vehicles[id];
}

export function queueLength(s: JunctionState, direction: Direction): number {
  return s.queues[direction].length;
}
