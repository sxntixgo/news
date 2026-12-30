"""Feeds per reader: sidebar counts, following and unfollowing, folders, OPML; per-reader topics;
status. A feed is fetched once however many follow it; folders, thresholds and tags are each
reader's own, and a reader only ever sees the feeds they follow."""

from conftest import add_article, add_feed, assert_error, assert_shape, sql


def uid(db, username):
    return sql(db, "SELECT id FROM users WHERE username = :u", u=username)[0]["id"]

OPML = b"""<?xml version="1.0"?><opml version="2.0"><head><title>x</title></head><body>
<outline text="Group"><outline type="rss" text="One" xmlUrl="https://one.test/rss"/>
<outline type="rss" text="Two" xmlUrl=" https://two.test/rss "/></outline></body></opml>"""


# ── sidebar ────────────────────────────────────────────────────────────────────

def test_sidebar_counts_are_per_reader(reader, admin, db):
    f = add_feed(db, title="zeta")  # lowercase: C and en_US collation agree
    g = add_feed(db, url="https://b.test/f", title=None)
    a1 = add_article(db, f, 1)
    add_article(db, f, 2)
    add_article(db, f, 3, status="hidden")
    a4 = add_article(db, f, 4)
    reader.post(f"/api/v1/articles/{a1}/save")
    reader.post(f"/api/v1/articles/{a1}/read")
    reader.post(f"/api/v1/articles/{a4}/dismiss")  # marked read: in Read, not unread
    body = reader.get("/api/v1/feeds").json()
    assert_shape(body, "FeedList")
    for x in body["feeds"]:
        assert_shape(x, "Feed")
    by_id = {x["id"]: x for x in body["feeds"]}
    assert [x["id"] for x in body["feeds"]] == [g, f]  # ordered by title, URL standing in
    assert by_id[g]["title"] == "https://b.test/f"
    assert (by_id[f]["unread"], by_id[f]["hidden"], by_id[f]["saved"], by_id[f]["read"]) == (1, 1, 1, 1)
    assert (body["unread"], body["hidden"], body["saved"], body["read"]) == (1, 1, 1, 1)
    assert by_id[g]["read"] == 0
    assert admin.get("/api/v1/feeds").json()["unread"] == 3
    assert admin.get("/api/v1/feeds").json()["read"] == 0


# ── following ──────────────────────────────────────────────────────────────────

def test_add_list_and_delete_a_feed(admin, reader, db):
    assert_error(reader.post("/api/v1/feeds", {"url": " "}), 400)
    made = reader.post("/api/v1/feeds", {"url": " https://new.test/rss "}).json()  # anyone may add one
    assert_shape(made, "ManagedFeed")
    assert made["url"] == "https://new.test/rss" and made["title"] is None and made["tags"] == []
    assert made["paused"] is False and made["consecutive_failures"] == 0
    assert_error(reader.post("/api/v1/feeds", {"url": "https://new.test/rss"}), 409)  # follows it already
    assert [x["id"] for x in reader.get("/api/v1/feeds/manage").json()["feeds"]] == [made["id"]]
    assert admin.get("/api/v1/feeds/manage").json()["feeds"] == []  # not theirs
    # The same address from someone else follows the one feed, not a copy of it.
    assert admin.post("/api/v1/feeds", {"url": "https://new.test/rss"}).json()["id"] == made["id"]
    assert sql(db, "SELECT count(*) AS n FROM feeds") == [{"n": 1}]
    assert reader.delete(f"/api/v1/feeds/{made['id']}").json() == {"deleted": made["id"]}
    assert_error(reader.delete(f"/api/v1/feeds/{made['id']}"), 404)
    assert sql(db, "SELECT count(*) AS n FROM feeds") == [{"n": 1}]  # admin still follows it
    assert admin.delete(f"/api/v1/feeds/{made['id']}").json() == {"deleted": made["id"]}
    assert sql(db, "SELECT count(*) AS n FROM feeds") == [{"n": 0}]  # nobody does: gone


