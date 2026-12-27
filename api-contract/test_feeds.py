"""The shared feed list: sidebar counts, management, folders, OPML; per-reader topics; status."""

from conftest import add_article, add_feed, assert_error, assert_shape, sql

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


# ── management (admin) ─────────────────────────────────────────────────────────

def test_add_list_and_delete_a_feed(admin, reader):
    assert_error(admin.post("/api/v1/feeds", {"url": " "}), 400)
    made = admin.post("/api/v1/feeds", {"url": " https://new.test/rss "}).json()
    assert_shape(made, "ManagedFeed")
    assert made["url"] == "https://new.test/rss" and made["title"] is None and made["tags"] == []
    assert made["paused"] is False and made["consecutive_failures"] == 0
    assert_error(admin.post("/api/v1/feeds", {"url": "https://new.test/rss"}), 409)
    listed = reader.get("/api/v1/feeds/manage").json()["feeds"]
    assert [x["id"] for x in listed] == [made["id"]]
    assert_error(reader.post("/api/v1/feeds", {"url": "https://x.test"}), 403)
    assert_error(reader.delete(f"/api/v1/feeds/{made['id']}"), 403)
    assert admin.delete(f"/api/v1/feeds/{made['id']}").json() == {"deleted": made["id"]}
    assert_error(admin.delete(f"/api/v1/feeds/{made['id']}"), 404)


def test_pause_resume_resets_failures(admin, db):
    f = add_feed(db, consecutive_failures=4)
    assert admin.post(f"/api/v1/feeds/{f}/pause").json()["paused"] is True
    body = admin.post(f"/api/v1/feeds/{f}/resume").json()
    assert body["paused"] is False and body["consecutive_failures"] == 0
    assert_error(admin.post("/api/v1/feeds/99999/pause"), 404)


def test_threshold(admin, db):
    f = add_feed(db)
    assert admin.post(f"/api/v1/feeds/{f}/threshold", {"threshold": 0.4}).json()["score_threshold"] == 0.4
    assert admin.post(f"/api/v1/feeds/{f}/threshold", {"threshold": "0.25"}).json()["score_threshold"] == 0.25
    assert admin.post(f"/api/v1/feeds/{f}/threshold", {"threshold": None}).json()["score_threshold"] is None
    assert admin.post(f"/api/v1/feeds/{f}/threshold", {"threshold": ""}).json()["score_threshold"] is None
    assert_error(admin.post(f"/api/v1/feeds/{f}/threshold", {"threshold": 1.5}), 400)
    assert_error(admin.post(f"/api/v1/feeds/{f}/threshold", {"threshold": "abc"}), 400)


def test_tags_are_normalised(admin, reader, db):
    f = add_feed(db)
    body = admin.post(f"/api/v1/feeds/{f}/tags", {"tags": " Tech, news ,tech,, AI"}).json()
    assert body["tags"] == ["ai", "news", "tech"]
    assert admin.post(f"/api/v1/feeds/{f}/tags", {"tags": ["Zed", "a"]}).json()["tags"] == ["a", "zed"]
    assert sql(db, "SELECT tags FROM feeds WHERE id = :i", i=f)[0]["tags"] == "a,zed"
    assert admin.post(f"/api/v1/feeds/{f}/tags", {"tags": " , "}).json()["tags"] == []
    assert sql(db, "SELECT tags FROM feeds WHERE id = :i", i=f)[0]["tags"] is None
    assert_error(reader.post(f"/api/v1/feeds/{f}/tags", {"tags": "x"}), 403)


# ── folders ────────────────────────────────────────────────────────────────────

def test_folders_crud_and_filing(admin, reader, db):
    assert_error(admin.post("/api/v1/folders", {"name": "  "}), 400)
    b = admin.post("/api/v1/folders", {"name": "beta"}).json()
    a = admin.post("/api/v1/folders", {"name": " Alpha "}).json()
    assert_shape(a, "FolderWithCount")
    assert a["name"] == "Alpha" and a["feeds"] == 0
    assert_error(admin.post("/api/v1/folders", {"name": "ALPHA"}), 409)
    assert_error(reader.post("/api/v1/folders", {"name": "x"}), 403)
    f = add_feed(db)
    assert admin.post(f"/api/v1/feeds/{f}/folder", {"folder_id": a["id"]}).json()["folder_id"] == a["id"]
    assert_error(admin.post(f"/api/v1/feeds/{f}/folder", {"folder_id": 99999}), 404)
    assert_error(admin.post(f"/api/v1/feeds/{f}/folder", {"folder_id": "1"}), 404)
    listed = reader.get("/api/v1/folders").json()["folders"]
    assert [(x["name"], x["feeds"]) for x in listed] == [("Alpha", 1), ("beta", 0)]
    assert reader.get("/api/v1/feeds").json()["folders"] == [{"id": a["id"], "name": "Alpha"},
                                                           {"id": b["id"], "name": "beta"}]
    assert_error(admin.post(f"/api/v1/folders/{b['id']}/rename", {"name": "alpha"}), 409)
    assert_error(admin.post(f"/api/v1/folders/{b['id']}/rename", {"name": ""}), 400)
    assert_error(admin.post("/api/v1/folders/99999/rename", {"name": "x"}), 404)
    assert admin.post(f"/api/v1/folders/{b['id']}/rename", {"name": "Gamma"}).json()["name"] == "Gamma"
    assert admin.delete(f"/api/v1/folders/{a['id']}").json() == {"deleted": a["id"]}
    assert sql(db, "SELECT folder_id FROM feeds WHERE id = :i", i=f)[0]["folder_id"] is None
    assert admin.post(f"/api/v1/feeds/{f}/folder", {"folder_id": None}).json()["folder_id"] is None
    assert_error(admin.delete(f"/api/v1/folders/{a['id']}"), 404)


# ── OPML ───────────────────────────────────────────────────────────────────────

def test_opml_import_and_export(admin, reader, db):
    add_feed(db, url="https://one.test/rss", title="Existing & co")
    r = admin.post("/api/v1/feeds/opml", files={"file": ("subs.opml", OPML, "text/xml")})
    assert r.json() == {"added": 1}
    assert_error(admin.post("/api/v1/feeds/opml"), 400)
    assert_error(admin.post("/api/v1/feeds/opml", files={"file": ("x.opml", b"<not xml", "text/xml")}), 400)
    assert_error(admin.post("/api/v1/feeds/opml", files={"file": ("x.opml", b"<opml/>", "text/xml")}), 400)
    assert_error(reader.post("/api/v1/feeds/opml", files={"file": ("subs.opml", OPML, "text/xml")}), 403)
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
