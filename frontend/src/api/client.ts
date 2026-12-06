import type { AuditItem, Direction, Junction, Mode, Outcome, Signals, VehicleType } from './types';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }

  get offline() {
    return this.status === 0;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      ...init,
      headers: init?.body ? { 'Content-Type': 'application/json' } : undefined,
    });
  } catch {
    throw new ApiError(0, 'BACKEND_OFFLINE', 'Cannot reach the backend. Is it running on port 3000?');
  }
  const text = await res.text();
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    // The dev proxy answers 5xx with plain text when the backend is down.
  }
  if (res.status >= 500 && !body) throw new ApiError(0, 'BACKEND_OFFLINE', 'Cannot reach the backend. Is it running on port 3000?');
  if (!res.ok) {
    const code = body?.outcome?.code ?? body?.error ?? `HTTP_${res.status}`;
    const issues = body?.issues?.map((i: { path: string; message: string }) => `${i.path}: ${i.message}`).join('; ');
    const message = body?.outcome?.message ?? issues ?? body?.message ?? res.statusText;
    throw new ApiError(res.status, code, message);
  }
  return body as T;
}

const post = <T>(path: string, body: unknown) => request<T>(path, { method: 'POST', body: JSON.stringify(body) });

export interface CommandResponse {
  outcome: Outcome;
  junction: Junction;
}

let sequence = Date.now();
export const nextSequence = () => ++sequence;
export const newEventId = () => (crypto.randomUUID ? crypto.randomUUID() : `evt-${Date.now()}-${Math.random().toString(36).slice(2)}`);

export const api = {
  listJunctions: () => request<Junction[]>('/api/junctions'),
  getJunction: (id: string) => request<Junction>(`/api/junctions/${encodeURIComponent(id)}`),
  createJunction: (body: { id: string; name: string; min_green_s?: number; max_green_s?: number }) => post<Junction>('/api/junctions', body),

  telemetry: (body: {
    junction_id: string;
    event_type: 'VEHICLE_ARRIVED' | 'VEHICLE_CLEARED';
    direction: Direction;
    vehicle_id: string;
    vehicle_type: VehicleType;
    event_id?: string;
    sequence_no?: number;
  }) =>
    post<CommandResponse>('/api/telemetry/events', {
      event_id: body.event_id ?? newEventId(),
      sequence_no: body.sequence_no ?? nextSequence(),
      timestamp: new Date().toISOString(),
      ...body,
    }),

  manualGreen: (junctionId: string, direction: Direction, operatorId: string, durationS?: number) =>
    post<CommandResponse>(`/api/junctions/${encodeURIComponent(junctionId)}/commands`, {
      command: 'MANUAL_GREEN_REQUEST',
      direction,
      operator_id: operatorId,
      ...(durationS && { duration_s: durationS }),
    }),
  returnToAutomatic: (junctionId: string, operatorId: string) =>
    post<CommandResponse>(`/api/junctions/${encodeURIComponent(junctionId)}/commands`, { command: 'RETURN_TO_AUTOMATIC', operator_id: operatorId }),

  controllerAck: (body: { junction_id: string; response: 'ACK' | 'NACK' | 'OFFLINE' | 'DELAYED_ACK'; delay_ms?: number; actual_signals?: Signals }) =>
    post<unknown>('/api/controller/ack', body),
  controllerSettings: (junctionId: string, body: { auto_ack?: boolean; ack_delay_ms?: number }) =>
    request<unknown>(`/api/controller/${encodeURIComponent(junctionId)}/settings`, { method: 'PUT', body: JSON.stringify(body) }),

  history: (junctionId: string, filter: { eventType?: string; direction?: Direction | ''; mode?: Mode | ''; limit?: number }) => {
    const q = new URLSearchParams();
    if (filter.eventType) q.set('event_type', filter.eventType);
    if (filter.direction) q.set('direction', filter.direction);
    if (filter.mode) q.set('mode', filter.mode);
    q.set('limit', String(filter.limit ?? 200));
    return request<{ items: AuditItem[]; next_before_id: number | null }>(`/api/junctions/${encodeURIComponent(junctionId)}/history?${q}`);
  },
};
