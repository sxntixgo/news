"""API contract suite: black-box HTTP tests of the news web server.

The server -- the Go news-api (worker-go/internal/web), since Python left the stack on
2026-12-22 -- runs as a subprocess on a fresh database cloned from a migrated template, with
Ollama, feeds and an OpenID provider served by one local fake HTTP server. Tests talk HTTP and
assert on status codes, JSON bodies (shapes checked against shared/api.ts) and database rows.

    TEST_DATABASE_URL=postgresql+psycopg://betterread:betterread@127.0.0.1:15461/betterread \\
      .venv-contracts/bin/pytest api-contract -q

NEWS_API_CMD is a command line that serves on $PORT; unset, the harness builds one with
`go build ./cmd/news-api`. The same binary's `migrate` subcommand builds each template database.
"""

import json
import os
import re
import shlex
import socket
import subprocess
import tempfile
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import pytest
import requests
from sqlalchemy import create_engine, text

REPO = Path(__file__).resolve().parent.parent
CONTRACT = REPO / "shared" / "api.ts"
ADMIN_URL = os.environ.get(
    "TEST_DATABASE_URL", "postgresql+psycopg://betterread:betterread@127.0.0.1:15461/betterread"
)
SECRET = "api-contract-secret"
PASSWORD = "correct horse battery"  # >= 10 characters, the app's minimum


# ── the server command ─────────────────────────────────────────────────────────

_API_CMD = None


def _api_cmd():
    """Command line that starts a news-api: NEWS_API_CMD, else one `go build` per run."""
    global _API_CMD
    raw = (os.environ.get("NEWS_API_CMD") or "").strip()
    if raw:
        return shlex.split(raw)
    if _API_CMD is None:
        out = Path(tempfile.gettempdir()) / f"news-api-contract-{os.getpid()}"
        subprocess.run(["go", "build", "-o", str(out), "./cmd/news-api"],
                       cwd=REPO / "worker-go", check=True)
        _API_CMD = [str(out)]
    return list(_API_CMD)


# ── the shared contract ────────────────────────────────────────────────────────

def _interface(interface: str) -> tuple[str, list[str]]:
    """(body without comments, parent interfaces) of `export interface <name> [extends A, B] { ... }`."""
    src = CONTRACT.read_text()
    m = re.search(rf"export interface {interface}\b([^{{]*)\{{(.*?)\n\}}", src, re.S)
    assert m, f"{interface} not found in shared/api.ts"
    parents = re.findall(r"\b([A-Z]\w*)", m.group(1).replace("extends", ""))
    body = re.sub(r"/\*.*?\*/", "", m.group(2), flags=re.S)
    return re.sub(r"//.*", "", body), parents


def declared_fields(interface: str) -> set[str]:
    """Field names of an interface in shared/api.ts, inherited ones included."""
    body, parents = _interface(interface)
    out = set(re.findall(r"^\s*([a-z_]+)\??:", body, re.M))
    for p in parents:
        out |= declared_fields(p)
    return out


def required_fields(interface: str) -> set[str]:
    """Fields declared without `?`: present in every response."""
    body, parents = _interface(interface)
    out = set(re.findall(r"^\s*([a-z_]+):", body, re.M))
    for p in parents:
        out |= required_fields(p)
    return out


def assert_shape(obj: dict, interface: str):
    """Every key is declared in shared/api.ts, and every required one is present."""
    assert isinstance(obj, dict), f"{interface}: expected an object, got {obj!r}"
    keys = set(obj)
    extra = keys - declared_fields(interface)
    missing = required_fields(interface) - keys
    assert not extra, f"{interface}: fields not in shared/api.ts: {sorted(extra)}"
    assert not missing, f"{interface}: required fields missing: {sorted(missing)}"


# ── fake web: Ollama, feeds, pages, an OpenID provider ────────────────────────

