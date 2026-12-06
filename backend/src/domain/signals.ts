import { DIRECTIONS, PHASE_DIRECTIONS, type Phase, type Signals, type SignalState, type Stage } from './types.js';

export class SafetyViolationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SafetyViolationError';
  }
}

export function uniformSignals(state: SignalState): Signals {
  return { NORTH: state, SOUTH: state, EAST: state, WEST: state };
}

export const ALL_RED: Readonly<Signals> = Object.freeze(uniformSignals('RED'));

/** The only way signal colours are produced: from a stage and the phase holding right-of-way. */
export function signalsFor(stage: Stage, phase: Phase | null): Signals {
  const signals = uniformSignals('RED');
  if (stage === 'ALL_RED' || phase === null) return signals;
  for (const direction of PHASE_DIRECTIONS[phase]) {
    signals[direction] = stage === 'GREEN' ? 'GREEN' : 'YELLOW';
  }
  return signals;
}

/**
 * Invariant 1: NORTH/SOUTH and EAST/WEST never hold right-of-way together.
 * Stricter than the spec on purpose: YELLOW also counts as right-of-way,
 * because a vehicle may still legally be entering the junction on yellow.
 */
export function findConflict(signals: Signals): string | null {
  const nsActive = signals.NORTH !== 'RED' || signals.SOUTH !== 'RED';
  const ewActive = signals.EAST !== 'RED' || signals.WEST !== 'RED';
  if (nsActive && ewActive) {
    return `conflicting right-of-way: ${DIRECTIONS.map((d) => `${d}=${signals[d]}`).join(', ')}`;
  }
  return null;
}

export function assertSafe(signals: Signals): void {
  const conflict = findConflict(signals);
  if (conflict) throw new SafetyViolationError(conflict);
}

export function isAllRed(signals: Signals | null): boolean {
  return signals !== null && DIRECTIONS.every((d) => signals[d] === 'RED');
}

export function signalsEqual(a: Signals | null, b: Signals | null): boolean {
  if (a === null || b === null) return a === b;
  return DIRECTIONS.every((d) => a[d] === b[d]);
}

const LEGAL_NEXT: Record<Stage, readonly Stage[]> = {
  GREEN: ['YELLOW'],
  YELLOW: ['ALL_RED'],
  ALL_RED: ['GREEN', 'ALL_RED'],
};

/**
 * Invariant 2: GREEN -> YELLOW -> ALL_RED -> GREEN. GREEN -> GREEN is impossible.
 * A fail-safe may force ALL_RED from any stage (used only when the controller is not trusted).
 */
export function assertLegalTransition(from: Stage, to: Stage, options: { failSafe?: boolean } = {}): void {
  if (options.failSafe && to === 'ALL_RED') return;
  if (!LEGAL_NEXT[from].includes(to)) {
    throw new SafetyViolationError(`illegal stage transition ${from} -> ${to}`);
  }
}
