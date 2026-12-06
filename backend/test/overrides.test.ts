import { describe, expect, it } from 'vitest';
import { Sim } from './helpers.js';

function greenNS() {
  const sim = new Sim();
  sim.advance(2_000);
  expect(sim.state.phase).toBe('NS');
  return sim;
}

describe('emergency preemption', () => {
  it('switches to the emergency direction at once, through YELLOW and ALL_RED', () => {
    const sim = greenNS();
    sim.arrive('EAST', 'EMERGENCY', 'AMB-1');
    expect(sim.state.mode).toBe('EMERGENCY');
    expect(sim.state.stage).toBe('YELLOW'); // no min-green wait
    sim.advance(7_000);
    expect(sim.state.stage).toBe('GREEN');
    expect(sim.state.phase).toBe('EW');
  });

  it('holds green for the emergency, then returns to automatic once it clears', () => {
    const sim = greenNS();
    sim.arrive('EAST', 'EMERGENCY', 'AMB-1');
    sim.advance(7_000);
    for (let i = 0; i < 5; i++) sim.arrive('NORTH', 'TRUCK');
    sim.advance(60_000);
    expect(sim.state.phase).toBe('EW');
    sim.clear('EAST', 'AMB-1', 'EMERGENCY');
    expect(sim.state.mode).toBe('AUTOMATIC');
  });

  it('redirects an in-progress change towards the emergency phase', () => {
    const sim = greenNS();
    sim.arrive('WEST', 'TRUCK');
    sim.advance(sim.state.timing.minGreenMs); // now clearing NS towards EW
    sim.arrive('SOUTH', 'EMERGENCY', 'AMB-2');
    sim.advance(7_000);
    expect(sim.state.phase).toBe('NS');
  });

  it('preempts manual mode and resumes it afterwards', () => {
    const sim = greenNS();
    sim.send({ type: 'MANUAL_GREEN_REQUEST', direction: 'NORTH', operatorId: 'op1', durationMs: 120_000 });
    sim.arrive('EAST', 'EMERGENCY', 'AMB-3');
    expect(sim.state.mode).toBe('EMERGENCY');
    sim.advance(7_000);
    expect(sim.state.phase).toBe('EW');
    sim.clear('EAST', 'AMB-3', 'EMERGENCY');
    expect(sim.state.mode).toBe('MANUAL');
    sim.advance(7_000);
    expect(sim.state.phase).toBe('NS');
  });

  it('stays all red while degraded and serves the emergency after reset', () => {
    const sim = new Sim({}, { autoAck: false });
    sim.advance(sim.state.timing.ackTimeoutMs);
    expect(sim.state.mode).toBe('DEGRADED');
    sim.arrive('EAST', 'EMERGENCY', 'AMB-4');
    expect(sim.state.mode).toBe('DEGRADED');
    sim.send({ type: 'CONTROLLER_RESPONSE', commandId: sim.state.controller.pending!.commandId, result: 'ACK' });
    sim.autoAck = true;
    sim.send({ type: 'RETURN_TO_AUTOMATIC', operatorId: 'op1' });
    expect(sim.state.mode).toBe('EMERGENCY');
    sim.advance(2_000);
    expect(sim.state.phase).toBe('EW');
  });
});

describe('manual override', () => {
  it('grants the requested direction through the normal clearance', () => {
    const sim = greenNS();
    const r = sim.send({ type: 'MANUAL_GREEN_REQUEST', direction: 'WEST', operatorId: 'op1' });
    expect(r.outcome.status).toBe('ACCEPTED');
    expect(sim.state.stage).toBe('YELLOW');
    sim.advance(7_000);
    expect(sim.state.phase).toBe('EW');
  });

  it('rejects a conflicting request from a second operator', () => {
    const sim = greenNS();
    sim.send({ type: 'MANUAL_GREEN_REQUEST', direction: 'NORTH', operatorId: 'op1' });
    const r = sim.send({ type: 'MANUAL_GREEN_REQUEST', direction: 'EAST', operatorId: 'op2' });
    expect(r.outcome.code).toBe('CONFLICTING_OVERRIDE');
    expect(sim.state.manual?.operatorId).toBe('op1');
  });

  it('expires and hands control back to the scheduler', () => {
    const sim = greenNS();
    sim.send({ type: 'MANUAL_GREEN_REQUEST', direction: 'NORTH', operatorId: 'op1', durationMs: 10_000 });
    sim.advance(10_000);
    expect(sim.state.mode).toBe('AUTOMATIC');
    expect(sim.state.manual).toBeNull();
  });

  it('is rejected during an emergency', () => {
    const sim = greenNS();
    sim.arrive('EAST', 'EMERGENCY', 'AMB-5');
    const r = sim.send({ type: 'MANUAL_GREEN_REQUEST', direction: 'NORTH', operatorId: 'op1' });
    expect(r.outcome.code).toBe('EMERGENCY_ACTIVE');
  });

  it('refuses to leave DEGRADED until the controller confirms all red', () => {
    const sim = new Sim({}, { autoAck: false });
    sim.advance(sim.state.timing.ackTimeoutMs);
    const r = sim.send({ type: 'RETURN_TO_AUTOMATIC', operatorId: 'op1' });
    expect(r.outcome.code).toBe('CONTROLLER_NOT_READY');
    sim.send({ type: 'CONTROLLER_RESPONSE', commandId: sim.state.controller.pending!.commandId, result: 'ACK' });
    expect(sim.send({ type: 'RETURN_TO_AUTOMATIC', operatorId: 'op1' }).outcome.status).toBe('ACCEPTED');
    expect(sim.state.mode).toBe('AUTOMATIC');
  });
});
