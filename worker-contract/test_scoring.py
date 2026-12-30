"""LLM scoring: what one worker cycle sends to Ollama, and which rows come back.

Black-box only — seeded with sql(), answered with web.ollama(), asserted against
articles / settings / pipeline_runs rows and web.chat_requests(). The prompt says
which kind of request it is (worker-go/internal/prompts): both scorers open with "relevance
scoring assistant", a batch wraps each article in an <article id=...> block, and
summarization asks to "Summarize the following article". Summary answers are
deliberately empty strings — a valid plain-text reply that stores no summary, so
summarize_scored_articles leaves rows at 'scored' instead of advancing them,
which is exactly the state these tests need to see.
"""

import json
import re

import pytest

from conftest import follow, rss, sql

SCORING = "relevance scoring assistant"          # both scorers open with this line
SUMMARIZE = "Summarize the following article"    # prompts.summarization_prompt


def prompt(payload: dict) -> str:
    return payload["messages"][0]["content"]


def scoring_requests(web):
    """Chat payloads of every request that asked for a relevance score."""
    return [p for p in web.chat_requests() if SCORING in prompt(p)]


def seed(db, web, *titles, threshold=None):
    """One feed plus one 'new' article per title.

    The feed is served empty, so polling adds nothing to what was seeded. An
    article's url is an unrouted path on the fake server: summarization fetches
    it, gets a local 404 and falls back to raw_snippet — nothing leaves localhost.
    `threshold` is the readers' own threshold for the feed; every account follows it.
    """
    path = "/feed-" + titles[0].lower().replace(" ", "-") + ".xml"
    feed_id = follow(db, sql(db, "INSERT INTO feeds (url) VALUES (:u) RETURNING id",
                             u=web.serve(path, rss([])))[0]["id"], threshold)
    for title in titles:
        key = title.lower().replace(" ", "-")
        sql(db, "INSERT INTO articles (feed_id, guid, url, title, raw_snippet) "
                "VALUES (:f, :g, :u, :t, 'A test snippet.')",
            f=feed_id, g=f"http://feeds.invalid/g/{key}",
            u=f"{web.base}/story-{key}", t=title)


def answer_scoring(web, score_of=lambda title: 0.7, reason="ok-test",
                   batch_reason=None, drop_from_batch=False):
    """Valid scoring JSON for both scorer shapes; summaries answered empty.

    score_of(title) lets one responder cover the batch reply and a per-article
    fallback alike (the prompts carry each article's title). With drop_from_batch
    the batch reply omits its last id — what a model that lost track sends — and
    batch_reason makes that reply distinguishable from the singles.
    """
    def fn(payload):
        p = prompt(payload)
        if SCORING in p:
            pairs = re.findall(r'<article id="(\d+)">\nTitle: ([^\n]*)', p)
            if pairs:  # batch prompt: one <article id=...> block per article
                rows = [{"id": int(i), "score": score_of(t),
                         "reason": batch_reason or reason,
                         "topics": ["test-topic"], "kind": "news"} for i, t in pairs]
                if drop_from_batch:
                    rows.pop()
                return json.dumps({"results": rows})
            title = re.search(r"^Title: ([^\n]*)", p, re.M).group(1)
            return json.dumps({"score": score_of(title), "reason": reason,
                               "topics": ["test-topic"], "kind": "news"})
        if SUMMARIZE in p:
            return ""  # empty but valid plain text: no summary is stored
        return "{}"
    web.ollama(fn)


def test_batch_size_caps_articles_per_request_and_scores_every_article(db, web, run_worker):
    """SCORING_BATCH_SIZE=3 with 4 articles: a batch of three, then one single call."""
    answer_scoring(web)
    seed(db, web, "Story One", "Story Two", "Story Three", "Story Four")

    run_worker(extra_env={"SCORING_BATCH_SIZE": "3"})

    # Articles per scoring request: a batch carries its <article id=...> blocks,
    # the single call none (its prompt wraps the text in <article_snippet>).
    sizes = [len(re.findall(r'<article id="\d+"', prompt(p))) for p in scoring_requests(web)]
    assert sizes == [3, 0]
    rows = sql(db, "SELECT title, status, score, score_reason FROM articles ORDER BY title")
    assert len(rows) == 4
    for row in rows:  # every article scored, from the reply — batch or single alike
        assert row["score"] == pytest.approx(0.7), row["title"]
        assert row["score_reason"] == "ok-test"
        assert row["status"] == "scored"  # summaries answered empty: not advanced


def set_db_setting(db, key: str, value: str):
    sql(db, 'INSERT INTO settings ("key", value) VALUES (:k, :v)', k=key, v=value)


