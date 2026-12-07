# Factory Floor Traffic & Bay Interlock System

Event-driven backend and operator console that controls traffic signals at factory floor junctions, where
forklifts, AGVs, trucks and emergency vehicles share narrow corridors. Safety comes first: the system would
rather hold every approach on red than show a state it cannot prove is safe.

- **Backend:** TypeScript, Node.js, Fastify, PostgreSQL (`backend/`)
- **Operator console:** React + Vite (`frontend/`)
- **Docs:** [API reference](docs/API.md), [Postman collection](docs/postman_collection.json), [build plan](docs/PLAN.md)

## Quick start

Prerequisites: Node.js 20+ and PostgreSQL 14+.

```bash
# 1. Create the databases (the second one is only for the integration tests)
psql -U postgres -c "CREATE DATABASE bay_interlock"
psql -U postgres -c "CREATE DATABASE bay_interlock_test"

# 2. Configure
cp backend/.env.example backend/.env      # set DATABASE_URL and TEST_DATABASE_URL

# 3. Install, migrate, test
npm install
npm run db:check        # connects and applies migrations
npm test                # 65 backend tests (domain, API, actor, PostgreSQL integration)

# 4. Run (two terminals)
npm run dev:backend     # API on http://localhost:3000
npm run dev:frontend    # console on http://localhost:5173
```

### Production build and deployment

```bash
npm run build     # compiles the backend and builds the console into frontend/dist
npm start         # one process on PORT serves the API and the console
```

`render.yaml` deploys the whole system to Render's free tier as one web service plus a PostgreSQL database
(Render dashboard → New → Blueprint → this repository). Migrations run and Junction A is seeded on first boot.
Free services sleep when idle; the first request after a sleep takes about a minute, and the restart goes through
the normal crash recovery path.

On first start the backend seeds **Junction A**. More junctions can be created from the console or with
`POST /api/junctions`. Nothing in the engine or UI is specific to Junction A.

### Project layout

```
backend/
  src/domain/       Pure engine: state machine, scheduling, safety invariants. No HTTP, DB or timers.
  src/app/          Per-junction actor (mailbox + timers), registry, ports (interfaces)
  src/persistence/  PostgreSQL repository, migrations runner, in-memory repository for tests
  src/controller/   Simulated PLC / signal controller adapter
  src/transport/    REST API, request validation (zod), SSE stream, response views
  migrations/       SQL schema
  test/             Vitest unit and integration tests
frontend/src/
  api/              Typed API client
  hooks/            useJunction (SSE + polling fallback), useActions (busy states, notices)
  components/       Intersection, StatusPanel, ControlPanel, AuditLog, JunctionBar, Notices
```

---

## 1. Architecture & Concurrency Strategy

### Layers

```
 Operator console (React)            Telemetry sensors / test tools
        │  REST + SSE                          │ REST
        ▼                                      ▼
 ┌──────────────────────── Transport (Fastify) ────────────────────────┐
 │ validates payloads (zod), turns requests into engine inputs          │
 └──────────────────────────────┬──────────────────────────────────────┘
                                ▼
 ┌──────────── Application: one JunctionActor per junction ────────────┐
 │ FIFO mailbox ─► reduce() ─► commit to DB ─► send commands ─► timer   │
 └───────┬───────────────────────────────┬─────────────────────┬───────┘
         ▼                               ▼                     ▼
 Domain engine (pure)            Persistence (PostgreSQL)   Controller adapter
 reduce(state, input, now)       junctions, audit_log,      SimulatedController
 -> state, audit, commands       telemetry_events           (ACK / NACK / OFFLINE / delay)
```

The domain engine is a single pure function, `reduce(state, input, now)`, in `backend/src/domain/engine.ts`.
It takes the current junction state, one input (telemetry, operator command, controller response, timer tick,
recovery) and the current time, and returns the new state plus the audit entries to write and the controller
commands to send. It never reads a clock, never sleeps and never touches the network or database, so every
rule is tested directly with a fake clock (`backend/test/helpers.ts`), including a 2,000-step randomized run
that checks the safety invariant after every step.

### How the safety invariants are enforced

| Invariant | Where it is enforced |
|---|---|
| No conflicting greens | Signal colours are only ever produced by `signalsFor(stage, phase)`, which can only light one axis. `assertSafe` checks every desired state before it is used, and every state the controller reports. YELLOW counts as right-of-way too (stricter than the spec). |
| GREEN → YELLOW (5 s) → ALL_RED (2 s) → GREEN | `assertLegalTransition` allows only those edges. GREEN is also refused unless the controller has *confirmed* ALL_RED. Only the fail-safe may jump straight to ALL_RED. |
| No direct state writes | The API has no endpoint that accepts signal colours. Commands are intents (`MANUAL_GREEN_REQUEST`, `RETURN_TO_AUTOMATIC`) that the engine may reject. |
| Desired vs actual | `desired` and `actual` are stored separately. Each command waits for an ACK; the stage machine does not move until it arrives. ACK timeout (3 s), NACK, OFFLINE or a reported state different from the command → `DEGRADED`, all red. |

