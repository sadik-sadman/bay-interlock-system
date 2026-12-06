import Fastify, { type FastifyInstance, type FastifyReply } from 'fastify';
import { ZodError } from 'zod';
import { ConcurrencyConflictError, JunctionExistsError, type JunctionRepository } from '../app/ports.js';
import { UnknownJunctionError } from '../app/registry.js';
import type { System } from '../app/system.js';
import type { Outcome } from '../domain/engine.js';
import type { JunctionActor } from '../app/junction-actor.js';
import type { AuditDraft } from '../domain/context.js';
import {
  commandSchema,
  controllerAckSchema,
  controllerSettingsSchema,
  createJunctionSchema,
  historyQuerySchema,
  telemetrySchema,
} from './schemas.js';
import { auditView, junctionView } from './view.js';

export interface ServerDeps {
  system: System;
  repo: JunctionRepository;
  ping?: () => Promise<string>;
  logger?: boolean;
}

export function buildServer({ system, repo, ping, logger = true }: ServerDeps): FastifyInstance {
  const app = Fastify({ logger });
  const { registry, controller } = system;

  const view = (actor: JunctionActor) => {
    const { state, version } = actor.snapshot();
    return junctionView(state, version, controller.getSettings(state.id));
  };

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof ZodError) {
      return reply.status(400).send({ error: 'VALIDATION_FAILED', issues: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) });
    }
    if (err instanceof UnknownJunctionError) return reply.status(404).send({ error: 'JUNCTION_NOT_FOUND', message: err.message });
    if (err instanceof JunctionExistsError) return reply.status(409).send({ error: 'JUNCTION_EXISTS', message: err.message });
    if (err instanceof ConcurrencyConflictError) return reply.status(409).send({ error: 'CONCURRENT_UPDATE', message: 'State changed underneath; retry' });
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status < 500) return reply.status(status).send({ error: 'BAD_REQUEST', message: (err as Error).message });
    app.log.error(err);
    return reply.status(500).send({ error: 'INTERNAL_ERROR', message: 'Unexpected server error' });
  });

  const respond = (reply: FastifyReply, outcome: Outcome, actor: JunctionActor) =>
    reply.status(outcome.status === 'REJECTED' ? 409 : 200).send({ outcome, junction: view(actor) });

  app.get('/api/health', async () => ({ status: 'ok', database: ping ? await ping() : 'memory' }));

  // --- Junctions ---------------------------------------------------------------------------
  app.get('/api/junctions', async () => registry.list().map(view));

  app.post('/api/junctions', async (req, reply) => {
    const body = createJunctionSchema.parse(req.body);
    const actor = await registry.create({
      id: body.id,
      name: body.name,
      timing: {
        ...(body.min_green_s && { minGreenMs: body.min_green_s * 1000 }),
        ...(body.max_green_s && { maxGreenMs: body.max_green_s * 1000 }),
      },
    });
    return reply.status(201).send(view(actor));
  });

  app.get<{ Params: { id: string } }>('/api/junctions/:id', async (req) => view(registry.get(req.params.id)));

  app.post<{ Params: { id: string } }>('/api/junctions/:id/commands', async (req, reply) => {
    const actor = registry.get(req.params.id);
    const body = commandSchema.parse(req.body);
    const result =
      body.command === 'MANUAL_GREEN_REQUEST'
        ? await actor.dispatch({ type: 'MANUAL_GREEN_REQUEST', direction: body.direction, operatorId: body.operator_id, durationMs: body.duration_s && body.duration_s * 1000 })
        : await actor.dispatch({ type: 'RETURN_TO_AUTOMATIC', operatorId: body.operator_id });
    return respond(reply, result.outcome, actor);
  });

  app.get<{ Params: { id: string } }>('/api/junctions/:id/history', async (req) => {
    registry.get(req.params.id);
    const q = historyQuerySchema.parse(req.query);
    const rows = await repo.history(req.params.id, {
      eventTypes: q.event_type?.split(',').map((s) => s.trim()).filter(Boolean),
      direction: q.direction,
      mode: q.mode,
      beforeId: q.before_id,
      limit: q.limit,
    });
    return { items: rows.map(auditView), next_before_id: rows.length ? rows[rows.length - 1].id : null };
  });

  // Live updates: Server-Sent Events. One "snapshot" per state change, plus the new audit rows.
  app.get<{ Params: { id: string } }>('/api/junctions/:id/stream', (req, reply) => {
    const actor = registry.get(req.params.id);
    reply.hijack();
    reply.raw.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    const write = (event: string, data: unknown) => reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    write('snapshot', view(actor));
    const onChange = ({ audit }: { audit: AuditDraft[] }) => {
      write('snapshot', view(actor));
      if (audit.length) write('audit', audit.length);
    };
    actor.on('change', onChange);
    // A named ping (not a comment) lets the browser tell a dead stream from a quiet junction.
    const heartbeat = setInterval(() => write('ping', Date.now()), 5_000);
    req.raw.on('close', () => {
      clearInterval(heartbeat);
      actor.off('change', onChange);
    });
  });

  // --- Telemetry ---------------------------------------------------------------------------
  app.post('/api/telemetry/events', async (req, reply) => {
    const body = telemetrySchema.parse(req.body);
    const actor = registry.get(body.junction_id);
    const result = await actor.dispatch({
      type: 'TELEMETRY',
      event: {
        eventId: body.event_id,
        type: body.event_type,
        direction: body.direction,
        vehicleId: body.vehicle_id,
        vehicleType: body.vehicle_type,
        sequenceNo: body.sequence_no,
        timestamp: body.timestamp,
      },
    });
    return respond(reply, result.outcome, actor);
  });

  // --- Controller simulation ---------------------------------------------------------------
  app.post('/api/controller/ack', async (req, reply) => {
    const body = controllerAckSchema.parse(req.body);
    const actor = registry.get(body.junction_id);
    await actor.idle();
    const commandId = body.command_id ?? actor.snapshot().state.controller.pending?.commandId ?? null;
    if (!commandId && body.response !== 'OFFLINE') {
      return reply.status(409).send({ error: 'NO_PENDING_COMMAND', message: 'Nothing is waiting for an acknowledgement', junction: view(actor) });
    }
    if (body.response === 'ACK' && body.actual_signals && commandId) {
      controller.updateSettings(body.junction_id, { online: true });
      const result = await actor.dispatch({ type: 'CONTROLLER_RESPONSE', commandId, result: 'ACK', reportedSignals: body.actual_signals });
      return respond(reply, result.outcome, actor);
    }
    controller.simulate(body.junction_id, commandId, body.response, body.delay_ms ?? 4_000);
    return reply.status(202).send({
      accepted: true,
      command_id: commandId,
      response: body.response,
      delivered_in_ms: body.response === 'DELAYED_ACK' ? (body.delay_ms ?? 4_000) : 0,
    });
  });

  app.get<{ Params: { id: string } }>('/api/controller/:id/settings', async (req) => {
    registry.get(req.params.id);
    const s = controller.getSettings(req.params.id);
    return { auto_ack: s.autoAck, ack_delay_ms: s.ackDelayMs, online: s.online };
  });

  app.put<{ Params: { id: string } }>('/api/controller/:id/settings', async (req) => {
    registry.get(req.params.id);
    const body = controllerSettingsSchema.parse(req.body);
    const s = controller.updateSettings(req.params.id, {
      ...(body.auto_ack !== undefined && { autoAck: body.auto_ack }),
      ...(body.ack_delay_ms !== undefined && { ackDelayMs: body.ack_delay_ms }),
    });
    return { auto_ack: s.autoAck, ack_delay_ms: s.ackDelayMs, online: s.online };
  });

  return app;
}
