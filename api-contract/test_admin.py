"""Admin-only surfaces: settings panels, user admin, insights, the Ollama call log; and the
reader's own preference profile."""

from conftest import PASSWORD, add_article, add_feed, assert_error, assert_shape, sql


def setting(db, key):
    rows = sql(db, "SELECT value FROM settings WHERE key = :k", k=key)
    return rows[0]["value"] if rows else None


# ── Ollama connection ──────────────────────────────────────────────────────────

def test_ollama_settings_save_and_fall_back_to_env(admin, web):
    body = admin.get("/api/v1/settings/ollama").json()
    assert_shape(body, "OllamaSettings")
    assert body["using_env"] is True and body["active_base"] == web.base == body["env_base"]
    saved = admin.post("/api/v1/settings/ollama", {"host": "192.0.2.5", "port": 1234}).json()
    assert saved["host"] == "192.0.2.5" and saved["port"] == "1234" and saved["using_env"] is False
    assert saved["active_base"] == "http://192.0.2.5:1234"
    assert_error(admin.post("/api/v1/settings/ollama", {"host": "192.0.2.5", "port": "99999"}), 400)
    cleared = admin.post("/api/v1/settings/ollama", {"host": "", "port": ""}).json()
    assert cleared["using_env"] is True and cleared["active_base"] == web.base


def test_ollama_probe_does_not_save(admin, web, db):
    host, port = web.base.removeprefix("http://").split(":")
    body = admin.post("/api/v1/settings/ollama/test", {"host": host, "port": port}).json()
    assert_shape(body, "OllamaProbe")
    assert body["ok"] is True and body["models"] == ["llama3.2:3b"] and body["base"] == web.base
    assert setting(db, "ollama_host") is None
    down = admin.post("/api/v1/settings/ollama/test", {"host": "127.0.0.1", "port": "9"}).json()
    assert down["ok"] is False and down["models"] == [] and down["message"]


# ── models ─────────────────────────────────────────────────────────────────────

def test_models_panel(admin, web, db):
    body = admin.get("/api/v1/settings/models").json()
    assert_shape(body, "ModelSettingsWithReason")
    # "" means the list loaded; a non-empty string is why it did not. Optional
    # in the contract because only the Go port sends it so far.
    assert body.get("installed_error", "") == ""
    for a in body["actions"]:
        assert_shape(a, "ModelAction")
    ids = [a["id"] for a in body["actions"]]
    assert {"scoring", "summary"} <= set(ids)
    assert body["installed"] == ["llama3.2:3b"]
    assert_error(admin.post("/api/v1/settings/models", {"nope": "x"}), 400)
    after = admin.post("/api/v1/settings/models", {"scoring": " qwen:7b "}).json()
    scoring = next(a for a in after["actions"] if a["id"] == "scoring")
    assert scoring["current"] == "qwen:7b" and scoring["installed"] is False
    assert setting(db, "model_scoring") == "qwen:7b"
    applied = admin.post("/api/v1/settings/models/recommended").json()
    assert set(applied) == {"applied"} and applied["applied"] >= 1


# ── reader toggles ─────────────────────────────────────────────────────────────

def test_reader_settings(admin, reader, db):
    body = admin.get("/api/v1/settings/reader").json()
    assert_shape(body, "ReaderSettings")
    assert body["declickbait"] is False and body["content_filter_mode"] == "remove"
    assert body["content_filter_modes"] == sorted(body["content_filter_modes"])
    out = admin.post("/api/v1/settings/reader", {"declickbait": True, "content_filter_mode": "off",
                                                 "notify_high_score": 1}).json()
    assert out["declickbait"] is True and out["content_filter_mode"] == "off" and out["notify_high_score"] is True
    assert setting(db, "declickbait_enabled") == "1"
    assert_error(admin.post("/api/v1/settings/reader", {"content_filter_mode": "shred"}), 400)
    me = reader.get("/api/v1/me").json()
    assert me["declickbait"] is True and me["content_filter_mode"] == "off"
    admin.post("/api/v1/settings/reader", {"declickbait": False})
    assert setting(db, "declickbait_enabled") == ""


# ── retention ──────────────────────────────────────────────────────────────────

