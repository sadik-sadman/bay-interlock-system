import type { JunctionState } from './state.js';
import { otherPhase, PHASE_DIRECTIONS, PHASES, type Phase, type VehicleType } from './types.js';

/**
 * Scoring formula (see README "Scheduling & State Machine"):
 *
 *   score(phase) = QUEUE_WEIGHT * queued
 *                + sum over queued vehicles of PRIORITY_WEIGHT[type]
 *                + WAIT_WEIGHT * sum over queued vehicles of min(waitSeconds, MAX_WAIT_SECONDS)
 *                + (starving ? STARVATION_BONUS : 0)
 *
 * A phase is starving when it has waiting vehicles and has not been green for timing.starvationMs.
 */
export const PRIORITY_WEIGHT: Record<VehicleType, number> = {
  EMERGENCY: 100,
  TRUCK: 8,
  FORKLIFT: 5,
  EMPLOYEE_VEHICLE: 2,
};
export const QUEUE_WEIGHT = 3;
export const WAIT_WEIGHT = 0.5;
export const MAX_WAIT_SECONDS = 300;
export const STARVATION_BONUS = 1_000;

export interface PhaseScore {
  phase: Phase;
  queued: number;
  priority: number;
  wait: number;
  starving: boolean;
  total: number;
}

export function vehiclesIn(s: JunctionState, phase: Phase) {
  return PHASE_DIRECTIONS[phase].flatMap((d) => s.queues[d]);
}

export function phaseScore(s: JunctionState, phase: Phase, now: number): PhaseScore {
  const vehicles = vehiclesIn(s, phase);
  const queued = vehicles.length;
  const priority = vehicles.reduce((sum, v) => sum + PRIORITY_WEIGHT[v.vehicleType], 0);
  const waitSeconds = vehicles.reduce((sum, v) => sum + Math.min(Math.max(0, now - v.arrivedAt) / 1000, MAX_WAIT_SECONDS), 0);
  const wait = WAIT_WEIGHT * waitSeconds;
  const holdsGreen = s.stage === 'GREEN' && s.phase === phase;
  const starving = queued > 0 && !holdsGreen && now - s.lastGreenAt[phase] >= s.timing.starvationMs;
  const total = QUEUE_WEIGHT * queued + priority + wait + (starving ? STARVATION_BONUS : 0);
  return { phase, queued, priority, wait, starving, total: Math.round(total * 100) / 100 };
}

export function scoreAll(s: JunctionState, now: number): Record<Phase, PhaseScore> {
  return { NS: phaseScore(s, 'NS', now), EW: phaseScore(s, 'EW', now) };
}

/**
 * Automatic mode, while a phase is GREEN: returns the phase to switch to, or null to stay.
 * - Never before minGreen (stops flapping).
 * - Never towards an empty phase.
 * - Always after maxGreen if the other side is waiting.
 * - Otherwise only when the other side scores strictly higher (ties keep the current green).
 */
export function chooseSwitch(s: JunctionState, now: number): Phase | null {
  if (s.stage !== 'GREEN' || s.phase === null) return null;
  const greenFor = now - s.stageSince;
  if (greenFor < s.timing.minGreenMs) return null;
  const other = otherPhase(s.phase);
  const challenger = phaseScore(s, other, now);
  if (challenger.queued === 0) return null;
  if (greenFor >= s.timing.maxGreenMs) return other;
  return challenger.total > phaseScore(s, s.phase, now).total ? other : null;
}

/** From ALL_RED with no target: highest score wins; ties go to the phase that waited longest. */
export function choosePhaseFromAllRed(s: JunctionState, now: number): Phase {
  const [a, b] = PHASES.map((p) => phaseScore(s, p, now));
  if (a.total !== b.total) return a.total > b.total ? a.phase : b.phase;
  return s.lastGreenAt.NS <= s.lastGreenAt.EW ? 'NS' : 'EW';
}
