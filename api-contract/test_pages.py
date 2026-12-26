"""The four server-rendered routes: /login, /register, /logout, /health. Judged by status, redirect
and the words on the page, not by markup."""

from conftest import PASSWORD, add_feed, sql


def test_health(client, db):
    body = client.get("/health").json()
    assert body == {"status": "ok", "feeds_total": 0, "feeds_paused": 0, "feeds_stale": 0,
                    "last_success_at": None, "ingestion_stale": False}
    add_feed(db, url="https://a.test/f", last_success_at="2026-01-01T00:00:00+00:00")
    r = client.get("/health")
    assert r.status_code == 503
    body = r.json()
    assert body["status"] == "degraded" and body["ingestion_stale"] is True and body["feeds_stale"] == 1
    assert body["last_success_at"].startswith("2026-01-01T00:00:00")
    sql(db, "UPDATE feeds SET last_success_at = now()")
    add_feed(db, url="https://b.test/f", paused=True)
    r = client.get("/health")
    assert r.status_code == 200 and r.json()["feeds_paused"] == 1 and r.json()["feeds_total"] == 2


def test_login_page_and_form(admin, new_client):
    c = new_client()
    page = c.get("/login")
    assert page.status_code == 200 and "text/html" in page.headers["Content-Type"]
    assert 'name="username"' in page.text and 'name="password"' in page.text
    assert "Sign in with" not in page.text  # no provider configured
    bad = c.post("/login", data={"username": "admin", "password": "wrong-wrong"})
    assert bad.status_code == 401 and "Wrong username or password." in bad.text
    assert 'value="admin"' in bad.text  # the username is kept
    ok = c.post("/login", data={"username": "admin", "password": PASSWORD})
    assert ok.status_code in (302, 303) and ok.headers["Location"].endswith("/")
    assert c.get("/api/v1/me").json()["username"] == "admin"
    again = c.get("/login")
    assert again.status_code in (302, 303) and again.headers["Location"].endswith("/")


def test_html_login_shares_the_lockout(admin, new_client):
    c = new_client()
    for _ in range(5):
        c.post("/login", data={"username": "admin", "password": "wrong-wrong"})
    locked = c.post("/login", data={"username": "admin", "password": PASSWORD})
    assert locked.status_code == 429 and "Too many failed attempts" in locked.text
    assert c.post("/api/v1/auth/login", {"username": "admin", "password": PASSWORD}).status_code == 429


def test_register_page_first_run_and_rules(server, client, new_client, db):
    page = client.get("/register")
    assert page.status_code == 200 and 'name="confirm"' in page.text and 'name="setup_code"' in page.text
    r = client.post("/register", data={"username": "", "password": PASSWORD, "confirm": PASSWORD})
    assert r.status_code == 400 and "Username is required." in r.text
    r = client.post("/register", data={"username": "a", "password": "short", "confirm": "short"})
    assert r.status_code == 400
    r = client.post("/register", data={"username": "first", "password": PASSWORD, "confirm": PASSWORD})
    assert r.status_code == 403 and "setup code" in r.text  # the first admin needs the code from the log
    r = client.post("/register", data={"username": "first", "password": PASSWORD, "confirm": PASSWORD,
                                       "setup_code": server.setup_code()})
    assert r.status_code in (302, 303)
    assert client.get("/api/v1/me").json()["role"] == "admin"
    assert 'name="setup_code"' not in new_client().get("/register").text
    r = new_client().post("/register", data={"username": "first", "password": PASSWORD, "confirm": PASSWORD})
    assert r.status_code == 409 and "That username is taken." in r.text
    assert sql(db, "SELECT count(*) AS n FROM users")[0]["n"] == 1


def test_the_register_page_says_that_an_admin_has_to_accept(admin, new_client):
    c = new_client()
    assert "An admin has to accept it before you can sign in." in c.get("/register").text
    r = c.post("/register", data={"username": "will", "password": PASSWORD, "confirm": PASSWORD})
    assert r.status_code == 200 and "Your account waits for an admin." in r.text and "Set-Cookie" not in r.headers
    assert c.get("/api/v1/me").status_code == 401


def test_logout_get_and_post(admin):
    r = admin.get("/logout")
    assert r.status_code in (302, 303) and r.headers["Location"].endswith("/login")
    assert admin.get("/api/v1/me").status_code == 401
    assert admin.post("/logout").status_code in (302, 303)


def test_sso_routes_are_404_without_a_provider(client):
    assert client.get("/login/sso").status_code == 404
    assert client.get("/login/sso/callback?code=x&state=y").status_code == 404
