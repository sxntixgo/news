"""Feed polling, judged by rows: what a cycle writes to feeds / articles / seen_guids.

Black-box only — seeded through sql(), served through web.serve(), asserted with
sql() and web.requests after run_worker(). The pipeline runs in the same cycle, so
Ollama is answered with something that must not change any of these rows.
"""

from datetime import datetime

from conftest import follow, rss, sql

# The Go worker's auto-pause threshold (worker-go/internal/feeds), restated as
# the contract: this suite may
# not import app code, so a change there has to fail here.
AUTO_PAUSE_AFTER_FAILURES = 5


def add_feed(db, url: str) -> int:
    return follow(db, sql(db, "INSERT INTO feeds (url) VALUES (:u) RETURNING id", u=url)[0]["id"])


def feed_requests(web, path: str) -> list[dict]:
    """Headers of every GET the worker made of one feed path."""
    return [h for (m, p, h, _b) in web.requests if m == "GET" and p == path]


def mute_llm(web):
    """Make every LLM call fail, so the pipeline leaves the rows the poller wrote.

    "{}" is *not* inert here: it parses as a valid scoring reply, so the article
    gets the default 0.5 and rides new -> scored -> summarized inside the same
    cycle. Unusable JSON stops that without touching the feed fetch."""
    web.ollama(lambda payload: "no answer")


def test_new_items_become_articles(db, web, run_worker):
    mute_llm(web)
    items = [
        # guids are absolute so feedparser keeps them verbatim (a relative one is
        # resolved against the feed URL before it reaches the row).
        {"title": "First post", "link": "http://example.invalid/a1",
         "guid": "http://feeds.invalid/guid-1",
         "description": "<p>Hello <b>world</b></p>", "content": "Full body of the first post.",
         "pubDate": "Thu, 03 Dec 2026 10:00:00 +0000"},
        {"title": "Second post", "link": "http://example.invalid/a2",
         "guid": "http://feeds.invalid/guid-2",
         "description": "Plain description.", "pubDate": "Thu, 03 Dec 2026 11:00:00 +0000"},
    ]
    url = web.serve("/feed.xml", rss(items, title="Fake feed"))
    feed_id = add_feed(db, url)

    run_worker()

    rows = sql(db, """
        SELECT feed_id, guid, url, title, status, raw_snippet, feed_content,
               published_at AT TIME ZONE 'UTC' AS published
        FROM articles ORDER BY guid
    """)
    assert [r["feed_id"] for r in rows] == [feed_id, feed_id]
    assert [r["guid"] for r in rows] == ["http://feeds.invalid/guid-1",
                                         "http://feeds.invalid/guid-2"]
    first, second = rows
    assert first["url"] == "http://example.invalid/a1"
    assert first["title"] == "First post"
    # description is HTML-stripped into the snippet; content:encoded is the body.
    assert first["raw_snippet"] == "Hello world"
    assert first["feed_content"] == "Full body of the first post."
    # `AT TIME ZONE 'UTC'` renders the timestamptz as a UTC wall clock, so these
    # compare against naive datetimes: the pubDate's own offset is +0000.
    assert first["published"] == datetime(2026, 12, 3, 10, 0)
    # No <content:encoded> means the description is also the body (worker-go/internal/feeds falls
    # back to summary/description rather than storing nothing).
    assert second["raw_snippet"] == "Plain description."
    assert second["feed_content"] == "Plain description."
    assert second["published"] == datetime(2026, 12, 3, 11, 0)
    assert {r["status"] for r in rows} == {"new"}


def test_successful_poll_updates_the_feed_row(db, web, run_worker):
    mute_llm(web)
    url = web.serve("/feed.xml", rss([{"title": "A", "link": "http://example.invalid/a"}],
                                     title="Weekend feed"))
    # A feed that failed before: a good poll clears its error state.
    follow(db, sql(db, "INSERT INTO feeds (url, last_error, consecutive_failures) "
                       "VALUES (:u, 'gone wrong', 3) RETURNING id", u=url)[0]["id"])

    run_worker()

    row = sql(db, "SELECT title, last_error, consecutive_failures, last_polled_at, "
                  "last_success_at, paused FROM feeds")[0]
    assert row["title"] == "Weekend feed"          # taken from the channel, not the URL
    assert row["last_error"] is None
    assert row["consecutive_failures"] == 0
    assert row["last_polled_at"] is not None
    assert row["last_success_at"] is not None
    assert row["paused"] is False


