-- Source revision: Alembic d4b8e91c37a2_per_user_preferences.py (migrations/ was deleted with Python on 2026-12-22)
-- Hand-written from the Python (Alembic offline mode fails on its row reads).
-- The owner is min(users.id), Alembic's "SELECT id FROM users ORDER BY id LIMIT 1".
-- With no users the subselect yields NULL, so the UPDATE leaves user_id NULL and
-- the DELETE removes every row — exactly the Python's else-branch ("DELETE FROM
-- preferences"), which is also a no-op when the table was already empty.

ALTER TABLE preferences ADD COLUMN user_id INTEGER;

-- The Python says drop_constraint("singleton", ...); under the naming convention the old
-- models.py used, Alembic expanded that short name, and Postgres knows the constraint as
-- ck_preferences_singleton (its name in 3200ee6cd13a's CREATE TABLE).
ALTER TABLE preferences DROP CONSTRAINT ck_preferences_singleton;

UPDATE preferences SET user_id = (SELECT min(id) FROM users) WHERE user_id IS NULL;

DELETE FROM preferences WHERE user_id IS NULL;

ALTER TABLE preferences ALTER COLUMN user_id SET NOT NULL;

ALTER TABLE preferences DROP CONSTRAINT pk_preferences;

ALTER TABLE preferences DROP COLUMN id;

ALTER TABLE preferences ADD CONSTRAINT pk_preferences PRIMARY KEY (user_id);

ALTER TABLE preferences ADD CONSTRAINT fk_preferences_user_id_users FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE;
