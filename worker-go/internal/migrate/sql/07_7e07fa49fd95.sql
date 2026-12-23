-- Source revision: Alembic 7e07fa49fd95_ollama_call_log.py (migrations/ was deleted with Python on 2026-12-22)
-- Generated with: alembic upgrade 14c87b572311:7e07fa49fd95 --sql

CREATE TABLE ollama_calls (
    id SERIAL NOT NULL,
    at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    action TEXT,
    model TEXT,
    endpoint TEXT,
    ok BOOLEAN DEFAULT 'false' NOT NULL,
    status_code INTEGER,
    duration_ms INTEGER,
    request_preview TEXT,
    response_preview TEXT,
    error TEXT,
    CONSTRAINT pk_ollama_calls PRIMARY KEY (id)
);

CREATE INDEX ix_ollama_calls_at ON ollama_calls (at DESC);
