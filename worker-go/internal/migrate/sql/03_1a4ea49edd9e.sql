-- Source revision: Alembic 1a4ea49edd9e_pipeline_runs.py (migrations/ was deleted with Python on 2026-12-22)
-- Generated with: alembic upgrade 832d3649d98b:1a4ea49edd9e --sql

CREATE TABLE pipeline_runs (
    id SERIAL NOT NULL,
    started_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    finished_at TIMESTAMP WITH TIME ZONE,
    scored_n INTEGER DEFAULT '0' NOT NULL,
    summarized_n INTEGER DEFAULT '0' NOT NULL,
    errors_n INTEGER DEFAULT '0' NOT NULL,
    llm_calls INTEGER DEFAULT '0' NOT NULL,
    skipped BOOLEAN DEFAULT 'false' NOT NULL,
    CONSTRAINT pk_pipeline_runs PRIMARY KEY (id)
);

CREATE INDEX ix_pipeline_runs_started_at ON pipeline_runs (started_at DESC);
