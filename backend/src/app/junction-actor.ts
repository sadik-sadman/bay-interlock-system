import { EventEmitter } from 'node:events';
import type { AuditDraft } from '../domain/context.js';
import { nextDeadline, reduce, type EngineInput, type Outcome } from '../domain/engine.js';
import { SafetyViolationError } from '../domain/signals.js';
import type { JunctionState } from '../domain/state.js';
import { ConcurrencyConflictError, DuplicateEventError, type ControllerPort, type JunctionRepository, type StoredJunction } from './ports.js';

export interface DispatchResult {
  outcome: Outcome;
  state: JunctionState;
  version: number;
}

export interface ActorDeps {
  repo: JunctionRepository;
  controller: ControllerPort;
  clock: () => number;
  onError?: (err: unknown) => void;
}

const DUPLICATE: Outcome = { status: 'IGNORED', code: 'DUPLICATE_EVENT', message: 'event_id already processed' };

/**
 * One actor per junction. Every input (telemetry, command, controller response, timer tick)
 * goes through a single FIFO mailbox, so the engine only ever sees one input at a time for a
 * junction: events arriving milliseconds apart are serialized, never interleaved.
 *
 * Per input: run the pure engine -> commit state + audit (+ telemetry event) in one transaction
 * -> only then send controller commands and arm the next timer (write-ahead).
 * Different junctions have different actors and run in parallel.
 */
export class JunctionActor extends EventEmitter {
  private state: JunctionState;
  private version: number;
  private tail: Promise<unknown> = Promise.resolve();
  private timer: NodeJS.Timeout | null = null;
  private stopped = false;

  constructor(stored: StoredJunction, private readonly deps: ActorDeps) {
    super();
    this.state = stored.state;
    this.version = stored.version;
  }

  get id(): string {
    return this.state.id;
  }

  snapshot(): { state: JunctionState; version: number } {
    return { state: this.state, version: this.version };
  }

  dispatch(input: EngineInput): Promise<DispatchResult> {
    const run = this.tail.then(() => this.process(input));
    this.tail = run.catch(() => undefined);
    return run;
  }

  /** Resolves once every input queued so far has been processed. */
  idle(): Promise<void> {
    return this.tail.then(() => undefined);
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private async process(input: EngineInput): Promise<DispatchResult> {
    if (this.stopped) throw new Error(`junction ${this.id} actor is stopped`);
    const { repo, clock } = this.deps;
    const now = clock();

    if (input.type === 'TELEMETRY' && (await repo.hasTelemetryEvent(input.event.eventId))) {
      return this.recordDuplicate(input.event.eventId, input.event.direction, now);
    }

    let result;
    try {
      result = reduce(this.state, input, now);
    } catch (err) {
      if (!(err instanceof SafetyViolationError)) throw err;
      // A bug must never reach the lights: drop the input and fail safe instead.
      result = reduce(this.state, { type: 'FAIL_SAFE', reason: 'SAFETY_VIOLATION_BLOCKED', details: { error: err.message, input: input.type } }, now);
    }

    try {
      this.version = await repo.commit({
        state: result.state,
        expectedVersion: this.version,
        audit: result.audit,
        telemetry: input.type === 'TELEMETRY' ? { event: input.event, outcome: result.outcome.telemetry ?? 'APPLIED' } : undefined,
      });
    } catch (err) {
      if (err instanceof DuplicateEventError && input.type === 'TELEMETRY') {
        return this.recordDuplicate(input.event.eventId, input.event.direction, now);
      }
      if (err instanceof ConcurrencyConflictError) await this.reload();
      throw err;
    }

    this.state = result.state;
    for (const command of result.commands) this.deps.controller.send(command);
    this.armTimer();
    this.emit('change', { state: this.state, version: this.version, audit: result.audit });
    return { outcome: result.outcome, state: this.state, version: this.version };
  }

  private async recordDuplicate(eventId: string, direction: AuditDraft['direction'], now: number): Promise<DispatchResult> {
    const audit: AuditDraft[] = [{ at: now, eventType: 'TELEMETRY_DUPLICATE', direction, mode: this.state.mode, details: { eventId } }];
    this.version = await this.deps.repo.commit({ state: this.state, expectedVersion: this.version, audit });
    this.emit('change', { state: this.state, version: this.version, audit });
    return { outcome: { ...DUPLICATE, telemetry: undefined }, state: this.state, version: this.version };
  }

  /** Someone else wrote this junction (e.g. a second process). Take their version as the truth. */
  private async reload(): Promise<void> {
    const fresh = (await this.deps.repo.loadAll()).find((j) => j.state.id === this.id);
    if (fresh) {
      this.state = fresh.state;
      this.version = fresh.version;
      this.armTimer();
    }
  }

  /** Non-blocking timer: nothing ever sleeps; the next TICK is just another mailbox message. */
  private armTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.stopped) return;
    const now = this.deps.clock();
    const due = nextDeadline(this.state, now);
    if (due === null) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.dispatch({ type: 'TICK' }).catch((err) => this.deps.onError?.(err));
    }, Math.max(0, due - now));
  }
}