class FakeWeb:
    """One local server for everything outside the app.

    - `serve(path, body, status, headers)` registers a static GET response.
    - `route(method, path, fn)` registers a handler: fn(req) -> (status, headers, body), where req
      has .method .path .query .headers .body .form .json.
    - `models` is what GET /v1/models lists; `ollama(fn)` answers chat completions.
    - `requests` records every request.
    """

    def __init__(self):
        self.static: dict[str, tuple[int, dict, bytes]] = {}
        self.handlers: dict[tuple[str, str], object] = {}
        self.requests: list = []
        self.models = ["llama3.2:3b"]
        self.responder = lambda payload: "{}"
        fake = self

        class Req:
            pass

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def _handle(self):
                n = int(self.headers.get("Content-Length") or 0)
                body = self.rfile.read(n) if n else b""
                parts = urlsplit(self.path)
                r = Req()
                r.method, r.path, r.headers, r.body = self.command, parts.path, dict(self.headers), body
                r.query = {k: v[0] for k, v in parse_qs(parts.query).items()}
                r.form = {k: v[0] for k, v in parse_qs(body.decode(errors="replace")).items()}
                try:
                    r.json = json.loads(body) if body else None
                except ValueError:
                    r.json = None
                fake.requests.append(r)
                fn = fake.handlers.get((self.command, parts.path))
                if fn:
                    status, headers, out = fn(r)
                elif self.command == "GET" and parts.path == "/v1/models":
                    data = {"object": "list", "data": [{"id": m, "object": "model"} for m in fake.models]}
                    status, headers, out = 200, {"Content-Type": "application/json"}, json.dumps(data)
                elif self.command == "POST" and parts.path == "/v1/chat/completions":
                    content = fake.responder(r.json or {})
                    data = {"choices": [{"index": 0, "message": {"role": "assistant", "content": content}}]}
                    status, headers, out = 200, {"Content-Type": "application/json"}, json.dumps(data)
                elif self.command == "GET" and self.path in fake.static:
                    status, headers, out = fake.static[self.path]
                else:
                    status, headers, out = 404, {}, b"not found"
                if isinstance(out, str):
                    out = out.encode()
                self.send_response(status)
                for k, v in headers.items():
                    self.send_header(k, v)
                self.send_header("Content-Length", str(len(out)))
                self.end_headers()
                self.wfile.write(out)

            do_GET = do_POST = do_PUT = do_DELETE = _handle

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.base = f"http://127.0.0.1:{self.server.server_address[1]}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def serve(self, path, body, status=200, headers=None):
        self.static[path] = (status, headers or {"Content-Type": "text/html; charset=utf-8"},
                             body.encode() if isinstance(body, str) else body)
        return self.base + path

    def route(self, method, path, fn):
        self.handlers[(method, path)] = fn
        return self.base + path

    def ollama(self, fn):
        self.responder = fn

    def close(self):
        self.server.shutdown()


@pytest.fixture
def web():
    w = FakeWeb()
    yield w
    w.close()


# ── databases: one migrated template, a clone per test ────────────────────────

def _admin():
    return create_engine(ADMIN_URL, isolation_level="AUTOCOMMIT", future=True)


def _drop(admin, name):
    with admin.connect() as c:
        c.execute(text("SELECT pg_terminate_backend(pid) FROM pg_stat_activity "
                       "WHERE datname = :n AND pid <> pg_backend_pid()"), {"n": name})
        c.execute(text(f'DROP DATABASE IF EXISTS "{name}"'))


@pytest.fixture(scope="session")
def template_db():
    admin = _admin()
    name = f"ac_tmpl_{uuid.uuid4().hex[:12]}"
    with admin.connect() as c:
        c.execute(text(f'CREATE DATABASE "{name}"'))
    url = ADMIN_URL.rsplit("/", 1)[0] + "/" + name
    # `news-api migrate` is the only migrator since Python was dropped: it reads
    # DATABASE_URL and applies worker-go/internal/migrate/sql in Alembic's order.
    subprocess.run(_api_cmd() + ["migrate"], cwd=REPO / "worker-go",
                   env={**os.environ, "DATABASE_URL": url}, check=True, capture_output=True)
    _drop_connections = create_engine(url)  # make sure nothing is left connected
    _drop_connections.dispose()
    yield name
    _drop(admin, name)
    admin.dispose()


