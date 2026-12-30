"""Worker contract suite: black-box tests of one worker cycle, judged by the database.

The Go worker (NEWS_WORKER_CMD — a command that runs one cycle and exits) is run as a subprocess
against a fresh, migrated Postgres, with feeds, article pages and Ollama all served by one local
fake HTTP server. Tests seed rows, run the worker, and assert on rows and on what was sent to
Ollama — never on internals, so the suite keeps describing behavior rather than implementation.

    TEST_DATABASE_URL=postgresql+psycopg://betterread:betterread@127.0.0.1:15461/betterread \
      .venv-contracts/bin/pytest worker-contract -q
"""

import json
import os
import shlex
import subprocess
import threading
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest
from sqlalchemy import create_engine, text

REPO = Path(__file__).resolve().parent.parent
ADMIN_URL = os.environ.get(
    "TEST_DATABASE_URL", "postgresql+psycopg://betterread:betterread@127.0.0.1:15461/betterread"
)


class FakeWeb:
    """Feeds, article pages and an OpenAI-compatible Ollama on one local server.

    - `serve(path, body, status=200, headers=None)` registers a static response.
    - `ollama(fn)` sets the chat responder: fn(payload: dict) -> str (the assistant's content).
    - `requests` records (method, path, headers, json-or-None) for every request.
    """

    def __init__(self):
        self.routes: dict[str, tuple[int, dict, bytes]] = {}
        self.requests: list[tuple[str, str, dict, object]] = []
        self.models = ["llama3.2:3b"]
        self.responder = lambda payload: "{}"
        fake = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *a):  # quiet
                pass

            def _record(self, body: bytes | None):
                try:
                    parsed = json.loads(body) if body else None
                except ValueError:
                    parsed = None
                fake.requests.append((self.command, self.path, dict(self.headers), parsed))
                return parsed

            def _send(self, status, headers, body: bytes):
                self.send_response(status)
                for k, v in headers.items():
                    self.send_header(k, v)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def do_GET(self):
                self._record(None)
                if self.path == "/v1/models":
                    data = {"object": "list", "data": [{"id": m, "object": "model"} for m in fake.models]}
                    return self._send(200, {"Content-Type": "application/json"}, json.dumps(data).encode())
                status, headers, body = fake.routes.get(self.path, (404, {}, b"not found"))
                self._send(status, headers, body)

            def do_POST(self):
                n = int(self.headers.get("Content-Length") or 0)
                payload = self._record(self.rfile.read(n))
                if self.path == "/v1/chat/completions":
                    content = fake.responder(payload or {})
                    data = {"choices": [{"index": 0, "message": {"role": "assistant", "content": content}}]}
                    return self._send(200, {"Content-Type": "application/json"}, json.dumps(data).encode())
                self._send(404, {}, b"not found")

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.base = f"http://127.0.0.1:{self.server.server_address[1]}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def serve(self, path: str, body: str | bytes, status: int = 200, headers: dict | None = None):
        if isinstance(body, str):
            body = body.encode()
        self.routes[path] = (status, headers or {"Content-Type": "text/html; charset=utf-8"}, body)
        return self.base + path

    def ollama(self, fn):
        self.responder = fn

    def chat_requests(self) -> list[dict]:
        return [p for (m, path, _h, p) in self.requests if path == "/v1/chat/completions"]

    def close(self):
        self.server.shutdown()


@pytest.fixture
def web():
    w = FakeWeb()
    yield w
    w.close()


