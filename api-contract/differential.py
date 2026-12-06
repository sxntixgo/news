"""Differential check: the Python and Go servers on one seeded database, every read endpoint
compared as parsed JSON. Not a pytest test; run it directly.

    NEWS_API_CMD=/path/to/news-api TEST_DATABASE_URL=... .venv/bin/python api-contract/differential.py
"""
import io
import json
import os
import random
import sys
import zipfile

sys.path.insert(0, os.path.dirname(__file__))
import conftest as C  # noqa: E402

random.seed(7)
admin_engine = C._admin()
tmpl = "ac_diff_tmpl"
C._drop(admin_engine, tmpl)
with admin_engine.connect() as c:
    c.execute(C.text(f'CREATE DATABASE "{tmpl}"'))
url = C.ADMIN_URL.rsplit("/", 1)[0] + "/" + tmpl
import subprocess
subprocess.run([sys.executable, "-c", "from app.db import init_db; init_db()"], cwd=C.REPO,
               env={**os.environ, "DATABASE_URL": url}, check=True, capture_output=True)
db = C.create_engine(url, isolation_level="AUTOCOMMIT", future=True)

web = C.FakeWeb()
# seed through the Python server so hashes, tokens and state are realistic
py_env = dict(os.environ)
os.environ.pop("NEWS_API_CMD", None)
py = C.Server(url, web, {})
os.environ.update(py_env)
a = C.Client(py.base); a.register("admin")
r = C.Client(py.base); r.register("reader")
token = a.post("/api/v1/me/tokens", {"name": "phone"}).json()["token"]
folder = a.post("/api/v1/folders", {"name": "Tech"}).json()["id"]
feeds = [C.add_feed(db, url=f"https://f{i}.test/rss", title=(None if i == 2 else f"Feed {i}"),
                    last_polled_at="2026-12-01T10:00:00.123456+00:00", tags="a,b" if i else None) for i in range(4)]
a.post(f"/api/v1/feeds/{feeds[1]}/folder", {"folder_id": folder})
topics_pool = ["ai", "chips", "football", "boca-juniors", "security", "spain"]
ids = []
for n in range(60):
    status = random.choice(["summarized"] * 5 + ["hidden", "new", "scored"])
    ids.append(C.add_article(
        db, random.choice(feeds), n, status=status, score=round(random.random(), 6) if status != "new" else None,
        topics=random.sample(topics_pool, random.randint(0, 3)) or None, kind=random.choice([None, "analysis", "news"]),
        cluster_id=random.choice([None, None, "c1", "c2"]), clean_title=random.choice([None, f"Clean {n}"]),
        title_was_clickbait=random.choice([None, True, False]), thumbnail_url=random.choice([None, "https://i.test/x.jpg"]),
        full_text=random.choice([None, f"Article {n}\nBody para one.\n- item\nRelated: more\nx", "8 min read\nText. Ñandú"]),
        raw_snippet=random.choice(["Snippet.", "A 4 min read on things", None]),
        aside_spans=None))
    C.sql(db, "UPDATE articles SET published_at = CASE WHEN :n % 7 = 0 THEN NULL ELSE "
              "TIMESTAMPTZ '2026-11-01 00:00:00+00' + make_interval(hours => :n, secs => :n * 1.5) END WHERE id = :i",
          n=n, i=ids[-1])
for i in ids[:25]:
    for client in (a, r):
        op = random.choice(["save", "dismiss", "read", "vote+", "vote-", None])
        if op and op.startswith("vote"):
            client.post(f"/api/v1/articles/{i}/vote", {"value": 1 if op == "vote+" else -1})
        elif op:
            client.post(f"/api/v1/articles/{i}/{op}")
r.post("/api/v1/topics/ai/stance", {"stance": "more"})
r.post("/api/v1/topics/chips/stance", {"stance": "hide"})
a.post("/api/v1/settings/topics", {"action": "mute", "topic": "spain"})
a.post("/api/v1/settings/reader", {"declickbait": True, "notify_high_score": True})
C.sql(db, "INSERT INTO pipeline_runs (started_at, finished_at, scored_n, summarized_n, errors_n, skipped) VALUES "
          "('2026-12-01 10:00:00+00', '2026-12-01 10:00:07.25+00', 4, 2, 1, false)")
