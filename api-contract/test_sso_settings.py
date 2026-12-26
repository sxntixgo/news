"""SSO an admin configures in the app (Settings → Single sign-on), with no OIDC_* in the environment.

The settings live in one sealed row; saving swaps the live provider without a restart. The client
secret is write-only: no response ever carries it."""

import pytest

from conftest import sql
from test_sso import CLIENT_ID, CLIENT_SECRET, REDIRECT, Provider, start

LONG_SECRET = "an-app-secret-long-enough-for-sealing-0123456789"


@pytest.fixture
def provider(web):
    return Provider(web)


@pytest.fixture
def server_env():
    return {"FLASK_SECRET_KEY": LONG_SECRET, "PUBLIC_URL": "https://news.test/",
            "OIDC_ISSUER": None, "OIDC_CLIENT_ID": None, "OIDC_CLIENT_SECRET": None, "OIDC_REDIRECT_URI": None}


def settings(provider, **extra):
    return {"enabled": True, "issuer": provider.issuer, "client_id": CLIENT_ID,
            "client_secret": CLIENT_SECRET, "button_label": "Homestack", **extra}


def test_nothing_is_configured_at_first(admin, client):
    body = admin.get("/api/v1/settings/sso").json()
    assert body["available"] is True and body["enabled"] is False and body["has_secret"] is False
    assert body["redirect_url"] == REDIRECT
    assert client.get("/api/v1/auth/sso").json()["enabled"] is False


def test_test_checks_discovery_without_saving(admin, provider, db):
    ok = admin.post("/api/v1/settings/sso/test", {"issuer": provider.issuer}).json()
    assert ok["ok"] is True and ok["authorization_endpoint"].endswith("/idp/authorize")
    assert admin.post("/api/v1/settings/sso/test", {"issuer": "http://127.0.0.1:1/nope/"}).status_code == 502
    assert sql(db, "SELECT count(*) AS n FROM sso_settings")[0]["n"] == 0


def test_save_turns_sso_on_without_a_restart(admin, new_client, provider, db):
    saved = admin.post("/api/v1/settings/sso", settings(provider))
    assert saved.status_code == 200, saved.text
    body = saved.json()
    assert body["enabled"] is True and body["has_secret"] is True and body["button_label"] == "Homestack"
    assert CLIENT_SECRET not in saved.text and CLIENT_SECRET not in admin.get("/api/v1/settings/sso").text
    stored = sql(db, "SELECT client_secret_sealed FROM sso_settings")[0]["client_secret_sealed"]
    assert stored and CLIENT_SECRET not in stored

    c = new_client()
    assert c.get("/api/v1/auth/sso").json() == {"enabled": True, "name": "Homestack", "url": "/login/sso", "registration": False}
    provider.username = "dana"
    back = c.get(provider.authorize(start(c)))
    assert back.status_code in (302, 303), back.text[:300]
    assert c.get("/api/v1/me").json()["username"] == "dana"

    off = admin.post("/api/v1/settings/sso", {"enabled": False})
    assert off.status_code == 200 and off.json()["enabled"] is False
    assert new_client().get("/api/v1/auth/sso").json()["enabled"] is False
    assert new_client().get("/login/sso").status_code == 404


def test_bad_fields_and_unreachable_issuers_save_nothing(admin, provider, db):
    r = admin.post("/api/v1/settings/sso", settings(provider, client_secret=""))
    assert r.status_code == 400 and r.json()["field"] == "client_secret"
    r = admin.post("/api/v1/settings/sso", settings(provider, issuer="http://127.0.0.1:1/nope/"))
    assert r.status_code == 502
    assert sql(db, "SELECT count(*) AS n FROM sso_settings")[0]["n"] == 0


class TestFromTheEnvironment:
    @pytest.fixture
    def server_env(self, server_env, provider):
        return {**server_env, "OIDC_ISSUER": provider.issuer, "OIDC_CLIENT_ID": CLIENT_ID,
                "OIDC_CLIENT_SECRET": CLIENT_SECRET, "OIDC_NAME": "Authentik"}

    def test_it_is_used_until_an_admin_saves(self, admin, client):
        body = admin.get("/api/v1/settings/sso").json()
        assert body["source"] == "env" and body["available"] is True and body["button_label"] == "Authentik"
        assert client.get("/api/v1/auth/sso").json()["enabled"] is True

        body = admin.post("/api/v1/settings/sso", {"button_label": "Home"}).json()
        assert body["source"] == "app" and body["client_id"] == CLIENT_ID and body["has_secret"] is True
        assert client.get("/api/v1/auth/sso").json()["name"] == "Home"

        assert admin.post("/api/v1/settings/sso", {"enabled": False}).status_code == 200
        assert client.get("/api/v1/auth/sso").json()["enabled"] is False
