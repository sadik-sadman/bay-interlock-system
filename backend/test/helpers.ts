import { reduce, nextDeadline, type EngineInput, type EngineResult } from '../src/domain/engine.js';
import { findConflict } from '../src/domain/signals.js';
import { createJunctionState, type JunctionState, type TimingConfig } from '../src/domain/state.js';
import type { TelemetryEvent } from '../src/domain/telemetry.js';

/**
 * Drives the pure engine like the real actor does, with a fake clock and an
 * optional auto-acknowledging controller. Checks the safety invariant after every step.
 */
export class Sim {
  now = 0;
  state: JunctionState;
  log: EngineResult[] = [];
  autoAck: boolean;
  private seq = 0;

  constructor(timing: Partial<TimingConfig> = {}, options: { autoAck?: boolean } = {}) {
    this.autoAck = options.autoAck ?? true;
    this.state = createJunctionState('A', 'Junction A', 0, timing);
    this.send({ type: 'RECOVER' });
  }

  send(input: EngineInput): EngineResult {
    const result = reduce(this.state, input, this.now);
    for (const signals of [result.state.desired, result.state.actual]) {
      if (signals && findConflict(signals)) throw new Error(`invariant broken: ${findConflict(signals)}`);
    }
    this.state = result.state;
    this.log.push(result);
    if (this.autoAck) for (const c of result.commands) {
      if (this.state.controller.pending?.commandId === c.commandId) {
        this.send({ type: 'CONTROLLER_RESPONSE', commandId: c.commandId, result: 'ACK' });
      }
    }
    return result;
  }

  /** Moves the clock forward, ticking at every deadline on the way like the real timer would. */
  advance(ms: number): void {
    const end = this.now + ms;
    for (;;) {
      const due = nextDeadline(this.state, this.now);
      if (due === null || due > end) break;
      this.now = Math.max(this.now, due);
      this.send({ type: 'TICK' });
    }
    this.now = end;
    this.send({ type: 'TICK' });
  }

  arrive(direction: TelemetryEvent['direction'], vehicleType: TelemetryEvent['vehicleType'] = 'FORKLIFT', vehicleId = `V${++this.seq}`) {
    return this.telemetry('VEHICLE_ARRIVED', direction, vehicleType, vehicleId);
  }

  clear(direction: TelemetryEvent['direction'], vehicleId: string, vehicleType: TelemetryEvent['vehicleType'] = 'FORKLIFT') {
    return this.telemetry('VEHICLE_CLEARED', direction, vehicleType, vehicleId);
  }

  private telemetry(type: TelemetryEvent['type'], direction: TelemetryEvent['direction'], vehicleType: TelemetryEvent['vehicleType'], vehicleId: string) {
    return this.send({
      type: 'TELEMETRY',
      event: { eventId: `e${++this.seq}`, type, direction, vehicleId, vehicleType, sequenceNo: this.seq, timestamp: new Date(this.now).toISOString() },
    });
  }

  stages(): string[] {
    return this.log.flatMap((r) => r.audit.filter((a) => a.eventType === 'STAGE_CHANGED').map((a) => `${a.details.stage}:${a.details.phase ?? '-'}`));
  }
}

export const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Polls until check() is true, for tests that run on real timers. */
export async function waitFor(check: () => boolean, timeoutMs = 3_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > end) throw new Error('condition not met in time');
    await wait(10);
  }
}
