"""Single sign-on: authorization code + PKCE against a fake OpenID provider on the fake web.

SSO signs in an existing account (matched case-insensitively on preferred_username) and never
creates one."""

import base64
import hashlib
import json
from urllib.parse import parse_qs, urlsplit

import pytest

from conftest import sql

CLIENT_ID, CLIENT_SECRET = "news-client", "news-secret"
REDIRECT = "https://news.test/login/sso/callback"


class Provider:
    """Authorization server state: issued codes and what the token endpoint was sent."""

    def __init__(self, web):
        self.web = web
        self.username = "Admin"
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
        return 200, {"Content-Type": "application/json"}, json.dumps({"preferred_username": self.username})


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
    assert client.get("/api/v1/auth/sso").json() == {"enabled": True, "name": "Authentik", "url": "/login/sso"}
    assert "Sign in with Authentik" in client.get("/login").text


def test_the_redirect_carries_pkce_and_state(client, provider):
    location = start(client)
    assert location.startswith(provider.web.base + "/idp/authorize?")
    q = {k: v[0] for k, v in parse_qs(urlsplit(location).query).items()}
    assert q["response_type"] == "code" and q["client_id"] == CLIENT_ID and q["redirect_uri"] == REDIRECT
    assert q["scope"] == "openid profile" and q["code_challenge_method"] == "S256"
    assert len(q["state"]) >= 20 and len(q["code_challenge"]) == 43


def test_a_full_sign_in_matches_the_username_case_insensitively(admin, new_client, provider, db):
    c = new_client()
    back = c.get(provider.authorize(start(c)))
    assert back.status_code in (302, 303) and back.headers["Location"].endswith("/"), back.text[:300]
    assert c.get("/api/v1/me").json()["username"] == "admin"
    assert len(provider.token_requests) == 1


def test_sso_never_creates_an_account(admin, new_client, provider, db):
    provider.username = "stranger"
    c = new_client()
    r = c.get(provider.authorize(start(c)))
    assert r.status_code == 403 and "There is no news account for that sign-in." in r.text
    assert sql(db, "SELECT count(*) AS n FROM users")[0]["n"] == 1
    assert c.get("/api/v1/me").status_code == 401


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
