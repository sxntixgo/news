"""Single sign-on: authorization code + PKCE against a fake OpenID provider on the fake web.

The groups claim is the invitation (news-admins → admin, news-users → user): SSO signs in the
account the provider's subject is linked to, else the one with its verified e-mail, else, once, an
account never linked matched case-insensitively on preferred_username, else a new one; and
accounts SSO created take their role from the groups at every sign-in."""

import base64
import hashlib
import json
from urllib.parse import parse_qs, urlsplit

import pytest

from conftest import PASSWORD, assert_error, sql

CLIENT_ID, CLIENT_SECRET = "news-client", "news-secret"
REDIRECT = "https://news.test/login/sso/callback"


class Provider:
    """Authorization server state: issued codes and what the token endpoint was sent."""

    def __init__(self, web):
        self.web = web
        self.username = "Admin"
        self.sub = None  # None: "sub-" + the lower-case username
        self.email = None  # a verified e-mail, or None
        self.groups = ["news-users"]
        self.codes: dict[str, dict] = {}
        self.token_requests: list = []
        self.issuer = web.base + "/idp/"
        doc = {"issuer": self.issuer, "authorization_endpoint": web.base + "/idp/authorize",
               "token_endpoint": web.base + "/idp/token", "userinfo_endpoint": web.base + "/idp/userinfo"}
        web.route("GET", "/idp/.well-known/openid-configuration",
                   lambda r: (200, {"Content-Type": "application/json"}, json.dumps(doc)))
        web.route("POST", "/idp/token", self._token)
        web.route("GET", "/idp/userinfo", self._userinfo)

    def authorize(self, location: str) -> str:
        """What the provider does with the browser: returns the callback path with code + state."""
        q = {k: v[0] for k, v in parse_qs(urlsplit(location).query).items()}
        code = f"code-{len(self.codes)}"
        self.codes[code] = q
        return f"/login/sso/callback?code={code}&state={q['state']}"

    def _token(self, r):
        self.token_requests.append(r)
        q = self.codes.get(r.form.get("code"))
        basic = base64.b64encode(f"{CLIENT_ID}:{CLIENT_SECRET}".encode()).decode()
        verifier = r.form.get("code_verifier", "")
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
        if (not q or r.headers.get("Authorization") != f"Basic {basic}"
                or challenge != q["code_challenge"] or r.form.get("redirect_uri") != REDIRECT
                or r.form.get("grant_type") != "authorization_code"):
            return 400, {"Content-Type": "application/json"}, '{"error": "invalid_grant"}'
        return 200, {"Content-Type": "application/json"}, json.dumps(
            {"access_token": "at-" + r.form["code"], "token_type": "Bearer"})

    def _userinfo(self, r):
        if not r.headers.get("Authorization", "").startswith("Bearer at-code-"):
            return 401, {}, ""
        info = {"sub": self.sub or "sub-" + self.username.lower(),
                "preferred_username": self.username, "groups": self.groups}
        if self.email:
            info |= {"email": self.email, "email_verified": True}
        return 200, {"Content-Type": "application/json"}, json.dumps(info)


@pytest.fixture
def provider(web):
    return Provider(web)


@pytest.fixture
def server_env(provider):
    return {"OIDC_ISSUER": provider.issuer.rstrip("/"), "OIDC_CLIENT_ID": CLIENT_ID,
            "OIDC_CLIENT_SECRET": CLIENT_SECRET, "OIDC_REDIRECT_URI": REDIRECT, "OIDC_NAME": "Authentik"}


def start(client):
    r = client.get("/login/sso")
    assert r.status_code in (302, 303), r.text[:300]
    return r.headers["Location"]


def test_discovery_and_button(client, provider):
    assert client.get("/api/v1/auth/sso").json() == {"enabled": True, "name": "Authentik", "url": "/login/sso",
                                                       "registration": False}
    assert "Sign in with Authentik" in client.get("/login").text


def test_the_redirect_carries_pkce_and_state(client, provider):
    location = start(client)
    assert location.startswith(provider.web.base + "/idp/authorize?")
    q = {k: v[0] for k, v in parse_qs(urlsplit(location).query).items()}
    assert q["response_type"] == "code" and q["client_id"] == CLIENT_ID and q["redirect_uri"] == REDIRECT
    assert q["scope"] == "openid profile email groups" and q["code_challenge_method"] == "S256"
    assert len(q["state"]) >= 20 and len(q["code_challenge"]) == 43


def test_a_full_sign_in_matches_the_username_case_insensitively(admin, new_client, provider, db):
    c = new_client()
    back = c.get(provider.authorize(start(c)))
    assert back.status_code in (302, 303) and back.headers["Location"].endswith("/"), back.text[:300]
    me = c.get("/api/v1/me").json()
    # a password account keeps the role set in the app, whatever its groups say
    assert me["username"] == "admin" and me["role"] == "admin"
    assert len(provider.token_requests) == 1
    # it has a password, but this session began at the provider, so the form stays away
    assert me["can_change_password"] is False
    assert admin.get("/api/v1/me").json()["can_change_password"] is True


def sso_sign_in(new_client, provider):
    c = new_client()
    back = c.get(provider.authorize(start(c)))
    assert back.status_code in (302, 303), back.text[:300]
    return c