@pytest.fixture
def db_url(template_db):
    admin = _admin()
    name = f"ac_{uuid.uuid4().hex[:16]}"
    with admin.connect() as c:
        c.execute(text(f'CREATE DATABASE "{name}" TEMPLATE "{template_db}"'))
    yield ADMIN_URL.rsplit("/", 1)[0] + "/" + name
    _drop(admin, name)
    admin.dispose()


@pytest.fixture
def db(db_url):
    eng = create_engine(db_url, isolation_level="AUTOCOMMIT", future=True)
    yield eng
    eng.dispose()


def sql(engine, statement: str, **params):
    with engine.connect() as c:
        res = c.execute(text(statement), params)
        return [dict(r) for r in res.mappings()] if res.returns_rows else []


# ── the server under test ──────────────────────────────────────────────────────

def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class Server:
    def __init__(self, db_url, web, extra_env):
        self.port = _free_port()
        self.base = f"http://127.0.0.1:{self.port}"
        cmd = _api_cmd()
        env = {**os.environ, "DATABASE_URL": db_url, "PORT": str(self.port),
               "APP_SECRET": SECRET, "OLLAMA_HOST": web.base, "OLLAMA_TIMEOUT": "10",
               # the binary resolves STATIC_DIR relative to its cwd (worker-go/); the
               # login pages themselves are embedded in the Go binary.
               "STATIC_DIR": str(REPO / "static"), **extra_env}
        for k in [k for k, v in env.items() if v is None]:
            del env[k]
        self.log = open(Path(os.environ.get("TMPDIR", "/tmp")) / f"news-api-{self.port}.log", "w+")
        self.proc = subprocess.Popen(cmd, cwd=REPO / "worker-go", env=env, stdout=self.log,
                                     stderr=subprocess.STDOUT)
        deadline = time.time() + 30
        while time.time() < deadline:
            if self.proc.poll() is not None:
                self.log.seek(0)
                pytest.fail(f"server exited ({self.proc.returncode}):\n{self.log.read()}")
            try:
                requests.get(self.base + "/health", timeout=1)
                return
            except requests.ConnectionError:
                time.sleep(0.05)
        pytest.fail("server did not start within 30 s")

    def output(self) -> str:
        self.log.seek(0)
        return self.log.read()

    def setup_code(self) -> str:
        """The first-run setup code the server printed last (gokit setup), "" when none."""
        codes = re.findall(r"enter code ([0-9A-Z-]+)", self.output())
        return codes[-1] if codes else ""

    def stop(self):
        self.proc.terminate()
        try:
            self.proc.wait(5)
        except subprocess.TimeoutExpired:
            self.proc.kill()
        self.log.close()


@pytest.fixture
def server_env():
    """Extra environment for the server; a test overrides this fixture (e.g. OIDC settings)."""
    return {}


@pytest.fixture
def server(db_url, web, server_env):
    s = Server(db_url, web, server_env)
    yield s
    s.stop()


class Client:
    """requests.Session against the server, with helpers that keep tests short."""

    def __init__(self, base, server=None):
        self.base = base
        self.server = server
        self.s = requests.Session()
        self.headers: dict = {}

    def request(self, method, path, **kw):
        headers = {**self.headers, **kw.pop("headers", {})}
        kw.setdefault("allow_redirects", False)
        r = self.s.request(method, self.base + path, headers=headers, timeout=20, **kw)
        for cookie in self.s.cookies:
            # The browser's side is https in production (the front door ends TLS); here it is http, over which
            # requests would keep a Secure cookie to itself.
            cookie.secure = False
        return r

    def get(self, path, **kw):
        return self.request("GET", path, **kw)

    def post(self, path, json=None, **kw):
        return self.request("POST", path, json=json, **kw)

    def patch(self, path, **kw):
        return self.request("PATCH", path, **kw)

    def put(self, path, **kw):
        return self.request("PUT", path, **kw)

    def delete(self, path, **kw):
        return self.request("DELETE", path, **kw)

    # helpers
    def register(self, username, password=PASSWORD, admin=None):
        """Registers and signs in. The first admin needs the setup code from the server log; anybody
        after them has to be accepted by `admin`."""
        body = {"username": username, "password": password}
        if self.server is not None and self.server.setup_code():
            body["setup_code"] = self.server.setup_code()
        r = self.post("/api/v1/auth/register", body)
        assert r.status_code == 200, r.text
        if not r.json()["waiting"]:
            return r.json()
        accepted = admin.patch(f"/api/v1/admin/accounts/{r.json()['id']}", json={"status": "active"})
        assert accepted.status_code == 200, accepted.text
        return self.login(username, password)

    def login(self, username, password=PASSWORD):
        r = self.post("/api/v1/auth/login", {"username": username, "password": password})
        assert r.status_code == 200, r.text
        return r.json()

    def bearer(self, token):
        self.headers = {"Authorization": f"Bearer {token}"}
        return self


