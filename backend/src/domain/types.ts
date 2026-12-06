// Domain engine types. Nothing in src/domain may import HTTP, database or timer code.

export const DIRECTIONS = ['NORTH', 'SOUTH', 'EAST', 'WEST'] as const;
export type Direction = (typeof DIRECTIONS)[number];

/** A phase is a pair of non-conflicting approaches that may share right-of-way. */
export const PHASES = ['NS', 'EW'] as const;
export type Phase = (typeof PHASES)[number];

export const PHASE_DIRECTIONS: Record<Phase, readonly Direction[]> = {
  NS: ['NORTH', 'SOUTH'],
  EW: ['EAST', 'WEST'],
};

export function phaseOf(direction: Direction): Phase {
  return direction === 'NORTH' || direction === 'SOUTH' ? 'NS' : 'EW';
}

export function otherPhase(phase: Phase): Phase {
  return phase === 'NS' ? 'EW' : 'NS';
}

export const SIGNAL_STATES = ['GREEN', 'YELLOW', 'RED'] as const;
export type SignalState = (typeof SIGNAL_STATES)[number];
export type Signals = Record<Direction, SignalState>;

/** Stage of the clearance cycle: GREEN -> YELLOW -> ALL_RED -> GREEN. */
export const STAGES = ['GREEN', 'YELLOW', 'ALL_RED'] as const;
export type Stage = (typeof STAGES)[number];

export const MODES = ['AUTOMATIC', 'MANUAL', 'EMERGENCY', 'DEGRADED'] as const;
export type Mode = (typeof MODES)[number];

/** Ordered from highest to lowest priority. */
export const VEHICLE_TYPES = ['EMERGENCY', 'TRUCK', 'FORKLIFT', 'EMPLOYEE_VEHICLE'] as const;
export type VehicleType = (typeof VEHICLE_TYPES)[number];

export type ControllerStatus = 'ONLINE' | 'OFFLINE' | 'FAULT' | 'UNKNOWN';
