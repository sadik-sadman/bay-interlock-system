import type { JunctionState, PendingCommand } from './state.js';
import type { Direction, Mode } from './types.js';

export interface AuditDraft {
  at: number;
  eventType: string;
  direction: Direction | null;
  mode: Mode;
  details: Record<string, unknown>;
}

export interface ControllerCommand extends PendingCommand {
  junctionId: string;
}

/** Mutable working copy for one engine step. Collects audit entries and controller commands. */
export class StepContext {
  readonly audit: AuditDraft[] = [];
  readonly commands: ControllerCommand[] = [];

  constructor(
    readonly s: JunctionState,
    readonly now: number,
  ) {}

  log(eventType: string, details: Record<string, unknown> = {}, direction: Direction | null = null): void {
    this.audit.push({ at: this.now, eventType, direction, mode: this.s.mode, details });
  }
}