def test_a_feed_nobody_follows_stays_while_someone_saved_one_of_its_articles(admin, reader, db):
    f = add_feed(db, followers=[uid(db, "admin")])
    a = add_article(db, f, 1)
    reader.post(f"/api/v1/articles/{a}/save")
    admin.delete(f"/api/v1/feeds/{f}")
    assert sql(db, "SELECT count(*) AS n FROM articles") == [{"n": 1}]
    assert [x["id"] for x in reader.get("/api/v1/articles?saved=1").json()["articles"]] == [a]


def test_readers_never_see_each_others_feeds_folders_or_scores(admin, reader, db):
    mine = add_feed(db, url="https://mine.test/f", followers=[uid(db, "reader")])
    theirs = add_feed(db, url="https://theirs.test/f", followers=[uid(db, "admin")])
    both = add_feed(db, url="https://both.test/f")
    add_article(db, theirs, 1)
    shared = add_article(db, both, 2, score=0.9)
    sql(db, "UPDATE article_scores SET score = 0.2, status = 'hidden' WHERE article_id = :a AND user_id = :u",
        a=shared, u=uid(db, "admin"))
    folder = admin.post("/api/v1/folders", {"name": "Admin's"}).json()["id"]
    assert sorted(x["id"] for x in reader.get("/api/v1/feeds").json()["feeds"]) == sorted([mine, both])
    assert reader.get("/api/v1/folders").json()["folders"] == []
    assert_error(reader.post(f"/api/v1/feeds/{mine}/folder", {"folder_id": folder}), 404)
    assert_error(reader.post(f"/api/v1/feeds/{theirs}/tags", {"tags": "x"}), 404)
    listed = reader.get("/api/v1/articles").json()["articles"]
    assert [(x["id"], x["score"]) for x in listed] == [(shared, 0.9)]  # not the other feed's
    assert admin.get("/api/v1/articles?hidden=1").json()["articles"][0]["score"] == 0.2
    assert [x["id"] for x in admin.get("/api/v1/articles").json()["articles"]] != [shared]


def test_pause_resume_resets_failures(admin, reader, db):
    f = add_feed(db, consecutive_failures=4, followers=[])  # an admin pauses any feed
    assert admin.post(f"/api/v1/feeds/{f}/pause").json()["paused"] is True
    body = admin.post(f"/api/v1/feeds/{f}/resume").json()
    assert body["paused"] is False and body["consecutive_failures"] == 0
    assert_error(admin.post("/api/v1/feeds/99999/pause"), 404)
    assert_error(reader.post(f"/api/v1/feeds/{f}/pause"), 403)


def test_threshold(admin, db):
    f = add_feed(db)
    assert admin.post(f"/api/v1/feeds/{f}/threshold", {"threshold": 0.4}).json()["score_threshold"] == 0.4
    assert admin.post(f"/api/v1/feeds/{f}/threshold", {"threshold": "0.25"}).json()["score_threshold"] == 0.25
    assert admin.post(f"/api/v1/feeds/{f}/threshold", {"threshold": None}).json()["score_threshold"] is None
    assert admin.post(f"/api/v1/feeds/{f}/threshold", {"threshold": ""}).json()["score_threshold"] is None
    assert_error(admin.post(f"/api/v1/feeds/{f}/threshold", {"threshold": 1.5}), 400)
    assert_error(admin.post(f"/api/v1/feeds/{f}/threshold", {"threshold": "abc"}), 400)


def test_tags_are_normalised_and_each_readers_own(admin, reader, db):
    f = add_feed(db)
    mine = "SELECT tags FROM feed_subscriptions WHERE feed_id = :i AND user_id = :u"
    body = admin.post(f"/api/v1/feeds/{f}/tags", {"tags": " Tech, news ,tech,, AI"}).json()
    assert body["tags"] == ["ai", "news", "tech"]
    assert admin.post(f"/api/v1/feeds/{f}/tags", {"tags": ["Zed", "a"]}).json()["tags"] == ["a", "zed"]
    assert sql(db, mine, i=f, u=uid(db, "admin"))[0]["tags"] == "a,zed"
    assert reader.post(f"/api/v1/feeds/{f}/tags", {"tags": "x"}).json()["tags"] == ["x"]
    assert sql(db, mine, i=f, u=uid(db, "admin"))[0]["tags"] == "a,zed"
    assert admin.post(f"/api/v1/feeds/{f}/tags", {"tags": " , "}).json()["tags"] == []
    assert sql(db, mine, i=f, u=uid(db, "admin"))[0]["tags"] is None


