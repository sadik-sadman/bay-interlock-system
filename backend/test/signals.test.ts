import { describe, expect, it } from 'vitest';
import {
  assertLegalTransition,
  assertSafe,
  findConflict,
  isAllRed,
  SafetyViolationError,
  signalsFor,
  uniformSignals,
} from '../src/domain/signals.js';
import { PHASES, SIGNAL_STATES, STAGES, type Signals } from '../src/domain/types.js';

describe('signalsFor', () => {
  it('gives green only to the phase holding right-of-way', () => {
    expect(signalsFor('GREEN', 'NS')).toEqual({ NORTH: 'GREEN', SOUTH: 'GREEN', EAST: 'RED', WEST: 'RED' });
    expect(signalsFor('YELLOW', 'EW')).toEqual({ NORTH: 'RED', SOUTH: 'RED', EAST: 'YELLOW', WEST: 'YELLOW' });
    expect(isAllRed(signalsFor('ALL_RED', null))).toBe(true);
  });

  it('never produces a conflicting set for any stage and phase', () => {
    for (const stage of STAGES) for (const phase of [...PHASES, null]) {
      expect(findConflict(signalsFor(stage, phase))).toBeNull();
    }
  });
});

describe('no conflicting greens', () => {
  it('rejects NORTH and EAST green together', () => {
    const bad: Signals = { ...uniformSignals('RED'), NORTH: 'GREEN', EAST: 'GREEN' };
    expect(() => assertSafe(bad)).toThrow(SafetyViolationError);
  });

  it('treats yellow as right-of-way too', () => {
    expect(findConflict({ NORTH: 'YELLOW', SOUTH: 'RED', EAST: 'GREEN', WEST: 'RED' })).not.toBeNull();
  });

  it('accepts every combination where at most one axis is active', () => {
    for (const n of SIGNAL_STATES) for (const s of SIGNAL_STATES) {
      expect(findConflict({ NORTH: n, SOUTH: s, EAST: 'RED', WEST: 'RED' })).toBeNull();
    }
  });
});

describe('clearance sequence', () => {
  it('allows GREEN -> YELLOW -> ALL_RED -> GREEN', () => {
    expect(() => assertLegalTransition('GREEN', 'YELLOW')).not.toThrow();
    expect(() => assertLegalTransition('YELLOW', 'ALL_RED')).not.toThrow();
    expect(() => assertLegalTransition('ALL_RED', 'GREEN')).not.toThrow();
  });

  it('forbids skipping clearance', () => {
    expect(() => assertLegalTransition('GREEN', 'GREEN')).toThrow(SafetyViolationError);
    expect(() => assertLegalTransition('GREEN', 'ALL_RED')).toThrow(SafetyViolationError);
    expect(() => assertLegalTransition('YELLOW', 'GREEN')).toThrow(SafetyViolationError);
  });

  it('lets only a fail-safe jump straight to ALL_RED', () => {
    expect(() => assertLegalTransition('GREEN', 'ALL_RED', { failSafe: true })).not.toThrow();
  });
});
