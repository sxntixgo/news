"""Reading: the list (filters, paging, clusters, stances, diagnosis), one article, acting on it,
dismiss-all, search and export."""

import io
import zipfile

from conftest import add_article, add_feed, assert_error, assert_shape, sql


def ids(page) -> list[int]:
    return [a["id"] for a in page["articles"]]


def listing(client, query=""):
    r = client.get("/api/v1/articles" + query)
    assert r.status_code == 200, r.text
    body = r.json()
    assert_shape(body, "ArticlePage")
    for a in body["articles"]:
        assert_shape(a, "Article")
        assert_shape(a["state"], "ArticleState")
    return body


def at(db, aid, ts):
    sql(db, "UPDATE articles SET published_at = CAST(:t AS timestamptz) WHERE id = :i", t=ts, i=aid)


# ── the list ───────────────────────────────────────────────────────────────────

def test_only_summarized_articles_newest_first(reader, db):
    f = add_feed(db)
    old = add_article(db, f, 1)
    new = add_article(db, f, 2)
    add_article(db, f, 3, status="new")
    add_article(db, f, 4, status="scored")
    add_article(db, f, 5, status="hidden")
    at(db, old, "2026-01-01T00:00:00Z")
    at(db, new, "2026-02-01T00:00:00Z")
    page = listing(reader)
    assert ids(page) == [new, old]
    assert page["next_offset"] is None and page["diagnosis"] is None


def test_article_fields(reader, db):
    f = add_feed(db)
    aid = add_article(db, f, 1, title="The headline", summary="The summary.", score=0.8,
                      score_reason="Because.", topics=["ai", "security"], thumbnail_url="https://img.test/x.jpg",
                      raw_snippet="A 5 min read about things.")
    at(db, aid, "2026-03-04T05:06:07Z")
    a = listing(reader)["articles"][0]
    assert a["id"] == aid and a["url"] == "https://example.test/a/1"
    assert a["title"] == "The headline" and a["original_title"] is None
    assert a["summary"] == "The summary." and a["score"] == 0.8 and a["score_reason"] == "Because."
    assert a["hidden"] is False and a["topics"] == ["ai", "security"] and a["feed_id"] == f
    assert a["thumbnail_url"] == "https://img.test/x.jpg"
    assert a["published_at"].startswith("2026-03-04T05:06:07")
    assert a["duplicate_count"] == 0
    assert a["state"] == {"read": False, "saved": False, "dismissed": False, "opinion": None}
    assert a["reading_time"] == "5"  # minutes, as the client formats it


def test_untagged_article_has_empty_topics_and_null_published_at(reader, db):
    add_article(db, add_feed(db), 1, topics=None)
    a = listing(reader)["articles"][0]
    assert a["topics"] == [] and a["published_at"] is None and a["reading_time"] is None


def test_hidden_list_and_dismissed_split(reader, db):
    f = add_feed(db)
    seen = add_article(db, f, 1)
    gone = add_article(db, f, 2)
    hid = add_article(db, f, 3, status="hidden", score=0.1)
    reader.post(f"/api/v1/articles/{gone}/dismiss")
    assert ids(listing(reader)) == [seen]
    assert ids(listing(reader, "?dismissed=1")) == [gone]
    hidden = listing(reader, "?hidden=1")
    assert ids(hidden) == [hid] and hidden["articles"][0]["hidden"] is True


def test_saved_list_keeps_dismissed_and_hidden_saves(reader, db):
    f = add_feed(db)
    a = add_article(db, f, 1)
    h = add_article(db, f, 2, status="hidden")
    add_article(db, f, 3)
    for aid in (a, h):
        reader.post(f"/api/v1/articles/{aid}/save")
    reader.post(f"/api/v1/articles/{a}/dismiss")
    assert sorted(ids(listing(reader, "?saved=1"))) == sorted([a, h])


def test_state_is_per_reader(admin, reader, db):
    aid = add_article(db, add_feed(db), 1)
    reader.post(f"/api/v1/articles/{aid}/dismiss")
    assert ids(listing(admin)) == [aid]
    assert ids(listing(reader)) == []