def test_retention_settings_and_prune(admin, db):
    body = admin.get("/api/v1/settings/retention").json()
    assert_shape(body, "RetentionSettings")
    assert body["days"] == 15 and body["confirmed"] is False
    assert_error(admin.post("/api/v1/settings/retention/prune"), 409)
    assert_error(admin.post("/api/v1/settings/retention", {"days": "x"}), 400)
    assert_error(admin.post("/api/v1/settings/retention", {"days": -1}), 400)
    f = add_feed(db)
    old = add_article(db, f, 1)
    add_article(db, f, 2)
    sql(db, "UPDATE articles SET created_at = now() - interval '40 days' WHERE id = :i", i=old)
    out = admin.post("/api/v1/settings/retention", {"days": 30, "confirmed": True}).json()
    assert out["days"] == 30 and out["confirmed"] is True
    assert out["preview"]["articles"] == 1 and out["preview"]["total"] == 2
    assert admin.post("/api/v1/settings/retention/prune").json() == {"removed": 1}
    assert [r["id"] for r in sql(db, "SELECT id FROM articles")] != [old]


def test_clear_read(admin, reader, db):
    aid = add_article(db, add_feed(db), 1)
    reader.post(f"/api/v1/articles/{aid}/read")
    admin.post(f"/api/v1/articles/{aid}/read")
    assert_error(admin.post("/api/v1/settings/retention/clear-read", {}), 400)
    out = admin.post("/api/v1/settings/retention/clear-read", {"user_ids": [reader.user["id"]]}).json()
    assert out == {"cleared": 1}
    assert admin.post("/api/v1/settings/retention/clear-read", {"all_users": True}).json() == {"cleared": 1}


# ── admin topic rules ──────────────────────────────────────────────────────────

def test_topic_rules(admin, db):
    f = add_feed(db)
    add_article(db, f, 1, topics=["ai"])
    add_article(db, f, 2, topics=["ai", "chips"])
    body = admin.get("/api/v1/settings/topics").json()
    for t in body["topics"]:
        assert_shape(t, "TopicRule")
    assert {t["topic"]: t["articles"] for t in body["topics"]} == {"ai": 2, "chips": 1}
    assert_error(admin.post("/api/v1/settings/topics", {"action": "mute"}), 400)
    assert_error(admin.post("/api/v1/settings/topics", {"action": "zap", "topic": "ai"}), 400)
    assert_error(admin.post("/api/v1/settings/topics", {"action": "boost", "topic": "ai", "adjustment": "x"}), 400)
    out = admin.post("/api/v1/settings/topics", {"action": "mute", "topic": "chips"}).json()
    assert next(t for t in out["topics"] if t["topic"] == "chips")["muted"] is True
    out = admin.post("/api/v1/settings/topics", {"action": "boost", "topic": "ai", "adjustment": 0.2}).json()
    assert next(t for t in out["topics"] if t["topic"] == "ai")["adjustment"] == 0.2
    out = admin.post("/api/v1/settings/topics", {"action": "clear", "topic": "chips"}).json()
    assert next(t for t in out["topics"] if t["topic"] == "chips")["muted"] is False
    assert set(admin.post("/api/v1/settings/topics", {"action": "renormalize"}).json()) == {"renormalized"}


# ── prompts ────────────────────────────────────────────────────────────────────

def test_prompt_settings(admin, db):
    add_article(db, add_feed(db), 1, title="Example title", raw_snippet="Snippet body here.")
    body = admin.get("/api/v1/settings/prompts").json()
    assert_shape(body, "PromptSettings")
    for s in body["slots"]:
        assert_shape(s, "PromptSlot")
        assert s["is_default"] is True and s["value"] == s["default"]
    assert [r["id"] for r in body["rendered"]] == ["scoring", "scoring_batch", "summary", "profile"]
    scoring = body["rendered"][0]["text"]
    assert "Example title" in scoring and "Snippet body here." in scoring and "<article_snippet>" in scoring
    assert body["locked"]
    assert_error(admin.post("/api/v1/settings/prompts", {"slot": "nope", "value": "x"}), 400)
    slot = body["slots"][0]["id"]
    edited = admin.post("/api/v1/settings/prompts", {"slot": slot, "value": "Custom text for this slot."}).json()
    s = next(x for x in edited["slots"] if x["id"] == slot)
    assert s["value"] == "Custom text for this slot." and s["is_default"] is False
    reset = admin.post("/api/v1/settings/prompts", {"slot": slot, "value": ""}).json()
    assert next(x for x in reset["slots"] if x["id"] == slot)["is_default"] is True


