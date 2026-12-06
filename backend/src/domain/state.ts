import { ALL_RED } from './signals.js';
import type { ControllerStatus, Direction, Mode, Phase, Signals, Stage, VehicleType } from './types.js';

export interface TimingConfig {
  /** Fixed by the spec: 5 s. Configurable only so tests can run fast. */
  yellowMs: number;
  /** Fixed by the spec: 2 s. */
  allRedMs: number;
  minGreenMs: number;
  maxGreenMs: number;
  /** How long the controller has to acknowledge a command before we go DEGRADED. */
  ackTimeoutMs: number;
  /** A phase with waiting vehicles that has not been green for this long is starving. */
  starvationMs: number;
  manualDefaultMs: number;
  manualMaxMs: number;
}

export const DEFAULT_TIMING: TimingConfig = {
  yellowMs: 5_000,
  allRedMs: 2_000,
  minGreenMs: 8_000,
  maxGreenMs: 45_000,
  ackTimeoutMs: 3_000,
  starvationMs: 60_000,
  manualDefaultMs: 60_000,
  manualMaxMs: 300_000,
};

export interface QueuedVehicle {
  vehicleId: string;
  vehicleType: VehicleType;
  /** Server receive time, so device clock skew cannot affect fairness. */
  arrivedAt: number;
  sequenceNo: number;
}

export interface VehicleRecord {
  lastSequenceNo: number;
  status: 'QUEUED' | 'CLEARED';
  direction: Direction;
  updatedAt: number;
}

export interface PendingCommand {
  commandId: string;
  signals: Signals;
  issuedAt: number;
  deadline: number;
}

export interface ManualOverride {
  direction: Direction;
  phase: Phase;
  operatorId: string;
  requestedAt: number;
  expiresAt: number;
}

export interface EmergencyRequest {
  vehicleId: string;
  direction: Direction;
  phase: Phase;
  since: number;
}

export interface JunctionState {
  id: string;
  name: string;
  timing: TimingConfig;
  mode: Mode;
  stage: Stage;
  /** Phase showing GREEN or YELLOW. null during ALL_RED. */
  phase: Phase | null;
  /** Phase we are clearing towards, if a change is in progress. */
  targetPhase: Phase | null;
  stageSince: number;
  lastGreenAt: Record<Phase, number>;
  /** What we told the controller to show. */
  desired: Signals;
  /** What the controller last confirmed. null = unknown. */
  actual: Signals | null;
  controller: {
    status: ControllerStatus;
    pending: PendingCommand | null;
    lastAckAt: number | null;
    commandSeq: number;
  };
  queues: Record<Direction, QueuedVehicle[]>;
  vehicles: Record<string, VehicleRecord>;
  manual: ManualOverride | null;
  emergencies: EmergencyRequest[];
  degradedReason: string | null;
}

export function createJunctionState(
  id: string,
  name: string,
  now: number,
  timing: Partial<TimingConfig> = {},
): JunctionState {
  return {
    id,
    name,
    timing: { ...DEFAULT_TIMING, ...timing },
    mode: 'AUTOMATIC',
    stage: 'ALL_RED',
    phase: null,
    targetPhase: null,
    stageSince: now,
    lastGreenAt: { NS: now, EW: now },
    desired: { ...ALL_RED },
    actual: null,
    controller: { status: 'UNKNOWN', pending: null, lastAckAt: null, commandSeq: 0 },
    queues: { NORTH: [], SOUTH: [], EAST: [], WEST: [] },
    vehicles: {},
    manual: null,
    emergencies: [],
    degradedReason: null,
  };
}