def test_env_threshold_splits_hidden_and_scored(db, web, run_worker):
    """Below SCORE_THRESHOLD the article is hidden; at exactly it, it is not."""
    scores = {"High story": 0.6, "Low story": 0.2}
    answer_scoring(web, score_of=lambda title: scores[title])
    seed(db, web, "High story", "Low story")

    run_worker(extra_env={"SCORE_THRESHOLD": "0.6"})

    rows = {r["title"]: r for r in sql(db, "SELECT title, status, score FROM articles")}
    assert rows["High story"]["status"] == "scored"  # at the threshold: stays visible
    assert rows["Low story"]["status"] == "hidden"   # below it
    assert rows["High story"]["score"] == pytest.approx(0.6)


def test_settings_threshold_beats_env_threshold(db, web, run_worker):
    """settings.score_threshold is what scoring uses; the env value is only a fallback."""
    answer_scoring(web, score_of=lambda title: 0.5)
    seed(db, web, "One story")
    set_db_setting(db, "score_threshold", "0.9")

    run_worker(extra_env={"SCORE_THRESHOLD": "0.2"})  # 0.2 would have let it through

    row = sql(db, "SELECT status, score FROM articles")[0]
    assert row["score"] == pytest.approx(0.5)  # the same reply; the threshold decided
    assert row["status"] == "hidden"           # against settings' 0.9, not env's 0.2


def test_feed_threshold_wins_over_global(db, web, run_worker):
    """A feed's own score_threshold outranks the global one; NULL defers to it."""
    answer_scoring(web, score_of=lambda title: 0.5)
    seed(db, web, "Strict story", threshold=0.9)  # its feed hides anything below 0.9...
    seed(db, web, "Lenient story")                # ...this one has no own threshold,
    set_db_setting(db, "score_threshold", "0.2")  # so the global 0.2 applies

    run_worker()

    rows = {r["title"]: r for r in sql(db, "SELECT title, status, score FROM articles")}
    assert all(r["score"] == pytest.approx(0.5) for r in rows.values())  # one reply, 0.5
    assert rows["Strict story"]["status"] == "hidden"                    # its feed's call
    assert rows["Lenient story"]["status"] == "scored"


def test_partial_batch_reply_rescores_every_article_individually(db, web, run_worker):
    """A batch reply missing one requested id is not trusted at all: the whole
    chunk is redone with one request per article (pipeline._score_batch)."""
    answer_scoring(web, score_of=lambda title: 0.42, reason="single-reason",
                   batch_reason="batch-reason", drop_from_batch=True)
    seed(db, web, "First story", "Second story")

    run_worker()

    sizes = [len(re.findall(r'<article id="\d+"', prompt(p))) for p in scoring_requests(web)]
    assert sizes == [2, 0, 0]  # the batch of two, then one call per article
    reasons = sorted(r["score_reason"] for r in sql(db, "SELECT score_reason FROM articles"))
    assert reasons == ["single-reason", "single-reason"]  # not even the id that came back
    assert sql(db, "SELECT count(*) AS n FROM articles WHERE status='scored'") == [{"n": 2}]


def test_unusable_reply_leaves_articles_new_and_records_the_error(db, web, run_worker):
    """Text that is not JSON scores nothing — and why goes into settings."""
    web.ollama(lambda payload: "no answer")  # unusable for scoring, as in test_feeds.py
    seed(db, web, "One story")

    run_worker()

    row = sql(db, "SELECT status, score FROM articles")[0]
    assert row["status"] == "new"      # the failed cycle touched nothing
    assert row["score"] is None
    setting = sql(db, 'SELECT value FROM settings WHERE "key" = \'last_llm_error\'')[0]
    err = json.loads(setting["value"])  # pipeline._record_llm_error, for the UI to show
    assert "not valid JSON" in err["message"]
    assert err["model"] == "llama3.2:3b"  # the scoring model it tried (SCORING_MODEL unset)


def test_scoring_calls_name_the_env_model_and_ask_for_json(db, web, run_worker):
    """Every chat request names SCORING_MODEL and asks for JSON mode."""
    answer_scoring(web, score_of=lambda title: 0.2)  # below the default threshold, so
    seed(db, web, "One story")                       # nothing is summarized either

    run_worker(extra_env={"SCORING_MODEL": "env-scorer:test"})

    requests = scoring_requests(web)
    assert len(requests) == 1
    assert requests[0]["model"] == "env-scorer:test"
    assert requests[0]["response_format"] == {"type": "json_object"}


def test_model_from_settings_beats_env_default(db, web, run_worker):
    """llm_config resolves scoring to settings.model_scoring before the env default."""
    answer_scoring(web, score_of=lambda title: 0.2)
    seed(db, web, "One story")
    set_db_setting(db, "model_scoring", "settings-scorer:model")

    run_worker(extra_env={"SCORING_MODEL": "env-scorer:test"})

    requests = scoring_requests(web)
    assert len(requests) == 1
    assert requests[0]["model"] == "settings-scorer:model"


