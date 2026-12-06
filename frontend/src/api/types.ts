export type Direction = 'NORTH' | 'SOUTH' | 'EAST' | 'WEST';
export const DIRECTIONS: Direction[] = ['NORTH', 'SOUTH', 'EAST', 'WEST'];
export type Phase = 'NS' | 'EW';
export type SignalState = 'GREEN' | 'YELLOW' | 'RED';
export type Signals = Record<Direction, SignalState>;
export type Mode = 'AUTOMATIC' | 'MANUAL' | 'EMERGENCY' | 'DEGRADED';
export const MODES: Mode[] = ['AUTOMATIC', 'MANUAL', 'EMERGENCY', 'DEGRADED'];
export type Stage = 'GREEN' | 'YELLOW' | 'ALL_RED';
export type VehicleType = 'EMERGENCY' | 'TRUCK' | 'FORKLIFT' | 'EMPLOYEE_VEHICLE';
export const VEHICLE_TYPES: VehicleType[] = ['EMERGENCY', 'TRUCK', 'FORKLIFT', 'EMPLOYEE_VEHICLE'];

export interface QueuedVehicle {
  vehicle_id: string;
  vehicle_type: VehicleType;
  arrived_at: string;
}

export interface PhaseScore {
  total: number;
  queued: number;
  priority: number;
  wait: number;
  starving: boolean;
}

export interface Junction {
  id: string;
  name: string;
  version: number;
  mode: Mode;
  stage: Stage;
  phase: Phase | null;
  target_phase: Phase | null;
  stage_since: string;
  degraded_reason: string | null;
  desired_signals: Signals;
  actual_signals: Signals | null;
  queues: Record<Direction, { count: number; vehicles: QueuedVehicle[] }>;
  scores: Record<Phase, PhaseScore>;
  manual_override: { direction: Direction; operator_id: string; expires_at: string } | null;
  emergencies: { vehicle_id: string; direction: Direction; since: string }[];
  controller: {
    status: 'ONLINE' | 'OFFLINE' | 'FAULT' | 'UNKNOWN';
    pending_command: { command_id: string; signals: Signals; issued_at: string; deadline: string } | null;
    last_ack_at: string | null;
    simulator: { auto_ack: boolean; ack_delay_ms: number; online: boolean };
  };
  timing: { yellow_ms: number; all_red_ms: number; min_green_ms: number; max_green_ms: number; ack_timeout_ms: number };
}

export interface Outcome {
  status: 'ACCEPTED' | 'REJECTED' | 'IGNORED';
  code?: string;
  message?: string;
  telemetry?: string;
}

export interface AuditItem {
  id: number;
  junction_id: string;
  occurred_at: string;
  event_type: string;
  direction: Direction | null;
  mode: Mode;
  details: Record<string, unknown>;
}