@pytest.fixture
def db_url():
    """A fresh database per test, migrated by `news-api migrate` (it owns the schema now)."""
    admin = create_engine(ADMIN_URL, isolation_level="AUTOCOMMIT", future=True)
    name = f"wc_{uuid.uuid4().hex[:16]}"
    with admin.connect() as c:
        c.execute(text(f'CREATE DATABASE "{name}"'))
    url = ADMIN_URL.rsplit("/", 1)[0] + "/" + name
    subprocess.run(
        shlex.split(os.environ.get("NEWS_MIGRATE_CMD") or "go run ./cmd/news-api") + ["migrate"],
        cwd=REPO / "worker-go", env={**os.environ, "DATABASE_URL": url}, check=True, capture_output=True,
    )
    yield url
    with admin.connect() as c:
        c.execute(text("SELECT pg_terminate_backend(pid) FROM pg_stat_activity "
                       "WHERE datname = :n AND pid <> pg_backend_pid() AND backend_type = 'client backend'"),
                  {"n": name})
        c.execute(text(f'DROP DATABASE IF EXISTS "{name}"'))
    admin.dispose()


@pytest.fixture
def db(db_url):
    """SQLAlchemy engine on the test database, for seeding and asserting (autocommit)."""
    eng = create_engine(db_url, isolation_level="AUTOCOMMIT", future=True)
    yield eng
    eng.dispose()


def sql(engine, statement: str, **params):
    """Run one statement; returns a list of row mappings (empty for writes without RETURNING)."""
    with engine.connect() as c:
        res = c.execute(text(statement), params)
        return [dict(r) for r in res.mappings()] if res.returns_rows else []


@pytest.fixture
def run_worker(db_url, web):
    """Run one worker cycle. NEWS_WORKER_CMD names the command — a Go news-worker build."""

    def _run(extra_env: dict | None = None, timeout: int = 180,
             args: list[str] | None = None) -> subprocess.CompletedProcess:
        raw = (os.environ.get("NEWS_WORKER_CMD") or "").strip()
        assert raw, "set NEWS_WORKER_CMD to a command that runs one worker cycle and exits"
        cmd = shlex.split(raw) + list(args or [])
        # ARCHIVE_URL: the fake site is the archive too, so no test ever reaches the real one.
        env = {**os.environ, "NEWS_FETCH_PRIVATE": "1", "DATABASE_URL": db_url, "OLLAMA_HOST": web.base, "ARCHIVE_URL": web.base, "BLUESKY_API": web.base,
               "APP_SECRET": "worker-contract", "OLLAMA_TIMEOUT": "10",
               **(extra_env or {})}
        proc = subprocess.run(cmd, cwd=REPO / "worker-go", env=env, capture_output=True, text=True, timeout=timeout)
        if proc.returncode not in (0, 1):
            pytest.fail(f"worker crashed ({proc.returncode}):\n{proc.stdout}\n{proc.stderr}")
        return proc

    return _run


def rss(items: list[dict], title: str = "Fake feed") -> str:
    """A minimal RSS 2.0 document. Each item: title, link, guid, description, pubDate, content."""
    out = []
    for it in items:
        content = f"<content:encoded><![CDATA[{it['content']}]]></content:encoded>" if it.get("content") else ""
        out.append(
            f"<item><title>{it['title']}</title><link>{it['link']}</link>"
            f"<guid>{it.get('guid', it['link'])}</guid>"
            f"<description><![CDATA[{it.get('description', '')}]]></description>"
            f"<pubDate>{it.get('pubDate', 'Thu, 03 Dec 2026 10:00:00 +0000')}</pubDate>{content}</item>"
        )
    return ('<?xml version="1.0"?><rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/">'
            f"<channel><title>{title}</title><link>http://example.invalid/</link>"
            f"<description>d</description>{''.join(out)}</channel></rss>")


def follow(db, feed_id: int, threshold: float | None = None) -> int:
    """Every account follows the feed (`threshold` is their own for it); with no account yet, a
    reader is made first. The worker fetches and scores only feeds somebody follows."""
    users = [r["id"] for r in sql(db, "SELECT id FROM users")]
    if not users:
        users = [sql(db, "INSERT INTO users (username, password_hash) VALUES ('reader', 'x') RETURNING id")[0]["id"]]
    for uid in users:
        sql(db, "INSERT INTO feed_subscriptions (user_id, feed_id, score_threshold) VALUES (:u, :f, :t)",
            u=uid, f=feed_id, t=threshold)
    return feed_id
