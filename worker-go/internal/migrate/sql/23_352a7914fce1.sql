-- Feeds per person, step 2: the code reads each reader's folder, threshold and tags from
-- feed_subscriptions now, so the shared copies on feeds go (step 1 copied them to the owner).
-- articles.score/score_reason/status/topics/kind stay: status is where an article is in the
-- pipeline, topics and kind drive the topic filters, and score feeds the admin statistics.

ALTER TABLE feeds DROP COLUMN folder_id;

ALTER TABLE feeds DROP COLUMN score_threshold;

ALTER TABLE feeds DROP COLUMN tags;
