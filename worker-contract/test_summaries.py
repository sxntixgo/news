"""Extraction and summarization: what one worker cycle stores for a scored article.

Black-box only — an article page is served with web.serve(), Ollama answered with
web.ollama(), and the result asserted on articles rows plus web.requests/chat_requests().
To reach summarization, scoring is answered above the threshold (as in test_scoring.py),
and requests are told apart by the prompt that opens each kind of job (worker-go/internal/prompts).

Extraction is asserted as *containment*, never equality: a Go port with another extractor
must pass on "the body survived and the chrome did not", which is the actual contract.
"""

import json
import re

from conftest import follow, rss, sql

SCORING = "relevance scoring assistant"          # both scorers open with this line
SUMMARIZE = "Summarize the following article"    # prompts.summarization_prompt
DECICKBAIT = "rewrite clickbait headlines"       # prompts.summarization_with_title_prompt
ASIDES = "<article_paragraphs>"                  # prompts.aside_prompt

# The extractor's SOURCE_* values (worker-go/internal/extract), restated as the contract: this suite may not import
# app code, so a change to the values stored on articles.extract_source fails here.
SOURCE_HTTP = "http"
SOURCE_FEED_CONTENT = "feed_content"
SOURCE_SNIPPET = "snippet"

TITLE = "You will never believe what the club did on Tuesday"
CLEAN_TITLE = "Club rebuilds its terrace gates before the final"
SUMMARY = "The club reopened the terrace on Tuesday with a new entrance for ticket holders."
# The paragraph the aside tests ask the model to label as padding.
ASIDE_NEEDLE = "safety inspection"


def prompt(payload: dict) -> str:
    return payload["messages"][0]["content"]


def kind_requests(web, marker: str) -> list[dict]:
    """Chat payloads of every request asked to do one kind of job."""
    return [p for p in web.chat_requests() if marker in prompt(p)]


def page_requests(web, path: str) -> list[dict]:
    """Headers of every GET the worker made of one article-page path."""
    return [h for (m, p, h, _b) in web.requests if m == "GET" and p == path]


JOB_MARKERS = (("scoring", SCORING), ("summary", SUMMARIZE),
               ("declickbait", DECICKBAIT), ("asides", ASIDES))


def kinds(web) -> list[str]:
    """Every chat request in order, labelled by which prompt opened it.

    One call per job is the contract these tests read: a retry shows up here as an
    extra entry, and so does a de-clickbait reply that forced one."""
    out = []
    for payload in web.chat_requests():
        text = prompt(payload)
        out += [name for name, marker in JOB_MARKERS if marker in text]
    return out


def set_db_setting(db, key: str, value: str):
    sql(db, 'INSERT INTO settings ("key", value) VALUES (:k, :v)', k=key, v=value)


def seed_story(db, web, *, page: str = "", status: int = 200, path="/story.html",
               feed_content: str | None = None, snippet: str | None = "A test snippet."):
    """One 'new' article whose url is a served page, on an otherwise empty feed.

    `page`/`status` are what the extraction chain finds there; `feed_content` and
    `snippet` are the two rungs below it in worker-go/internal/extract.
    """
    feed_id = follow(db, sql(db, "INSERT INTO feeds (url) VALUES (:u) RETURNING id",
                             u=web.serve("/feed.xml", rss([])))[0]["id"])
    url = web.serve(path, page, status=status)
    sql(db, "INSERT INTO articles (feed_id, guid, url, title, raw_snippet, feed_content)"
            " VALUES (:f, :g, :u, :t, :s, :fc)",
        f=feed_id, g="http://feeds.invalid/g/story", u=url, t=TITLE,
        s=snippet, fc=feed_content)


