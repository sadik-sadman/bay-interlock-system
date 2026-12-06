import type { ControllerSettings } from '../controller/simulated-controller.js';
import { scoreAll } from '../domain/scheduler.js';
import type { JunctionState } from '../domain/state.js';
import { DIRECTIONS } from '../domain/types.js';
import type { AuditRecord } from '../app/ports.js';

const iso = (ms: number | null | undefined) => (ms == null ? null : new Date(ms).toISOString());

/** Public API shape of a junction (snake_case, ISO timestamps). */
export function junctionView(state: JunctionState, version: number, settings: ControllerSettings, now = Date.now()) {
  const scores = scoreAll(state, now);
  return {
    id: state.id,
    name: state.name,
    version,
    mode: state.mode,
    stage: state.stage,
    phase: state.phase,
    target_phase: state.targetPhase,
    stage_since: iso(state.stageSince),
    degraded_reason: state.degradedReason,
    desired_signals: state.desired,
    actual_signals: state.actual,
    queues: Object.fromEntries(
      DIRECTIONS.map((d) => [
        d,
        {
          count: state.queues[d].length,
          vehicles: state.queues[d].map((v) => ({ vehicle_id: v.vehicleId, vehicle_type: v.vehicleType, arrived_at: iso(v.arrivedAt) })),
        },
      ]),
    ),
    scores: Object.fromEntries(Object.entries(scores).map(([p, s]) => [p, { total: s.total, queued: s.queued, priority: s.priority, wait: Math.round(s.wait * 10) / 10, starving: s.starving }])),
    manual_override: state.manual && {
      direction: state.manual.direction,
      operator_id: state.manual.operatorId,
      expires_at: iso(state.manual.expiresAt),
    },
    emergencies: state.emergencies.map((e) => ({ vehicle_id: e.vehicleId, direction: e.direction, since: iso(e.since) })),
    controller: {
      status: state.controller.status,
      pending_command: state.controller.pending && {
        command_id: state.controller.pending.commandId,
        signals: state.controller.pending.signals,
        issued_at: iso(state.controller.pending.issuedAt),
        deadline: iso(state.controller.pending.deadline),
      },
      last_ack_at: iso(state.controller.lastAckAt),
      simulator: { auto_ack: settings.autoAck, ack_delay_ms: settings.ackDelayMs, online: settings.online },
    },
    timing: {
      yellow_ms: state.timing.yellowMs,
      all_red_ms: state.timing.allRedMs,
      min_green_ms: state.timing.minGreenMs,
      max_green_ms: state.timing.maxGreenMs,
      ack_timeout_ms: state.timing.ackTimeoutMs,
    },
  };
}

export type JunctionView = ReturnType<typeof junctionView>;

export function auditView(a: AuditRecord) {
  return {
    id: a.id,
    junction_id: a.junctionId,
    occurred_at: a.occurredAt,
    event_type: a.eventType,
    direction: a.direction,
    mode: a.mode,
    details: a.details,
  };
}