If a programming error ever produced an unsafe state, `reduce` throws `SafetyViolationError`. The actor catches
it, drops that input and puts the junction into `DEGRADED` instead of crashing or sending the bad state.

### Concurrency strategy

> **Design decision:** one in-process actor per junction, with the database as the safety net.

1. **Per-junction actor (primary).** Every input for a junction goes through one FIFO mailbox
   (`backend/src/app/junction-actor.ts`). The next input starts only after the previous one is fully committed,
   so events that arrive milliseconds apart are serialized and never interleave inside the state machine.
   Different junctions have different actors and run in parallel.
2. **One transaction per input.** The new state, its audit rows and (for telemetry) the processed event are
   written in a single PostgreSQL transaction. Either all of it is saved or none of it.
3. **Idempotency in the database.** `telemetry_events.event_id` is the primary key. A duplicate is detected
   before processing, and if two copies ever raced, the second insert would fail and roll back the whole step.
4. **Optimistic locking (safety net).** `junctions.version` must match the version the actor read
   (`UPDATE … WHERE id = $1 AND version = $2`). If a second process ever wrote the same junction, the write
   is rejected (`409 CONCURRENT_UPDATE`) and the actor reloads the stored state instead of overwriting it.
5. **Write-ahead ordering.** Controller commands are sent and timers armed only *after* the commit succeeds.
6. **Non-blocking timers.** Nothing sleeps. The engine reports its next deadline (`nextDeadline`), the actor
   arms one `setTimeout`, and the timer simply posts a `TICK` into the same mailbox.

Why an actor rather than only `SELECT … FOR UPDATE`: the clearance timers and the controller ACK deadlines
live in memory and must be owned by exactly one place. A row lock serializes database writes, but it does not
stop two in-memory timers from acting on the same junction. The actor gives one owner for both; the version
column covers the multi-process case.

Tests: `actor.test.ts` fires 200 concurrent events and 10 copies of the same event, and the stress mix
(truck + emergency + conflicting manual override + duplicate + arrival) at once. `recovery.test.ts` repeats the
concurrency check against PostgreSQL and proves a second writer is rejected.

---

## 2. Scheduling & State Machine

### Phases and stages

A junction has two **phases**: `NS` (NORTH + SOUTH) and `EW` (EAST + WEST). One phase at a time holds
right-of-way. The **stage** cycles:

```
          (scheduler / emergency / manual wants the other phase)
 GREEN(p) ──────────────────────────────► YELLOW(p) ──5 s──► ALL_RED ──2 s──► GREEN(target)
    ▲                                                                              │
    └──────────────────────────────────────────────────────────────────────────────┘
 Any stage ── ACK timeout / NACK / OFFLINE / divergence ──► DEGRADED: ALL_RED, retried until ACKed
```

Every stage change sends a controller command. The next stage starts only after the controller ACKs, so the
5 s and 2 s are minimums.

### Modes

| Mode | Who chooses the green phase |
|---|---|
| `AUTOMATIC` | The scheduler, using the score below |
| `MANUAL` | The operator's override, until it expires or is released |
| `EMERGENCY` | The first waiting emergency vehicle |
| `DEGRADED` | Nobody. All red until an operator resets after the controller confirms ALL_RED |

### Scoring formula

> **Design decision:** weights and thresholds below.

```
score(phase) = 3 × queued_vehicles
             + Σ priority_weight(vehicle)          EMERGENCY 100, TRUCK 8, FORKLIFT 5, EMPLOYEE_VEHICLE 2
             + 0.5 × Σ min(wait_seconds, 300)      waiting time, capped so one old vehicle cannot dominate
             + 1000 if starving                    phase has waiting vehicles and has not been green for 60 s
```

Switching rules in `AUTOMATIC` (`backend/src/domain/scheduler.ts`):

- Hold green for at least **min green (8 s)**, to stop flapping.
- Never switch towards an empty phase.
- Switch when the other phase's score is **strictly higher** (ties keep the current green).
- Always switch after **max green (45 s)** if the other phase has vehicles.
- From ALL_RED with no target, pick the higher score; on a tie, the phase that has waited longest.