def answer(web, *, clickbait=None, asides=None):
    """Score everything high and summarize it, so the cycle reaches summarization.

    `clickbait` / `asides` replace those two replies (a function of the prompt); by
    default de-clickbait answers with JSON and aside detection labels whichever
    numbered paragraph contains ASIDE_NEEDLE — which is how a test proves the reply
    was mapped onto this article's own text without restating the fingerprint format.
    """
    def fn(payload):
        p = prompt(payload)
        if SCORING in p:
            pairs = re.findall(r'<article id="(\d+)">\nTitle: ([^\n]*)', p)
            rows = [{"id": int(i), "score": 0.9, "reason": "ok-test",
                     "topics": ["test-topic"], "kind": "news"} for i, _t in pairs]
            if rows:
                return json.dumps({"results": rows})
            return json.dumps({"score": 0.9, "reason": "ok-test",
                               "topics": ["test-topic"], "kind": "news"})
        if ASIDES in p:
            if asides is not None:
                return asides(p)
            numbered = re.findall(r"^\[(\d+)\] (.*)$", p, re.M)
            hits = [int(i) for i, line in numbered if ASIDE_NEEDLE in line]
            return json.dumps({"asides": [{"index": h, "kind": "older_news"} for h in hits]})
        if DECICKBAIT in p:
            if clickbait is not None:
                return clickbait(p)
            return json.dumps({"summary": SUMMARY, "was_clickbait": True,
                               "clean_title": CLEAN_TITLE})
        if SUMMARIZE in p:
            return SUMMARY
        return "{}"

    web.ollama(fn)


# An article body of distinctive sentences, wrapped in the chrome a real page has:
# header, nav, footer and a Related rail. Extraction must keep one and drop the rest.
OG_IMAGE = "http://example.invalid/hero.jpg"
BODY_SENTENCES = ("poured a new concrete base", "failed a safety inspection",
                  "four camera-counted gates")
CHROME_STRINGS = ("read all our stories here first", "Contact page of the site",
                  "Related rail story", "all rights reserved")

ARTICLE_PAGE = """<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<title>River defenses rebuilt before the final</title>
<meta property="og:image" content="%s">
<link rel="stylesheet" href="/site.css">
</head><body>
<header class="masthead"><p>Site header slogan: read all our stories here first.</p></header>
<nav class="top-nav"><a href="/">Home</a> <a href="/contact">Contact page of the site</a></nav>
<main><article>
<h1>River defenses rebuilt before the final</h1>
<p>The club demolished the old turnstiles on Tuesday and poured a new concrete base for
the supporters' terrace, work it says could not wait until after the derby.</p>
<p>Engineers confirmed the previous structure had failed a safety inspection in October,
which is why the terrace has been closed to away supporters since then.</p>
<p>Ticket holders will enter through four camera-counted gates that tally the crowd
themselves, replacing the stewards who counted them by hand.</p>
</article>
<aside class="related"><h2>Related</h2><ul>
<li><a href="/one">Related rail story about a retired referee opening a bakery</a></li>
<li><a href="/two">Related rail story about catering contracts being renewed again</a></li>
</ul></aside>
</main>
<footer class="site-footer"><p>Footer notice: all rights reserved by the publisher.</p></footer>
</body></html>""" % OG_IMAGE

# A page that answers but carries no article: both extractors fall under
# MIN_USEFUL_CHARS, so extraction has to keep going down the chain.
THIN_PAGE = """<!doctype html><html lang="en"><head><title>Loading</title></head>
<body><nav><a href="/">Home</a> <a href="/sport">Sport</a></nav>
<main><article><p>Nothing has been published here yet.</p></article></main>
<footer><p>All rights reserved.</p></footer></body></html>"""


def test_a_served_article_page_becomes_the_stored_body(db, web, run_worker):
    """full_text is the article that was on the page — body in, chrome out."""
    answer(web)
    seed_story(db, web, page=ARTICLE_PAGE)

    run_worker()

    row = sql(db, "SELECT status, summary, extract_source, thumbnail_url, full_text"
                  " FROM articles")[0]
    assert row["status"] == "summarized"
    assert row["summary"] == SUMMARY          # the fake reply, stored verbatim
    assert row["extract_source"] == SOURCE_HTTP
    assert row["thumbnail_url"] == OG_IMAGE   # og:image out of the page's head
    for sentence in BODY_SENTENCES:
        assert sentence in row["full_text"], f"{sentence!r} did not survive extraction"
    for chrome in CHROME_STRINGS:
        assert chrome not in row["full_text"], f"{chrome!r} is page furniture"