def test_feed_folder_and_topic_filters(reader, admin, db):
    f1, f2 = add_feed(db, url="https://a.test/f"), add_feed(db, url="https://b.test/f")
    folder = reader.post("/api/v1/folders", {"name": "Tech"}).json()["id"]
    reader.post(f"/api/v1/feeds/{f2}/folder", {"folder_id": folder})
    a1 = add_article(db, f1, 1, topics=["ai"])
    a2 = add_article(db, f2, 2, topics=["football"])
    assert ids(listing(reader, f"?feed={f1}")) == [a1]
    assert ids(listing(reader, f"?folder={folder}")) == [a2]
    assert ids(listing(admin, f"?folder={folder}")) == []  # a folder is its owner's alone
    assert ids(listing(reader, "?topic=football")) == [a2]
    assert ids(listing(reader, "?feed=abc")) != []  # a non-numeric feed is ignored, not an error


def test_score_sort_and_more_stance_boost(reader, db):
    f = add_feed(db)
    low = add_article(db, f, 1, score=0.50, topics=["boost-me"])
    high = add_article(db, f, 2, score=0.60)
    assert ids(listing(reader, "?sort=score")) == [high, low]
    reader.post("/api/v1/topics/boost-me/stance", {"stance": "more"})
    assert ids(listing(reader, "?sort=score")) == [low, high]  # 0.50 + 0.15 > 0.60


def test_hide_stance_filters_unless_the_topic_is_asked_for(reader, db):
    f = add_feed(db)
    keep = add_article(db, f, 1, topics=["ai"])
    muted = add_article(db, f, 2, topics=["crypto"])
    reader.post("/api/v1/topics/crypto/stance", {"stance": "hide"})
    assert ids(listing(reader)) == [keep]
    assert ids(listing(reader, "?topic=crypto")) == [muted]


def test_a_cluster_shows_once_with_its_duplicate_count(reader, db):
    f1, f2 = add_feed(db, url="https://a.test/f"), add_feed(db, url="https://b.test/f")
    first = add_article(db, f1, 1, cluster_id="c-1")
    second = add_article(db, f2, 2, cluster_id="c-1")
    alone = add_article(db, f1, 3)
    at(db, first, "2026-01-01T00:00:00Z")
    at(db, second, "2026-01-02T00:00:00Z")
    at(db, alone, "2025-12-01T00:00:00Z")
    page = listing(reader)
    assert ids(page) == [second, alone]
    assert page["articles"][0]["duplicate_count"] == 1 and page["articles"][1]["duplicate_count"] == 0


def test_paging_is_exact_and_limits_are_clamped(reader, db):
    f = add_feed(db)
    made = [add_article(db, f, n) for n in range(1, 8)]
    for n, aid in enumerate(made):
        at(db, aid, f"2026-01-0{n + 1}T00:00:00Z")
    seen = []
    offset = 0
    while offset is not None:
        page = listing(reader, f"?limit=3&offset={offset}")
        seen += ids(page)
        offset = page["next_offset"]
    assert seen == list(reversed(made))
    assert len(ids(listing(reader, "?limit=0"))) == 1           # clamped up to 1
    assert len(ids(listing(reader, "?limit=x"))) == 7           # bad value: the default
    assert ids(listing(reader, "?offset=-5")) == ids(listing(reader))


def test_diagnosis_explains_an_empty_first_page_only(reader, admin, db):
    d = listing(reader)["diagnosis"]
    assert_shape(d, "Diagnosis")
    assert d["kind"] == "no_feeds" and d["admin_only"] is False and d["action"] == "Manage feeds"  # anyone adds feeds
    f = add_feed(db)
    assert listing(reader)["diagnosis"]["kind"] == "not_polled"
    add_article(db, f, 1, status="hidden")
    d = listing(reader)["diagnosis"]
    assert d["kind"] == "all_hidden" and d["admin_only"] is False
    assert listing(reader, "?offset=50")["diagnosis"] is None


