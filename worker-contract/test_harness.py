"""The harness itself: a fake feed is reachable and a fresh database is migrated."""

import httpx

from conftest import rss, sql


def test_fresh_database_has_the_schema(db):
    assert sql(db, "SELECT count(*) AS n FROM feeds") == [{"n": 0}]


def test_fake_web_serves_feeds_and_models(web):
    url = web.serve("/feed.xml", rss([{"title": "A", "link": "http://x/a"}]), headers={"Content-Type": "application/rss+xml"})
    assert "<title>A</title>" in httpx.get(url).text
    assert httpx.get(web.base + "/v1/models").json()["data"][0]["id"] == "llama3.2:3b"
