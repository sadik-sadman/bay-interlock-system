import type { AuditDraft } from '../domain/context.js';
import type { JunctionState } from '../domain/state.js';
import type { TelemetryEvent } from '../domain/telemetry.js';
import type { Direction, Mode } from '../domain/types.js';

export interface StoredJunction {
  state: JunctionState;
  version: number;
}

export interface ProcessedTelemetry {
  event: TelemetryEvent;
  outcome: string;
}

export interface CommitRequest {
  state: JunctionState;
  expectedVersion: number;
  audit: AuditDraft[];
  telemetry?: ProcessedTelemetry;
}

export interface AuditRecord {
  id: number;
  junctionId: string;
  occurredAt: string;
  eventType: string;
  direction: Direction | null;
  mode: Mode;
  details: Record<string, unknown>;
}

export interface HistoryFilter {
  eventTypes?: string[];
  direction?: Direction;
  mode?: Mode;
  beforeId?: number;
  limit?: number;
}

export class ConcurrencyConflictError extends Error {
  constructor(junctionId: string, expected: number) {
    super(`junction ${junctionId} changed since version ${expected}`);
    this.name = 'ConcurrencyConflictError';
  }
}

export class DuplicateEventError extends Error {
  constructor(eventId: string) {
    super(`telemetry event ${eventId} already processed`);
    this.name = 'DuplicateEventError';
  }
}

export class JunctionExistsError extends Error {
  constructor(id: string) {
    super(`junction ${id} already exists`);
    this.name = 'JunctionExistsError';
  }
}

/** Persistence port used by the application layer. Postgres in production, memory in unit tests. */
export interface JunctionRepository {
  loadAll(): Promise<StoredJunction[]>;
  create(state: JunctionState, audit: AuditDraft[]): Promise<void>;
  hasTelemetryEvent(eventId: string): Promise<boolean>;
  /** Saves state, audit rows and the processed event atomically. Returns the new version. */
  commit(request: CommitRequest): Promise<number>;
  history(junctionId: string, filter: HistoryFilter): Promise<AuditRecord[]>;
}

/** Outbound port to the physical (here: simulated) signal controller. */
export interface ControllerPort {
  send(command: import('../domain/context.js').ControllerCommand): void;
}
