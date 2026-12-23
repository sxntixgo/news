"""The nightly preference rebuild (--job regen_prefs), judged by rows.

Source: worker-go/internal/pipeline/prefs.go + prompts.Profile (the Go port of
pipeline.regenerate_preferences and profile_prompt). The vote
snapshots are the whole training record — the profile request must carry them,
and the reply lands in `preferences`. No votes means no LLM call at all.
"""

from conftest import sql


def add_user(db, username: str) -> int:
    return sql(db, "INSERT INTO users (username, password_hash) VALUES (:u, 'x') RETURNING id",
               u=username)[0]["id"]


def vote(db, user_id: int, value: int, title: str, summary: str):
    sql(db, "INSERT INTO votes (user_id, value, title_snapshot, summary_snapshot) "
            "VALUES (:u, :v, :t, :s)", u=user_id, v=value, t=title, s=summary)


def prompt_of(chat_request: dict) -> str:
    return "\n".join(m["content"] for m in chat_request["messages"])


def test_regen_prefs_asks_with_the_votes_and_stores_the_reply(db, web, run_worker):
    user_id = add_user(db, "ana")
    vote(db, user_id, 1, "Deep learning for goalkeepers", "A keeper-analysis piece")
    vote(db, user_id, -1, "Monday fixture list", "")

    profile = "Ana wants long-form analysis, not schedule roundups."
    web.ollama(lambda payload: f"  {profile}  ")   # surrounding whitespace must not survive

    proc = run_worker(args=["--job", "regen_prefs"])
    assert proc.returncode == 0

    chats = web.chat_requests()
    assert len(chats) == 1, "exactly one profile request for the one reader with votes"
    prompt = prompt_of(chats[0])
    assert "Deep learning for goalkeepers" in prompt   # the like, by its snapshot title
    assert "Monday fixture list" in prompt             # and the dislike

    row = sql(db, "SELECT user_id, profile_text FROM preferences")[0]
    assert row["user_id"] == user_id
    assert row["profile_text"] == profile


def test_regen_prefs_with_no_votes_makes_no_request(db, web, run_worker):
    """A reader who has never voted has no training data — the LLM must not be
    asked to invent a profile from nothing."""
    add_user(db, "quiet")

    proc = run_worker(args=["--job", "regen_prefs"])
    assert proc.returncode == 0

    assert web.chat_requests() == []
    assert sql(db, "SELECT count(*) AS n FROM preferences") == [{"n": 0}]