# ── folders ────────────────────────────────────────────────────────────────────

def test_folders_crud_and_filing(admin, reader, db):
    assert_error(reader.post("/api/v1/folders", {"name": "  "}), 400)
    b = reader.post("/api/v1/folders", {"name": "beta"}).json()
    a = reader.post("/api/v1/folders", {"name": " Alpha "}).json()
    assert_shape(a, "FolderWithCount")
    assert a["name"] == "Alpha" and a["feeds"] == 0
    assert_error(reader.post("/api/v1/folders", {"name": "ALPHA"}), 409)
    assert admin.post("/api/v1/folders", {"name": "alpha"}).status_code == 200  # names are per reader
    f = add_feed(db)
    assert reader.post(f"/api/v1/feeds/{f}/folder", {"folder_id": a["id"]}).json()["folder_id"] == a["id"]
    assert_error(reader.post(f"/api/v1/feeds/{f}/folder", {"folder_id": 99999}), 404)
    assert_error(reader.post(f"/api/v1/feeds/{f}/folder", {"folder_id": "1"}), 404)
    assert admin.get("/api/v1/feeds/manage").json()["feeds"][0]["folder_id"] is None  # their filing, not mine
    listed = reader.get("/api/v1/folders").json()["folders"]
    assert [(x["name"], x["feeds"]) for x in listed] == [("Alpha", 1), ("beta", 0)]
    assert reader.get("/api/v1/feeds").json()["folders"] == [{"id": a["id"], "name": "Alpha"},
                                                           {"id": b["id"], "name": "beta"}]
    assert_error(admin.post(f"/api/v1/folders/{b['id']}/rename", {"name": "x"}), 404)  # not theirs
    assert_error(admin.delete(f"/api/v1/folders/{b['id']}"), 404)
    assert_error(reader.post(f"/api/v1/folders/{b['id']}/rename", {"name": "alpha"}), 409)
    assert_error(reader.post(f"/api/v1/folders/{b['id']}/rename", {"name": ""}), 400)
    assert_error(reader.post("/api/v1/folders/99999/rename", {"name": "x"}), 404)
    assert reader.post(f"/api/v1/folders/{b['id']}/rename", {"name": "Gamma"}).json()["name"] == "Gamma"
    assert reader.delete(f"/api/v1/folders/{a['id']}").json() == {"deleted": a["id"]}
    assert sql(db, "SELECT folder_id FROM feed_subscriptions WHERE feed_id = :i AND user_id = :u",
               i=f, u=uid(db, "reader"))[0]["folder_id"] is None
    assert reader.post(f"/api/v1/feeds/{f}/folder", {"folder_id": None}).json()["folder_id"] is None
    assert_error(reader.delete(f"/api/v1/folders/{a['id']}"), 404)


# ── OPML ───────────────────────────────────────────────────────────────────────

