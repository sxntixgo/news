-- Source: migrations/versions/e5c2a83f7b19_vote_topic_snapshots.py
-- Generated with: alembic upgrade d4b8e91c37a2:e5c2a83f7b19 --sql

ALTER TABLE votes ADD COLUMN topics_snapshot TEXT[];

UPDATE votes v
           SET topics_snapshot = a.topics
          FROM articles a
         WHERE a.id = v.article_id
           AND a.topics IS NOT NULL
           AND cardinality(a.topics) > 0;