def test_the_summary_request_carries_the_body_and_names_the_summary_model(db, web, run_worker):
    """The article text goes to Ollama inside <article_content>, on the summary model."""
    answer(web)
    seed_story(db, web, page=ARTICLE_PAGE)

    run_worker(extra_env={"SCORING_MODEL": "scorer:test", "SUMMARY_MODEL": "summarizer:test"})

    summaries = kind_requests(web, SUMMARIZE)
    assert len(summaries) == 1
    assert summaries[0]["model"] == "summarizer:test"
    assert kinds(web) == ["scoring", "summary"]   # one call each, on its own action's model
    body = re.search(r"<article_content>\n(.*?)\n</article_content>",
                     prompt(summaries[0]), re.S).group(1)
    for sentence in BODY_SENTENCES:
        assert sentence in body


FEED_BODY = "The full text of the story as the feed itself published it, in detail."
SNIPPET_TEXT = "Only the one-line description the feed carried in its summary field."


def test_a_missing_page_falls_back_to_the_feed_body(db, web, run_worker):
    """No page at all: extraction takes what the feed published and says so."""
    answer(web)
    seed_story(db, web, status=404, feed_content=FEED_BODY)

    run_worker()

    row = sql(db, "SELECT extract_source, full_text, thumbnail_url FROM articles")[0]
    assert row["extract_source"] == SOURCE_FEED_CONTENT   # the exact stored value
    assert FEED_BODY in row["full_text"]
    assert row["thumbnail_url"] is None                   # no page, so no og:image


def test_a_page_with_too_little_text_falls_back_to_the_feed_body(db, web, run_worker):
    """A page that answers but carries no article is a failed extraction too."""
    answer(web)
    seed_story(db, web, page=THIN_PAGE, feed_content=FEED_BODY)

    run_worker()

    row = sql(db, "SELECT extract_source, full_text FROM articles")[0]
    assert row["extract_source"] == SOURCE_FEED_CONTENT
    assert FEED_BODY in row["full_text"]


def test_a_page_with_too_little_text_and_no_feed_body_falls_back_to_the_snippet(
        db, web, run_worker):
    """The last rung: the raw snippet, rather than summarizing nothing."""
    answer(web)
    seed_story(db, web, page=THIN_PAGE, feed_content=None, snippet=SNIPPET_TEXT)

    run_worker()

    row = sql(db, "SELECT extract_source, full_text FROM articles")[0]
    assert row["extract_source"] == SOURCE_SNIPPET        # the exact stored value
    assert SNIPPET_TEXT in row["full_text"]
    assert "Nothing has been published here yet" not in row["full_text"]


def test_a_page_the_site_refuses_is_read_from_the_archive(db, web, run_worker):
    """A bot wall (403) on the page: the archive's latest copy is the body, before the feed's."""
    answer(web)
    seed_story(db, web, status=403, feed_content=FEED_BODY)
    url = sql(db, "SELECT url FROM articles")[0]["url"]
    web.serve("/web/29991231000000id_/" + url, ARTICLE_PAGE)

    run_worker()

    row = sql(db, "SELECT extract_source, full_text FROM articles")[0]
    assert row["extract_source"] == "archive"
    assert BODY_SENTENCES[0] in row["full_text"]


def test_an_aggregator_stub_is_never_the_body(db, web, run_worker):
    """hnrss.org's "Article URL / Comments URL / Points" is not the article: with no page
    and no archived copy there is no body, rather than two bare links."""
    answer(web)
    stub = ("Article URL: https://example.invalid/pill Comments URL: "
            "https://news.ycombinator.com/item?id=1 Points: 203 # Comments: 47")
    seed_story(db, web, status=403, feed_content=stub, snippet=stub)

    run_worker()

    row = sql(db, "SELECT extract_source, full_text FROM articles")[0]
    assert row["extract_source"] == "none"
    assert "Comments URL" not in (row["full_text"] or "")