def test_diagnosis_reports_waiting_work_by_whether_ollama_answers(reader, db, web):
    add_article(db, add_feed(db), 1, status="new")
    d = listing(reader)["diagnosis"]
    assert d["kind"] == "processing" and "1 article being processed" == d["title"]
    web.models = ["something-else:1b"]
    assert listing(reader)["diagnosis"]["kind"] == "model_missing"


def test_diagnosis_names_the_failure_that_stops_the_work(reader, admin, db, web):
    f = add_feed(db)
    add_article(db, f, 1, status="new")
    add_article(db, f, 2, status="scored", summary=None)
    sql(db, "INSERT INTO settings (key, value) VALUES ('last_llm_error', :v)",
        v='{"message": "HTTP 500", "model": "llama3.2:3b", "endpoint": "chat"}')
    d = listing(reader)["diagnosis"]
    assert d["kind"] == "llm_failing" and d["title"].startswith("2 articles waiting")
    assert "HTTP 500 (model llama3.2:3b, endpoint chat)" in d["detail"]
    sql(db, "INSERT INTO settings (key, value) VALUES ('ollama_host', 'http://127.0.0.1'), ('ollama_port', '1')")
    assert listing(reader)["diagnosis"]["kind"] == "ollama_unreachable"


def test_declickbait_shows_the_rewrite_with_the_original(reader, admin, db):
    add_article(db, add_feed(db), 1, title="You won't believe this", clean_title="Club signs striker",
                title_was_clickbait=True)
    a = listing(reader)["articles"][0]
    assert a["title"] == "You won't believe this" and a["original_title"] is None
    sql(db, "INSERT INTO settings (key, value) VALUES ('declickbait_enabled', '1')")
    a = listing(reader)["articles"][0]
    assert a["title"] == "Club signs striker" and a["original_title"] == "You won't believe this"


# ── one article ────────────────────────────────────────────────────────────────

def test_detail_marks_read_and_carries_blocks(reader, db):
    aid = add_article(db, add_feed(db), 1, title="Headline", raw_snippet=" The description. ",
                      full_text="Headline\nFirst paragraph of the story.\n- one\n- two\n"
                                "https://twitter.com/someone/status/12345\nRelated: other things\nMore links")
    r = reader.get(f"/api/v1/articles/{aid}")
    assert r.status_code == 200
    d = r.json()
    assert_shape(d, "ArticleDetail")
    assert d["state"]["read"] is True and d["description"] == "The description."
    for g in d["blocks"]:
        assert_shape(g, "BlockGroup")
    flat = [b for g in d["blocks"] for b in g["blocks"]]
    assert {"type": "p", "text": "First paragraph of the story."} in flat
    assert any(b["type"] == "ul" and b["items"] == ["one", "two"] for b in flat)
    assert any(b["type"] == "embed" and b["platform"] == "twitter" for b in flat)
    assert d["aside_count"] >= 1  # the "Related:" rail
    assert any(g["aside"] == "related_links" for g in d["blocks"])
    assert listing(reader)["articles"][0]["state"]["read"] is True


def test_detail_with_the_filter_off_folds_nothing(reader, db):
    sql(db, "INSERT INTO settings (key, value) VALUES ('content_filter_mode', 'off')")
    aid = add_article(db, add_feed(db), 1, full_text="Story.\nRelated: elsewhere")
    d = reader.get(f"/api/v1/articles/{aid}").json()
    assert d["aside_count"] == 0 and all(g["aside"] is None for g in d["blocks"])


def test_detail_of_a_missing_article_is_404(reader):
    assert_error(reader.get("/api/v1/articles/999999"), 404)
    assert_error(reader.post("/api/v1/articles/999999/save"), 404)


def test_save_toggles_and_returns_the_card(reader, db):
    aid = add_article(db, add_feed(db), 1)
    a = reader.post(f"/api/v1/articles/{aid}/save").json()
    assert_shape(a, "Article")
    assert a["state"]["saved"] is True
    assert reader.post(f"/api/v1/articles/{aid}/save").json()["state"]["saved"] is False


def test_read_and_dismiss_return_the_card(reader, db):
    aid = add_article(db, add_feed(db), 1)
    assert reader.post(f"/api/v1/articles/{aid}/read").json()["state"]["read"] is True
    assert reader.post(f"/api/v1/articles/{aid}/dismiss").json()["state"]["dismissed"] is True


