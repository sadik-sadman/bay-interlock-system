-- Junction state: one row per junction. The full domain state is stored as JSONB
-- (mode, stage, desired/actual signals, queues, overrides). `version` is the
-- optimistic-locking guard: every write must name the version it read.
CREATE TABLE junctions (
  id          text PRIMARY KEY,
  name        text NOT NULL,
  state       jsonb NOT NULL,
  version     integer NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- Append-only audit log. A trigger rejects UPDATE and DELETE.
CREATE TABLE audit_log (
  id           bigserial PRIMARY KEY,
  junction_id  text NOT NULL REFERENCES junctions(id),
  occurred_at  timestamptz NOT NULL,
  event_type   text NOT NULL,
  direction    text,
  mode         text NOT NULL,
  details      jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX audit_log_junction_idx ON audit_log (junction_id, id DESC);
CREATE INDEX audit_log_filter_idx ON audit_log (junction_id, event_type);

CREATE FUNCTION audit_log_is_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only (% blocked)', TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER audit_log_no_update_or_delete
  BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_log_is_append_only();

-- Every telemetry event we have processed. The primary key on event_id is the
-- idempotency guarantee: a duplicate cannot be inserted twice.
CREATE TABLE telemetry_events (
  event_id     text PRIMARY KEY,
  junction_id  text NOT NULL REFERENCES junctions(id),
  vehicle_id   text NOT NULL,
  event_type   text NOT NULL,
  sequence_no  bigint NOT NULL,
  outcome      text NOT NULL,
  payload      jsonb NOT NULL,
  received_at  timestamptz NOT NULL DEFAULT now()
);
