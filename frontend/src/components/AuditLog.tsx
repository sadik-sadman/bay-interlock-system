import { useEffect, useState } from 'react';
import { api, ApiError } from '../api/client';
import { DIRECTIONS, MODES, type AuditItem, type Direction, type Mode } from '../api/types';

const EVENT_GROUPS: Record<string, string> = {
  'All events': '',
  'Stage changes': 'STAGE_CHANGED,PHASE_CHANGE_STARTED,TARGET_CHANGED',
  'Mode changes': 'MODE_CHANGED',
  'Vehicles': 'VEHICLE_ARRIVED,VEHICLE_CLEARED,VEHICLE_CLEARED_BEFORE_ARRIVAL',
  'Dropped telemetry': 'TELEMETRY_DUPLICATE,TELEMETRY_STALE',
  'Controller': 'CONTROLLER_COMMAND_SENT,CONTROLLER_ACK,CONTROLLER_NACK,CONTROLLER_OFFLINE,CONTROLLER_ACK_TIMEOUT,CONTROLLER_RESPONSE_IGNORED,FAIL_SAFE_RETRY',
  'Overrides': 'MANUAL_OVERRIDE_ACCEPTED,MANUAL_OVERRIDE_ALREADY_ACTIVE,MANUAL_OVERRIDE_RELEASED,MANUAL_OVERRIDE_EXPIRED,MANUAL_OVERRIDE_CANCELLED,COMMAND_REJECTED',
  'Emergencies': 'EMERGENCY_PREEMPTION_REQUESTED,EMERGENCY_HELD_DEGRADED,EMERGENCY_CLEARED',
  'Recovery': 'RECOVERED,JUNCTION_CREATED',
};

function summary(item: AuditItem): string {
  const d = item.details;
  const pick = (k: string) => (d[k] === undefined || d[k] === null ? null : `${k}=${typeof d[k] === 'object' ? JSON.stringify(d[k]) : d[k]}`);
  const keys = ['from', 'to', 'reason', 'stage', 'phase', 'vehicleId', 'vehicleType', 'operatorId', 'code', 'commandId', 'message'];
  return keys.map(pick).filter(Boolean).join(' · ');
}

/** Server-side filtered audit log. Refreshes when the live stream reports new audit rows. */
export function AuditLog({ junctionId, refreshKey }: { junctionId: string; refreshKey: number }) {
  const [group, setGroup] = useState('All events');
  const [direction, setDirection] = useState<Direction | ''>('');
  const [mode, setMode] = useState<Mode | ''>('');
  const [items, setItems] = useState<AuditItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (paused && items.length) return;
    let cancelled = false;
    // Debounce: a burst of changes (e.g. the stress test) becomes one request.
    const t = window.setTimeout(() => {
      api
        .history(junctionId, { eventType: EVENT_GROUPS[group], direction, mode })
        .then((r) => {
          if (cancelled) return;
          setItems(r.items);
          setError(null);
        })
        .catch((e) => !cancelled && setError(e instanceof ApiError ? e.message : String(e)))
        .finally(() => !cancelled && setLoading(false));
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [junctionId, group, direction, mode, refreshKey, paused]);

  useEffect(() => setLoading(true), [junctionId, group, direction, mode]);

  return (
    <section className="panel wide audit">
      <div className="audit-head">
        <h2>Audit history</h2>
        <select value={group} onChange={(e) => setGroup(e.target.value)} aria-label="Event type">
          {Object.keys(EVENT_GROUPS).map((g) => <option key={g}>{g}</option>)}
        </select>
        <select value={direction} onChange={(e) => setDirection(e.target.value as Direction | '')} aria-label="Direction">
          <option value="">Any direction</option>
          {DIRECTIONS.map((d) => <option key={d}>{d}</option>)}
        </select>
        <select value={mode} onChange={(e) => setMode(e.target.value as Mode | '')} aria-label="Mode">
          <option value="">Any mode</option>
          {MODES.map((m) => <option key={m}>{m}</option>)}
        </select>
        <label className="toggle">
          <input type="checkbox" checked={paused} onChange={(e) => setPaused(e.target.checked)} /> pause live
        </label>
        <span className="muted">{loading ? 'loading…' : `${items.length} entries`}</span>
      </div>
      {error && <p className="danger">Could not load history: {error}</p>}
      <div className="audit-scroll">
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>Time</th>
              <th>Event</th>
              <th>Dir</th>
              <th>Mode</th>
              <th>Details</th>
            </tr>
          </thead>
          <tbody>
            {items.map((i) => (
              <tr key={i.id} className={`ev-${i.event_type.toLowerCase()}`}>
                <td className="muted">{i.id}</td>
                <td>{new Date(i.occurred_at).toLocaleTimeString(undefined, { hour12: false })}.{String(new Date(i.occurred_at).getMilliseconds()).padStart(3, '0')}</td>
                <td>{i.event_type}</td>
                <td>{i.direction ?? ''}</td>
                <td>{i.mode}</td>
                <td className="details" title={JSON.stringify(i.details, null, 2)}>{summary(i)}</td>
              </tr>
            ))}
            {!loading && items.length === 0 && (
              <tr>
                <td colSpan={6} className="muted">No entries match these filters.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
