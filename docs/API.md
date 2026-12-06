# API reference

Base URL: `http://localhost:3000`. All bodies are JSON. A Postman collection with every request is in
[`postman_collection.json`](postman_collection.json) (variable `baseUrl`).

Errors use one shape: `{ "error": "CODE", "message": "...", "issues": [...] }`.

| Status | Meaning |
|---|---|
| 400 | Malformed payload (`VALIDATION_FAILED`, with `issues[].path`) |
| 404 | Unknown junction (`JUNCTION_NOT_FOUND`) |
| 409 | Command rejected by policy (`outcome.code`), duplicate junction id, or no pending controller command |

## Health

`GET /api/health` → `{ "status": "ok", "database": "bay_interlock" }`

## Telemetry

`POST /api/telemetry/events`

```json
{
  "event_id": "evt-0001",
  "event_type": "VEHICLE_ARRIVED",
  "junction_id": "A",
  "direction": "NORTH",
  "vehicle_id": "TRUCK-17",
  "vehicle_type": "TRUCK",
  "sequence_no": 1,
  "timestamp": "2026-12-07T10:00:00Z"
}
```

- `event_type`: `VEHICLE_ARRIVED` | `VEHICLE_CLEARED`
- `vehicle_type`: `EMERGENCY` | `TRUCK` | `FORKLIFT` | `EMPLOYEE_VEHICLE`
- `direction`: `NORTH` | `SOUTH` | `EAST` | `WEST`

Response `200`: `{ "outcome": {...}, "junction": <Junction> }` where `outcome` is one of

| outcome | Meaning |
|---|---|
| `{status: ACCEPTED, telemetry: APPLIED}` | Queue updated |
| `{status: ACCEPTED, telemetry: CLEARED_BEFORE_ARRIVAL}` | CLEARED came first; remembered, queue untouched |
| `{status: IGNORED, telemetry: STALE}` | `sequence_no` not newer than the last one for this vehicle |
| `{status: IGNORED, code: DUPLICATE_EVENT}` | `event_id` already processed; nothing changed |

An `EMERGENCY` arrival switches the junction to `EMERGENCY` mode and preempts.

## Junctions

- `GET /api/junctions` → `Junction[]`
- `GET /api/junctions/:id` → `Junction`
- `POST /api/junctions` → `201 Junction`

```json
{ "id": "B", "name": "Junction B", "min_green_s": 8, "max_green_s": 45 }
```

`min_green_s` and `max_green_s` are optional. YELLOW (5 s) and ALL_RED (2 s) are fixed by the safety rules.

### Junction object (abridged)

```json
{
  "id": "A", "name": "Junction A", "version": 42,
  "mode": "AUTOMATIC", "stage": "GREEN", "phase": "NS", "target_phase": null,
  "stage_since": "...", "degraded_reason": null,
  "desired_signals": { "NORTH": "GREEN", "SOUTH": "GREEN", "EAST": "RED", "WEST": "RED" },
  "actual_signals":  { "NORTH": "GREEN", "SOUTH": "GREEN", "EAST": "RED", "WEST": "RED" },
  "queues": { "NORTH": { "count": 1, "vehicles": [ { "vehicle_id": "T1", "vehicle_type": "TRUCK", "arrived_at": "..." } ] } },
  "scores": { "NS": { "total": 11, "queued": 1, "priority": 8, "wait": 0, "starving": false }, "EW": { ... } },
  "manual_override": null,
  "emergencies": [],
  "controller": {
    "status": "ONLINE",
    "pending_command": null,
    "last_ack_at": "...",
    "simulator": { "auto_ack": true, "ack_delay_ms": 300, "online": true }
  },
  "timing": { "yellow_ms": 5000, "all_red_ms": 2000, "min_green_ms": 8000, "max_green_ms": 45000, "ack_timeout_ms": 3000 }
}
```

## Operator commands

`POST /api/junctions/:id/commands`

```json
{ "command": "MANUAL_GREEN_REQUEST", "direction": "EAST", "operator_id": "op-1", "duration_s": 60 }
{ "command": "RETURN_TO_AUTOMATIC", "operator_id": "op-1" }
```

Clients can only send intents. There is no endpoint that writes signal colours.

| Rejection code (409) | When |
|---|---|
| `CONFLICTING_OVERRIDE` | Another operator holds an override for the other phase |
| `EMERGENCY_ACTIVE` | An emergency vehicle is being served |
| `JUNCTION_DEGRADED` | Manual green while DEGRADED |
| `CONTROLLER_NOT_READY` | Reset from DEGRADED before the controller confirmed ALL_RED |

## History (audit log)

`GET /api/junctions/:id/history?event_type=STAGE_CHANGED,MODE_CHANGED&direction=EAST&mode=MANUAL&limit=100&before_id=500`

All filters are optional. Newest first. Page with `before_id = next_before_id`.

```json
{ "items": [ { "id": 501, "occurred_at": "...", "event_type": "MODE_CHANGED", "direction": null, "mode": "DEGRADED", "details": { "from": "AUTOMATIC", "to": "DEGRADED", "reason": "ACK_TIMEOUT" } } ], "next_before_id": 501 }
```

Event types: `JUNCTION_CREATED`, `RECOVERED`, `VEHICLE_ARRIVED`, `VEHICLE_CLEARED`, `VEHICLE_CLEARED_BEFORE_ARRIVAL`,
`TELEMETRY_STALE`, `TELEMETRY_DUPLICATE`, `PHASE_CHANGE_STARTED`, `TARGET_CHANGED`, `STAGE_CHANGED`,
`CONTROLLER_COMMAND_SENT`, `CONTROLLER_ACK`, `CONTROLLER_NACK`, `CONTROLLER_OFFLINE`, `CONTROLLER_ACK_TIMEOUT`,
`CONTROLLER_RESPONSE_IGNORED`, `FAIL_SAFE_RETRY`, `MODE_CHANGED`, `MANUAL_OVERRIDE_ACCEPTED`, `MANUAL_OVERRIDE_ALREADY_ACTIVE`,
`MANUAL_OVERRIDE_RELEASED`, `MANUAL_OVERRIDE_EXPIRED`, `MANUAL_OVERRIDE_CANCELLED`, `EMERGENCY_PREEMPTION_REQUESTED`,
`EMERGENCY_HELD_DEGRADED`, `EMERGENCY_CLEARED`, `COMMAND_REJECTED`.

## Live stream

`GET /api/junctions/:id/stream` (Server-Sent Events). Sends `event: snapshot` with a full Junction on connect and after
every change, and `event: audit` when new audit rows exist.

## Controller simulation

`POST /api/controller/ack` → `202`

```json
{ "junction_id": "A", "response": "DELAYED_ACK", "delay_ms": 4000 }
```

- `response`: `ACK` | `NACK` | `OFFLINE` | `DELAYED_ACK`
- `command_id` defaults to the command currently awaiting acknowledgement.
- `OFFLINE` also stops the simulator from auto-acknowledging until an `ACK` is sent.
- A `DELAYED_ACK` longer than the 3 s ACK timeout arrives after the junction went DEGRADED and is ignored as stale.
- `ACK` with `actual_signals` simulates a controller reporting something other than what was asked (divergence → DEGRADED).

`GET /api/controller/:id/settings`, `PUT /api/controller/:id/settings`

```json
{ "auto_ack": false, "ack_delay_ms": 300 }
```

Turn `auto_ack` off to answer every command by hand from the console.
