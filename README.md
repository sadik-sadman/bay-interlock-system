# Factory Floor Traffic & Bay Interlock System

Event-driven backend and operator console for safely controlling vehicle traffic
(forklifts, AGVs, trucks, emergency vehicles) at factory floor junctions.

## Project layout

```
backend/    TypeScript + Fastify + PostgreSQL
  src/domain/       pure state machine, scheduling, safety invariants (no HTTP/DB imports)
  src/persistence/  PostgreSQL access (junction state, audit log)
  src/transport/    REST API
  src/controller/   simulated PLC / signal controller adapter
frontend/   React + Vite operator console
docs/       requirements explained, design notes, reading list
```

## Getting started

```bash
npm install
cp backend/.env.example backend/.env   # then set DATABASE_URL
npm run db:check      # verify the database connection
npm test              # run backend tests
npm run dev:backend   # API on http://localhost:3000
npm run dev:frontend  # console on http://localhost:5173
```

## 1. Architecture & Concurrency Strategy

_To be written._

## 2. Scheduling & State Machine

_To be written._

## 3. Crash Recovery Protocol

_To be written._

## 4. Assumptions / Questions / Requirement Issues

_To be written._

## 5. Implementation Status & Next Steps

_To be written._

## 6. AI / Tool Usage

_To be written._
