import type { StepContext } from './context.js';
import type { Outcome } from './engine.js';
import { isAllRed } from './signals.js';
import { phaseOf, type Direction } from './types.js';

const MIN_MANUAL_MS = 5_000;

function reject(ctx: StepContext, command: string, code: string, message: string): Outcome {
  ctx.log('COMMAND_REJECTED', { command, code, message });
  return { status: 'REJECTED', code, message };
}

/**
 * Manual override policy:
 * - Rejected while DEGRADED (controller not trusted) or while an emergency is active.
 * - The first operator holds the override until it expires or is released.
 *   Another operator asking for the other phase is rejected (CONFLICTING_OVERRIDE);
 *   asking for the phase already granted is accepted without changing ownership.
 * - The owner may change direction or extend; duration is clamped to [5 s, manualMaxMs].
 * - The override always expires; on expiry the junction returns to AUTOMATIC.
 */
export function requestManualGreen(
  ctx: StepContext,
  request: { direction: Direction; operatorId: string; durationMs?: number },
): Outcome {
  const { s, now } = ctx;
  const command = 'MANUAL_GREEN_REQUEST';
  if (s.mode === 'DEGRADED') {
    return reject(ctx, command, 'JUNCTION_DEGRADED', 'Junction is DEGRADED; the controller must be recovered first');
  }
  if (s.emergencies.length > 0) {
    return reject(ctx, command, 'EMERGENCY_ACTIVE', 'An emergency vehicle has priority; try again after it clears');
  }
  const phase = phaseOf(request.direction);
  if (s.manual && s.manual.operatorId !== request.operatorId) {
    if (s.manual.phase !== phase) {
      return reject(
        ctx,
        command,
        'CONFLICTING_OVERRIDE',
        `Override held by ${s.manual.operatorId} until ${new Date(s.manual.expiresAt).toISOString()}`,
      );
    }
    ctx.log('MANUAL_OVERRIDE_ALREADY_ACTIVE', { operatorId: request.operatorId, heldBy: s.manual.operatorId }, request.direction);
    return { status: 'ACCEPTED', code: 'ALREADY_ACTIVE', message: `Already granted to ${s.manual.operatorId}` };
  }

  const durationMs = Math.min(Math.max(request.durationMs ?? s.timing.manualDefaultMs, MIN_MANUAL_MS), s.timing.manualMaxMs);
  s.manual = { direction: request.direction, phase, operatorId: request.operatorId, requestedAt: now, expiresAt: now + durationMs };
  const from = s.mode;
  s.mode = 'MANUAL';
  ctx.log('MANUAL_OVERRIDE_ACCEPTED', { operatorId: request.operatorId, phase, durationMs, expiresAt: s.manual.expiresAt }, request.direction);
  if (from !== 'MANUAL') ctx.log('MODE_CHANGED', { from, to: 'MANUAL' });
  return { status: 'ACCEPTED' };
}

/**
 * RETURN_TO_AUTOMATIC:
 * - From MANUAL: any operator may release (handing control back to the scheduler is always safe).
 * - During EMERGENCY: clears the suspended manual override; the emergency continues.
 * - From DEGRADED: this is the operator reset. Allowed only when the controller is ONLINE,
 *   has nothing pending and has confirmed ALL_RED. A full ALL_RED clearance then runs again.
 */
export function returnToAutomatic(ctx: StepContext, operatorId: string): Outcome {
  const { s, now } = ctx;
  if (s.mode === 'DEGRADED') {
    if (s.controller.status !== 'ONLINE' || s.controller.pending || !isAllRed(s.actual)) {
      return reject(ctx, 'RETURN_TO_AUTOMATIC', 'CONTROLLER_NOT_READY', 'Controller must be online and confirm ALL_RED before leaving DEGRADED');
    }
    const to = s.emergencies.length > 0 ? 'EMERGENCY' : 'AUTOMATIC';
    s.mode = to;
    s.degradedReason = null;
    s.stageSince = now;
    ctx.log('MODE_CHANGED', { from: 'DEGRADED', to, reason: 'OPERATOR_RESET', operatorId });
    return { status: 'ACCEPTED' };
  }
  if (s.manual) {
    ctx.log('MANUAL_OVERRIDE_RELEASED', { operatorId, heldBy: s.manual.operatorId }, s.manual.direction);
    s.manual = null;
  }
  if (s.mode === 'MANUAL') {
    s.mode = 'AUTOMATIC';
    ctx.log('MODE_CHANGED', { from: 'MANUAL', to: 'AUTOMATIC', reason: 'OPERATOR_RELEASE', operatorId });
  }
  return { status: 'ACCEPTED' };
}

/**
 * Emergency policy:
 * - Preempts AUTOMATIC and MANUAL immediately (no min-green wait), always through YELLOW and ALL_RED.
 * - A manual override is suspended, not cancelled; its expiry clock keeps running.
 * - Several emergencies are served first come, first served.
 * - While DEGRADED the junction stays ALL_RED; the request is kept and served after the reset.
 */
export function emergencyArrived(ctx: StepContext, vehicleId: string, direction: Direction): void {
  const { s, now } = ctx;
  s.emergencies = s.emergencies.filter((e) => e.vehicleId !== vehicleId);
  s.emergencies.push({ vehicleId, direction, phase: phaseOf(direction), since: now });
  ctx.log('EMERGENCY_PREEMPTION_REQUESTED', { vehicleId, phase: phaseOf(direction), position: s.emergencies.length }, direction);
  if (s.mode === 'DEGRADED') {
    ctx.log('EMERGENCY_HELD_DEGRADED', { vehicleId }, direction);
    return;
  }
  if (s.mode !== 'EMERGENCY') {
    ctx.log('MODE_CHANGED', { from: s.mode, to: 'EMERGENCY', vehicleId });
    s.mode = 'EMERGENCY';
  }
}

export function vehicleLeft(ctx: StepContext, vehicleId: string): void {
  const { s } = ctx;
  const before = s.emergencies.length;
  s.emergencies = s.emergencies.filter((e) => e.vehicleId !== vehicleId);
  if (before === s.emergencies.length) return;
  ctx.log('EMERGENCY_CLEARED', { vehicleId, remaining: s.emergencies.length });
  if (s.emergencies.length === 0 && s.mode === 'EMERGENCY') {
    const to = s.manual ? 'MANUAL' : 'AUTOMATIC';
    s.mode = to;
    ctx.log('MODE_CHANGED', { from: 'EMERGENCY', to, reason: 'EMERGENCY_CLEARED' });
  }
}
