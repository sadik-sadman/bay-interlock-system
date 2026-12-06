import { StepContext, type AuditDraft, type ControllerCommand } from './context.js';
import { chooseSwitch, choosePhaseFromAllRed, vehiclesIn } from './scheduler.js';
import { ALL_RED, assertLegalTransition, assertSafe, findConflict, isAllRed, SafetyViolationError, signalsEqual, signalsFor } from './signals.js';
import type { JunctionState } from './state.js';
import { emergencyArrived, requestManualGreen, returnToAutomatic, vehicleLeft } from './overrides.js';
import { applyTelemetry, type TelemetryEvent, type TelemetryOutcome } from './telemetry.js';
import { otherPhase, type Direction, type Phase, type Signals, type Stage } from './types.js';

export type ControllerResult = 'ACK' | 'NACK' | 'OFFLINE';

export type EngineInput =
  | { type: 'TICK' }
  | { type: 'RECOVER' }
  | { type: 'TELEMETRY'; event: TelemetryEvent }
  | { type: 'CONTROLLER_RESPONSE'; commandId: string; result: ControllerResult; reportedSignals?: Signals }
  | { type: 'MANUAL_GREEN_REQUEST'; direction: Direction; operatorId: string; durationMs?: number }
  | { type: 'RETURN_TO_AUTOMATIC'; operatorId: string }
  | { type: 'FAIL_SAFE'; reason: string; details?: Record<string, unknown> };

export interface Outcome {
  status: 'ACCEPTED' | 'REJECTED' | 'IGNORED';
  code?: string;
  message?: string;
  telemetry?: TelemetryOutcome;
}

export interface EngineResult {
  state: JunctionState;
  audit: AuditDraft[];
  commands: ControllerCommand[];
  outcome: Outcome;
}

/**
 * The whole domain engine as one pure function: (state, input, now) -> new state + side effects to perform.
 * The caller persists the state and audit entries, then sends the commands and schedules nextDeadline().
 */
export function reduce(previous: JunctionState, input: EngineInput, now: number): EngineResult {
  const ctx = new StepContext(structuredClone(previous), now);
  let outcome: Outcome = { status: 'ACCEPTED' };

  switch (input.type) {
    case 'TICK':
      break;
    case 'RECOVER':
      recover(ctx);
      break;
    case 'TELEMETRY': {
      const telemetry = applyTelemetry(ctx, input.event);
      const { event } = input;
      if (telemetry === 'APPLIED' && event.type === 'VEHICLE_ARRIVED' && event.vehicleType === 'EMERGENCY') {
        emergencyArrived(ctx, event.vehicleId, event.direction);
      } else if (telemetry === 'APPLIED' && event.type === 'VEHICLE_ARRIVED') {
        vehicleLeft(ctx, event.vehicleId); // re-arrival as a non-emergency vehicle
      } else if (telemetry !== 'STALE' && event.type === 'VEHICLE_CLEARED') {
        vehicleLeft(ctx, event.vehicleId);
      }
      outcome = { status: telemetry === 'STALE' ? 'IGNORED' : 'ACCEPTED', telemetry };
      break;
    }
    case 'CONTROLLER_RESPONSE':
      outcome = handleControllerResponse(ctx, input.commandId, input.result, input.reportedSignals);
      break;
    case 'MANUAL_GREEN_REQUEST':
      outcome = requestManualGreen(ctx, input);
      break;
    case 'RETURN_TO_AUTOMATIC':
      outcome = returnToAutomatic(ctx, input.operatorId);
      break;
    case 'FAIL_SAFE':
      enterDegraded(ctx, input.reason, input.details);
      break;
  }

  advance(ctx);
  return { state: ctx.s, audit: ctx.audit, commands: ctx.commands, outcome };
}

// ---------------------------------------------------------------------------------------------
// Stage machine
// ---------------------------------------------------------------------------------------------

function advance(ctx: StepContext): void {
  // Each step makes at most one change; loop until nothing more is due right now.
  for (let i = 0; i < 16 && step(ctx); i++);
}

