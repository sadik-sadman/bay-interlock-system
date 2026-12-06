# Requirements, explained simply

Source: CSI Smart Tech Backend Developer Intern Assessment (V3), "Factory Floor
Traffic & Bay Interlock System". Time limit 5 to 6 hours. Partial work is accepted
if the README is honest about what is missing.

## The situation

A factory has narrow corridors where forklifts, AGVs (self-driving carts), trucks
and emergency vehicles cross at junctions. Each junction has four approaches:
NORTH, SOUTH, EAST, WEST. We control the traffic lights. Junction A comes first,
but B to D come later, so nothing may hardcode "Junction A".

## Four layers that must stay separate

| Layer | Job | In this repo |
|---|---|---|
| Transport | REST API (MQTT is a bonus) | `backend/src/transport` |
| Domain engine | State machine, scheduling, safety rules. Must be testable with no HTTP and no browser | `backend/src/domain` |
| Persistence | Junction state and audit log survive restarts | `backend/src/persistence`, PostgreSQL `bay_interlock` |
| Controller adapter | Pretends to be the physical PLC that switches the lights | `backend/src/controller` |

## Safety rules that can never break

1. **No conflicting greens.** The NORTH/SOUTH pair and the EAST/WEST pair must never both be green.
2. **Clearance sequence.** Always GREEN, then YELLOW for 5 seconds, then ALL_RED for 2 seconds, then the next GREEN. Never jump from one green straight to another.
3. **No direct state writes.** Clients ask (for example `MANUAL_GREEN_REQUEST`). They never set a light colour directly.
4. **Desired vs actual.** What we told the controller (desired) and what it confirmed (actual) are stored separately. If they disagree or the controller does not answer in time, the junction goes to DEGRADED / FAIL_SAFE.

## Backend features

**A. Telemetry** `POST /api/telemetry/events`
- Events: `VEHICLE_ARRIVED`, `VEHICLE_CLEARED` with `event_id`, `vehicle_id`, `vehicle_type`, `sequence_no`, `timestamp`.
- Priority: EMERGENCY > TRUCK > FORKLIFT > EMPLOYEE_VEHICLE.
- Reject bad payloads, ignore duplicate `event_id`s, cope with events arriving out of order, and never let a queue go below 0.

**B. Scheduling**
- Choose the next green using queue size + vehicle priority + waiting time + starvation protection. The formula must be written in the README.
- No blocking `sleep()` in request handlers. Timers must be non-blocking.

**C. Emergency and manual override**
- An emergency vehicle triggers a safe switch (YELLOW, ALL_RED, GREEN) towards its direction straight away.
- `POST /api/junctions/:id/commands` accepts `MANUAL_GREEN_REQUEST` and `RETURN_TO_AUTOMATIC`.
- README must state the policy for: two operators sending conflicting commands, an emergency arriving during manual mode, and when a manual override expires.

**D. Concurrency, controller and audit**
- Events a few milliseconds apart must not corrupt state. Pick and document a strategy (per-junction queue/actor, DB row lock, or optimistic locking).
- `POST /api/controller/ack` simulates ACK, NACK, OFFLINE and delayed ACK.
- `GET /api/junctions/:id/history` returns the audit log (append-only, filterable).
- `POST /api/junctions` creates a new junction at runtime.
- Crash recovery: mode, queues and audit log are persisted. README explains what happens if the process dies in the middle of a transition.

## Frontend (operator console)

1. **Live view:** a drawn junction showing desired vs actual lights, queue counts, mode (AUTOMATIC, MANUAL, EMERGENCY, DEGRADED) and controller status. Updates without reloading (polling, SSE or WebSocket).
2. **Control panel:** buttons for arrivals, clearances, emergencies, manual override, and controller ACK/NACK/OFFLINE. A one-click **Concurrent Stress Test** fires 4 to 5 events at once.
3. **Audit view:** the history log with filters by event type, direction and mode.
4. **Junctions and errors:** switch between junctions, create a new one with a form, show loading states, disable buttons during transitions, and show error banners when the backend is down or a command is rejected.

## README must contain these six sections

1. Architecture & Concurrency Strategy
2. Scheduling & State Machine
3. Crash Recovery Protocol
4. Assumptions / Questions / Requirement Issues
5. Implementation Status & Next Steps
6. AI / Tool Usage

## Deliverables

Source code, `README.md`, and an API collection or API docs.
