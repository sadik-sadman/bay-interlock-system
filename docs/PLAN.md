# Build plan

The work is split into small chunks. Each chunk ends with passing tests, a commit and a push.

| # | Chunk | Main files |
|---|---|---|
| 1 | Plan and reading guide | `docs/` |
| 2 | Signals and safety invariants (no conflicting greens, legal transitions) | `backend/src/domain/signals.ts` |
| 3 | Telemetry: dedup by event, out-of-order sequence numbers, queues never below 0 | `backend/src/domain/telemetry.ts` |
| 4 | Scheduling score (queue size + priority + wait time + starvation) | `backend/src/domain/scheduler.ts` |
| 5 | State machine GREEN, YELLOW 5s, ALL_RED 2s, GREEN; desired vs actual; DEGRADED | `backend/src/domain/engine.ts` |
| 6 | Emergency preemption and manual override policy | `backend/src/domain/overrides.ts` |
| 7 | PostgreSQL migrations, repository, append-only audit log | `backend/src/persistence/` |
| 8 | Per-junction actor (serial mailbox), simulated PLC controller | `backend/src/app/`, `backend/src/controller/` |
| 9 | REST API, validation and live updates over SSE | `backend/src/transport/` |
| 10 | Crash recovery on restart | `backend/src/app/registry.ts` |
| 11 | API docs and Postman collection | `docs/API.md`, `docs/postman_collection.json` |
| 12 | Operator console: live intersection view | `frontend/src/` |
| 13 | Operator console: control panel and stress test | `frontend/src/components/ControlPanel.tsx` |
| 14 | Operator console: audit log, junction switching and creation, error banners | `frontend/src/components/` |
| 15 | README sections and final review | `README.md` |

Rule kept through every chunk: `backend/src/domain` imports nothing from HTTP, database or timers. It is plain functions over plain data, so it can be tested without a server or a browser.