def test_a_thin_page_is_refetched_with_a_browser_ua_and_a_referer(db, web, run_worker):
    """The chain retries a stub page as a browser, referring to the site's origin.

    User-Agent strings are asserted only as *different* and *Mozilla-bearing*: which
    browser a port claims is not the contract, that the second try does not look like
    a bot is.
    """
    answer(web)
    seed_story(db, web, page=THIN_PAGE, feed_content=FEED_BODY)

    run_worker()

    fetches = page_requests(web, "/story.html")
    assert len(fetches) == 2, "expected the bot fetch and one browser retry"
    bot, browser = fetches
    assert bot["User-Agent"] != browser["User-Agent"]
    assert "Mozilla" in browser["User-Agent"]
    assert "Mozilla" not in bot["User-Agent"]
    assert browser.get("Referer") == web.base + "/"


def test_declickbait_stores_the_rewrite_and_leaves_the_title_alone(db, web, run_worker):
    """One JSON call returns summary + was_clickbait + clean_title; articles.title
    is never overwritten."""
    answer(web)
    seed_story(db, web, page=ARTICLE_PAGE)
    set_db_setting(db, "declickbait_enabled", "1")

    run_worker()

    row = sql(db, "SELECT status, summary, title, clean_title, title_was_clickbait"
                  " FROM articles")[0]
    assert row["status"] == "summarized"
    assert row["summary"] == SUMMARY              # the same reply carried both jobs
    assert row["title"] == TITLE                  # the original still stands
    assert row["clean_title"] == CLEAN_TITLE
    assert bool(row["title_was_clickbait"]) is True
    assert kinds(web) == ["scoring", "declickbait"]        # no plain summary call after it
    assert kind_requests(web, DECICKBAIT)[0]["response_format"] == {"type": "json_object"}


def test_an_unusable_declickbait_reply_costs_the_rewrite_not_the_summary(db, web, run_worker):
    """Malformed JSON retries once with the plain prompt: summary kept, no rewrite."""
    answer(web, clickbait=lambda p: "not json at all <<<")
    seed_story(db, web, page=ARTICLE_PAGE)
    set_db_setting(db, "declickbait_enabled", "1")

    run_worker()

    row = sql(db, "SELECT status, summary, title, clean_title, title_was_clickbait"
                  " FROM articles")[0]
    assert kinds(web) == ["scoring", "declickbait", "summary"]   # retried once, plainly
    assert row["status"] == "summarized"
    assert row["summary"] == SUMMARY              # the retry's answer is what got stored
    assert row["clean_title"] is None
    assert bool(row["title_was_clickbait"]) is False


def test_the_aside_request_runs_after_the_summary_and_lands_in_spans(db, web, run_worker):
    """Pass 2 of the content filter asks about this article's own paragraphs, and what
    it reports is stored as fingerprints."""
    answer(web)
    seed_story(db, web, page=ARTICLE_PAGE)
    set_db_setting(db, "content_filter_llm", "1")

    run_worker()

    assert kinds(web) == ["scoring", "summary", "asides"]   # padding after the story
    row = sql(db, "SELECT status, summary, aside_spans::text AS spans FROM articles")[0]
    assert row["status"] == "summarized"
    assert row["spans"], "the aside reply was not stored at all"
    spans = json.loads(row["spans"])
    assert [s["kind"] for s in spans] == ["older_news"]  # the paragraph it was asked about
    assert re.fullmatch(r"[0-9a-f]{16}", spans[0]["h"]), "spans are content fingerprints"


def test_a_failing_aside_call_keeps_the_summary_and_leaves_the_spans_null(db, web, run_worker):
    """Aside detection is best-effort: it has already cost the article nothing."""
    answer(web, asides=lambda p: "not json at all <<<")
    seed_story(db, web, page=ARTICLE_PAGE)
    set_db_setting(db, "content_filter_llm", "1")

    run_worker()

    assert kinds(web)[-2:] == ["summary", "asides"]   # it was asked, and it failed
    row = sql(db, "SELECT status, summary, extract_source, aside_spans::text AS spans"
                  " FROM articles")[0]
    assert row["status"] == "summarized"
    assert row["summary"] == SUMMARY
    assert row["extract_source"] == SOURCE_HTTP       # the article was still extracted
    assert row["spans"] is None
