-- Accounts that wait for an admin (gokit's accounts rules). Somebody who
-- registers waits until an admin accepts them in Settings, Users. An account that
-- is waiting or off can't sign in and its API tokens don't work. Accounts that
-- exist already stay active. Whether people may register is settings.registration_closed.

ALTER TABLE users ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'active' NOT NULL
	CHECK (status IN ('active', 'waiting', 'off'));
