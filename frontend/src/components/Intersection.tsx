import type { Direction, Junction, SignalState, VehicleType } from '../api/types';

const COLOR: Record<SignalState, string> = { GREEN: '#22c55e', YELLOW: '#facc15', RED: '#ef4444' };
const VEHICLE_COLOR: Record<VehicleType, string> = {
  EMERGENCY: '#f43f5e',
  TRUCK: '#60a5fa',
  FORKLIFT: '#f59e0b',
  EMPLOYEE_VEHICLE: '#a3a3a3',
};

/** Signal head position and queue layout for each approach, in a 400x400 box. */
const LAYOUT: Record<Direction, { head: [number, number]; queue: [number, number]; step: [number, number]; label: [number, number] }> = {
  NORTH: { head: [140, 120], queue: [215, 130], step: [0, -22], label: [200, 16] },
  SOUTH: { head: [260, 280], queue: [185, 270], step: [0, 22], label: [200, 392] },
  EAST: { head: [280, 140], queue: [270, 215], step: [22, 0], label: [370, 200] },
  WEST: { head: [120, 260], queue: [130, 185], step: [-22, 0], label: [30, 200] },
};

function Head({ x, y, label, desired, actual }: { x: number; y: number; label: string; desired: SignalState; actual: SignalState | null }) {
  const mismatch = actual !== null && actual !== desired;
  return (
    <g transform={`translate(${x - 26},${y - 14})`}>
      <rect width="52" height="28" rx="6" fill="#0f172a" stroke={mismatch ? '#f97316' : '#334155'} strokeWidth={mismatch ? 2 : 1} />
      <text x="26" y="-5" textAnchor="middle" className="head-label">{label}</text>
      <circle cx="14" cy="14" r="8" fill="none" stroke={COLOR[desired]} strokeWidth="3">
        <title>desired: {desired}</title>
      </circle>
      <circle cx="38" cy="14" r="9" fill={actual ? COLOR[actual] : '#475569'}>
        <title>actual: {actual ?? 'unknown'}</title>
      </circle>
    </g>
  );
}

export function Intersection({ junction }: { junction: Junction }) {
  const { desired_signals: desired, actual_signals: actual, queues } = junction;
  return (
    <figure className="intersection">
      <svg viewBox="0 0 400 400" role="img" aria-label={`Junction ${junction.name}: stage ${junction.stage}`}>
        <rect width="400" height="400" fill="#1e293b" rx="12" />
        <rect x="160" y="0" width="80" height="400" fill="#334155" />
        <rect x="0" y="160" width="400" height="80" fill="#334155" />
        <rect x="160" y="160" width="80" height="80" fill={junction.mode === 'DEGRADED' ? '#7f1d1d' : '#3f4b5f'} />
        <line x1="200" y1="0" x2="200" y2="160" stroke="#94a3b8" strokeDasharray="8 8" />
        <line x1="200" y1="240" x2="200" y2="400" stroke="#94a3b8" strokeDasharray="8 8" />
        <line x1="0" y1="200" x2="160" y2="200" stroke="#94a3b8" strokeDasharray="8 8" />
        <line x1="240" y1="200" x2="400" y2="200" stroke="#94a3b8" strokeDasharray="8 8" />
        {(Object.keys(LAYOUT) as Direction[]).map((d) => {
          const l = LAYOUT[d];
          const vehicles = queues[d].vehicles;
          return (
            <g key={d}>
              <Head x={l.head[0]} y={l.head[1]} label={d} desired={desired[d]} actual={actual ? actual[d] : null} />
              {vehicles.slice(0, 5).map((v, i) => (
                <rect
                  key={v.vehicle_id}
                  x={l.queue[0] + l.step[0] * i - 8}
                  y={l.queue[1] + l.step[1] * i - 8}
                  width="16"
                  height="16"
                  rx="3"
                  fill={VEHICLE_COLOR[v.vehicle_type]}
                  className={v.vehicle_type === 'EMERGENCY' ? 'blink' : undefined}
                >
                  <title>
                    {v.vehicle_id} ({v.vehicle_type})
                  </title>
                </rect>
              ))}
              <text x={l.label[0]} y={l.label[1]} textAnchor="middle" dominantBaseline="middle" className="dir-label">
                {d[0]} · {queues[d].count}
              </text>
            </g>
          );
        })}
        <text x="200" y="200" textAnchor="middle" dominantBaseline="middle" className="center-label">
          {junction.stage === 'ALL_RED' ? 'ALL RED' : `${junction.phase} ${junction.stage}`}
        </text>
      </svg>
      <figcaption className="legend">
        <span><i className="ring" /> desired</span>
        <span><i className="dot" /> actual (controller confirmed)</span>
        <span><i className="mismatch" /> mismatch / awaiting ACK</span>
        {Object.entries(VEHICLE_COLOR).map(([t, c]) => (
          <span key={t}><i className="sq" style={{ background: c }} /> {t.replace('_', ' ').toLowerCase()}</span>
        ))}
      </figcaption>
    </figure>
  );
}