def test_opml_import_and_export(admin, reader, db):
    add_feed(db, url="https://one.test/rss", title="Existing & co", followers=[uid(db, "reader")])
    r = reader.post("/api/v1/feeds/opml", files={"file": ("subs.opml", OPML, "text/xml")})
    assert r.json() == {"added": 1}  # one.test was followed already
    assert reader.post("/api/v1/feeds/opml", files={"file": ("subs.opml", OPML, "text/xml")}).json() == {"added": 0}
    assert_error(reader.post("/api/v1/feeds/opml"), 400)
    assert_error(reader.post("/api/v1/feeds/opml", files={"file": ("x.opml", b"<not xml", "text/xml")}), 400)
    assert_error(reader.post("/api/v1/feeds/opml", files={"file": ("x.opml", b"<opml/>", "text/xml")}), 400)
    assert "xmlUrl" not in admin.get("/api/v1/feeds/opml").text  # they follow none of these
    assert admin.post("/api/v1/feeds/opml", files={"file": ("subs.opml", OPML, "text/xml")}).json() == {"added": 2}
    assert sql(db, "SELECT count(*) AS n FROM feeds") == [{"n": 2}]
    out = reader.get("/api/v1/feeds/opml")
    assert out.status_code == 200 and out.headers["Content-Type"].startswith("text/x-opml")
    assert out.headers["Content-Disposition"].startswith('attachment; filename="betternews-feeds-')
    text = out.text
    assert 'text="Existing &amp; co"' in text and 'xmlUrl="https://two.test/rss"' in text
    assert 'title="https://two.test/rss"' in text  # untitled: the URL stands in
    assert text.startswith('<?xml version="1.0" encoding="UTF-8"?>\n<opml version="2.0">')


# ── topics (per reader) ────────────────────────────────────────────────────────

def test_topic_stances(reader, admin, db):
    f = add_feed(db)
    a = add_article(db, f, 1, topics=["ai", "chips"])
    add_article(db, f, 2, topics=["chips"])
    reader.post(f"/api/v1/articles/{a}/vote", {"value": 1})
    assert reader.post("/api/v1/topics/AI/stance", {"stance": "more"}).json() == {"topic": "AI", "stance": "more"}
    assert_error(reader.post("/api/v1/topics/ai/stance", {"stance": "love"}), 400)
    topics = reader.get("/api/v1/topics").json()["topics"]
    for t in topics:
        assert_shape(t, "Topic")
    assert [(t["topic"], t["stance"], t["articles"], t["likes"], t["dislikes"]) for t in topics] == [
        ("chips", None, 2, 1, 0), ("ai", "more", 1, 1, 0)]
    assert [t["stance"] for t in admin.get("/api/v1/topics").json()["topics"]] == [None, None]
    assert reader.post("/api/v1/topics/ai/stance", {"stance": None}).json()["stance"] is None
    assert sql(db, "SELECT * FROM user_topic_prefs") == []


# ── status ─────────────────────────────────────────────────────────────────────

def test_status(reader, db):
    f = add_feed(db, last_polled_at="2026-12-01T10:00:00+00:00")
    add_article(db, f, 1, score=0.95, title="Big", clean_title="Big, clean")
    add_article(db, f, 2, status="new")
    body = reader.get("/api/v1/status").json()
    assert_shape(body, "Status")
    assert body["high_score"] == [] and body["feed_count"] == 1
    assert body["article_counts"] == {"summarized": 1, "new": 1}
    assert body["last_poll_at"].startswith("2026-12-01T10:00:00")
    assert body["last_pipeline_run_at"] is None
    sql(db, "INSERT INTO settings (key, value) VALUES ('notify_high_score', '1'), "
            "('last_pipeline_run_at', '2026-12-01T10:05:00+00:00')")
    body = reader.get("/api/v1/status").json()
    assert [(n["title"], n["score"]) for n in body["high_score"]] == [("Big, clean", 0.95)]
    assert body["last_pipeline_run_at"] == "2026-12-01T10:05:00+00:00"
    assert reader.get("/api/v1/status").json()["high_score"] == []  # told once


def test_poll_starts_in_the_background(admin, web, db):
    url = web.serve("/feed.xml", "<rss version='2.0'><channel><title>T</title></channel></rss>",
                    headers={"Content-Type": "application/rss+xml"})
    add_feed(db, url=url)
    assert admin.post("/api/v1/poll").json() == {"started": True}


def test_rescore_hidden_requeues_synchronously(admin, db):
    f = add_feed(db)
    add_article(db, f, 1, status="hidden")
    add_article(db, f, 2, status="hidden")
    assert admin.post("/api/v1/rescore-hidden").json() == {"requeued": 2}
