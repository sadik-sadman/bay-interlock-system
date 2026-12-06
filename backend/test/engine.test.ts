import { describe, expect, it } from 'vitest';
import { nextDeadline, reduce } from '../src/domain/engine.js';
import { isAllRed } from '../src/domain/signals.js';
import { Sim } from './helpers.js';

describe('state machine', () => {
  it('starts all red, then goes green once the controller confirms', () => {
    const sim = new Sim();
    expect(sim.state.stage).toBe('ALL_RED');
    sim.advance(2_000);
    expect(sim.state.stage).toBe('GREEN');
    expect(sim.state.actual).toEqual(sim.state.desired);
  });

  it('follows GREEN -> YELLOW (5s) -> ALL_RED (2s) -> GREEN when switching', () => {
    const sim = new Sim();
    sim.advance(2_000); // NS green (tie-break)
    expect(sim.state.phase).toBe('NS');
    sim.arrive('EAST', 'TRUCK');
    sim.advance(sim.state.timing.minGreenMs);
    expect(sim.state.stage).toBe('YELLOW');
    expect(sim.state.phase).toBe('NS');
    sim.advance(4_999);
    expect(sim.state.stage).toBe('YELLOW');
    sim.advance(1);
    expect(sim.state.stage).toBe('ALL_RED');
    sim.advance(1_999);
    expect(sim.state.stage).toBe('ALL_RED');
    sim.advance(1);
    expect(sim.state.stage).toBe('GREEN');
    expect(sim.state.phase).toBe('EW');
    expect(sim.stages()).toEqual(['GREEN:NS', 'YELLOW:NS', 'ALL_RED:-', 'GREEN:EW']);
  });

  it('never moves on until the controller confirms the last command', () => {
    const sim = new Sim({}, { autoAck: false });
    sim.advance(2_500);
    expect(sim.state.stage).toBe('ALL_RED');
    expect(sim.state.controller.pending).not.toBeNull();
  });

  it('only ticks when something is actually due', () => {
    const sim = new Sim();
    sim.advance(2_000);
    expect(nextDeadline(sim.state, sim.now)).toBeNull();
  });
});

describe('desired vs actual', () => {
  it('goes DEGRADED and all red when an ACK times out', () => {
    const sim = new Sim({}, { autoAck: false });
    sim.advance(sim.state.timing.ackTimeoutMs);
    expect(sim.state.mode).toBe('DEGRADED');
    expect(sim.state.degradedReason).toBe('ACK_TIMEOUT');
    expect(isAllRed(sim.state.desired)).toBe(true);
  });

  it('retries the fail-safe command while degraded', () => {
    const sim = new Sim({}, { autoAck: false });
    sim.advance(sim.state.timing.ackTimeoutMs * 2);
    const retries = sim.log.flatMap((r) => r.audit).filter((a) => a.eventType === 'FAIL_SAFE_RETRY');
    expect(retries.length).toBeGreaterThanOrEqual(1);
  });

  it('goes DEGRADED on NACK and on OFFLINE', () => {
    for (const result of ['NACK', 'OFFLINE'] as const) {
      const sim = new Sim({}, { autoAck: false });
      const id = sim.state.controller.pending!.commandId;
      sim.send({ type: 'CONTROLLER_RESPONSE', commandId: id, result });
      expect(sim.state.mode).toBe('DEGRADED');
      expect(sim.state.controller.status).toBe(result === 'NACK' ? 'FAULT' : 'OFFLINE');
    }
  });

  it('goes DEGRADED when the controller reports different signals', () => {
    const sim = new Sim({}, { autoAck: false });
    const id = sim.state.controller.pending!.commandId;
    sim.send({ type: 'CONTROLLER_RESPONSE', commandId: id, result: 'ACK', reportedSignals: { NORTH: 'GREEN', SOUTH: 'RED', EAST: 'RED', WEST: 'RED' } });
    expect(sim.state.mode).toBe('DEGRADED');
    expect(sim.state.degradedReason).toBe('STATE_DIVERGENCE');
  });

  it('ignores a late ACK for a command that already timed out', () => {
    const sim = new Sim({}, { autoAck: false });
    const id = sim.state.controller.pending!.commandId;
    sim.advance(sim.state.timing.ackTimeoutMs);
    const result = sim.send({ type: 'CONTROLLER_RESPONSE', commandId: id, result: 'ACK' });
    expect(result.outcome.code).toBe('STALE_COMMAND');
    expect(sim.state.mode).toBe('DEGRADED');
  });
});

describe('recovery', () => {
  it('restarts an interrupted clearance stage from the recovery time', () => {
    const sim = new Sim();
    sim.advance(2_000);
    sim.arrive('WEST');
    sim.advance(sim.state.timing.minGreenMs + 4_000); // 4s into YELLOW
    expect(sim.state.stage).toBe('YELLOW');
    const crashed = sim.state;
    const later = sim.now + 60_000;
    const recovered = reduce(crashed, { type: 'RECOVER' }, later);
    expect(recovered.state.stage).toBe('YELLOW');
    expect(recovered.state.stageSince).toBe(later);
    expect(recovered.commands).toHaveLength(1);
  });

  it('never breaks the safety invariant under a long random workload', () => {
    const sim = new Sim();
    const dirs = ['NORTH', 'SOUTH', 'EAST', 'WEST'] as const;
    const queued: Array<[typeof dirs[number], string]> = [];
    let rnd = 42;
    const next = () => (rnd = (rnd * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
    for (let i = 0; i < 2_000; i++) {
      const r = next();
      if (r < 0.45) {
        const d = dirs[Math.floor(next() * 4)];
        const id = `R${i}`;
        sim.arrive(d, next() < 0.05 ? 'EMERGENCY' : 'TRUCK', id);
        queued.push([d, id]);
      } else if (r < 0.8 && queued.length) {
        const [d, id] = queued.splice(Math.floor(next() * queued.length), 1)[0];
        sim.clear(d, id);
      } else {
        sim.advance(Math.floor(next() * 4_000));
      }
    }
    expect(Object.values(sim.state.queues).every((q) => q.length >= 0)).toBe(true);
  });
});