function step(ctx: StepContext): boolean {
  const { s, now } = ctx;
  const pending = s.controller.pending;

  if (pending && now >= pending.deadline) {
    handleAckTimeout(ctx);
    return true;
  }
  if (s.manual && now >= s.manual.expiresAt) {
    expireManual(ctx);
    return true;
  }
  if (s.mode === 'DEGRADED') return false;
  // Invariant 4: never build on a state the controller has not confirmed.
  if (pending) return false;

  const override = overridePhase(s);
  if (s.stage !== 'GREEN' && override && s.targetPhase !== override) {
    ctx.log('TARGET_CHANGED', { from: s.targetPhase, to: override });
    s.targetPhase = override;
  }

  switch (s.stage) {
    case 'YELLOW':
      if (now - s.stageSince < s.timing.yellowMs) return false;
      enterStage(ctx, 'ALL_RED', null);
      return true;

    case 'ALL_RED': {
      if (now - s.stageSince < s.timing.allRedMs) return false;
      const target = s.targetPhase ?? choosePhaseFromAllRed(s, now);
      enterStage(ctx, 'GREEN', target);
      s.targetPhase = null;
      s.lastGreenAt[target] = now;
      return true;
    }

    case 'GREEN': {
      const want = override ?? (s.mode === 'AUTOMATIC' ? chooseSwitch(s, now) : null);
      if (!want || want === s.phase) return false;
      s.targetPhase = want;
      ctx.log('PHASE_CHANGE_STARTED', { from: s.phase, to: want, reason: override ? s.mode : 'SCHEDULER' });
      enterStage(ctx, 'YELLOW', s.phase);
      return true;
    }
  }
}

/** Phase demanded by an emergency (first come, first served) or an active manual override. */
export function overridePhase(s: JunctionState): Phase | null {
  if (s.emergencies.length > 0) return s.emergencies[0].phase;
  if (s.mode === 'MANUAL' && s.manual) return s.manual.phase;
  return null;
}

function enterStage(ctx: StepContext, stage: Stage, phase: Phase | null, options: { failSafe?: boolean } = {}): void {
  const { s, now } = ctx;
  assertLegalTransition(s.stage, stage, options);
  if (stage === 'GREEN' && !isAllRed(s.actual)) {
    throw new SafetyViolationError('refusing GREEN: controller has not confirmed ALL_RED');
  }
  const desired = signalsFor(stage, phase);
  assertSafe(desired);
  s.stage = stage;
  s.phase = phase;
  s.stageSince = now;
  s.desired = desired;
  ctx.log('STAGE_CHANGED', { stage, phase, targetPhase: s.targetPhase, signals: desired });
  issueCommand(ctx);
}

function issueCommand(ctx: StepContext): void {
  const { s, now } = ctx;
  s.controller.commandSeq += 1;
  const command = {
    commandId: `${s.id}-${s.controller.commandSeq}`,
    signals: { ...s.desired },
    issuedAt: now,
    deadline: now + s.timing.ackTimeoutMs,
  };
  s.controller.pending = command;
  ctx.commands.push({ junctionId: s.id, ...command });
  ctx.log('CONTROLLER_COMMAND_SENT', { commandId: command.commandId, signals: command.signals });
}

// ---------------------------------------------------------------------------------------------
// Controller: desired vs actual
// ---------------------------------------------------------------------------------------------

function handleControllerResponse(
  ctx: StepContext,
  commandId: string,
  result: ControllerResult,
  reportedSignals?: Signals,
): Outcome {
  const { s, now } = ctx;
  const pending = s.controller.pending;
  if (!pending || pending.commandId !== commandId) {
    ctx.log('CONTROLLER_RESPONSE_IGNORED', { commandId, result, reason: 'stale or unknown command' });
    return { status: 'IGNORED', code: 'STALE_COMMAND', message: `No pending command ${commandId}` };
  }

  if (result === 'ACK') {
    const actual = reportedSignals ?? pending.signals;
    s.controller.pending = null;
    s.controller.status = 'ONLINE';
    s.controller.lastAckAt = now;
    s.actual = { ...actual };
    ctx.log('CONTROLLER_ACK', { commandId, signals: actual });
    const conflict = findConflict(actual);
    if (conflict) enterDegraded(ctx, 'UNSAFE_ACTUAL_STATE', { conflict });
    else if (!signalsEqual(actual, pending.signals)) enterDegraded(ctx, 'STATE_DIVERGENCE', { desired: pending.signals, actual });
    return { status: 'ACCEPTED' };
  }

  s.controller.status = result === 'NACK' ? 'FAULT' : 'OFFLINE';
  if (result === 'OFFLINE') s.actual = null;
  ctx.log(result === 'NACK' ? 'CONTROLLER_NACK' : 'CONTROLLER_OFFLINE', { commandId });
  if (s.mode !== 'DEGRADED') {
    enterDegraded(ctx, result === 'NACK' ? 'CONTROLLER_NACK' : 'CONTROLLER_OFFLINE', { commandId });
  }
  // Already degraded: the fail-safe command stays pending and is retried when it times out.
  return { status: 'ACCEPTED' };
}

