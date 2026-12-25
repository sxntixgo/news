"""The reader's own votes as the score (worker-go/internal/affinity), and what the profile
request says about them. Votes are the strongest signal there is, so these check the whole
way: vote rows in, one worker cycle, article rows out."""

import pytest

from conftest import sql
from test_prefs import add_user, prompt_of
from test_scoring import answer_scoring, seed


def votes(db, user_id: int, topic: str, kind: str, likes: int, dislikes: int):
    sql(db, "INSERT INTO votes (user_id, value, title_snapshot, topics_snapshot, kind_snapshot) "
            "SELECT :u, CASE WHEN n <= :l THEN 1 ELSE -1 END, 'A story', ARRAY[:t], :k "
            "FROM generate_series(1, :n) AS n", u=user_id, l=likes, t=topic, k=kind, n=likes + dislikes)


def scored(db):
    return sql(db, "SELECT score, score_reason, status FROM articles")[0]


def smooth(likes, total, baseline):
    return (likes + 8 * baseline) / (total + 8)


def test_enough_votes_replace_the_models_score(db, web, run_worker):
    """The model says 0.7 of every article; this reader keeps rejecting the topic and the kind."""
    user = add_user(db, "ana")
    votes(db, user, "test-topic", "news", likes=2, dislikes=28)
    votes(db, user, "chess", "analysis", likes=18, dislikes=2)
    answer_scoring(web)
    seed(db, web, "Story One")

    run_worker()

    row = scored(db)
    rejected = smooth(2, 30, 20 / 50)  # the same counts for the topic and for the kind
    assert row["score"] == pytest.approx(rejected, abs=1e-4)
    assert "Your votes on test-topic and news articles" in row["score_reason"]
    assert row["status"] == "hidden"


@pytest.mark.parametrize("likes, dislikes", [(20, 19), (7, 60), (60, 7)])
def test_too_few_votes_or_one_sided_ones_leave_the_score_alone(db, web, run_worker, likes, dislikes):
    votes(db, add_user(db, "ana"), "test-topic", "news", likes, dislikes)
    answer_scoring(web)
    seed(db, web, "Story One")
    run_worker()
    row = scored(db)
    assert row["score"] == pytest.approx(0.7) and row["score_reason"] == "ok-test"


def test_a_topic_never_voted_on_falls_back_to_its_kind(db, web, run_worker):
    user = add_user(db, "ana")
    votes(db, user, "chess", "news", likes=18, dislikes=2)
    votes(db, user, "golf", "analysis", likes=2, dislikes=28)
    answer_scoring(web)
    seed(db, web, "Story One")
    run_worker()
    row = scored(db)
    assert row["score"] == pytest.approx(smooth(18, 20, 20 / 50), abs=1e-4)
    assert "Your votes on news articles" in row["score_reason"]


def test_the_profile_request_carries_the_counts(db, web, run_worker):
    user = add_user(db, "ana")
    votes(db, user, "chess", "analysis", likes=9, dislikes=1)
    votes(db, user, "golf", "news", likes=1, dislikes=9)
    votes(db, user, "once", "news", likes=1, dislikes=0)  # below three votes: not evidence
    web.ollama(lambda payload: "Likes chess.")
    run_worker(args=["--job", "regen_prefs"])
    asked = prompt_of(web.chat_requests()[0])
    assert "- Keeps: chess (90% of 10)" in asked
    assert "- Rejects: golf (10% of 10)" in asked
    assert "once (" not in asked
