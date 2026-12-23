-- Server-side sessions and the audit trail (gokit v0.2.0 adoption, 2026-12-23).
-- Not an Alembic revision: Python is gone, so this file *is* the source of truth.
-- Both tables are gokit's own Schema() output verbatim — sqlstore.Schema(Postgres, "sessions")
-- and sqlaudit.Schema(Postgres, "audit_events") — because internal/web builds its stores
-- against exactly these shapes; regenerating with a different gokit version must keep them in step.

CREATE TABLE IF NOT EXISTS sessions (
	id text PRIMARY KEY,
	user_id text NOT NULL,
	device text NOT NULL DEFAULT '',
	data bytea,
	created_at timestamptz NOT NULL,
	last_seen timestamptz NOT NULL,
	expires_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS sessions_user_id_idx ON sessions (user_id);
CREATE INDEX IF NOT EXISTS sessions_expires_at_idx ON sessions (expires_at);

CREATE TABLE IF NOT EXISTS audit_events (
	time timestamptz NOT NULL,
	type text NOT NULL,
	user_id text NOT NULL DEFAULT '',
	login text NOT NULL DEFAULT '',
	method text NOT NULL DEFAULT '',
	session_id text NOT NULL DEFAULT '',
	ip text NOT NULL DEFAULT '',
	user_agent text NOT NULL DEFAULT '',
	reason text NOT NULL DEFAULT '',
	action text NOT NULL DEFAULT '',
	target text NOT NULL DEFAULT '',
	route text NOT NULL DEFAULT '',
	status integer NOT NULL DEFAULT 0,
	detail text
);

CREATE INDEX IF NOT EXISTS audit_events_user_time_idx ON audit_events (user_id, time);
CREATE INDEX IF NOT EXISTS audit_events_target_time_idx ON audit_events (target, time);
CREATE INDEX IF NOT EXISTS audit_events_time_idx ON audit_events (time);