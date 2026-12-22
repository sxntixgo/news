-- Source: migrations/versions/14c87b572311_user_topic_prefs.py
-- Generated with: alembic upgrade 0e7efcda2468:14c87b572311 --sql

CREATE TABLE user_topic_prefs (
    user_id INTEGER NOT NULL,
    topic TEXT NOT NULL,
    stance TEXT NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    CONSTRAINT pk_user_topic_prefs PRIMARY KEY (user_id, topic),
    CONSTRAINT ck_user_topic_prefs_stance_valid CHECK (stance IN ('more','hide')),
    CONSTRAINT fk_user_topic_prefs_user_id_users FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE
);
