import type { ControllerCommand } from '../domain/context.js';
import type { ControllerResult } from '../domain/engine.js';
import type { ControllerPort } from '../app/ports.js';

export type SimulatedResponse = 'ACK' | 'NACK' | 'OFFLINE' | 'DELAYED_ACK';

export interface ControllerSettings {
  /** When true, every command is acknowledged automatically after ackDelayMs. */
  autoAck: boolean;
  ackDelayMs: number;
  /** An OFFLINE controller answers nothing until an operator simulates an ACK again. */
  online: boolean;
}

export type ResponseHandler = (junctionId: string, commandId: string, result: ControllerResult) => void;

const DEFAULT_SETTINGS: ControllerSettings = { autoAck: true, ackDelayMs: 300, online: true };

/**
 * Stands in for the PLC at each junction. Commands are "sent" here; responses come back
 * asynchronously (setTimeout), like a real fieldbus round trip. Never blocks the caller.
 */
export class SimulatedController implements ControllerPort {
  private readonly settings = new Map<string, ControllerSettings>();
  private readonly timers = new Set<NodeJS.Timeout>();
  private handler: ResponseHandler = () => undefined;

  onResponse(handler: ResponseHandler): void {
    this.handler = handler;
  }

  getSettings(junctionId: string): ControllerSettings {
    let s = this.settings.get(junctionId);
    if (!s) {
      s = { ...DEFAULT_SETTINGS };
      this.settings.set(junctionId, s);
    }
    return s;
  }

  updateSettings(junctionId: string, patch: Partial<ControllerSettings>): ControllerSettings {
    const next = { ...this.getSettings(junctionId), ...patch };
    this.settings.set(junctionId, next);
    return next;
  }

  send(command: ControllerCommand): void {
    const s = this.getSettings(command.junctionId);
    if (s.autoAck && s.online) this.later(s.ackDelayMs, () => this.handler(command.junctionId, command.commandId, 'ACK'));
  }

  /**
   * Operator-driven response for the given (normally the currently pending) command.
   * DELAYED_ACK answers after delayMs; if that is longer than the ACK timeout the engine will
   * already have gone DEGRADED and will ignore the late ACK as stale.
   */
  simulate(junctionId: string, commandId: string | null, response: SimulatedResponse, delayMs = 0): void {
    const s = this.getSettings(junctionId);
    if (response === 'OFFLINE') s.online = false;
    if (response === 'ACK' || response === 'DELAYED_ACK') s.online = true;
    if (!commandId) return;
    const result: ControllerResult = response === 'DELAYED_ACK' ? 'ACK' : response;
    this.later(response === 'DELAYED_ACK' ? delayMs : 0, () => this.handler(junctionId, commandId, result));
  }

  stop(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
  }

  private later(ms: number, fn: () => void): void {
    const t = setTimeout(() => {
      this.timers.delete(t);
      fn();
    }, ms);
    this.timers.add(t);
  }
}