The live scores are shown in the console, so evaluators can watch the decision being made. Min and max green
can be set per junction when it is created; yellow and all-red are fixed by the safety rules.

Vehicle priority is used in two ways: emergency vehicles **preempt** (below), and the other types weight the
score. Wait time is measured from the server's receive time, not the device timestamp, so clock skew on a
sensor cannot make a vehicle look older than it is.

### Telemetry rules

- Malformed payloads are rejected with `400` and the failing fields.
- **Duplicates:** an `event_id` that was already processed changes nothing and returns `DUPLICATE_EVENT`.
- **Out of order:** for each vehicle the highest `sequence_no` applied so far is kept. Anything not newer is
  ignored as `STALE`. A `VEHICLE_CLEARED` that arrives before its `VEHICLE_ARRIVED` is remembered, so the late
  arrival is dropped instead of leaving a ghost vehicle in the queue.
- **Queues never go below 0:** queues hold the actual vehicles, and a clear only removes a vehicle that is in a
  queue. A vehicle can be in at most one queue.

### Override and emergency policy

> **Design decision:** the arbitration rules below.

**Emergency vehicles**
- Preempt immediately, with no min-green wait, but always through YELLOW and ALL_RED.
- If a change towards the other phase is already in progress, the target is redirected.
- Several emergencies are served first come, first served. The junction holds the emergency phase until that
  vehicle sends `VEHICLE_CLEARED`.
- While `DEGRADED`, the request is recorded but the junction stays all red; it is served after the reset.

**Manual override (`MANUAL_GREEN_REQUEST`)**
- Gives the requested direction's phase green through the normal clearance, for `duration_s` (default 60 s,
  clamped to 5 s to 300 s). It always expires and the junction returns to `AUTOMATIC`.
- **Conflicting operators:** the first operator holds the override. Another operator asking for the *other*
  phase is rejected with `409 CONFLICTING_OVERRIDE` (with the holder and expiry time). Asking for the phase
  already granted is accepted without changing ownership. The holder may change direction or extend.
- **Emergency during MANUAL:** the emergency wins. The manual override is suspended, not cancelled, and its
  expiry clock keeps running. If it has not expired when the emergency clears, `MANUAL` resumes.
- Manual requests are rejected during an emergency (`EMERGENCY_ACTIVE`) and while degraded (`JUNCTION_DEGRADED`).

**`RETURN_TO_AUTOMATIC`**
- Any operator may release a manual override, because handing control back to the scheduler is always safe.
- From `DEGRADED` it is the operator reset. It is accepted only when the controller is online, has nothing
  pending and has confirmed ALL_RED. A full ALL_RED clearance then runs again before any green.

---

## 3. Crash Recovery Protocol

> **Design decision:** recover by re-asserting, never by trusting old timers.

### What is persisted

| Table | Content |
|---|---|
| `junctions` | Full state as JSONB: mode, stage, phase, target, stage start time, desired and actual signals, pending command, queues with every vehicle, per-vehicle sequence numbers, manual override, emergencies, timing config, plus `version` |
| `audit_log` | Every decision, append-only. A trigger rejects `UPDATE` and `DELETE`. |
| `telemetry_events` | Every processed `event_id` with its outcome, so duplicates are still caught after a restart |

State is committed **before** any command goes to the controller (write-ahead), so the database never lags
behind what the lights were told to do.

### On restart

1. Run pending migrations, then load every junction (`JunctionRegistry.start`).
2. For each junction, send a `RECOVER` input through its actor:
   - any command that was waiting for an ACK is treated as unknown and the current desired signals are
     **re-sent**, so the controller and the database agree again;
   - if the junction was in YELLOW or ALL_RED, that stage **restarts from now**. A clearance may be made
     longer, never shorter, because we cannot know how long the lights really showed it;
   - a `RECOVERED` audit entry records what was interrupted.
3. Nothing moves until the controller ACKs the re-sent command. If it does not answer in 3 s, the junction goes
   to `DEGRADED` (all red) exactly as it would during normal running.
4. Absolute times (manual override expiry, vehicle arrival times) keep counting through the downtime: an
   override that expired while the process was down is ended on the first tick.

### Killed mid-transition: what happens

| Killed while… | Result after restart |
|---|---|
| GREEN, controller had confirmed | Same green re-sent and confirmed; normal operation continues |
| YELLOW (e.g. 4 s into 5 s) | YELLOW re-sent and restarted, full 5 s, then ALL_RED 2 s, then the target green |
| ALL_RED | ALL_RED re-sent, full 2 s from restart, then green |
| A command was sent but not yet ACKed | Desired state re-sent; progress waits for the new ACK |
| Inside the DB transaction | Transaction rolled back by PostgreSQL; the input never happened and the command was never sent |
| After commit, before the command left | The command is re-sent on recovery |
| DEGRADED | Stays DEGRADED; the all-red command is re-sent and retried until ACKed |

