"""Who is calling: registration, password sign-in, sessions, bearer tokens, roles, JSON errors."""

from datetime import datetime

from conftest import PASSWORD, assert_error, assert_shape, sql


def iso(value):
    """Timestamps are ISO 8601 with an offset; parse them rather than compare text."""
    assert value is None or datetime.fromisoformat(value).tzinfo is not None, value
    return value


# ── registration ───────────────────────────────────────────────────────────────

def test_first_account_is_admin_and_later_ones_are_readers(new_client):
    first, second = new_client(), new_client()
    a = first.register("Alice")
    b = second.register("bob", admin=first)
    assert a["role"] == "admin" and b["role"] == "user"
    for body in (a, b):
        assert set(body) - {"waiting"} == {"id", "username", "role", "must_change_password"}
        assert body["must_change_password"] is False
    assert a["username"] == "Alice"


def test_the_first_admin_needs_the_setup_code_from_the_log(server, new_client, db):
    code = server.setup_code()
    assert code, "the server printed no setup code on an empty database"
    body = {"username": "eve", "password": PASSWORD}
    assert_error(new_client().post("/api/v1/auth/register", body), 403)
    assert_error(new_client().post("/api/v1/auth/register", {**body, "setup_code": "WRONG-CODE-0000"}), 403)
    assert sql(db, "SELECT count(*) AS n FROM users")[0]["n"] == 0
    ok = new_client().post("/api/v1/auth/register", {**body, "setup_code": code})
    assert ok.status_code == 200 and ok.json()["role"] == "admin", ok.text
    # once an admin exists the code is neither needed nor checked
    later = new_client().post("/api/v1/auth/register", {"username": "mallory", "password": PASSWORD})
    assert later.status_code == 200 and later.json()["role"] == "user" and later.json()["waiting"] is True


def test_a_new_account_waits_for_an_admin(admin, new_client):
    creds = {"username": "will", "password": PASSWORD}
    c = new_client()
    registered = c.post("/api/v1/auth/register", creds)
    assert registered.status_code == 200 and registered.json()["waiting"] is True
    assert "Set-Cookie" not in registered.headers
    assert_error(c.get("/api/v1/me"), 401)
    assert "accept" in assert_error(c.post("/api/v1/auth/login", creds), 403)["error"]
    # a wrong password learns nothing about the account
    assert_error(c.post("/api/v1/auth/login", {**creds, "password": "wrong-wrong-wrong"}), 401)
    page = new_client().post("/login", data=creds)
    assert page.status_code == 403 and "An admin has to accept your account first." in page.text

    listed = admin.get("/api/v1/admin/accounts").json()
    assert_shape(listed, "AccountList")
    waiting = [a for a in listed["accounts"] if a["status"] == "waiting"]
    assert [a["login"] for a in waiting] == ["will"] and listed["waiting"] == 1
    assert admin.patch(f"/api/v1/admin/accounts/{waiting[0]['id']}", json={"status": "active"}).status_code == 200
    c.login("will")
    assert c.get("/api/v1/me").json()["username"] == "will"


def test_an_account_that_is_off_is_off_everywhere(admin, reader, new_client):
    token = reader.post("/api/v1/me/tokens", {"name": "tablet"}).json()["token"]
    assert new_client().bearer(token).get("/api/v1/me").status_code == 200
    path = f"/api/v1/admin/accounts/{reader.user['id']}"
    assert admin.patch(path, json={"status": "off"}).status_code == 200
    assert_error(reader.get("/api/v1/me"), 401)
    assert_error(new_client().bearer(token).get("/api/v1/me"), 401)
    assert "turned off" in assert_error(new_client().post("/api/v1/auth/login", {"username": "reader", "password": PASSWORD}), 403)["error"]
    assert admin.patch(path, json={"status": "active"}).status_code == 200
    new_client().login("reader")


def test_registration_can_be_closed(admin, new_client):
    assert new_client().get("/api/v1/auth/sso").json()["registration"] is True
    assert admin.put("/api/v1/admin/accounts/registration", json={"open": False}).json()["open"] is False
    c = new_client()
    assert c.get("/api/v1/auth/sso").json()["registration"] is False
    assert_error(c.post("/api/v1/auth/register", {"username": "late", "password": PASSWORD}), 403)
    assert "Registration is closed" in c.get("/register").text and 'name="password"' not in c.get("/register").text
    assert 'href="/register"' not in c.get("/login").text
    assert admin.put("/api/v1/admin/accounts/registration", json={"open": True}).json()["open"] is True


def test_the_first_account_is_signed_in(client):
    client.register("alice")
    me = client.get("/api/v1/me")
    assert me.status_code == 200
    assert me.json()["username"] == "alice"


