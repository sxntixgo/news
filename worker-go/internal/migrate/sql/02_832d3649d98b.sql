-- Source revision: Alembic 832d3649d98b_topics_and_rules.py (migrations/ was deleted with Python on 2026-12-22)
-- Generated with: alembic upgrade 3200ee6cd13a:832d3649d98b --sql

CREATE TABLE topic_rules (
    topic TEXT NOT NULL,
    adjustment FLOAT DEFAULT '0' NOT NULL,
    muted BOOLEAN DEFAULT 'false' NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    CONSTRAINT pk_topic_rules PRIMARY KEY (topic)
);

ALTER TABLE articles ADD COLUMN topics TEXT[];

ALTER TABLE articles ADD COLUMN cluster_id TEXT;

CREATE INDEX ix_articles_cluster_id ON articles (cluster_id);

CREATE INDEX ix_articles_topics ON articles USING gin (topics);
