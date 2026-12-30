-- Feeds per person: each person follows feeds (a feed two people follow is fetched once), keeps
-- their own folders, and gets their own score for each article. The old shared columns
-- (feeds.folder_id/score_threshold/tags, articles.score/score_reason/status/topics/kind) stay
-- until the code reads the new tables; nothing here changes what today's code sees.
--
-- Everything that exists today belongs to the owner: the account whose profile scored the
-- articles (lowest user_id in preferences), else the lowest-id admin, else the lowest-id account.
-- With no accounts at all, nothing is backfilled and folders keep a NULL user_id.

CREATE TABLE feed_subscriptions (
    user_id INTEGER NOT NULL,
    feed_id INTEGER NOT NULL,
    folder_id INTEGER,
    score_threshold FLOAT,
    tags TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    CONSTRAINT pk_feed_subscriptions PRIMARY KEY (user_id, feed_id),
    CONSTRAINT fk_feed_subscriptions_user_id_users FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT fk_feed_subscriptions_feed_id_feeds FOREIGN KEY(feed_id) REFERENCES feeds (id) ON DELETE CASCADE,
    CONSTRAINT fk_feed_subscriptions_folder_id_folders FOREIGN KEY(folder_id) REFERENCES folders (id) ON DELETE SET NULL
);

CREATE INDEX ix_feed_subscriptions_feed_id ON feed_subscriptions (feed_id);

-- Folders are a person's own. Nullable: a folder made before anyone existed (or by today's code,
-- which doesn't set it yet) has no owner. A name is unique per person; NULLS NOT DISTINCT keeps
-- ownerless folders unique among themselves, so today's code still gets its "already exists".
ALTER TABLE folders ADD COLUMN user_id INTEGER;

ALTER TABLE folders ADD CONSTRAINT fk_folders_user_id_users FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE;

DROP INDEX uq_folders_lower_name;

CREATE UNIQUE INDEX uq_folders_user_lower_name ON folders (user_id, lower(name)) NULLS NOT DISTINCT;

CREATE TABLE article_scores (
    user_id INTEGER NOT NULL,
    article_id INTEGER NOT NULL,
    score FLOAT NOT NULL,
    score_reason TEXT,
    status TEXT NOT NULL,
    topics TEXT[],
    kind TEXT,
    scored_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    CONSTRAINT pk_article_scores PRIMARY KEY (user_id, article_id),
    CONSTRAINT ck_article_scores_status_valid CHECK (status IN ('scored','hidden')),
    CONSTRAINT fk_article_scores_user_id_users FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT fk_article_scores_article_id_articles FOREIGN KEY(article_id) REFERENCES articles (id) ON DELETE CASCADE
);

CREATE INDEX ix_article_scores_user_score ON article_scores (user_id, score DESC);

CREATE INDEX ix_article_scores_article_id ON article_scores (article_id);

CREATE TEMP TABLE feeds_owner ON COMMIT DROP AS SELECT COALESCE(
    (SELECT MIN(user_id) FROM preferences),
    (SELECT MIN(id) FROM users WHERE role = 'admin'),
    (SELECT MIN(id) FROM users)) AS id;

INSERT INTO feed_subscriptions (user_id, feed_id, folder_id, score_threshold, tags)
SELECT o.id, f.id, f.folder_id, f.score_threshold, f.tags FROM feeds f, feeds_owner o WHERE o.id IS NOT NULL;

UPDATE folders SET user_id = (SELECT id FROM feeds_owner);

INSERT INTO article_scores (user_id, article_id, score, score_reason, status, topics, kind)
SELECT o.id, a.id, a.score, a.score_reason, CASE WHEN a.status = 'hidden' THEN 'hidden' ELSE 'scored' END, a.topics, a.kind
FROM articles a, feeds_owner o WHERE o.id IS NOT NULL AND a.score IS NOT NULL;
