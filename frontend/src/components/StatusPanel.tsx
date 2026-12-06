import type { Junction } from '../api/types';
import { useNow } from '../hooks/useNow';

const secondsLeft = (until: number, now: number) => Math.max(0, Math.ceil((until - now) / 1000));

export function StatusPanel({ junction }: { junction: Junction }) {
  const now = useNow();
  const since = Date.parse(junction.stage_since);
  const pending = junction.controller.pending_command;
  const stageEnd =
    junction.stage === 'YELLOW' ? since + junction.timing.yellow_ms : junction.stage === 'ALL_RED' ? since + junction.timing.all_red_ms : null;

  return (
    <section className="panel status">
      <div className="status-row">
        <span className={`badge mode-${junction.mode.toLowerCase()}`}>{junction.mode}</span>
        <span className={`badge ctrl-${junction.controller.status.toLowerCase()}`}>Controller {junction.controller.status}</span>
      </div>
      <dl>
        <dt>Stage</dt>
        <dd>
          {junction.stage}
          {junction.phase && ` (${junction.phase})`}
          {stageEnd && !pending && ` · ${secondsLeft(stageEnd, now)}s left`}
          {junction.stage === 'GREEN' && ` · for ${Math.floor((now - since) / 1000)}s`}
        </dd>
        {junction.target_phase && (
          <>
            <dt>Switching to</dt>
            <dd>{junction.target_phase}</dd>
          </>
        )}
        <dt>Awaiting ACK</dt>
        <dd>{pending ? `${pending.command_id} · timeout in ${secondsLeft(Date.parse(pending.deadline), now)}s` : 'no'}</dd>
        {junction.degraded_reason && (
          <>
            <dt>Degraded because</dt>
            <dd className="danger">{junction.degraded_reason}</dd>
          </>
        )}
        {junction.manual_override && (
          <>
            <dt>Manual override</dt>
            <dd>
              {junction.manual_override.direction} by {junction.manual_override.operator_id} · expires in{' '}
              {secondsLeft(Date.parse(junction.manual_override.expires_at), now)}s
            </dd>
          </>
        )}
        {junction.emergencies.length > 0 && (
          <>
            <dt>Emergencies</dt>
            <dd className="danger">{junction.emergencies.map((e) => `${e.vehicle_id} from ${e.direction}`).join(', ')}</dd>
          </>
        )}
      </dl>
      <table className="scores">
        <thead>
          <tr>
            <th>Phase</th>
            <th>Queued</th>
            <th>Priority</th>
            <th>Wait</th>
            <th>Score</th>
          </tr>
        </thead>
        <tbody>
          {(['NS', 'EW'] as const).map((p) => {
            const s = junction.scores[p];
            return (
              <tr key={p} className={junction.phase === p ? 'active' : undefined}>
                <td>{p}</td>
                <td>{s.queued}</td>
                <td>{s.priority}</td>
                <td>{s.wait}</td>
                <td>
                  {s.total}
                  {s.starving && <span className="starving"> starving</span>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
