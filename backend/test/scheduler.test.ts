import { describe, expect, it } from 'vitest';
import { chooseSwitch, choosePhaseFromAllRed, phaseScore, STARVATION_BONUS } from '../src/domain/scheduler.js';
import { createJunctionState, type JunctionState } from '../src/domain/state.js';
import type { Direction, VehicleType } from '../src/domain/types.js';

function greenOn(phase: 'NS' | 'EW', since = 0): JunctionState {
  const s = createJunctionState('A', 'A', 0);
  s.stage = 'GREEN';
  s.phase = phase;
  s.stageSince = since;
  s.lastGreenAt[phase] = since;
  return s;
}

function add(s: JunctionState, d: Direction, type: VehicleType, arrivedAt = 0, id = Math.random().toString(36)) {
  s.queues[d].push({ vehicleId: id, vehicleType: type, arrivedAt, sequenceNo: 1 });
}

describe('phase score', () => {
  it('adds queue size, priority and capped wait time', () => {
    const s = greenOn('NS');
    add(s, 'EAST', 'TRUCK', 0);
    add(s, 'WEST', 'FORKLIFT', 0);
    // 3*2 + (8+5) + 0.5*(10+10) = 29
    expect(phaseScore(s, 'EW', 10_000).total).toBe(29);
  });

  it('adds the starvation bonus once a waiting phase is starved', () => {
    const s = greenOn('NS', 0);
    s.lastGreenAt.EW = 0;
    add(s, 'EAST', 'EMPLOYEE_VEHICLE', 0);
    const score = phaseScore(s, 'EW', s.timing.starvationMs);
    expect(score.starving).toBe(true);
    expect(score.total).toBeGreaterThan(STARVATION_BONUS);
  });
});

describe('automatic switching', () => {
  it('holds green for the minimum time', () => {
    const s = greenOn('NS');
    add(s, 'EAST', 'TRUCK');
    expect(chooseSwitch(s, s.timing.minGreenMs - 1)).toBeNull();
    expect(chooseSwitch(s, s.timing.minGreenMs)).toBe('EW');
  });

  it('does not switch towards an empty phase', () => {
    const s = greenOn('NS');
    expect(chooseSwitch(s, 100_000)).toBeNull();
  });

  it('keeps green while the current side scores higher', () => {
    const s = greenOn('NS');
    add(s, 'NORTH', 'TRUCK');
    add(s, 'SOUTH', 'TRUCK');
    add(s, 'EAST', 'EMPLOYEE_VEHICLE');
    expect(chooseSwitch(s, s.timing.minGreenMs)).toBeNull();
  });

  it('forces a switch after max green if the other side waits', () => {
    const s = greenOn('NS');
    for (let i = 0; i < 10; i++) add(s, 'NORTH', 'TRUCK', s.timing.maxGreenMs);
    add(s, 'EAST', 'EMPLOYEE_VEHICLE', s.timing.maxGreenMs);
    expect(chooseSwitch(s, s.timing.maxGreenMs)).toBe('EW');
  });

  it('picks the busier phase from all-red, breaking ties by longest wait', () => {
    const s = createJunctionState('A', 'A', 0);
    s.lastGreenAt = { NS: 50, EW: 10 };
    expect(choosePhaseFromAllRed(s, 100)).toBe('EW');
    add(s, 'NORTH', 'FORKLIFT', 100);
    expect(choosePhaseFromAllRed(s, 100)).toBe('NS');
  });
});
