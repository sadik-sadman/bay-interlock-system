import { z } from 'zod';
import { DIRECTIONS, MODES, SIGNAL_STATES, VEHICLE_TYPES } from '../domain/types.js';
import { TELEMETRY_EVENT_TYPES } from '../domain/telemetry.js';

const id = z.string().trim().min(1).max(100);
const signal = z.enum(SIGNAL_STATES);

export const telemetrySchema = z.object({
  event_id: id,
  event_type: z.enum(TELEMETRY_EVENT_TYPES),
  junction_id: id,
  direction: z.enum(DIRECTIONS),
  vehicle_id: id,
  vehicle_type: z.enum(VEHICLE_TYPES),
  sequence_no: z.number().int().nonnegative(),
  timestamp: z.string().refine((v) => !Number.isNaN(Date.parse(v)), 'must be an ISO-8601 timestamp'),
});

export const commandSchema = z.discriminatedUnion('command', [
  z.object({
    command: z.literal('MANUAL_GREEN_REQUEST'),
    direction: z.enum(DIRECTIONS),
    operator_id: id,
    duration_s: z.number().int().positive().max(3_600).optional(),
  }),
  z.object({
    command: z.literal('RETURN_TO_AUTOMATIC'),
    operator_id: id,
  }),
]);

export const createJunctionSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/, 'letters, digits, - and _ only (max 40)'),
  name: z.string().trim().min(1).max(100),
  min_green_s: z.number().int().min(3).max(120).optional(),
  max_green_s: z.number().int().min(10).max(600).optional(),
}).refine((v) => !v.min_green_s || !v.max_green_s || v.min_green_s < v.max_green_s, 'min_green_s must be below max_green_s');

export const controllerAckSchema = z.object({
  junction_id: id,
  response: z.enum(['ACK', 'NACK', 'OFFLINE', 'DELAYED_ACK']),
  /** Defaults to the command currently awaiting acknowledgement. */
  command_id: id.optional(),
  delay_ms: z.number().int().min(0).max(60_000).optional(),
  /** ACK only: what the controller says it is showing. Different from desired -> DEGRADED. */
  actual_signals: z.object({ NORTH: signal, SOUTH: signal, EAST: signal, WEST: signal }).optional(),
});

export const controllerSettingsSchema = z.object({
  auto_ack: z.boolean().optional(),
  ack_delay_ms: z.number().int().min(0).max(60_000).optional(),
});

export const historyQuerySchema = z.object({
  event_type: z.string().optional(),
  direction: z.enum(DIRECTIONS).optional(),
  mode: z.enum(MODES).optional(),
  before_id: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
});