def test_prompt_edits_that_would_break_scoring_are_refused(admin):
    def refusal(slot, value):
        r = admin.post("/api/v1/settings/prompts", {"slot": slot, "value": value})
        assert_error(r, 400)
        return r.json()["error"]

    assert "Too long" in refusal("scoring_rules", "a" * 4001)
    for value, why in [("news", "at least two"), ("news — a\nw/ow — b", "w/ow"), ("news — a\nNews: b", "twice"),
                       ("news — a\nlive", "needs a description")]:
        assert why in refusal("kinds", value)
    for value in ("4", "8-4", "0-3", "4-13", "a-b"):
        assert "Give a range" in refusal("tag_range", value)
    for slot, value in [("kinds", "news — events\r\n\r\nmatch report: a game\nlive_blog - as it happens"), ("tag_range", "3–6")]:
        saved = admin.post("/api/v1/settings/prompts", {"slot": slot, "value": value}).json()
        assert next(s for s in saved["slots"] if s["id"] == slot)["is_default"] is False


def test_renormalize_fixes_stored_topics(admin, db):
    f = add_feed(db)
    messy = add_article(db, f, 1, topics=["Machine Learning", "machine-learning"])
    clean = add_article(db, f, 2, topics=["chess"])
    assert admin.post("/api/v1/settings/topics", {"action": "renormalize"}).json() == {"renormalized": 1}
    rows = {r["id"]: r["topics"] for r in sql(db, "SELECT id, topics FROM articles")}
    assert len(rows[messy]) == 1 and rows[clean] == ["chess"]


def test_recommended_models_fit_the_job(admin, web, db):
    def recommended():
        body = admin.get("/api/v1/settings/models").json()
        return {a["id"]: a["recommended"] for a in body["actions"]}

    web.models = ["qwen:7b", "deepseek-r1:14b", "tiny:1b"]
    got = recommended()
    assert got["scoring"] == "qwen:7b"        # JSON on every article: no reasoning model
    assert got["profile"] == "deepseek-r1:14b"  # nightly free text: a reasoning model suits it
    web.models = ["deepseek-r1:14b"]
    assert recommended()["scoring"] == "deepseek-r1:14b"
    web.models = ["mystery"]
    assert recommended()["scoring"] == "mystery"
    web.models = []
    assert recommended()["scoring"] in (None, "")


# ── users ──────────────────────────────────────────────────────────────────────

def test_account_rules(admin, reader, new_client):
    body = admin.get("/api/v1/admin/accounts").json()
    assert_shape(body, "AccountList")
    for a in body["accounts"]:
        assert_shape(a, "Account")
    aid, rid = str(admin.user["id"]), str(reader.user["id"])
    assert body["me"] == aid and [a["login"] for a in body["accounts"]] == ["admin", "reader"]
    path = f"/api/v1/admin/accounts/{rid}"
    assert admin.patch(path, json={"role": "boss"}).status_code == 400
    assert admin.patch("/api/v1/admin/accounts/99999", json={"role": "user"}).status_code == 404
    # nobody changes their own account, so there is always an admin
    assert admin.patch(f"/api/v1/admin/accounts/{aid}", json={"role": "user"}).status_code == 409
    assert admin.delete(f"/api/v1/admin/accounts/{aid}").status_code == 409
    assert admin.patch(path, json={"role": "admin"}).json()["role"] == "admin"
    made = admin.post(f"{path}/password").json()
    assert made["username"] == "reader" and len(made["password"]) >= 10
    assert new_client().login("reader", made["password"])["must_change_password"] is True
    assert_error(admin.post("/api/v1/admin/accounts/99999/password"), 404)
    assert admin.delete(path).status_code == 204
    assert [a["login"] for a in admin.get("/api/v1/admin/accounts").json()["accounts"]] == ["admin"]
    assert admin.delete(path).status_code == 404


def test_an_api_token_cannot_decide_who_gets_in(admin, new_client):
    token = admin.post("/api/v1/me/tokens", {"name": "script"}).json()["token"]
    script = new_client().bearer(token)
    assert script.get("/api/v1/insights").status_code == 200
    assert_error(script.get("/api/v1/admin/accounts"), 403)