def test_second_cycle_adds_nothing_for_the_same_guid(db, web, run_worker):
    mute_llm(web)
    url = web.serve("/feed.xml", rss([
        {"title": "A", "link": "http://example.invalid/a", "guid": "http://feeds.invalid/a"},
        {"title": "B", "link": "http://example.invalid/b", "guid": "http://feeds.invalid/b"},
    ]))
    feed_id = add_feed(db, url)

    run_worker()
    first = sql(db, "SELECT id FROM articles ORDER BY id")
    run_worker()

    assert sql(db, "SELECT count(*) AS n FROM articles") == [{"n": 2}]
    assert sql(db, "SELECT id FROM articles ORDER BY id") == first
    assert sql(db, "SELECT feed_id, guid FROM seen_guids ORDER BY guid") == [
        {"feed_id": feed_id, "guid": "http://feeds.invalid/a"},
        {"feed_id": feed_id, "guid": "http://feeds.invalid/b"},
    ]


def test_deleted_article_is_not_re_ingested(db, web, run_worker):
    """The seen_guids tombstone outlives the article, so retention is not a replay."""
    mute_llm(web)
    item = {"title": "A", "link": "http://example.invalid/a", "guid": "http://feeds.invalid/a"}
    feed_id = add_feed(db, web.serve("/feed.xml", rss([item])))

    run_worker()
    assert sql(db, "SELECT count(*) AS n FROM articles") == [{"n": 1}]

    # What retention does: the article goes, the tombstone stays.
    sql(db, "DELETE FROM articles")
    run_worker()

    assert sql(db, "SELECT count(*) AS n FROM articles") == [{"n": 0}]
    assert sql(db, "SELECT count(*) AS n FROM seen_guids WHERE feed_id = :f", f=feed_id) == [{"n": 1}]


def test_feed_request_carries_the_user_agent(db, web, run_worker):
    mute_llm(web)
    add_feed(db, web.serve("/feed.xml", rss([{"title": "A", "link": "http://example.invalid/a"}])))

    run_worker()

    requests = feed_requests(web, "/feed.xml")
    assert len(requests) == 1
    assert requests[0]["User-Agent"] == "rss-reader/1.0"


def test_poll_stores_the_validator_it_was_given(db, web, run_worker):
    mute_llm(web)
    add_feed(db, web.serve("/feed.xml",
                           rss([{"title": "A", "link": "http://example.invalid/a"}]),
                           headers={"Content-Type": "application/rss+xml", "ETag": '"v1"'}))

    run_worker()

    row = sql(db, "SELECT etag FROM feeds")[0]
    assert row["etag"] == '"v1"'        # stored verbatim, and sent back as If-None-Match


def test_not_modified_leaves_articles_alone_and_clears_the_streak(db, web, run_worker):
    """A 304 is a success: nothing to insert, and the failure streak resets."""
    mute_llm(web)
    url = web.serve("/feed.xml", rss([{"title": "A", "link": "http://example.invalid/a"}]))
    feed_id = sql(db, "INSERT INTO feeds (url, etag, last_error, consecutive_failures) "
                      "VALUES (:u, :e, 'connection reset', 2) RETURNING id",
                  u=url, e='"v1"')[0]["id"]
    follow(db, feed_id)
    sql(db, "INSERT INTO articles (feed_id, guid, url, title) VALUES "
            "(:f, 'http://feeds.invalid/a', 'http://example.invalid/a', 'A')", f=feed_id)

    web.serve("/feed.xml", "", status=304)
    run_worker()

    requests = feed_requests(web, "/feed.xml")
    assert len(requests) == 1                       # the conditional GET was its only call
    assert requests[0]["If-None-Match"] == '"v1"'   # exactly what feeds.etag held
    assert sql(db, "SELECT guid FROM articles") == [{"guid": "http://feeds.invalid/a"}]
    row = sql(db, "SELECT last_error, consecutive_failures, last_success_at FROM feeds")[0]
    assert row["last_error"] is None
    assert row["consecutive_failures"] == 0
    assert row["last_success_at"] is not None