def test_group_membership_creates_the_account_and_sets_its_role(admin, new_client, provider, db):
    provider.username = "Stranger"
    me = sso_sign_in(new_client, provider).get("/api/v1/me").json()
    assert me["username"] == "Stranger" and me["role"] == "user"
    row = sql(db, "SELECT role, sso_managed, password_hash FROM users WHERE username = 'Stranger'")[0]
    assert row["sso_managed"] is True and row["password_hash"] == ""
    # a password sign-in can never match the empty hash
    assert new_client().post("/api/v1/auth/login", {"username": "Stranger", "password": ""}).status_code in (400, 401)

    provider.groups = ["news-admins", "news-users"]
    assert sso_sign_in(new_client, provider).get("/api/v1/me").json()["role"] == "admin"
    provider.groups = ["news-users"]
    assert sso_sign_in(new_client, provider).get("/api/v1/me").json()["role"] == "user"
    assert sql(db, "SELECT count(*) AS n FROM users")[0]["n"] == 2


def test_a_new_provider_finds_the_account_by_its_verified_email(admin, new_client, provider, db):
    provider.username, provider.sub, provider.email = "Erin", "old-provider-1", "erin@example.com"
    assert sso_sign_in(new_client, provider).get("/api/v1/me").json()["username"] == "Erin"
    # another provider: another subject and user name, the same verified e-mail
    provider.username, provider.sub = "erin.w", "new-provider-1"
    assert sso_sign_in(new_client, provider).get("/api/v1/me").json()["username"] == "Erin"
    # someone else with the name of a linked account gets their own, named by the subject
    provider.username, provider.sub, provider.email = "Erin", "someone-else", None
    assert sso_sign_in(new_client, provider).get("/api/v1/me").json()["username"] == "someone-else"
    assert sql(db, "SELECT count(*) AS n FROM users")[0]["n"] == 3


def test_nobody_can_register_while_single_sign_on_is_on(admin, new_client):
    c = new_client()
    assert_error(c.post("/api/v1/auth/register", {"username": "late", "password": PASSWORD}), 403)
    assert "Sign in with single sign-on instead." in c.get("/register").text


def test_single_sign_on_takes_over_a_waiting_name(admin, new_client, provider, db):
    # Somebody registered Dana's name before single sign-on was set up, and nobody accepted it.
    hashed = sql(db, "SELECT password_hash FROM users WHERE username = 'admin'")[0]["password_hash"]
    sql(db, f"INSERT INTO users (username, password_hash, role, status) VALUES ('dana', '{hashed}', 'user', 'waiting')")
    provider.username = "dana"
    assert sso_sign_in(new_client, provider).get("/api/v1/me").json()["username"] == "dana"
    row = sql(db, "SELECT status, sso_managed, password_hash FROM users WHERE username = 'dana'")[0]
    assert dict(row) == {"status": "active", "sso_managed": True, "password_hash": ""}
    # the password somebody chose for that name opens nothing
    assert_error(new_client().post("/api/v1/auth/login", {"username": "dana", "password": PASSWORD}), 401)


def test_single_sign_on_does_not_open_an_account_that_is_off(admin, new_client, provider, db):
    provider.username = "dana"
    sso_sign_in(new_client, provider)
    sql(db, "UPDATE users SET status = 'off' WHERE username = 'dana'")
    c = new_client()
    r = c.get(provider.authorize(start(c)))
    assert r.status_code == 403 and "turned off" in r.text
    assert c.get("/api/v1/me").status_code == 401


def test_no_news_group_is_refused(admin, new_client, provider, db):
    provider.username = "stranger"
    provider.groups = ["todo-users", "News-Users"]
    c = new_client()
    r = c.get(provider.authorize(start(c)))
    assert r.status_code == 403 and "not in a group that may use news" in r.text
    assert sql(db, "SELECT count(*) AS n FROM users")[0]["n"] == 1
    assert c.get("/api/v1/me").status_code == 401


def test_settings_are_read_only_without_a_key_to_seal_the_secret_with(admin, new_client, provider):
    body = admin.get("/api/v1/settings/sso").json()
    assert body["source"] == "env" and body["available"] is False and body["enabled"] is True
    assert body["button_label"] == "Authentik" and "client_secret" not in body
    assert admin.post("/api/v1/settings/sso", {"enabled": False}).status_code == 409
    provider.username = "stranger"
    assert sso_sign_in(new_client, provider).get("/api/v1/settings/sso").status_code == 403


def test_a_wrong_or_replayed_state_is_refused(admin, new_client, provider):
    c = new_client()
    path = provider.authorize(start(c))
    bad = c.get(path.replace("state=", "state=x"))
    assert bad.status_code == 400 and "expired" in bad.text
    # the pending attempt was consumed by the failed one
    assert c.get(path).status_code == 400
    # a callback in another browser (no pending attempt) is refused too
    assert new_client().get(provider.authorize(start(new_client()))).status_code == 400


def test_provider_errors(admin, new_client, provider, web):
    c = new_client()
    start(c)
    r = c.get("/login/sso/callback?error=access_denied")
    assert r.status_code == 403 and "cancelled or refused" in r.text
    c = new_client()
    path = provider.authorize(start(c))
    web.route("POST", "/idp/token", lambda req: (500, {}, "down"))
    r = c.get(path)
    assert r.status_code == 502 and "Single sign-on failed." in r.text
