# What to read to explain this project

Read these in order. Each item says where it shows up in the code.

1. **Finite state machines.** The lights move GREEN, YELLOW, ALL_RED, GREEN and nothing else. See `backend/src/domain/signals.ts` (`assertLegalTransition`) and `engine.ts` (`step`).
2. **Safety invariants and fail-safe design.** A rule that must hold in every state, checked on every change. When we cannot be sure, we go to the safe state (all red). See `assertSafe` and `enterDegraded`.
3. **Desired vs actual state (reconciliation).** Kubernetes and PLC systems both work this way: you store what you asked for and what was confirmed, and act on the difference. See `controller` in `state.ts` and `handleControllerResponse` in `engine.ts`.
4. **Idempotency and deduplication.** The same event sent twice must have the same effect as once. We use `event_id` as a primary key. See `telemetry_events` in `backend/migrations/001_init.sql`.
5. **Out-of-order events and sequence numbers.** Networks reorder messages. We keep the last sequence number per vehicle and ignore older ones. See `applyTelemetry`.
6. **Concurrency: actor model vs row locking vs optimistic locking.** We use one actor (a serial queue) per junction, plus a `version` column as a safety net. See `backend/src/app/junction-actor.ts` and `PgRepository.commit`.
7. **The Node.js event loop and timers.** Why `sleep()` would freeze every request, and why `setTimeout` does not. See `armTimer` in the actor and `nextDeadline` in the engine.
8. **Priority scheduling and aging (starvation protection).** Waiting vehicles slowly gain score so no direction waits forever. See `scheduler.ts`.
9. **PostgreSQL transactions.** State, audit rows and the processed event are saved together or not at all. See `PgRepository.commit`.
10. **Append-only audit logs.** A database trigger blocks UPDATE and DELETE on `audit_log`.
11. **Server-Sent Events vs polling vs WebSockets.** The console listens on SSE and falls back to polling. See `/api/junctions/:id/stream` and `frontend/src/hooks/useJunction.ts`.
12. **Crash recovery.** On restart we reload state, re-send the last command and restart the current clearance timer instead of trusting the old one. See `RECOVER` in `engine.ts`.
13. **React state management.** Hooks, effects, derived state and disabled/optimistic button states. See `frontend/src/`.

Good starting sources: MDN pages on Server-Sent Events and the event loop, the PostgreSQL manual chapters on transactions and triggers, and any short article on the actor model.