function handleAckTimeout(ctx: StepContext): void {
  const { s } = ctx;
  const timedOut = s.controller.pending!;
  s.controller.pending = null;
  s.controller.status = 'OFFLINE';
  ctx.log('CONTROLLER_ACK_TIMEOUT', { commandId: timedOut.commandId });
  if (s.mode === 'DEGRADED') {
    ctx.log('FAIL_SAFE_RETRY', {});
    issueCommand(ctx);
  } else {
    enterDegraded(ctx, 'ACK_TIMEOUT', { commandId: timedOut.commandId });
  }
}

/** Invariant 4 fallback: stop trusting the controller and demand ALL_RED until an operator resets. */
export function enterDegraded(ctx: StepContext, reason: string, details: Record<string, unknown> = {}): void {
  const { s, now } = ctx;
  const from = s.mode;
  s.mode = 'DEGRADED';
  s.degradedReason = reason;
  if (s.manual) {
    ctx.log('MANUAL_OVERRIDE_CANCELLED', { operatorId: s.manual.operatorId, reason });
    s.manual = null;
  }
  s.stage = 'ALL_RED';
  s.phase = null;
  s.targetPhase = null;
  s.stageSince = now;
  s.desired = { ...ALL_RED };
  ctx.log('MODE_CHANGED', { from, to: 'DEGRADED', reason, ...details });
  issueCommand(ctx);
}

function expireManual(ctx: StepContext): void {
  const { s } = ctx;
  ctx.log('MANUAL_OVERRIDE_EXPIRED', { operatorId: s.manual!.operatorId, direction: s.manual!.direction }, s.manual!.direction);
  s.manual = null;
  if (s.mode === 'MANUAL') {
    s.mode = 'AUTOMATIC';
    ctx.log('MODE_CHANGED', { from: 'MANUAL', to: 'AUTOMATIC', reason: 'MANUAL_EXPIRED' });
  }
}

// ---------------------------------------------------------------------------------------------
// Recovery
// ---------------------------------------------------------------------------------------------

/**
 * Called once after a restart (and when a junction is first created).
 * We do not know what happened while the process was down, so:
 * - re-send the desired signals and wait for an ACK before going further;
 * - restart any clearance stage (YELLOW / ALL_RED) from now, because a clearance may be
 *   extended safely but must never be shortened.
 */
function recover(ctx: StepContext): void {
  const { s, now } = ctx;
  const interrupted = s.controller.pending?.commandId ?? null;
  s.controller.pending = null;
  if (s.stage !== 'GREEN') s.stageSince = now;
  ctx.log('RECOVERED', { stage: s.stage, phase: s.phase, targetPhase: s.targetPhase, interruptedCommand: interrupted });
  issueCommand(ctx);
}

// ---------------------------------------------------------------------------------------------
// Timers
// ---------------------------------------------------------------------------------------------

/** Next time the engine must be ticked, or null if nothing is time-based right now. */
export function nextDeadline(s: JunctionState, now: number): number | null {
  const candidates: number[] = [];
  if (s.controller.pending) candidates.push(s.controller.pending.deadline);
  if (s.manual) candidates.push(s.manual.expiresAt);
  if (s.mode !== 'DEGRADED' && !s.controller.pending) {
    if (s.stage === 'YELLOW') candidates.push(s.stageSince + s.timing.yellowMs);
    if (s.stage === 'ALL_RED') candidates.push(s.stageSince + s.timing.allRedMs);
    if (s.stage === 'GREEN' && s.phase && s.mode === 'AUTOMATIC' && vehiclesIn(s, otherPhase(s.phase)).length > 0) {
      // First check at the end of min green; after that wait time keeps growing, so re-score every second.
      const minGreenEnd = s.stageSince + s.timing.minGreenMs;
      candidates.push(minGreenEnd > now ? minGreenEnd : now + 1_000);
    }
  }
  return candidates.length ? Math.min(...candidates) : null;
}
