-- Source: migrations/versions/0e7efcda2468_digests.py
-- Generated with: alembic upgrade ab6a87caa616:0e7efcda2468 --sql

CREATE TABLE digests (
    user_id INTEGER NOT NULL,
    body TEXT NOT NULL,
    article_count INTEGER DEFAULT '0' NOT NULL,
    fingerprint TEXT NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    CONSTRAINT pk_digests PRIMARY KEY (user_id),
    CONSTRAINT fk_digests_user_id_users FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE
);