def test_pipeline_run_row_reports_the_scored_count(db, web, run_worker):
    """One pipeline_runs row per cycle, counting what it scored (and not more)."""
    answer_scoring(web)                           # 0.7 each: both pass the threshold...
    seed(db, web, "First story", "Second story")  # ...but stay 'scored' (empty summaries)

    run_worker()

    rows = sql(db, "SELECT scored_n, summarized_n, skipped, finished_at FROM pipeline_runs")
    assert len(rows) == 1
    row = rows[0]
    assert row["scored_n"] == 2
    assert row["summarized_n"] == 0
    assert row["skipped"] is False
    assert row["finished_at"] is not None


# ── per reader ─────────────────────────────────────────────────────────────────

def add_reader(db, name: str, profile: str | None = None) -> int:
    uid = sql(db, "INSERT INTO users (username, password_hash) VALUES (:u, 'x') RETURNING id", u=name)[0]["id"]
    if profile is not None:
        sql(db, "INSERT INTO preferences (user_id, profile_text) VALUES (:u, :p)", u=uid, p=profile)
    return uid


def test_each_follower_gets_their_own_score_from_their_own_profile(db, web, run_worker):
    """One article, two followers: two scoring calls, each carrying that reader's profile, and
    two scores. Wanted by one of them is enough to be summarized."""
    ana = add_reader(db, "ana", "Ana likes chess tournaments.")
    bo = add_reader(db, "bo", "Bo likes gardening.")
    answer_scoring(web, score_of=lambda title: 0.7)
    seed(db, web, "One story")
    sql(db, "UPDATE feed_subscriptions SET score_threshold = 0.9 WHERE user_id = :u", u=bo)

    run_worker()

    prompts = [prompt(p) for p in scoring_requests(web)]
    assert len(prompts) == 2
    assert any("Ana likes chess" in p and "Bo likes" not in p for p in prompts)
    assert any("Bo likes gardening" in p and "Ana likes" not in p for p in prompts)
    rows = {r["user_id"]: r for r in sql(db, "SELECT user_id, score, status FROM article_scores")}
    assert rows[ana]["status"] == "scored" and rows[bo]["status"] == "hidden"  # Bo's own 0.9
    assert rows[ana]["score"] == pytest.approx(0.7)
    assert sql(db, "SELECT status FROM articles") == [{"status": "scored"}]  # Ana wants it


def test_an_article_is_hidden_only_once_every_follower_hid_it(db, web, run_worker):
    add_reader(db, "ana")
    add_reader(db, "bo")
    answer_scoring(web, score_of=lambda title: 0.1)
    seed(db, web, "Dull story")

    run_worker()

    assert sql(db, "SELECT count(*) AS n FROM article_scores WHERE status = 'hidden'") == [{"n": 2}]
    assert sql(db, "SELECT status FROM articles") == [{"status": "hidden"}]


def test_articles_of_a_feed_nobody_follows_are_not_scored(db, web, run_worker):
    answer_scoring(web)
    feed = sql(db, "INSERT INTO feeds (url) VALUES (:u) RETURNING id", u=web.serve("/x.xml", rss([])))[0]["id"]
    sql(db, "INSERT INTO articles (feed_id, guid, url, title) VALUES (:f, 'g', 'http://feeds.invalid/x', 'X')", f=feed)

    run_worker()

    assert scoring_requests(web) == []
    assert sql(db, "SELECT status FROM articles") == [{"status": "new"}]


def test_a_new_follower_gets_the_last_days_scored_not_the_whole_history(db, web, run_worker):
    """Someone follows a feed others read already: its recent articles are scored for them too."""
    ana = add_reader(db, "ana")
    answer_scoring(web)
    feed = follow(db, sql(db, "INSERT INTO feeds (url) VALUES (:u) RETURNING id",
                          u=web.serve("/f.xml", rss([])))[0]["id"])
    for title, days in [("Recent story", 1), ("Old story", 10)]:
        aid = sql(db, "INSERT INTO articles (feed_id, guid, url, title, status, score, created_at) "
                      "VALUES (:f, :g, :u, :t, 'summarized', 0.8, now() - make_interval(days => :d)) RETURNING id",
                  f=feed, g=title, u=f"http://feeds.invalid/{days}", t=title, d=days)[0]["id"]
        sql(db, "INSERT INTO article_scores (user_id, article_id, score, status) VALUES (:u, :a, 0.8, 'scored')",
            u=ana, a=aid)
    bo = add_reader(db, "bo")
    sql(db, "INSERT INTO feed_subscriptions (user_id, feed_id) VALUES (:u, :f)", u=bo, f=feed)

    run_worker()

    mine = sql(db, "SELECT a.title FROM article_scores s JOIN articles a ON a.id = s.article_id WHERE s.user_id = :u",
               u=bo)
    assert mine == [{"title": "Recent story"}]