`backend/test/recovery.test.ts` stops a process part-way through YELLOW (timings are shortened in the test),
waits longer than the yellow time, restarts from PostgreSQL and checks that the queue survived, the yellow restarted in full and
the transition then completed.

**Assumption:** the physical controller has its own watchdog and goes to all red / flashing red if it stops
hearing from us. That is standard for real PLCs and is what makes a software restart safe.

---

## 4. Assumptions / Questions / Requirement Issues

**Assumptions**
- Telemetry needs `junction_id` and `direction` to be useful, so both are required fields, even though the
  spec's field list does not mention them.
- `sequence_no` is ordered **per vehicle** (one sensor stream per vehicle trip). Per-junction ordering would
  drop valid events from different vehicles that race each other.
- "No conflicting greens" is enforced as "no conflicting right-of-way": YELLOW on one axis while the other axis
  is GREEN is also forbidden.
- Two phases only (NS and EW). Opposite approaches move together; there are no protected turn phases.
- The fail-safe (`DEGRADED`) goes straight to all red without a yellow. When the controller is not trusted we
  cannot rely on a timed yellow anyway; a real controller would flash red.
- Leaving `DEGRADED` needs a human reset. Silent automatic recovery after a controller fault felt wrong for a
  safety system.
- ACK timeout is 3 s. A `DELAYED_ACK` from the console waits 4 s, so it deliberately arrives late and shows the
  stale-ACK handling.
- Arrival time for fairness is the server's receive time; device timestamps are stored but not trusted.
- One backend process owns the junctions. The version column detects a second writer but there is no leader
  election.

**Questions for the reviewers**
- Should operator identity be authenticated? Here `operator_id` is self-declared.
- Should an expired manual override hand back to `AUTOMATIC` immediately (as now) or wait for the current
  green to reach min green?
- Is per-vehicle `sequence_no` the intended meaning, or is it per sensor?

**Trade-offs**
- State is one JSONB document per junction rather than normalized tables. It keeps the actor's commit atomic
  and simple; queues are small. Reporting queries would favour normalized tables.
- The per-vehicle sequence memory is capped at 2,000 entries per junction (oldest cleared vehicles are
  forgotten first) so it cannot grow forever.

---

## 5. Implementation Status & Next Steps

**Completed**
- Pure domain engine: state machine, invariants, scheduler with documented formula, telemetry rules,
  emergency preemption, manual override arbitration, controller reconciliation, DEGRADED fail-safe, recovery.
- Per-junction actor with serialized mailbox, write-ahead commits and non-blocking timers.
- PostgreSQL persistence with migrations, optimistic locking, append-only audit log and idempotent events.
- All required endpoints, plus `GET /api/junctions`, `GET /api/junctions/:id`, SSE stream and simulator settings.
- Operator console: live intersection (desired vs actual), status and live scores, full control panel,
  one-click concurrent stress test, server-side filtered audit log, junction tabs and creation form, loading,
  busy and disabled states, error banners for backend offline, dropped stream and DEGRADED.
- 65 automated tests, including PostgreSQL integration tests for concurrency and crash recovery.
- API reference and Postman collection.

**Not done / partial**
- MQTT transport (bonus) is not implemented. The actor already accepts any input source, so an MQTT
  subscriber would only need to call `actor.dispatch`.
- No authentication or roles for operators.
- Frontend has no automated tests (it was checked by hand in the browser).
- Single process only; multi-instance is detected, not coordinated.

**Next steps**
1. MQTT ingestion for telemetry and controller ACKs.
2. Operator authentication, with roles for override and reset.
3. Controller heartbeat (not only per-command ACKs) so a silent controller is noticed while the lights are idle.
4. Leader election or a per-junction advisory lock so several backend instances can run.
5. Playwright end-to-end tests for the console, and metrics (time in each mode, ACK latency).

---

## 6. AI / Tool Usage

- **Claude Code (Anthropic)** was used as a pair programmer: implementing the domain engine, persistence,
  actor and API layers, the tests and the React console from the design decisions marked above, and drafting
  this README and the API docs.
- The requirements analysis, the technical decisions (stack, concurrency strategy, scoring weights, override
  and emergency policy, recovery protocol, DEGRADED reset rule) and the final review were mine. I ran the
  test suite and checked the console by hand against a local PostgreSQL database.
- Other tools: Node.js, TypeScript, Fastify, zod, node-postgres, Vitest, React, Vite, PostgreSQL 18.
