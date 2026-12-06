import { useState } from 'react';
import { api, newEventId, nextSequence, type CommandResponse } from '../api/client';
import { DIRECTIONS, VEHICLE_TYPES, type Direction, type Junction, type VehicleType } from '../api/types';
import type { useActions } from '../hooks/useActions';

interface Props {
  junction: Junction;
  actions: ReturnType<typeof useActions>;
  onSnapshot: (j: Junction) => void;
}

const describe = (label: string) => (r: CommandResponse) => {
  const o = r.outcome;
  return `${label}: ${o.status}${o.code ? ` (${o.code})` : o.telemetry && o.telemetry !== 'APPLIED' ? ` (${o.telemetry})` : ''}`;
};

let vehicleCounter = 0;
const vehicleId = (type: VehicleType) => `${type.slice(0, 3)}-${Date.now().toString(36).slice(-4)}${++vehicleCounter}`;

export function ControlPanel({ junction, actions, onSnapshot }: Props) {
  const { busy, run, notify } = actions;
  const [direction, setDirection] = useState<Direction>('NORTH');
  const [vehicleType, setVehicleType] = useState<VehicleType>('TRUCK');
  const [operator, setOperator] = useState('operator-1');
  const [manualDir, setManualDir] = useState<Direction>('EAST');
  const [duration, setDuration] = useState(60);
  const [stress, setStress] = useState<string[]>([]);

  const id = junction.id;
  const pending = junction.controller.pending_command;
  const inTransition = junction.stage !== 'GREEN';
  const sim = junction.controller.simulator;
  const apply = (r?: CommandResponse) => r && onSnapshot(r.junction);

  const arrive = (d: Direction, type: VehicleType) =>
    run(`arrive-${type}`, () => api.telemetry({ junction_id: id, event_type: 'VEHICLE_ARRIVED', direction: d, vehicle_id: vehicleId(type), vehicle_type: type }), describe(`${type} arrived ${d}`)).then(apply);

  const clearFirst = (d: Direction) => {
    const v = junction.queues[d].vehicles[0];
    if (!v) return;
    return run(`clear-${d}`, () => api.telemetry({ junction_id: id, event_type: 'VEHICLE_CLEARED', direction: d, vehicle_id: v.vehicle_id, vehicle_type: v.vehicle_type }), describe(`${v.vehicle_id} cleared`)).then(apply);
  };

  const manualReason =
    junction.mode === 'DEGRADED' ? 'Junction is degraded' : junction.mode === 'EMERGENCY' ? 'Emergency in progress' : null;

  /**
   * Fires five requests at the same instant. The backend actor must serialize them:
   * a truck, an emergency, a conflicting manual override, a duplicate event and a stale clear.
   */
  const stressTest = () =>
    run('stress', async () => {
      const truckEvent = newEventId();
      const truckSeq = nextSequence();
      const truck = vehicleId('TRUCK');
      const amb = vehicleId('EMERGENCY');
      const labelled: Array<[string, Promise<CommandResponse>]> = [
        ['Truck arrives NORTH', api.telemetry({ junction_id: id, event_type: 'VEHICLE_ARRIVED', direction: 'NORTH', vehicle_id: truck, vehicle_type: 'TRUCK', event_id: truckEvent, sequence_no: truckSeq })],
        ['Emergency arrives EAST', api.telemetry({ junction_id: id, event_type: 'VEHICLE_ARRIVED', direction: 'EAST', vehicle_id: amb, vehicle_type: 'EMERGENCY' })],
        ['Manual green SOUTH (operator-2)', api.manualGreen(id, 'SOUTH', 'operator-2', 30)],
        ['Same truck event again (duplicate)', api.telemetry({ junction_id: id, event_type: 'VEHICLE_ARRIVED', direction: 'NORTH', vehicle_id: truck, vehicle_type: 'TRUCK', event_id: truckEvent, sequence_no: truckSeq })],
        ['Truck clear with old sequence_no (stale)', api.telemetry({ junction_id: id, event_type: 'VEHICLE_CLEARED', direction: 'NORTH', vehicle_id: truck, vehicle_type: 'TRUCK', sequence_no: truckSeq - 1 })],
      ];
      const settled = await Promise.allSettled(labelled.map(([, p]) => p));
      const lines = settled.map((s, i) => {
        const label = labelled[i][0];
        if (s.status === 'rejected') {
          const e = s.reason as { code?: string; message?: string };
          return `${label} → ${e.code ?? 'ERROR'}`;
        }
        const o = s.value.outcome;
        return `${label} → ${o.status}${o.code ? ` ${o.code}` : o.telemetry ? ` ${o.telemetry}` : ''}`;
      });
      setStress(lines);
      const latest = settled
        .filter((s): s is PromiseFulfilledResult<CommandResponse> => s.status === 'fulfilled')
        .map((s) => s.value.junction)
        .sort((a, b) => b.version - a.version)[0];
      if (latest) onSnapshot(latest);
      return lines;
    }, () => 'Stress test fired 5 concurrent requests');

  const controller = (response: 'ACK' | 'NACK' | 'OFFLINE' | 'DELAYED_ACK') =>
    run(`ctrl-${response}`, () => api.controllerAck({ junction_id: id, response, ...(response === 'DELAYED_ACK' && { delay_ms: 4_000 }) }), () => `Controller ${response} sent`);

  return (
    <section className="panel controls">
      <h2>Operator controls</h2>

      <fieldset>
        <legend>Vehicles</legend>
        <div className="row">
          <select value={direction} onChange={(e) => setDirection(e.target.value as Direction)} aria-label="Direction">
            {DIRECTIONS.map((d) => <option key={d}>{d}</option>)}
          </select>
          <select value={vehicleType} onChange={(e) => setVehicleType(e.target.value as VehicleType)} aria-label="Vehicle type">
            {VEHICLE_TYPES.map((t) => <option key={t}>{t}</option>)}
          </select>
          <button className={busy[`arrive-${vehicleType}`] ? 'busy' : ''} disabled={busy[`arrive-${vehicleType}`]} onClick={() => arrive(direction, vehicleType)}>
            Vehicle arrives
          </button>
          <button className={`danger ${busy['arrive-EMERGENCY'] ? 'busy' : ''}`} disabled={busy['arrive-EMERGENCY']} onClick={() => arrive(direction, 'EMERGENCY')}>
            Emergency from {direction}
          </button>
        </div>
        <div className="row">
          {DIRECTIONS.map((d) => (
            <button key={d} className={busy[`clear-${d}`] ? 'busy' : ''} disabled={!junction.queues[d].count || busy[`clear-${d}`]} onClick={() => clearFirst(d)}>
              Clear {d} ({junction.queues[d].count})
            </button>
          ))}
        </div>
      </fieldset>

      <fieldset>
        <legend>Manual override</legend>
        <div className="row">
          <input value={operator} onChange={(e) => setOperator(e.target.value)} aria-label="Operator id" placeholder="operator id" />
          <select value={manualDir} onChange={(e) => setManualDir(e.target.value as Direction)} aria-label="Manual direction">
            {DIRECTIONS.map((d) => <option key={d}>{d}</option>)}
          </select>
          <input type="number" min={5} max={300} value={duration} onChange={(e) => setDuration(Number(e.target.value))} aria-label="Duration seconds" className="narrow" />
          <span className="muted">s</span>
        </div>
        <div className="row">
          <button
            className={`primary ${busy.manual ? 'busy' : ''}`}
            disabled={!!manualReason || !operator || busy.manual}
            title={manualReason ?? (inTransition ? 'A transition is running; the request will be queued after it' : '')}
            onClick={() => run('manual', () => api.manualGreen(id, manualDir, operator, duration), describe(`Manual green ${manualDir}`)).then(apply)}
          >
            Request green {manualDir}
          </button>
          <button
            className={busy.auto ? 'busy' : ''}
            disabled={(junction.mode === 'AUTOMATIC' && !junction.manual_override) || busy.auto || !operator}
            onClick={() => run('auto', () => api.returnToAutomatic(id, operator), describe('Return to automatic')).then(apply)}
          >
            {junction.mode === 'DEGRADED' ? 'Reset to automatic' : 'Return to automatic'}
          </button>
        </div>
        {manualReason && <p className="muted small">Manual green unavailable: {manualReason.toLowerCase()}.</p>}
        {!manualReason && inTransition && <p className="muted small">Transition in progress: a new request takes effect after the clearance.</p>}
      </fieldset>

      <fieldset>
        <legend>Controller (PLC) simulation</legend>
        <label className="row toggle">
          <input
            type="checkbox"
            checked={sim.auto_ack}
            disabled={busy.autoAck}
            onChange={(e) => run('autoAck', () => api.controllerSettings(id, { auto_ack: e.target.checked }), () => `Auto-ACK ${e.target.checked ? 'on' : 'off'}`)}
          />
          Auto-acknowledge commands ({sim.ack_delay_ms} ms){!sim.online && <span className="danger"> · simulator offline</span>}
        </label>
        <div className="row">
          <button disabled={!pending || busy['ctrl-ACK']} onClick={() => controller('ACK')}>ACK</button>
          <button disabled={!pending || busy['ctrl-NACK']} onClick={() => controller('NACK')}>NACK</button>
          <button disabled={busy['ctrl-OFFLINE']} onClick={() => controller('OFFLINE')}>OFFLINE</button>
          <button disabled={!pending || busy['ctrl-DELAYED_ACK']} onClick={() => controller('DELAYED_ACK')} title="ACK after 4 s, longer than the 3 s timeout">
            Delayed ACK (4 s)
          </button>
        </div>
        {!pending && <p className="muted small">No command is waiting for an ACK. Turn auto-ACK off to answer commands by hand.</p>}
      </fieldset>

      <fieldset>
        <legend>Race-condition check</legend>
        <button
          className={`primary wide ${busy.stress ? 'busy' : ''}`}
          disabled={busy.stress}
          onClick={() => {
            setStress([]);
            stressTest().then((r) => !r && notify('error', 'Stress test could not run'));
          }}
        >
          Concurrent stress test (5 requests at once)
        </button>
        {stress.length > 0 && (
          <ol className="stress">
            {stress.map((l) => <li key={l}>{l}</li>)}
          </ol>
        )}
      </fieldset>
    </section>
  );
}