def test_vote_records_a_snapshot_and_the_opinion(reader, db):
    aid = add_article(db, add_feed(db), 1, title="T", summary="S", topics=["ai"], kind="analysis")
    assert_error(reader.post(f"/api/v1/articles/{aid}/vote", {"value": 2}), 400)
    assert_error(reader.post(f"/api/v1/articles/{aid}/vote", {"value": "1"}), 400)
    assert reader.post(f"/api/v1/articles/{aid}/vote", {"value": 1}).json()["state"]["opinion"] == "liked"
    assert reader.post(f"/api/v1/articles/{aid}/vote", {"value": -1}).json()["state"]["opinion"] == "disliked"
    rows = sql(db, "SELECT value, title_snapshot, summary_snapshot, topics_snapshot, kind_snapshot, user_id "
                   "FROM votes ORDER BY id")
    assert [r["value"] for r in rows] == [1, -1]
    assert rows[0]["title_snapshot"] == "T" and rows[0]["summary_snapshot"] == "S"
    assert rows[0]["topics_snapshot"] == ["ai"] and rows[0]["kind_snapshot"] == "analysis"
    assert rows[0]["user_id"] == reader.user["id"]


# ── dismiss-all ────────────────────────────────────────────────────────────────

def test_dismiss_all_takes_the_list_filters(reader, db):
    f1, f2 = add_feed(db, url="https://a.test/f"), add_feed(db, url="https://b.test/f")
    add_article(db, f1, 1)
    add_article(db, f1, 2)
    keep = add_article(db, f2, 3)
    add_article(db, f2, 4, status="hidden")
    assert reader.post(f"/api/v1/articles/dismiss-all?feed={f1}").json() == {"dismissed": 2}
    assert ids(listing(reader)) == [keep]
    assert reader.post("/api/v1/articles/dismiss-all?hidden=1").json() == {"dismissed": 1}
    assert listing(reader, "?hidden=1")["articles"] == []


# ── search ─────────────────────────────────────────────────────────────────────

def test_search_finds_titles_and_ignores_the_dismissed_split(reader, db):
    f = add_feed(db)
    hit = add_article(db, f, 1, title="Volcano erupts in Iceland")
    add_article(db, f, 2, title="Football results")
    hid = add_article(db, f, 3, title="Another volcano story", status="hidden")
    reader.post(f"/api/v1/articles/{hit}/dismiss")
    r = reader.get("/api/v1/search?q=volcano")
    assert r.status_code == 200
    found = r.json()["articles"]
    assert sorted(a["id"] for a in found) == sorted([hit, hid])
    for a in found:
        assert_shape(a, "Article")
    assert reader.get('/api/v1/search?q="no such phrase" -volcano').json() == {"articles": []}
    assert_error(reader.get("/api/v1/search?q=%20"), 400)


# ── export ─────────────────────────────────────────────────────────────────────

def test_export_is_a_zip_of_markdown_for_the_scope(reader, db):
    f = add_feed(db, title="Feed T")
    s = add_article(db, f, 1, title="Saved one: a story", summary="Sum.", full_text="Body text.")
    add_article(db, f, 2, title="Not saved")
    reader.post(f"/api/v1/articles/{s}/save")
    r = reader.get("/api/v1/export?scope=saved")
    assert r.status_code == 200 and r.headers["Content-Type"].startswith("application/zip")
    disp = r.headers["Content-Disposition"]
    assert disp.startswith('attachment; filename="betternews-saved-') and disp.endswith('.zip"')
    z = zipfile.ZipFile(io.BytesIO(r.content))
    names = z.namelist()
    assert len(names) == 1 and names[0].endswith(".md")
    md = z.read(names[0]).decode()
    assert "Saved one: a story" in md and "Body text." in md and md.startswith("---\n")
    assert_error(reader.get("/api/v1/export?scope=everything"), 400)
    all_zip = zipfile.ZipFile(io.BytesIO(reader.get("/api/v1/export?scope=all").content))
    assert len(all_zip.namelist()) == 2