def test_registration_rules(client, new_client):
    assert_error(client.post("/api/v1/auth/register", {"username": "", "password": PASSWORD}), 400)
    assert_error(client.post("/api/v1/auth/register", {"username": "x" * 61, "password": PASSWORD}), 400)
    short = assert_error(client.post("/api/v1/auth/register", {"username": "a", "password": "short"}), 400)
    assert "10" in short["error"]
    mismatch = client.post("/api/v1/auth/register",
                           {"username": "a", "password": PASSWORD, "confirm": PASSWORD + "x"})
    assert_error(mismatch, 400)
    client.register("taken")
    assert_error(new_client().post("/api/v1/auth/register", {"username": "taken", "password": PASSWORD}), 409)


# ── password sign-in ───────────────────────────────────────────────────────────

def test_login_sets_a_session_cookie_that_the_api_accepts(admin, new_client):
    c = new_client()
    body = c.login("admin")
    assert body == {"id": admin.user["id"], "username": "admin", "role": "admin",
                    "must_change_password": False}
    cookie = [h for h in c.s.cookies]
    assert cookie, "no session cookie set"
    assert c.get("/api/v1/me").json()["username"] == "admin"


def test_session_cookie_is_httponly_and_samesite_strict(new_client, admin):
    c = new_client()
    r = c.post("/api/v1/auth/login", {"username": "admin", "password": PASSWORD})
    header = r.headers.get("Set-Cookie", "")
    assert "HttpOnly" in header, header
    assert "SameSite=Strict" in header, header


def test_login_is_case_insensitive_on_the_username_only_if_the_app_says_so(admin, new_client):
    """The username is matched as stored; a wrong password gets the same answer as no user."""
    wrong = assert_error(new_client().post("/api/v1/auth/login", {"username": "admin", "password": "nope-nope-nope"}), 401)
    nobody = assert_error(new_client().post("/api/v1/auth/login", {"username": "ghost", "password": PASSWORD}), 401)
    assert wrong["error"] == nobody["error"], "different answers would enumerate accounts"


def test_login_requires_both_fields(client):
    assert_error(client.post("/api/v1/auth/login", {"username": "a"}), 400)
    assert_error(client.post("/api/v1/auth/login", {"password": PASSWORD}), 400)
    assert_error(client.post("/api/v1/auth/login", data="not json",
                             headers={"Content-Type": "application/json"}), 400)


def test_five_failures_lock_the_username_out_even_for_the_right_password(admin, new_client, db):
    c = new_client()
    for _ in range(5):
        assert_error(c.post("/api/v1/auth/login", {"username": "admin", "password": "wrong-password"}), 401)
    assert_error(c.post("/api/v1/auth/login", {"username": "ADMIN ", "password": PASSWORD}), 429)
    row = sql(db, "SELECT failures FROM login_attempts WHERE username = 'admin'")
    assert row and row[0]["failures"] == 5


def test_a_successful_login_clears_earlier_failures(admin, new_client, db):
    c = new_client()
    for _ in range(3):
        c.post("/api/v1/auth/login", {"username": "admin", "password": "wrong-password"})
    c.login("admin")
    assert sql(db, "SELECT * FROM login_attempts WHERE username = 'admin'") == []


def test_logout_ends_the_session_and_is_safe_without_one(admin, client):
    assert admin.post("/api/v1/auth/logout").json() == {"ok": True}
    assert_error(admin.get("/api/v1/me"), 401)
    assert client.post("/api/v1/auth/logout").json() == {"ok": True}


def test_login_records_last_login(admin, new_client, db):
    new_client().login("admin")
    assert sql(db, "SELECT last_login_at FROM users WHERE username = 'admin'")[0]["last_login_at"]


def test_legacy_werkzeug_hashes_verify(new_client, db, server):
    """An account whose hash Werkzeug wrote (as every production account's was) can sign in.

    Python left the stack on 2026-12-22 but its hashes are still in the database: Go must
    keep verifying them or nobody signs in."""
    from werkzeug.security import generate_password_hash
    for i, method in enumerate(("scrypt", "pbkdf2:sha256")):
        sql(db, "INSERT INTO users (username, password_hash, role) VALUES (:u, :h, 'user')",
            u=f"legacy{i}", h=generate_password_hash(PASSWORD, method=method))
        new_client().login(f"legacy{i}")


def test_hashes_written_by_the_server_verify_with_werkzeug(client, db):
    """The Go server writes hashes that Werkzeug (and therefore any future stack) verifies."""
    from werkzeug.security import check_password_hash
    client.register("fresh")
    stored = sql(db, "SELECT password_hash FROM users WHERE username = 'fresh'")[0]["password_hash"]
    assert check_password_hash(stored, PASSWORD), stored[:20]


# ── SSO discovery (the flow itself is test_sso.py) ────────────────────────────

def test_sso_is_off_without_an_issuer(client):
    assert client.get("/api/v1/auth/sso").json() == {"enabled": False, "name": None, "url": None, "registration": True}


# ── unauthenticated, bearer, roles ─────────────────────────────────────────────

def test_the_api_refuses_anonymous_calls_with_json(client):
    assert_error(client.get("/api/v1/me"), 401)
    assert_error(client.get("/api/v1/articles"), 401)


