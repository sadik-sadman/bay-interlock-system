import type { AuditDraft } from '../domain/context.js';
import type { JunctionState } from '../domain/state.js';
import {
  ConcurrencyConflictError,
  DuplicateEventError,
  JunctionExistsError,
  type AuditRecord,
  type CommitRequest,
  type HistoryFilter,
  type JunctionRepository,
  type StoredJunction,
} from '../app/ports.js';

/** Same contract as PgRepository, kept in memory. Used by fast unit tests. */
export class MemoryRepository implements JunctionRepository {
  private junctions = new Map<string, StoredJunction>();
  private events = new Set<string>();
  private audit: AuditRecord[] = [];

  async loadAll(): Promise<StoredJunction[]> {
    return [...this.junctions.values()].map((j) => structuredClone(j));
  }

  async create(state: JunctionState, audit: AuditDraft[]): Promise<void> {
    if (this.junctions.has(state.id)) throw new JunctionExistsError(state.id);
    this.junctions.set(state.id, { state: structuredClone(state), version: 0 });
    this.append(state.id, audit);
  }

  async hasTelemetryEvent(eventId: string): Promise<boolean> {
    return this.events.has(eventId);
  }

  async commit({ state, expectedVersion, audit, telemetry }: CommitRequest): Promise<number> {
    if (telemetry && this.events.has(telemetry.event.eventId)) throw new DuplicateEventError(telemetry.event.eventId);
    const current = this.junctions.get(state.id);
    if (!current || current.version !== expectedVersion) throw new ConcurrencyConflictError(state.id, expectedVersion);
    if (telemetry) this.events.add(telemetry.event.eventId);
    const version = expectedVersion + 1;
    this.junctions.set(state.id, { state: structuredClone(state), version });
    this.append(state.id, audit);
    return version;
  }

  async history(junctionId: string, filter: HistoryFilter): Promise<AuditRecord[]> {
    return this.audit
      .filter((a) => a.junctionId === junctionId)
      .filter((a) => !filter.eventTypes?.length || filter.eventTypes.includes(a.eventType))
      .filter((a) => !filter.direction || a.direction === filter.direction)
      .filter((a) => !filter.mode || a.mode === filter.mode)
      .filter((a) => !filter.beforeId || a.id < filter.beforeId)
      .reverse()
      .slice(0, filter.limit ?? 100);
  }

  private append(junctionId: string, audit: AuditDraft[]): void {
    for (const a of audit) {
      this.audit.push({
        id: this.audit.length + 1,
        junctionId,
        occurredAt: new Date(a.at).toISOString(),
        eventType: a.eventType,
        direction: a.direction,
        mode: a.mode,
        details: structuredClone(a.details),
      });
    }
  }
}