C.sql(db, "INSERT INTO preferences (user_id, profile_text, updated_at) VALUES (2, 'Likes chips.', '2026-12-02 03:04:05+00')")
C.sql(db, "INSERT INTO ollama_calls (action, model, endpoint, ok, status_code, duration_ms, request_preview, response_preview, error)"
          " VALUES ('scoring', 'm', '/v1/chat/completions', true, 200, 12, 'req', 'resp', NULL)")
cookie_a, cookie_r = a.s.cookies.get("session"), r.s.cookies.get("session")
py.stop()
db.dispose()
with admin_engine.connect() as c:
    c.execute(C.text("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = :n AND pid <> pg_backend_pid()"), {"n": tmpl})

paths = ["/api/v1/me", "/api/v1/me/tokens", "/api/v1/me/preferences", "/api/v1/feeds", "/api/v1/feeds/manage",
         "/api/v1/folders", "/api/v1/topics", "/api/v1/auth/sso", "/api/v1/settings/ollama", "/api/v1/settings/models",
         "/api/v1/settings/reader", "/api/v1/settings/retention", "/api/v1/settings/topics", "/api/v1/settings/prompts",
         "/api/v1/admin/users", "/api/v1/insights", "/api/v1/ollama-log", "/api/v1/ollama-log?failed=1",
         "/api/v1/search?q=article", "/api/v1/search?q=body%20-para&limit=5", "/health", "/api/v1/nope"]
for q in ["", "?sort=score", "?hidden=1", "?saved=1", "?dismissed=1", "?limit=7&offset=7", f"?feed={feeds[1]}",
          f"?folder={folder}", "?topic=ai", "?topic=chips&sort=score", "?limit=200"]:
    paths.append("/api/v1/articles" + q)
paths += [f"/api/v1/articles/{i}" for i in ids[:60:3]]

def fetch(base, who, path):
    c = C.Client(base)
    if who == "bearer":
        c.bearer(token)
    else:
        c.s.cookies.set("session", cookie_a if who == "admin" else cookie_r)
    resp = c.get(path)
    ct = resp.headers.get("Content-Type", "")
    body = resp.json() if ct.startswith("application/json") else resp.text
    return resp.status_code, body

def scrub(v):
    if isinstance(v, tuple):
        return tuple(scrub(x) for x in v)
    """Values that legitimately differ between two runs."""
    if isinstance(v, dict):
        return {k: ("<t>" if k in ("last_used_at", "last_login_at") else scrub(x)) for k, x in v.items()}
    if isinstance(v, list):
        return [scrub(x) for x in v]
    return v

diffs = 0
results = {}
for impl in ("python", "go"):
    clone = f"ac_diff_{impl}"
    C._drop(admin_engine, clone)
    with admin_engine.connect() as c:
        c.execute(C.text(f'CREATE DATABASE "{clone}" TEMPLATE "{tmpl}"'))
    curl = C.ADMIN_URL.rsplit("/", 1)[0] + "/" + clone
    saved = os.environ.get("NEWS_API_CMD")
    if impl == "python":
        os.environ.pop("NEWS_API_CMD", None)
    srv = C.Server(curl, web, {})
    if saved:
        os.environ["NEWS_API_CMD"] = saved
    out = {}
    for who in ("admin", "reader", "bearer"):
        for p in paths:
            out[(who, p)] = fetch(srv.base, who, p)
    results[impl] = out
    srv.stop()
    C._drop(admin_engine, clone)

for key in results["python"]:
    a_, b_ = results["python"][key], results["go"][key]
    if scrub(a_) != scrub(b_):
        diffs += 1
        if diffs <= 15:
            print("DIFF", key)
            print("  py:", json.dumps(scrub(a_), ensure_ascii=False, sort_keys=True)[:900])
            print("  go:", json.dumps(scrub(b_), ensure_ascii=False, sort_keys=True)[:900])
print(f"{len(results['python'])} requests compared, {diffs} differ")
C._drop(admin_engine, tmpl)
web.close()
