-- Feedback goes to a todo list an admin names (Settings, Feedback, List; FEEDBACK_LIST to start):
-- gokit sqlfeedback.AddList("feedback_settings"). Empty means the list named Feedback.

ALTER TABLE feedback_settings ADD COLUMN list text NOT NULL DEFAULT '';