# ── insights ───────────────────────────────────────────────────────────────────

def test_insights(admin, db):
    f = add_feed(db, title="F")
    for n, score in enumerate((0.1, 0.5, 0.9)):
        aid = add_article(db, f, n, score=score, topics=["ai"])
        admin.post(f"/api/v1/articles/{aid}/vote", {"value": 1 if score > 0.3 else -1})
    sql(db, "INSERT INTO pipeline_runs (started_at, finished_at, scored_n, summarized_n, errors_n, skipped) "
            "VALUES (now() - interval '5 seconds', now(), 3, 2, 0, false)")
    body = admin.get("/api/v1/insights").json()
    assert_shape(body, "Insights")
    assert body["threshold"] == 0.35 == body["threshold_default"] and body["threshold_previous"] is None
    for h in body["histogram"]:
        assert_shape(h, "HistogramBucket")
    assert sum(h["n"] for h in body["histogram"]) == 3
    assert_shape(body["agreement"], "Agreement")
    assert body["agreement"]["votes"] == 3 and body["agreement"]["agreed"] == 3
    for x in body["per_feed"]:
        assert_shape(x, "FeedAccuracy")
    for x in body["per_topic"]:
        assert_shape(x, "TopicAccuracy")
    assert body["runs"][0]["scored_n"] == 3 and 4 <= body["runs"][0]["seconds"] <= 6
    assert_shape(body["runs"][0], "PipelineRun")
    assert body["llm_error"] is None
    assert_error(admin.post("/api/v1/insights/threshold", {"threshold": 2}), 400)
    assert_error(admin.post("/api/v1/insights/threshold", {"threshold": "x"}), 400)
    assert admin.post("/api/v1/insights/threshold", {"threshold": 0.4}).json() == {"threshold": 0.4}
    assert admin.post("/api/v1/insights/threshold", {"threshold": 0.45}).json() == {"threshold": 0.45}
    body = admin.get("/api/v1/insights").json()
    assert body["threshold"] == 0.45 and body["threshold_previous"] == 0.4


# ── Ollama call log ────────────────────────────────────────────────────────────

def test_ollama_log(admin, db):
    body = admin.get("/api/v1/ollama-log").json()
    assert_shape(body, "OllamaLog")
    assert body["enabled"] is False and body["calls"] == [] and body["summary"]["total"] == 0
    assert admin.post("/api/v1/ollama-log/toggle", {"enabled": True}).json() == {"enabled": True}
    sql(db, "INSERT INTO ollama_calls (action, model, endpoint, ok, status_code, duration_ms, "
            "request_preview, response_preview, error) VALUES "
            "('scoring', 'm', '/v1/chat/completions', true, 200, 12, 'req', 'resp', NULL), "
            "('summary', 'm', '/v1/chat/completions', false, 500, 3, 'req', NULL, 'boom')")
    body = admin.get("/api/v1/ollama-log").json()
    assert body["enabled"] is True and body["summary"]["total"] == 2 and body["summary"]["failed"] == 1
    for c in body["calls"]:
        assert_shape(c, "OllamaCall")
    failed = admin.get("/api/v1/ollama-log?failed=1").json()
    assert failed["only_failed"] is True and [c["error"] for c in failed["calls"]] == ["boom"]
    assert admin.post("/api/v1/ollama-log/clear").json() == {"cleared": 2}


# ── the reader's own profile ───────────────────────────────────────────────────

def test_preferences(reader, db):
    body = reader.get("/api/v1/me/preferences").json()
    assert_shape(body, "Preferences")
    assert body == {"profile_text": "", "updated_at": None, "liked": 0, "disliked": 0, "stances": {}}
    assert reader.post("/api/v1/me/preferences", {"profile_text": "  I like chips.  "}).json() == {
        "profile_text": "I like chips."}
    aid = add_article(db, add_feed(db), 1)
    reader.post(f"/api/v1/articles/{aid}/vote", {"value": -1})
    reader.post("/api/v1/topics/ai/stance", {"stance": "hide"})
    body = reader.get("/api/v1/me/preferences").json()
    assert body["profile_text"] == "I like chips." and body["updated_at"]
    assert (body["liked"], body["disliked"], body["stances"]) == (0, 1, {"ai": "hide"})
    assert reader.post("/api/v1/me/preferences/regenerate").json() == {"started": True}
