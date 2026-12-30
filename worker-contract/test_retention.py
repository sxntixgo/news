"""Retention and paused-feed recovery, judged by rows (worker-go/internal/retention, internal/health).

Both are scheduled jobs the contract suite can now reach on its own through the
worker's `--job` filter: no poll, no pipeline, no LLM — just the step under test
and the rows it leaves. The backoff windows restated here mirror internal/health's
RETRY_BACKOFF_HOURS; a change there has to fail here.
"""

from conftest import follow, rss, sql
from test_feeds import add_feed, feed_requests


def paused_feed(db, url: str, failures: int = 5, polled_hours_ago: float = 3) -> int:
    """A feed auto-paused by `failures` strikes, last probed some hours back —
    the state health.due_for_retry reads."""
    return follow(db, sql(db, "INSERT INTO feeds (url, paused, consecutive_failures, last_error, last_polled_at) "
                              "VALUES (:u, true, :f, 'gone wrong', now() - make_interval(mins => :m)) RETURNING id",
                          u=url, f=failures, m=int(polled_hours_ago * 60))[0]["id"])


def seed_article(db, feed_id: int, guid: str, created_days_ago: int,
                 published_days: int | None = None) -> int:
    """An article ingested `created_days_ago` days back.

    `published_days` sets published_at relative to now (negative = older), so a
    test can make the publisher's date disagree with our own clock on purpose.
    """
    published = "NULL" if published_days is None else \
        f"now() + make_interval(days => {int(published_days)})"
    return sql(db, f"""INSERT INTO articles (feed_id, guid, url, title, status,
                                             created_at, published_at)
                       VALUES (:f, :g, :u, :t, 'new',
                               now() - make_interval(days => :age), {published})
                       RETURNING id""",
               f=feed_id, g=guid, u=f"http://example.invalid/{guid}", t=guid,
               age=created_days_ago)[0]["id"]


def confirm_retention(db, days: int = 15):
    sql(db, "INSERT INTO settings (key, value) VALUES "
            "('retention_confirmed', '1'), ('retention_days', :d)", d=str(days))


def test_retention_is_inert_until_confirmed_then_prunes_by_created_at(db, web, run_worker):
    """No confirmation: nothing is deleted. Confirmed: old-by-ingest-time goes,
    saved stays, and the window keys on created_at — never published_at."""
    user_id = sql(db, "INSERT INTO users (username, password_hash) VALUES ('reader','x') RETURNING id")[0]["id"]
    # Nothing served at this URL: retention must fetch no feed to do its work.
    feed_id = add_feed(db, f"{web.base}/never-polled.xml")
    seed_article(db, feed_id, "old", created_days_ago=40)
    seed_article(db, feed_id, "fresh", created_days_ago=2)
    # Old by ingest despite a recent publication date: goes.
    seed_article(db, feed_id, "old-ingest-fresh-published", created_days_ago=40, published_days=-1)
    # Recent by ingest despite an ancient publication date: stays.
    seed_article(db, feed_id, "fresh-ingest-old-published", created_days_ago=2, published_days=-400)
    saved = seed_article(db, feed_id, "saved-old", created_days_ago=40)
    sql(db, "INSERT INTO user_article_state (user_id, article_id, saved_at) VALUES (:u, :a, now())",
        u=user_id, a=saved)

    run_worker(args=["--job", "retention"])  # retention_confirmed unset
    assert {r["guid"] for r in sql(db, "SELECT guid FROM articles")} == {
        "old", "fresh", "old-ingest-fresh-published", "fresh-ingest-old-published", "saved-old"}

    confirm_retention(db)
    proc = run_worker(args=["--job", "retention"])
    assert proc.returncode == 0
    assert {r["guid"] for r in sql(db, "SELECT guid FROM articles")} == {
        "fresh", "saved-old", "fresh-ingest-old-published"}


def test_pruned_article_does_not_come_back_on_the_next_poll(db, web, run_worker):
    """Retention deletes the article; the seen_guids tombstone keeps it gone."""
    item = {"title": "Old one", "link": "http://example.invalid/o1",
            "guid": "http://feeds.invalid/o1"}
    feed_id = add_feed(db, web.serve("/feed.xml", rss([item])))

    run_worker(args=["--job", "poll_feeds"])
    assert sql(db, "SELECT count(*) AS n FROM articles") == [{"n": 1}]
    # What only time can do: make yesterday's ingest old.
    sql(db, "UPDATE articles SET created_at = now() - make_interval(days => 40)")

    confirm_retention(db)
    run_worker(args=["--job", "retention"])
    assert sql(db, "SELECT count(*) AS n FROM articles") == [{"n": 0}]
    assert sql(db, "SELECT count(*) AS n FROM seen_guids WHERE feed_id = :f", f=feed_id) == [{"n": 1}]

    run_worker(args=["--job", "poll_feeds"])  # the feed still lists that guid
    assert sql(db, "SELECT count(*) AS n FROM articles") == [{"n": 0}]


def test_paused_feed_due_for_retry_recovers_and_ingests(db, web, run_worker):
    """Due (five failures, last probed past the base backoff) and serving again:
    unpaused, streak cleared, new items ingested."""
    url = web.serve("/back.xml", rss([{"title": "Back in print",
                                       "link": "http://example.invalid/b1",
                                       "guid": "http://feeds.invalid/b1"}]))
    feed_id = paused_feed(db, url)

    run_worker(args=["--job", "retry_paused"])

    assert len(feed_requests(web, "/back.xml")) == 1
    row = sql(db, "SELECT paused, consecutive_failures AS failures, last_error FROM feeds")[0]
    assert row["paused"] is False
    assert row["failures"] == 0          # the streak resets with the pause
    assert row["last_error"] is None
    assert sql(db, "SELECT count(*) AS n FROM articles WHERE feed_id = :f", f=feed_id) == [{"n": 1}]


def test_still_broken_paused_feed_goes_back_to_paused(db, web, run_worker):
    """A retry that fails re-pauses the feed and keeps counting."""
    url = web.serve("/still-broken.xml", "not xml at all <<<<")
    paused_feed(db, url)

    run_worker(args=["--job", "retry_paused"])

    assert len(feed_requests(web, "/still-broken.xml")) == 1   # it did try
    row = sql(db, "SELECT paused, consecutive_failures AS failures FROM feeds")[0]
    assert row["paused"] is True
    assert row["failures"] == 6


def test_paused_feed_not_yet_due_is_never_fetched(db, web, run_worker):
    """Inside the backoff window a paused feed is left alone — even when it has
    quietly recovered. The next window will catch it."""
    url = web.serve("/too-soon.xml", rss([{"title": "A", "link": "http://example.invalid/a"}]))
    paused_feed(db, url, polled_hours_ago=10 / 60)

    run_worker(args=["--job", "retry_paused"])

    assert feed_requests(web, "/too-soon.xml") == []
    row = sql(db, "SELECT paused FROM feeds")[0]
    assert row["paused"] is True


def test_retry_backoff_widens_with_failures(db, web, run_worker):
    """Seven failures means the 12-hour window, not the base one: five hours
    after the last probe this feed is still not due."""
    url = web.serve("/slow.xml", rss([{"title": "A", "link": "http://example.invalid/a"}]))
    paused_feed(db, url, failures=7, polled_hours_ago=5)

    run_worker(args=["--job", "retry_paused"])

    assert feed_requests(web, "/slow.xml") == []
    assert sql(db, "SELECT paused FROM feeds")[0]["paused"] is True