@pytest.fixture
def client(server):
    """A fresh client (no cookies)."""
    return Client(server.base, server)


@pytest.fixture
def new_client(server):
    """Factory for more clients on the same server."""
    return lambda: Client(server.base, server)


@pytest.fixture
def admin(new_client):
    """The first account on the instance, which is the admin, signed in by cookie."""
    c = new_client()
    c.user = c.register("admin")
    assert c.user["role"] == "admin"
    return c


@pytest.fixture
def reader(admin, new_client):
    """A second, plain account, signed in by cookie."""
    c = new_client()
    c.user = c.register("reader", admin=admin)
    assert c.user["role"] == "user"
    return c


def assert_error(r, status: int):
    """Errors are JSON at every status: {"error": str, "status": int}."""
    assert r.status_code == status, f"want {status}, got {r.status_code}: {r.text[:300]}"
    assert r.headers.get("Content-Type", "").startswith("application/json"), r.headers.get("Content-Type")
    body = r.json()
    assert set(body) == {"error", "status"} and body["status"] == status and body["error"], body
    return body


# ── seeding ────────────────────────────────────────────────────────────────────

def add_feed(db, url="https://example.test/feed.xml", title="A feed", followers=None, **cols) -> int:
    """A feed, followed by `followers` (user ids; every account there is now, by default)."""
    cols = {"url": url, "title": title, **cols}
    names = ", ".join(cols)
    params = ", ".join(f":{k}" for k in cols)
    feed_id = sql(db, f"INSERT INTO feeds ({names}) VALUES ({params}) RETURNING id", **cols)[0]["id"]
    if followers is None:
        followers = [r["id"] for r in sql(db, "SELECT id FROM users")]
    for uid in followers:
        sql(db, "INSERT INTO feed_subscriptions (user_id, feed_id) VALUES (:u, :f)", u=uid, f=feed_id)
    return feed_id


def add_article(db, feed_id, n=1, **cols) -> int:
    """An article; once past 'new', each follower of its feed has scored it with its score
    (hidden when the article is hidden), as the pipeline would have."""
    base = {"feed_id": feed_id, "guid": f"g{n}-{uuid.uuid4().hex[:6]}", "url": f"https://example.test/a/{n}",
            "title": f"Article {n}", "raw_snippet": f"Snippet {n}.", "summary": f"Summary {n}.",
            "status": "summarized", "score": 0.5}
    cols = {**base, **cols}
    names = ", ".join(cols)
    params = ", ".join(f":{k}" for k in cols)
    aid = sql(db, f"INSERT INTO articles ({names}) VALUES ({params}) RETURNING id", **cols)[0]["id"]
    if cols["status"] != "new" and cols["score"] is not None:
        sql(db, "INSERT INTO article_scores (user_id, article_id, score, score_reason, status, topics) "
                "SELECT user_id, :a, :s, :r, :st, :t FROM feed_subscriptions WHERE feed_id = :f",
            a=aid, s=cols["score"], r=cols.get("score_reason"), t=cols.get("topics"), f=feed_id,
            st="hidden" if cols["status"] == "hidden" else "scored")
    return aid