def test_a_bearer_token_works_and_wins_over_the_session(admin, reader, new_client, db):
    token = admin.post("/api/v1/me/tokens", {"name": "phone"}).json()["token"]
    phone = new_client().bearer(token)
    assert phone.get("/api/v1/me").json()["username"] == "admin"
    # reader's cookie plus admin's token: the token is who is calling
    r = reader.get("/api/v1/me", headers={"Authorization": f"Bearer {token}"})
    assert r.json()["username"] == "admin"
    assert sql(db, "SELECT last_used_at FROM api_tokens WHERE name = 'phone'")[0]["last_used_at"]


def test_an_api_token_works_with_no_session_cookie(admin, new_client):
    """The phone path: a fresh client with only the Authorization header — no session cookie at all.

    API tokens are resolved by the handler itself and never touch the server-side session; this is
    the contract that keeps them independent of gokit's session middleware."""
    token = admin.post("/api/v1/me/tokens", {"name": "script"}).json()["token"]
    c = new_client().bearer(token)  # no login: the client has never seen a cookie
    assert not [h for h in c.s.cookies], "the test client must carry no cookies"
    r = c.get("/api/v1/me")
    assert r.status_code == 200 and r.json()["username"] == "admin"


def test_a_bad_authorization_header_is_401_not_the_cookie(admin):
    assert_error(admin.get("/api/v1/me", headers={"Authorization": "Basic abc"}), 401)
    assert_error(admin.get("/api/v1/me", headers={"Authorization": "Bearer"}), 401)
    assert_error(admin.get("/api/v1/me", headers={"Authorization": "Bearer nope"}), 401)


def test_admin_endpoints_are_403_for_readers(reader):
    for method, path in (("GET", "/api/v1/admin/accounts"), ("PATCH", "/api/v1/admin/accounts/1"),
                         ("PUT", "/api/v1/admin/accounts/registration"), ("DELETE", "/api/v1/admin/accounts/1"), ("POST", "/api/v1/poll"),
                         ("GET", "/api/v1/settings/reader"), ("GET", "/api/v1/insights"),
                         ("GET", "/api/v1/ollama-log"), ("GET", "/api/v1/settings/sso"),
                         ("POST", "/api/v1/settings/sso"), ("POST", "/api/v1/settings/sso/test")):
        assert_error(reader.request(method, path, json={}), 403)


def test_unknown_routes_and_methods_are_json_under_the_prefix(admin):
    assert_error(admin.get("/api/v1/no-such-thing"), 404)
    assert_error(admin.request("PUT", "/api/v1/me"), 405)


# ── /me and devices ────────────────────────────────────────────────────────────

def test_me_shape(admin):
    body = admin.get("/api/v1/me").json()
    assert_shape(body, "Me")
    assert body["username"] == "admin" and body["role"] == "admin"


def test_tokens_are_listed_without_their_values_and_revoked_by_owner_only(admin, reader, new_client):
    created = admin.post("/api/v1/me/tokens", {"name": "  tablet  "}).json()
    assert created["name"] == "tablet" and len(created["token"]) >= 20
    listed = admin.get("/api/v1/me/tokens").json()["tokens"]
    assert [t["name"] for t in listed] == ["tablet"]
    t = listed[0]
    assert set(t) == {"id", "name", "created_at", "last_used_at"}
    iso(t["created_at"]), iso(t["last_used_at"])
    assert_error(reader.post(f"/api/v1/me/tokens/{t['id']}/revoke"), 404)
    assert admin.post(f"/api/v1/me/tokens/{t['id']}/revoke").json() == {"ok": True}
    assert_error(new_client().bearer(created["token"]).get("/api/v1/me"), 401)
    assert admin.get("/api/v1/me/tokens").json() == {"tokens": []}


def test_a_token_needs_a_name(admin):
    assert_error(admin.post("/api/v1/me/tokens", {"name": "  "}), 400)


def test_password_change(admin, new_client):
    assert_error(admin.post("/api/v1/me/password",
                            {"current": "wrong-wrong-wrong", "new": "another password", "confirm": "another password"}), 400)
    assert_error(admin.post("/api/v1/me/password",
                            {"current": PASSWORD, "new": "short", "confirm": "short"}), 400)
    assert admin.post("/api/v1/me/password",
                      {"current": PASSWORD, "new": "another password", "confirm": "another password"}).json() == {"ok": True}
    new_client().login("admin", "another password")


def test_a_forced_change_needs_no_current_password(admin, reader, db):
    sql(db, "UPDATE users SET must_change_password = true WHERE username = 'reader'")
    assert reader.get("/api/v1/me").json()["must_change_password"] is True
    assert reader.post("/api/v1/me/password",
                       {"new": "brand new password", "confirm": "brand new password"}).json() == {"ok": True}
    assert reader.get("/api/v1/me").json()["must_change_password"] is False
