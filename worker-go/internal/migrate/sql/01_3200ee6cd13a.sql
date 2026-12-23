-- Source revision: Alembic 3200ee6cd13a_initial_schema.py (migrations/ was deleted with Python on 2026-12-22)
-- Generated with: alembic upgrade base:3200ee6cd13a --sql

CREATE TABLE feeds (
    id SERIAL NOT NULL,
    url TEXT NOT NULL,
    title TEXT,
    last_polled_at TIMESTAMP WITH TIME ZONE,
    last_success_at TIMESTAMP WITH TIME ZONE,
    last_error TEXT,
    consecutive_failures INTEGER DEFAULT '0' NOT NULL,
    paused BOOLEAN DEFAULT 'false' NOT NULL,
    score_threshold FLOAT,
    etag TEXT,
    last_modified TEXT,
    tags TEXT,
    CONSTRAINT pk_feeds PRIMARY KEY (id),
    CONSTRAINT uq_feeds_url UNIQUE (url)
);

CREATE TABLE login_attempts (
    username TEXT NOT NULL,
    failures INTEGER DEFAULT '0' NOT NULL,
    last_failure_at TIMESTAMP WITH TIME ZONE,
    CONSTRAINT pk_login_attempts PRIMARY KEY (username)
);

CREATE TABLE preferences (
    id INTEGER NOT NULL,
    profile_text TEXT DEFAULT '' NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    CONSTRAINT pk_preferences PRIMARY KEY (id),
    CONSTRAINT ck_preferences_singleton CHECK (id = 1)
);

CREATE TABLE settings (
    key TEXT NOT NULL,
    value TEXT NOT NULL,
    CONSTRAINT pk_settings PRIMARY KEY (key)
);

CREATE TABLE users (
    id SERIAL NOT NULL,
    username TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT DEFAULT 'user' NOT NULL,
    must_change_password BOOLEAN DEFAULT 'false' NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    last_login_at TIMESTAMP WITH TIME ZONE,
    CONSTRAINT pk_users PRIMARY KEY (id),
    CONSTRAINT ck_users_role_valid CHECK (role IN ('user','admin'))
);

CREATE UNIQUE INDEX ix_users_username_lower ON users (lower(username));

CREATE TABLE articles (
    id SERIAL NOT NULL,
    feed_id INTEGER NOT NULL,
    guid TEXT NOT NULL,
    url TEXT NOT NULL,
    title TEXT NOT NULL,
    published_at TIMESTAMP WITH TIME ZONE,
    raw_snippet TEXT,
    feed_content TEXT,
    full_text TEXT,
    summary TEXT,
    clean_title TEXT,
    title_was_clickbait BOOLEAN,
    aside_spans JSONB,
    score FLOAT,
    score_reason TEXT,
    thumbnail_url TEXT,
    status TEXT DEFAULT 'new' NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    search_vector TSVECTOR GENERATED ALWAYS AS (to_tsvector('english', coalesce(title,'') || ' ' || coalesce(clean_title,'') || ' ' || coalesce(summary,'') || ' ' || coalesce(full_text,''))) STORED,
    CONSTRAINT pk_articles PRIMARY KEY (id),
    CONSTRAINT ck_articles_status_valid CHECK (status IN ('new','scored','hidden','summarized')),
    CONSTRAINT fk_articles_feed_id_feeds FOREIGN KEY(feed_id) REFERENCES feeds (id) ON DELETE CASCADE,
    CONSTRAINT uq_articles_feed_guid UNIQUE (feed_id, guid)
);

CREATE INDEX ix_articles_created_at ON articles (created_at);

CREATE INDEX ix_articles_feed_id ON articles (feed_id);

CREATE INDEX ix_articles_score ON articles (score DESC);

CREATE INDEX ix_articles_search ON articles USING gin (search_vector);

CREATE INDEX ix_articles_status ON articles (status);

CREATE TABLE seen_guids (
    feed_id INTEGER NOT NULL,
    guid TEXT NOT NULL,
    first_seen TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    CONSTRAINT pk_seen_guids PRIMARY KEY (feed_id, guid),
    CONSTRAINT fk_seen_guids_feed_id_feeds FOREIGN KEY(feed_id) REFERENCES feeds (id) ON DELETE CASCADE
);

CREATE TABLE user_article_state (
    user_id INTEGER NOT NULL,
    article_id INTEGER NOT NULL,
    read_at TIMESTAMP WITH TIME ZONE,
    saved_at TIMESTAMP WITH TIME ZONE,
    dismissed_at TIMESTAMP WITH TIME ZONE,
    notified_at TIMESTAMP WITH TIME ZONE,
    opinion TEXT,
    CONSTRAINT pk_user_article_state PRIMARY KEY (user_id, article_id),
    CONSTRAINT ck_user_article_state_opinion_valid CHECK (opinion IN ('liked','disliked')),
    CONSTRAINT fk_user_article_state_article_id_articles FOREIGN KEY(article_id) REFERENCES articles (id) ON DELETE CASCADE,
    CONSTRAINT fk_user_article_state_user_id_users FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX ix_user_article_state_user_id ON user_article_state (user_id);

CREATE TABLE votes (
    id SERIAL NOT NULL,
    user_id INTEGER NOT NULL,
    article_id INTEGER,
    value INTEGER NOT NULL,
    title_snapshot TEXT,
    summary_snapshot TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    CONSTRAINT pk_votes PRIMARY KEY (id),
    CONSTRAINT ck_votes_value_valid CHECK (value IN (1,-1)),
    CONSTRAINT fk_votes_article_id_articles FOREIGN KEY(article_id) REFERENCES articles (id) ON DELETE SET NULL,
    CONSTRAINT fk_votes_user_id_users FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX ix_votes_article_id ON votes (article_id);

CREATE INDEX ix_votes_user_id ON votes (user_id);