def test_broken_feed_records_the_failure(db, web, run_worker):
    """Both ways a feed breaks: an HTTP error and a body that is not a feed."""
    mute_llm(web)
    broken = add_feed(db, web.serve("/broken.xml", "not xml at all <<<<"))
    missing = add_feed(db, web.serve("/gone.xml", "no such feed", status=404))

    run_worker()

    rows = {r["id"]: r for r in sql(
        db, "SELECT id, last_error, consecutive_failures, last_success_at, paused FROM feeds")}
    assert broken in rows and missing in rows
    for feed_id in (broken, missing):
        row = rows[feed_id]
        assert row["last_error"], f"feed {feed_id} stored no error"
        assert row["consecutive_failures"] == 1
        assert row["last_success_at"] is None       # a failure never claims success
        assert row["paused"] is False               # one strike is not yet a pause
    assert sql(db, "SELECT count(*) AS n FROM articles") == [{"n": 0}]


def test_feed_failure_streak_keeps_counting(db, web, run_worker):
    mute_llm(web)
    feed_id = add_feed(db, web.serve("/broken.xml", "not xml at all <<<<"))

    run_worker()
    run_worker()

    assert sql(db, "SELECT consecutive_failures AS n FROM feeds WHERE id = :i",
               i=feed_id) == [{"n": 2}]


def test_feed_is_paused_after_five_failures(db, web, run_worker):
    """AUTO_PAUSE_AFTER_FAILURES: five straight failures take the feed out of rotation."""
    mute_llm(web)
    feed_id = add_feed(db, web.serve("/broken.xml", "not xml at all <<<<"))

    for attempt in range(1, AUTO_PAUSE_AFTER_FAILURES + 1):
        run_worker()
        row = sql(db, "SELECT consecutive_failures AS failures, paused FROM feeds")[0]
        assert row["failures"] == attempt
        # Only the fifth one pauses it.
        assert row["paused"] is (attempt == AUTO_PAUSE_AFTER_FAILURES)

    assert len(feed_requests(web, "/broken.xml")) == AUTO_PAUSE_AFTER_FAILURES


def test_paused_feed_is_not_fetched(db, web, run_worker):
    """Neither polling nor the backoff probe touches a feed that was just paused."""
    mute_llm(web)
    healthy = add_feed(db, web.serve(
        "/good.xml", rss([{"title": "A", "link": "http://example.invalid/a"}])))
    paused_url = web.serve("/paused.xml", rss([{"title": "B", "link": "http://example.invalid/b"}]))
    follow(db, sql(db, "INSERT INTO feeds (url, paused, consecutive_failures, last_polled_at) "
                       "VALUES (:u, true, 9, now()) RETURNING id", u=paused_url)[0]["id"])

    run_worker()

    assert feed_requests(web, "/good.xml"), "the cycle did not poll the healthy feed"
    assert feed_requests(web, "/paused.xml") == []
    assert sql(db, "SELECT count(*) AS n FROM articles WHERE feed_id = :f",
               f=healthy) == [{"n": 1}]
    row = sql(db, "SELECT paused, consecutive_failures AS failures FROM feeds "
                  "WHERE url = :u", u=paused_url)[0]
    assert row["paused"] is True
    assert row["failures"] == 9


def test_a_feed_nobody_follows_is_not_fetched(db, web, run_worker):
    mute_llm(web)
    followed = add_feed(db, web.serve("/followed.xml", rss([{"title": "A", "link": "http://example.invalid/a"}])))
    sql(db, "INSERT INTO feeds (url) VALUES (:u)",
        u=web.serve("/orphan.xml", rss([{"title": "B", "link": "http://example.invalid/b"}])))

    run_worker()

    assert feed_requests(web, "/followed.xml") and feed_requests(web, "/orphan.xml") == []
    assert followed
